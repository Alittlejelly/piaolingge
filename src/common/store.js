/**
 * 票灵阁 · 手环端数据层
 *
 * 职责：interconnect 收发 + storage 持久化 + 内存缓存 + 封面分片落盘。
 * 页面只跟这里的接口打交道，不直接碰 interconnect / storage。
 *
 * 手机端 → 手环端（Vela interconnect，data 必须是 Object）：
 *   整表同步（RW6 排障：单条大 payload 打爆接收窗口导致黑屏重启，
 *   改为三段式逐条小包，手环端暂存、end 原子提交，语义等同 replace）：
 *   { protocol, version, action: "replace_begin", total, revive?: [id] }
 *   { protocol, action: "replace_item", index, item: {...} }   // 一票一帧
 *   { protocol, action: "replace_end", total }
 *   旧版兼容仍保留：{ action: "replace", items: [...] } / { action: "clear" }
 *   items[].used = true → 这张票不显示（手机端票夹的「已使用」标记，见 HIDE_USED）
 *   { type: "amap_island", seq, mode, active, title, content, distance, duration, eta, posted_at }
 *   { type: "poster", id, ok, seq, total, len, data }   // 封面分片
 * 手环端 → 手机端：
 *   { protocol, type: "ack", ok, count }                               整表收到
 *   { protocol, action: "request" }                                    主动要一次数据
 *   { protocol, action: "navi_request" }                               要一帧导航
 *   { protocol, type: "poster_request", id, w, h }                     要封面
 *   { protocol, type: "poster_ack", id, missing: [...] }               报缺失分片（补传）
 *   { protocol, action: "band_delete", id }                            用户在手环删了这张票
 *   { protocol, type: "band_debug", build, ver, ev, d }                诊断事件（白名单）
 *
 * 对外接口（default 导出同名，页面按需取用）：
 *   list / ensureLoaded / subscribe / onIncoming / upsert / remove / clearAll
 *   startLink / probeLink / ensureFresh / getStatus / teardown / sendBack
 *   getNaviFrame / onNaviFrame / requestNavi / readStoredNaviFrame
 *   dbg / readDbgFeed
 *   onPoster / offPoster / posterUriFresh / requestPoster
 */
import storage from "@system.storage"
import interconnect from "@system.interconnect"
import file from "@system.file"
import app from "@system.app"
import device from "@system.device"
import { maybeSeed, makeRandomItem } from "./demo"

/* ---------------- 常量 ---------------- */

const PROTOCOL = "piaolingge.pickup"
const VERSION = 1
/* 条数上限：起步用默认值，启动后按手环可用存储自动调整（configureCapacity），
   并把结果经 band_info 上报手机端 —— 手机按这个数截断推送。
   Vela 没有 RAM 接口，device.getAvailableStorage 给的是闪存可用字节，
   票表持久化写的是 storage（闪存），所以用它换算容量是对口的。

   ⚠️ REDMI WATCH 6 排障临时值：三个常量锁 20（原 200/40/400）。
   RW6 实机根因确认：整表一条大 payload 打爆接收窗口 → 黑屏重启；
   同步协议已改为逐条三段式（replace_begin/item/end），上限放到 20。
   排障结束后改回 200 / 40 / 400。 */
const ITEMS_DEFAULT = 20
const ITEMS_MIN = 20
const ITEMS_MAX = 20
/** 单条票在 storage 里的保守占用（JSON 文本 + 存储开销），用于换算容量 */
const BYTES_PER_ITEM = 600
/** 可用存储只取这个比例用于票表，其余留给封面文件/导航帧/系统 */
const STORAGE_USE_RATIO = 0.25

/* storage key：跨页上下文（首页 / 详情页）只能靠 storage 交换数据 */
const KEY = "pickup_list_v1"
const LINK_KEY = "pickup_link_v1"
const NAVI_KEY = "pickup_navi_frame_v1"
const POSTER_URI_KEY = "poster_uri_v6"
const POSTER_REQ_KEY = "poster_req_v1"
const DBG_KEY = "pickup_dbg_v1"
/* 离线删除队列：断连时用户删的票先记在这里，链路恢复后逐条补报手机端 */
const DELETE_KEY = "band_delete_pending_v1"

const ACTION = {
  REPLACE: "replace",
  CLEAR: "clear",
  REPLACE_BEGIN: "replace_begin",
  REPLACE_ITEM: "replace_item",
  REPLACE_END: "replace_end",
  EXPORT: "export"
}
const TYPES = ["music", "movie", "train", "flight", "voucher", "meal", "package"]
/** 离线删除队列条数上限（防无限增长，丢最旧的） */
const DELETE_QUEUE_MAX = 200

const POLL_INTERVAL_MS = 5 * 60 * 1000 /* 兜底轮询整表 */
const REQUEST_MIN_GAP_MS = 15 * 1000 /* request 最小间隔，防抖 */
const MANEUVER_HOLD_MS = 5 * 60 * 1000 /* 转向指令粘滞时长 */
const POSTER_MIN_GAP_MS = 10 * 1000 /* 同一张票的封面请求间隔 */
const POSTER_RETRY_MS = 1500 /* 丢片补传间隔 */
const POSTER_MAX_RETRY = 5
const POSTER_REQ_TTL_MS = 3 * 60 * 1000 /* 信箱里的请求最多存活 3 分钟 */
const POSTER_REQ_GRACE_MS = 2000 /* 留给详情页直发的窗口 */
/** 三段式同步暂存批次的存活时间：begin→end 全程正常 <10s，超 60s = 断连残包 */
const SYNC_BATCH_TTL_MS = 60 * 1000

/* ---------------- 运行态 ---------------- */

let items = null
let loadingCbs = null
let connect = null
let started = false
let lastError = ""
let linkOpen = false
let lastSyncAt = 0
let lastSyncCount = 0
let lastDataAt = 0
let lastProbeStatus = null
let lastProbeAt = 0
let lastRequestResult = ""
let lastRequestAt = 0
const listeners = []
const incomingHooks = []
let pollTimer = null
let posterDrainTimer = null
/* 三段式整表同步的暂存批次（见 handlePayload 的 REPLACE_* 分支） */
let syncBuf = null
/* 动态条数上限：configureCapacity 按可用存储算出来后覆盖 */
let maxItems = ITEMS_DEFAULT
/* 离线删除队列（storage 持久化，跨页上下文共享）：内存镜像 + 是否已从盘上读出来 */
let pendingDeletes = null
let pendingDeleteLoading = false
/* 上一次成功发出的 replace 的 id 集合（ack 回来后据此销账） */
let lastSentIds = []

/* ---------------- 基础工具 ---------------- */

function nowMs() {
  return Date.now()
}

/** @system.storage 的回调参数既可能是字符串，也可能包一层 { value } / { data } */
function readStoredValue(data) {
  if (data == null) return ""
  if (typeof data === "string") return data
  if (typeof data === "object" && typeof data.value === "string") return data.value
  if (typeof data === "object" && typeof data.data === "string") return data.data
  return ""
}

function parseJson(text, fallback) {
  if (!text) return fallback
  try {
    return JSON.parse(text)
  } catch (e) {
    return fallback
  }
}

/** interconnect 的 onmessage 可能直接给字符串，也可能包一层 { data } */
function parseMessage(raw) {
  let value = raw
  if (value && typeof value === "object" && value.data !== undefined) value = value.data
  if (typeof value === "string") return parseJson(value, null)
  if (value && typeof value === "object") return value
  return null
}

function pad2(n) {
  return n < 10 ? "0" + n : "" + n
}

/* ---------------- 容量自适应（按手环可用存储算条数上限） ----------------
   Vela 没有读 RAM 的接口；device.getAvailableStorage 返回闪存可用字节，
   票表正是持久化在 storage（闪存）里，所以按它换算：
   capacity = 可用字节 × 25% ÷ 单条约 600B，夹在 [40, 400]。
   算出来后：本端 upsert/replace 用它截断，并经 band_info 上报手机端，
   手机端 buildPayload 按同一个数截断 —— 推多少条由手环自己说了算。 */

export function getMaxItems() {
  return maxItems
}

/** 把本地表裁到当前上限（超出的尾部 = 最旧的）。
    上限变化、冷启动读盘后都要调：不然手环里已存的 44 条会原样渲染，
    排障版压到 3 条也照样重启，测试直接失真 */
function trimToCapacity() {
  if (items === null || items.length <= maxItems) return
  const dropped = items.slice(maxItems)
  items = items.slice(0, maxItems)
  for (let i = 0; i < dropped.length; i++) dropPoster(dropped[i].id)
  persist()
  emit()
  dbg("capacity_trim", { kept: items.length, dropped: dropped.length })
}

function applyCapacity(cap, source) {
  if (!cap) return
  const changed = cap !== maxItems
  maxItems = cap
  if (changed) {
    dbg("capacity_set", { max: maxItems, from: source })
    /* 上报手机端：它按这个数截断推送 */
    rawSend({ protocol: PROTOCOL, type: "band_info", maxItems: maxItems })
  }
  /* 无条件裁剪：cap 与默认值相等时（排障版 3==3）changed=false，
     但已存的超长列表仍然必须裁，否则测试不成立 */
  trimToCapacity()
}

/** 立即回报当前容量（onopen 用：手机重启后没收到过 band_info 也能拿到上限） */
function reportCapacity() {
  rawSend({ protocol: PROTOCOL, type: "band_info", maxItems: maxItems })
}

/** 启动时探测一次；探测失败保持默认 200，不影响任何现有行为 */
export function configureCapacity() {
  try {
    device.getAvailableStorage({
      success: function (d) {
        const free = Number(d && d.availableStorage) || 0
        if (free <= 0) return
        const cap = Math.floor((free * STORAGE_USE_RATIO) / BYTES_PER_ITEM)
        applyCapacity(Math.max(ITEMS_MIN, Math.min(ITEMS_MAX, cap)), "storage")
      },
      fail: function (dd, code) {
        console.log("[store] getAvailableStorage fail " + code)
      }
    })
  } catch (e) {
    console.log("[store] getAvailableStorage unavailable", e)
  }
}

/* ---------------- 删除墓碑（tombstone） ----------------
   用户在手环删票时：本地立即消失 + 记一条墓碑。
   墓碑做三件事：
   1) 过滤随后到达的 replace —— 手机端还没来得及处理 band_delete 时，
      整表推送里仍带着这张票，没有墓碑它会被原样复活（本次要修的 bug）；
   2) 链路通的时候逐条补报 band_delete（send 成功不算数，
      以"下一次 replace 的原始 payload 里已经没有这个 id"为手机端处理完成的证据来销账）；
   3) 手机端点「重新载入手环卡片」时，payload 带 revive=[id]，本端删掉对应墓碑放行。
   超过 14 天的墓碑自动过期（票若已在手机删除，永远不会再出现在 payload 里）。 */

const TOMBSTONE_EXPIRE_MS = 14 * 24 * 3600 * 1000

function loadTombstones(cb) {
  if (pendingDeletes !== null) {
    if (cb) cb(pendingDeletes)
    return
  }
  if (pendingDeleteLoading) {
    if (cb) pendingDeleteCbs.push(cb)
    return
  }
  pendingDeleteLoading = true
  storage.get({
    key: DELETE_KEY,
    default: "",
    success: function (d) {
      pendingDeletes = parseJson(readStoredValue(d), []) || []
      if (!Array.isArray(pendingDeletes)) pendingDeletes = []
      pendingDeleteLoading = false
      /* 先跑发起者的回调（它负责入队），再跑等待者 */
      if (cb) cb(pendingDeletes)
      flushPendingDeleteCbs()
    },
    fail: function () {
      pendingDeletes = []
      pendingDeleteLoading = false
      if (cb) cb(pendingDeletes)
      flushPendingDeleteCbs()
    }
  })
}

const pendingDeleteCbs = []

function flushPendingDeleteCbs() {
  const cbs = pendingDeleteCbs.splice(0, pendingDeleteCbs.length)
  for (let i = 0; i < cbs.length; i++) {
    try {
      cbs[i](pendingDeletes)
    } catch (e) {}
  }
}

function persistTombstones() {
  try {
    storage.set({ key: DELETE_KEY, value: JSON.stringify(pendingDeletes || []), fail: function () {} })
  } catch (e) {}
}

function addTombstone(id) {
  /* startLink 已把缓存加载好（replace 只会到达首页上下文）：命中缓存走同步路径 */
  if (pendingDeletes !== null) {
    touchTombstone(id)
    return
  }
  loadTombstones(touchTombstone)
}

function touchTombstone(id) {
  const list = pendingDeletes
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === id) {
      list[i].at = nowMs() /* 重复删除：刷新时间，不叠加 */
      persistTombstones()
      return
    }
  }
  list.push({ id: id, at: nowMs() })
  if (list.length > DELETE_QUEUE_MAX) list.splice(0, list.length - DELETE_QUEUE_MAX)
  persistTombstones()
}

/**
 * 手机端「重新载入手环卡片」：payload 带 revive=[id]，删掉对应墓碑放行。
 * 必须走 loadTombstones（冷启动缓存可能还没从盘里读出来，直接判 null 会漏清，
 * 那张票就会被随后的 applyTombstones 又滤掉），清完再执行 done。
 */
function removeTombstones(reviveIds, done) {
  loadTombstones(function (list) {
    if (reviveIds.length > 0 && list.length > 0) {
      const before = list.length
      for (let i = list.length - 1; i >= 0; i--) {
        if (reviveIds.indexOf(list[i].id) >= 0) list.splice(i, 1)
      }
      if (list.length !== before) persistTombstones()
    }
    if (done) done()
  })
}

/** 墓碑是否压着这张票（pendingDeletes 在 loadTombstones 回调里必然已加载） */
function isTombstoned(id) {
  const list = pendingDeletes
  if (!list) return false
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === id) return true
  }
  return false
}

/**
 * 链路打开时补报欠着的删除；销账靠下一次 replace 的 prune（见 handlePayload）
 */
let deleteSentAt = {}
function drainPendingDeletes() {
  /* linkOpen=false 时 send 必然失败，2 秒定时器会反复空打：
     只在链路打开后补报（onopen 里也会调一次） */
  if (!connect || !linkOpen) return
  loadTombstones(function (list) {
    if (list.length === 0) {
      deleteSentAt = {}
      return
    }
    const now = nowMs()
    for (let i = 0; i < list.length; i++) {
      const t = list[i]
      /* 每条墓碑最多 30 秒补报一次：2 秒定时器只负责捡新欠账，不刷屏 */
      if (now - (deleteSentAt[t.id] || 0) < 30 * 1000) continue
      deleteSentAt[t.id] = now
      rawSend({ protocol: PROTOCOL, action: "band_delete", id: t.id, replayed: true })
    }
  })
}

/**
 * replace 落表后调：rawIds = 手机端原始 payload 里出现过的全部 id。
 * 墓碑若不在 rawIds 里 → 手机端已处理过 band_delete（或票已删），销账；
 * 在 rawIds 里 → 手机端还没收到/没处理，保留（继续过滤 + 继续补报）；
 * 超过 14 天的过期墓碑一并清掉。
 */
function pruneTombstones(rawIds) {
  if (pendingDeletes === null || pendingDeletes.length === 0) return
  const now = nowMs()
  const kept = pendingDeletes.filter(function (t) {
    if (!t || !t.id) return false
    if (rawIds.indexOf(t.id) >= 0 && now - (Number(t.at) || 0) <= TOMBSTONE_EXPIRE_MS) return true
    return false
  })
  if (kept.length !== pendingDeletes.length) {
    pendingDeletes = kept
    persistTombstones()
    dbg("tombstone_prune", { left: kept.length })
  }
}

function hhmmss(ms) {
  const d = new Date(ms)
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds())
}

/* ---------------- 诊断上行（band_debug） ----------------
   手环端关键节点回给手机，手机 WearableBandSync 收到后写 WalletLogger。
   BUILD 随每条消息上报，用来确认手环里实际跑的包。
   全部事件都进本地环形缓冲（关于页/导出可读）；只有「异常类」事件才上行，
   成功链路不刷日志 —— 上行抢占同一条 BLE 通道，会拖慢正在进行的封面传输。 */
const BUILD = "rw6fix-20261105f"

const DBG_UPLINK = {
  link_open: 1,
  poster_req_fail: 1,
  poster_write_fail: 1,
  poster_giveup: 1,
  detail_poll_timeout: 1,
  detail_img_err: 1,
  proto_mismatch: 1,
  data_switch_to_string: 1
}

const DBG_MAX = 24
let dbgOwn = []

/**
 * 写一条诊断事件：先进内存环形缓冲，再与 storage 里的旧值合并落盘。
 * 首页/详情页是两个 JS 上下文、共用同一个 key，直接覆盖会丢对方的事件，
 * 所以每次写之前先读旧值合并（同一条只留一份）。
 */
function dbgPush(ev, d) {
  dbgOwn.push(hhmmss(nowMs()) + " " + ev + (d ? " " + JSON.stringify(d) : ""))
  if (dbgOwn.length > DBG_MAX) dbgOwn = dbgOwn.slice(-DBG_MAX)
  storage.get({
    key: DBG_KEY,
    default: "",
    success: function (sd) {
      const lines = readStoredValue(sd).split("\n")
      writeDbg(lines[0] || BUILD, lines.slice(1))
    },
    fail: function () {
      writeDbg(BUILD, [])
    }
  })
}

function writeDbg(build, others) {
  const merged = others.filter(function (l) {
    return l && dbgOwn.indexOf(l) < 0
  }).concat(dbgOwn)
  const tail = merged.slice(-DBG_MAX)
  dbgOwn = tail
  try {
    storage.set({ key: DBG_KEY, value: build + "\n" + tail.join("\n"), fail: function () {} })
  } catch (e) {}
}

export function readDbgFeed(cb) {
  storage.get({
    key: DBG_KEY,
    default: "",
    success: function (d) {
      const lines = readStoredValue(d).split("\n")
      cb({ build: lines[0] || "", feed: lines.slice(1).filter(function (l) { return !!l }) })
    },
    fail: function () {
      cb({ build: BUILD, feed: dbgOwn })
    }
  })
}

export function dbg(ev, d) {
  dbgPush(ev, d)
  if (!DBG_UPLINK[ev]) return
  if (!connect) {
    try {
      connect = interconnect.instance()
    } catch (e) {
      console.log("[dbg] no connect: " + ev)
      return
    }
  }
  const payload = { protocol: PROTOCOL, type: "band_debug", build: BUILD, ver: appVersion(), ev: ev, d: d || null }
  const ok = rawSend(payload, function (code) {
    console.log("[dbg] send fail " + ev + " code=" + code)
    dbgPush("dbg_lost " + ev, { code: code })
  })
  if (!ok) {
    console.log("[dbg] send throw " + ev)
    dbgPush("dbg_lost " + ev, { code: "throw" })
  }
}

function appVersion() {
  try {
    const info = app.getInfo()
    return (info && info.versionName) || ""
  } catch (e) {
    return ""
  }
}

/* ---------------- 发送封装（data 必须是 Object） ----------------
   Vela interconnect.send 的 data 参数类型是 Object。
   曾经整条上行全灭：每条 send 都回 202（参数错误），而对端自诊断 status=0 看似正常，
   极具迷惑性 —— 根因就是这里传了 JSON 字符串。
   现在统一传对象，并保留「对象被拒 → 自动回落字符串」的兜底（老固件兼容）。 */
let useStringData = false

function rawSend(obj, onFail, onOk) {
  if (!connect) return false
  try {
    connect.send({
      data: useStringData ? JSON.stringify(obj) : obj,
      success: function () {
        if (onOk) onOk()
      },
      fail: function (d, code) {
        if (code === 202 && !useStringData) {
          useStringData = true
          dbgPush("data_switch_to_string", null)
          rawSend(obj, onFail, onOk)
          return
        }
        if (onFail) onFail(code, d)
      }
    })
    return true
  } catch (e) {
    return false
  }
}

function ensureConnect() {
  if (connect) return true
  try {
    connect = interconnect.instance()
    return true
  } catch (e) {
    return false
  }
}

/* ---------------- 已使用的票不显示 ----------------
   手机端票夹可以把票标记为「已使用」（payload 的 items[].used）。
   手环只保留未使用的票：已使用的不进列表 —— 卡片/分类/详情页都看不到。

   为什么在"入库"而不是"渲染"处过滤：
   1) 内存：RW6 曾因列表节点太多 OOM 黑屏重启，不进表就不占位存；
   2) 口径一致：ack 条数、容量裁剪（trimToCapacity）、封面 prune 全都建立在
      "items 就是屏幕上这些票"之上，和墓碑过滤走同一条路最不容易出现偏差。

   兼容三种写法：手机端是 JSON，正常只会发布尔 true；但不同版本/其它客户端
   可能发字符串或数字，多判一层不影响正确性。
   开关：HIDE_USED=false 可立刻回到"全部显示"（手机端未接入时保持 true 也无副作用，
   因为旧 payload 没有 used 字段）。 */
export const HIDE_USED = true

function isUsedTicket(raw) {
  if (!raw) return false
  const v = raw.used
  return v === true || v === 1 || v === "true"
}

/* ---------------- 数据模型 ---------------- */

function normalizeType(raw) {
  if (raw.type != null) {
    const t = String(raw.type).trim().toLowerCase()
    if (TYPES.indexOf(t) >= 0) return t
  }
  /* 旧包没有 type：按 kind 回落 */
  const kind = String(raw.kind || "").trim().toLowerCase()
  if (kind === "express" || kind === "locker") return "package"
  if (kind === "drink" || kind === "fastfood" || kind === "meal") return "meal"
  if (kind === "other") return "movie"
  return "meal"
}

function str(v) {
  return v ? String(v).trim() : ""
}

function normalize(raw) {
  if (!raw || typeof raw !== "object") return null
  const code = str(raw.code)
  const brand = str(raw.brand)
  if (!code && !brand) return null
  /* 火车/飞机行程（手机端 travel 对象）：出发/到达/时刻/日期/价格/座位。
     随整表一起持久化，冷启动后行程卡照常显示 */
  const tr = raw.travel && typeof raw.travel === "object" ? raw.travel : null
  return {
    id: str(raw.id) || brand + "-" + code,
    code: code,
    brand: brand,
    name: str(raw.name) || brand,
    goods: str(raw.goods),
    when: str(raw.when),
    info: str(raw.info),
    type: normalizeType(raw),
    kind: str(raw.kind),
    hasQr: raw.hasQr === true,
    qr: str(raw.qr),
    used: isUsedTicket(raw),
    travel: tr
      ? {
          from: str(tr.from),
          to: str(tr.to),
          fromTime: str(tr.fromTime),
          toTime: str(tr.toTime),
          /* 行程时长由 App 计算下发（口径与 App 详情页一致）；旧 APK 无此字段 */
          duration: str(tr.duration),
          date: str(tr.date),
          price: str(tr.price),
          seat: str(tr.seat)
        }
      : null,
    at: Number(raw.at) || nowMs()
  }
}

function list() {
  return items || []
}

/**
 * 导出整表：等本地缓存从盘里读出来（冷启动时 items 还是 null），
 * 再按手环自己的行形状回传。封面文件（posterMap）不参与，那是本机文件。
 */
function exportAll(cb) {
  ensureLoaded(function () {
    const rows = list().map(function (r) {
      return {
        id: r.id,
        brand: r.brand,
        name: r.name,
        goods: r.goods,
        when: r.when,
        info: r.info,
        type: r.type,
        kind: r.kind,
        code: r.code,
        hasQr: r.hasQr,
        qr: r.qr,
        used: r.used,
        travel: r.travel,
        at: r.at
      }
    })
    cb(rows)
  })
}

/* ---------------- 列表持久化与订阅 ---------------- */

function persist() {
  storage.set({ key: KEY, value: JSON.stringify(list()), fail: function () {} })
}

function persistLink() {
  storage.set({
    key: LINK_KEY,
    value: JSON.stringify({ linkOpen: linkOpen, lastAt: lastSyncAt, lastCount: lastSyncCount }),
    fail: function () {}
  })
}

function emit() {
  const snapshot = list()
  for (let i = 0; i < listeners.length; i++) {
    try {
      listeners[i](snapshot)
    } catch (e) {
      console.log("[store] listener error", e)
    }
  }
}

function emitIncoming(count, rows) {
  for (let i = 0; i < incomingHooks.length; i++) {
    try {
      incomingHooks[i](count, rows)
    } catch (e) {
      console.log("[store] hook error", e)
    }
  }
}

export function subscribe(cb) {
  if (typeof cb !== "function") return function () {}
  listeners.push(cb)
  return function () {
    const i = listeners.indexOf(cb)
    if (i >= 0) listeners.splice(i, 1)
  }
}

export function onIncoming(cb) {
  if (typeof cb === "function") incomingHooks.push(cb)
}

export function ensureLoaded(cb) {
  if (items !== null) {
    if (cb) cb(items)
    return
  }
  if (loadingCbs) {
    if (cb) loadingCbs.push(cb)
    return
  }
  loadingCbs = cb ? [cb] : []
  storage.get({
    key: KEY,
    default: "",
    success: function (data) {
      finishLoad(parseJson(readStoredValue(data), []))
    },
    fail: function () {
      finishLoad([])
    }
  })
}

/** 冷启动装载：归一化持久化数据 + 首次安装的示例票 */
function finishLoad(parsed) {
  items = []
  if (Array.isArray(parsed)) {
    for (let i = 0; i < parsed.length; i++) {
      const row = normalize(parsed[i])
      if (row) items.push(row)
    }
  }
  maybeSeed(items, function (seeded) {
    if (seeded) items.push(normalize(makeRandomItem()))
    persist()
    flushLoaded()
  })
}

function flushLoaded() {
  /* 冷启动读盘可能带回旧版存的超量票：装载完成就按当前上限裁一次。
     （configureCapacity 与 ensureLoaded 都是异步的，两边各调一次 trimToCapacity
     才能保证无论谁先完成都裁得到） */
  trimToCapacity()
  const cbs = loadingCbs || []
  loadingCbs = null
  for (let i = 0; i < cbs.length; i++) {
    try {
      cbs[i](list())
    } catch (e) {}
  }
  emit()
}

export function upsert(rows) {
  ensureLoaded()
  let added = 0
  for (let i = 0; i < rows.length; i++) {
    const row = normalize(rows[i])
    if (!row) continue
    /* 已使用的票不显示（手机端单票补推也认这个标记） */
    if (HIDE_USED && row.used) continue
    /* 单票推送路径同样尊重墓碑（startLink 已预载缓存；冷启动窗口未加载完时
       最多放行一条，随后的整表 replace 会再滤掉，自愈） */
    if (isTombstoned(row.id)) continue
    let hit = -1
    for (let j = 0; j < items.length; j++) {
      if (items[j].code === row.code && items[j].brand === row.brand) {
        hit = j
        break
      }
    }
    if (hit >= 0) {
      /* 同 code+brand 再推一次 = 这张票有更新：内容更新 + 排到最前。
         放在原地覆盖会让"最新推送排在最前"这条约定失效（手机端改完票再推，
         用户在手环上看到的还是旧位置）。 */
      items.splice(hit, 1)
      items.unshift(row)
    } else items.unshift(row)
    added++
  }
  if (items.length > maxItems) items = items.slice(0, maxItems)
  persist()
  emit()
  return added
}

export function remove(id) {
  ensureLoaded()
  dropPoster(id)
  const next = []
  for (let i = 0; i < items.length; i++) {
    if (items[i].id !== id) next.push(items[i])
  }
  items = next
  persist()
  emit()
  /* 上报手机端：这张票被用户在手环上删除，手机标记后不再推送它
     （手机端每个票详情页都有「重新载入手环卡片」可清标记）。
     先记墓碑再尝试发送：断连时 band_delete 发不出去，墓碑会
     1) 过滤随后到达的整表推送（防止这张票被原样推回来复活）；
     2) 在链路恢复后自动补报。 */
  addTombstone(id)
  rawSend({ protocol: PROTOCOL, action: "band_delete", id: id })
}

export function clearAll() {
  const ids = Object.keys(posterMap)
  for (let i = 0; i < ids.length; i++) dropPoster(ids[i])
  items = []
  persist()
  emit()
}

function markSynced(count) {
  lastSyncAt = nowMs()
  lastDataAt = lastSyncAt
  lastSyncCount = count
  persistLink()
}

/* ---------------- 封面（分片下发 → 本地文件） ----------------
   手机端把 JPEG 按 1500 字符切成 N 片逐条推送；手环端拼回 → base64 解码 →
   写 internal://files/poster_v5_<id>.jpg → uri 记进 posterMap（跨页经 storage）。
   丢片时每 1.5s 报一次缺失 seq，手机只重发缺的那几片，最多 5 轮。 */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const B64_LOOKUP = (function () {
  const map = {}
  for (let i = 0; i < B64.length; i++) map[B64.charAt(i)] = i
  return map
})()

let posterMap = {}
let posterMapLoaded = false
const posterBuf = {}
const posterReqAt = {}
const posterTimers = {}
const posterHooks = []

function loadPosterMap() {
  if (posterMapLoaded) return
  posterMapLoaded = true
  storage.get({
    key: POSTER_URI_KEY,
    default: "",
    success: function (d) {
      posterMap = parseJson(readStoredValue(d), {}) || {}
    },
    fail: function () {
      posterMap = {}
    }
  })
}

function savePosterMap() {
  storage.set({ key: POSTER_URI_KEY, value: JSON.stringify(posterMap), fail: function () {} })
}

/**
 * 现读 storage 取封面 uri（回调）。
 * 详情页是独立 JS 上下文，内存里的 posterMap 必然为空，只能读盘；
 * 不要改成同步读内存 —— 那样每次进详情都要等轮询，表现为"封面每次都要加载一会"。
 */
export function posterUriFresh(id, cb) {
  storage.get({
    key: POSTER_URI_KEY,
    default: "",
    success: function (d) {
      const m = parseJson(readStoredValue(d), {}) || {}
      cb(m[id] || "")
    },
    fail: function () {
      cb("")
    }
  })
}

export function onPoster(cb) {
  if (typeof cb === "function") posterHooks.push(cb)
}

/* ---------------- 诊断卡用只读接口（关于页反馈截图） ---------------- */

/** 本地已缓存封面的张数 */
export function posterCacheCount() {
  loadPosterMap()
  return Object.keys(posterMap).length
}

/** 欠报手机端的删除墓碑条数 */
export function pendingDeleteCount(cb) {
  loadTombstones(function (list) {
    cb(list.length)
  })
}

/** 可用存储字节（诊断卡显示；失败回 0） */
export function readFreeStorage(cb) {
  try {
    device.getAvailableStorage({
      success: function (d) {
        cb(Number(d && d.availableStorage) || 0)
      },
      fail: function () {
        cb(0)
      }
    })
  } catch (e) {
    cb(0)
  }
}

/** 诊断卡：BUILD 标（确认设备上实际跑的包） */
export function getBuild() {
  return BUILD
}

/** 作废某张票的封面缓存（详情页 image 解码失败时调用）：
    只删 uri 映射、保留文件本体 —— 重新索取后 writeArrayBuffer 原地覆盖。
    没有这个，按超上限尺寸写坏的封面会永远命中缓存，表现为"无封面"修不掉 */
export function invalidatePoster(id) {
  if (!posterMap[id]) return
  delete posterMap[id]
  savePosterMap()
}

export function offPoster(cb) {
  const i = posterHooks.indexOf(cb)
  if (i >= 0) posterHooks.splice(i, 1)
}

/**
 * 请求封面：先写信箱，再尝试直发。
 * 详情页上下文里 send 实测会回 202（同上下文的 band_debug 却能发），
 * 所以信箱是主路径：首页上下文的定时器 drainPosterReq() 会代发。
 * force=true 跳过节流（解码失败自愈场景：fill 刚记过时间戳，不跳就永远重试不了）
 */
export function requestPoster(id, w, h, force) {
  if (!id) return
  const now = nowMs()
  if (!force && posterReqAt[id] && now - posterReqAt[id] < POSTER_MIN_GAP_MS) return
  posterReqAt[id] = now
  prunePosterReqAt(now)
  dbg("poster_req", { id: id, w: w || 0, h: h || 0 })
  try {
    storage.set({
      key: POSTER_REQ_KEY,
      value: JSON.stringify({ id: String(id), w: w || 0, h: h || 0, at: now }),
      fail: function () {}
    })
  } catch (e) {}
  sendPosterReqDirect(id, w, h)
}

/** posterReqAt 只用来做请求节流，超过 1 分钟的记录没有意义，顺手清掉防增长 */
function prunePosterReqAt(now) {
  const ids = Object.keys(posterReqAt)
  for (let i = 0; i < ids.length; i++) {
    if (now - posterReqAt[ids[i]] > 60 * 1000) delete posterReqAt[ids[i]]
  }
}

function sendPosterReqDirect(id, w, h) {
  if (!ensureConnect()) return
  rawSend(
    { protocol: PROTOCOL, type: "poster_request", id: id, w: w || 0, h: h || 0 },
    function (code) {
      dbg("poster_req_fail", { id: id, code: code })
      /* 202 = 参数/通道被拒：触发 diagnosis 观察链路真实状态 */
      if (code === 202 && connect.diagnosis) {
        try {
          connect.diagnosis({
            timeout: 8000,
            success: function (r) { dbg("diag_after_202", { status: r && r.status }) },
            fail: function (dd, c2) { dbg("diag_after_202_fail", { code: c2 }) }
          })
        } catch (e) {}
      }
    },
    function () {
      /* send 被通道受理（不代表手机已收到）：区分「代发成功」和「202 被拒」 */
      dbg("poster_req_sent", { id: id })
    }
  )
}

/** 首页上下文调用：消费信箱里待发的封面请求（详情页写入，这里代发） */
export function drainPosterReq() {
  /* 只允许 startLink 所在上下文（首页）代发：详情页的 send 实机回 202 */
  if (!started || !connect) return
  storage.get({
    key: POSTER_REQ_KEY,
    default: "",
    success: function (d) {
      const req = parseJson(readStoredValue(d), null)
      if (!req || !req.id) return
      const now = nowMs()
      const age = now - (Number(req.at) || 0)
      /* 过期或时间戳异常：直接清信箱 */
      if (age < 0 || age > POSTER_REQ_TTL_MS) {
        storage.set({ key: POSTER_REQ_KEY, value: "", fail: function () {} })
        return
      }
      /* 给详情页的直发留 2 秒窗口，避免同一请求发两遍 */
      if (age < POSTER_REQ_GRACE_MS) return
      dbg("poster_req_drain", { id: req.id, age: Math.round(age / 1000) })
      sendPosterReqDirect(req.id, req.w, req.h)
      storage.set({ key: POSTER_REQ_KEY, value: "", fail: function () {} })
    },
    fail: function () {}
  })
}

function b64ToBytes(s) {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, "")
  const n = clean.length
  const out = new Uint8Array(Math.floor((n * 3) / 4))
  let p = 0
  for (let i = 0; i + 1 < n; i += 4) {
    const a = B64_LOOKUP[clean.charAt(i)] || 0
    const b = B64_LOOKUP[clean.charAt(i + 1)] || 0
    const c = i + 2 < n ? B64_LOOKUP[clean.charAt(i + 2)] : 0
    const d = i + 3 < n ? B64_LOOKUP[clean.charAt(i + 3)] : 0
    out[p++] = (a << 2) | (b >> 4)
    if (i + 2 < n) out[p++] = ((b & 15) << 4) | (c >> 2)
    if (i + 3 < n) out[p++] = ((c & 3) << 6) | d
  }
  return out.subarray(0, p)
}

function schedulePosterRetry(id) {
  if (posterTimers[id]) return
  posterTimers[id] = setTimeout(function () {
    delete posterTimers[id]
    const buf = posterBuf[id]
    if (!buf) return
    const missing = []
    for (let i = 0; i < buf.total; i++) if (buf.parts[i] === undefined) missing.push(i)
    if (missing.length === 0) return
    buf.retry = (buf.retry || 0) + 1
    if (buf.retry > POSTER_MAX_RETRY) {
      console.log("[store] poster give up, missing " + missing.length)
      dbg("poster_giveup", { id: id, missing: missing.length, retry: buf.retry })
      delete posterBuf[id]
      return
    }
    dbg("poster_missing", { id: id, missing: missing.join(","), retry: buf.retry })
    rawSend({ protocol: PROTOCOL, type: "poster_ack", id: id, missing: missing })
    schedulePosterRetry(id)
  }, POSTER_RETRY_MS)
}

function handlePoster(obj) {
  const id = obj.id
  if (!id) return
  if (obj.ok === false) {
    dbg("poster_no", { id: id })
    delete posterBuf[id]
    return
  }
  const total = Number(obj.total)
  const seq = Number(obj.seq)
  /* 分片头字段必须有效：total 缺失时 new Array(undefined) 会抛异常，整条链路静默死掉 */
  if (!(total > 0 && total <= 512) || !(seq >= 0 && seq < total)) {
    dbg("poster_bad_frame", { id: id, seq: obj.seq, total: obj.total })
    return
  }
  let buf = posterBuf[id]
  if (!buf || buf.total !== total) {
    buf = { total: total, parts: new Array(total) }
    posterBuf[id] = buf
    /* 只在开新缓冲区时上报一次：逐片上报会挤占同一条 BLE 通道，
       反而干扰正在进行的封面分片传输 */
    dbg("poster_rx_first", { id: id, seq: seq, total: total, len: obj.len })
  }
  buf.parts[seq] = obj.data || ""
  for (let i = 0; i < buf.total; i++) {
    if (buf.parts[i] === undefined) {
      schedulePosterRetry(id)
      return
    }
  }
  if (posterTimers[id]) {
    clearTimeout(posterTimers[id])
    delete posterTimers[id]
  }
  const joined = buf.parts.join("")
  delete posterBuf[id]
  dbg("poster_full", { id: id, got: joined.length, want: obj.len })
  if (obj.len && joined.length !== obj.len) {
    console.log("[store] poster len mismatch " + joined.length + "/" + obj.len)
    setTimeout(function () {
      requestPoster(id)
    }, 1200)
    return
  }
  const bytes = b64ToBytes(joined)
  /* v6：RW6 排障 —— v5 文件名在旧尺寸（432 宽，超解码上限）下写过坏图，
     <image> 按 URI 缓存，同路径重写不会触发重新解码。
     换文件名 + 换 storage key，把旧缓存整体绕开。 */
  const uri = "internal://files/poster_v6_" + id + ".jpg"
  dbg("poster_write_try", { uri: uri, bytes: bytes.length })
  file.writeArrayBuffer({
    uri: uri,
    buffer: bytes,
    success: function () {
      dbg("poster_write_ok", { uri: uri })
      posterMap[id] = uri
      savePosterMap()
      /* 清掉历史版本的封面文件（v1~v3 曾用过的命名） */
      const old = ["poster_", "poster_v2_", "poster_v3_", "poster_v5_"]
      for (let i = 0; i < old.length; i++) {
        try { file.delete({ uri: "internal://files/" + old[i] + id + ".jpg", fail: function () {} }) } catch (e) {}
      }
      for (let i = 0; i < posterHooks.length; i++) {
        try {
          posterHooks[i](id, uri)
        } catch (e) {}
      }
    },
    fail: function (d, code) {
      console.log("[store] poster write fail " + code)
      dbg("poster_write_fail", { uri: uri, code: code })
    }
  })
}

function dropPoster(id) {
  const uri = posterMap[id]
  if (!uri) return
  try { file.delete({ uri: uri, fail: function () {} }) } catch (e) {}
  delete posterMap[id]
  savePosterMap()
}

/** 手机整表替换后：删掉已不在列表里的封面文件 */
function prunePosters(keepItems) {
  loadPosterMap()
  const keep = {}
  for (let i = 0; i < keepItems.length; i++) keep[String(keepItems[i].id)] = true
  Object.keys(posterMap).forEach(function (id) {
    if (!keep[id]) dropPoster(id)
  })
}

/* ---------------- 高德导航帧 ---------------- */

const MANEUVER_RE = /(转|掉头|调头|直行|靠边|进入|驶离)/

let naviFrame = null
let naviSeq = -1
/* 上一帧的 posted_at：手机端 App 重启后 seq 会从 0 重新开始，
   只比 seq 会把重启后的帧全部丢掉。用"时间戳明显更新"（>1s）来判断是新一轮，
   免得同一次会话里乱序到达的旧帧（时间戳只差几毫秒）被误收。 */
let naviStamp = 0
const PEER_RESTART_MS = 1000
let lastManeuver = null
const naviHooks = []

function persistNavi(frame) {
  storage.set({ key: NAVI_KEY, value: JSON.stringify(frame), fail: function () {} })
}

function handleNaviFrame(obj) {
  if (!obj) return
  const seq = Number(obj.seq)
  const postedAt = Number(obj.posted_at) || 0
  if (!isNaN(seq) && seq >= 0) {
    if (seq <= naviSeq) {
      /* seq 回退但 posted_at 明显更新 = 手机端 App 重启了：重置基线收下 */
      if (!(postedAt - naviStamp > PEER_RESTART_MS)) return
    }
    naviSeq = seq
  }
  if (postedAt > 0) naviStamp = postedAt
  const frame = {
    seq: seq,
    mode: obj.mode === "ride" ? "ride" : "walk",
    active: obj.active === true,
    title: str(obj.title),
    content: str(obj.content),
    distance: str(obj.distance),
    duration: str(obj.duration),
    eta: str(obj.eta),
    source: str(obj.source),
    at: Number(obj.posted_at) || nowMs(),
    receivedAt: nowMs()
  }
  /* 指令粘滞：高德隔几秒会推一条"持续为您导航"覆盖掉转向指令，
     转向信息在 5 分钟内保持，避免手环箭头来回跳 */
  if (frame.active && MANEUVER_RE.test(frame.title)) {
    lastManeuver = { title: frame.title, distance: frame.distance, at: nowMs() }
  } else if (
    frame.active &&
    lastManeuver &&
    nowMs() - lastManeuver.at < MANEUVER_HOLD_MS &&
    !MANEUVER_RE.test(frame.title)
  ) {
    frame.title = lastManeuver.title
    if (!frame.distance) frame.distance = lastManeuver.distance
  }
  naviFrame = frame
  persistNavi(frame)
  for (let i = 0; i < naviHooks.length; i++) {
    try {
      naviHooks[i](frame)
    } catch (e) {
      console.log("[store] navi hook error", e)
    }
  }
}

export function getNaviFrame() {
  return naviFrame
}

export function onNaviFrame(cb) {
  if (typeof cb === "function") naviHooks.push(cb)
}

/** 跨页读最近一帧（导航页是独立上下文） */
export function readStoredNaviFrame(cb) {
  storage.get({
    key: NAVI_KEY,
    default: "",
    success: function (d) {
      cb(parseJson(readStoredValue(d), null))
    },
    fail: function () {
      cb(null)
    }
  })
}

export function requestNavi() {
  rawSend({ protocol: PROTOCOL, action: "navi_request" })
}

/* ---------------- 收发 ---------------- */

function ack(count) {
  rawSend({ protocol: PROTOCOL, type: "ack", ok: true, count: count })
}

function requestSync(force) {
  if (!connect) return
  const now = nowMs()
  if (!force && now - lastRequestAt < REQUEST_MIN_GAP_MS) return
  lastRequestAt = now
  try {
    rawSend({ protocol: PROTOCOL, action: "request" })
    lastRequestResult = "ok"
  } catch (e) {
    lastRequestResult = "fail"
  }
}

function handlePayload(raw) {
  const obj = parseMessage(raw)
  if (!obj) return

  if (obj.type === "amap_island") {
    handleNaviFrame(obj)
    return
  }
  if (obj.type === "poster") {
    handlePoster(obj)
    return
  }
  if (obj.protocol && obj.protocol !== PROTOCOL) {
    lastError = "protocol mismatch: " + obj.protocol
    console.log("[store] " + lastError)
    dbg("proto_mismatch", { proto: obj.protocol })
    return
  }

  ensureLoaded()

  /* ---------------- 导出整表（给 AstroBox 插件读） ----------------
     手机端 / 桌面端发 { action: "export" }，这里把本地缓存的整表原样回传，
     让「插件侧票夹 = 手环内票券」对得上：
       { protocol, action: "export", ok: true, sentAt, items: [...] }
     没有票时也回 ok:true + items: []（空不是错误）。 */
  if (obj.action === ACTION.EXPORT) {
    exportAll(function (rows) {
      rawSend({
        protocol: PROTOCOL,
        action: "export",
        ok: true,
        sentAt: nowMs(),
        reason: obj.reason || "",
        items: rows
      })
    })
    return
  }

  if (obj.action === ACTION.CLEAR) {
    items = []
    persist()
    markSynced(0)
    emit()
    ack(0)
    return
  }

  /* ---------------- 三段式逐条整表同步（RW6 根因修复） ----------------
     整表一条大 payload 会打爆 RW6 的接收窗口（黑屏重启），手机端改为
     replace_begin → replace_item×N → replace_end 逐条小包下发。
     手环端只暂存不提交，end 时原子替换 —— 语义与旧整表 replace 完全一致
     （ack 条数、墓碑对账、封面 prune 都在 end 的提交里做）。
     容错：begin 丢失/中途断连 → 暂存超时作废，下一次同步重来；
     旧版手机端仍发整表 replace 时走下面的兼容分支，两边不锁死。 */
  if (obj.action === ACTION.REPLACE_BEGIN) {
    syncBuf = { items: new Array(Math.max(0, Math.min(512, Number(obj.total) || 0))), revive: Array.isArray(obj.revive) ? obj.revive.map(String) : [], at: nowMs() }
    return
  }
  if (obj.action === ACTION.REPLACE_ITEM) {
    if (!syncBuf) return /* begin 丢了：忽略散帧，等下一轮完整同步 */
    const idx = Number(obj.index)
    if (!(idx >= 0 && idx < syncBuf.items.length)) return
    syncBuf.items[idx] = obj.item || null
    syncBuf.at = nowMs()
    return
  }
  if (obj.action === ACTION.REPLACE_END) {
    if (!syncBuf) return
    const batch = syncBuf
    syncBuf = null
    if (nowMs() - batch.at > SYNC_BATCH_TTL_MS) {
      dbg("sync_batch_expired", null)
      return
    }
    const rawIds = []
    for (let i = 0; i < batch.items.length; i++) {
      const o = batch.items[i]
      if (o && o.id != null) rawIds.push(String(o.id))
    }
    removeTombstones(batch.revive, function () {
      const next = []
      let usedHidden = 0
      for (let i = 0; i < batch.items.length && next.length < maxItems; i++) {
        /* 已使用的票不进表（手机端「已使用」标记，见 HIDE_USED） */
        if (HIDE_USED && isUsedTicket(batch.items[i])) {
          usedHidden++
          continue
        }
        const row = normalize(batch.items[i])
        if (row && !isTombstoned(row.id)) next.push(row)
      }
      if (usedHidden) dbg("used_hidden", { n: usedHidden, path: "frames" })
      items = next
      prunePosters(items)
      persist()
      markSynced(items.length)
      emit()
      emitIncoming(items.length, items)
      ack(items.length)
      pruneTombstones(rawIds)
    })
    return
  }

  if (obj.action === ACTION.REPLACE && Array.isArray(obj.items)) {
    /* 手机端原始 payload 的全部 id（未过滤）：墓碑销账的证据集 */
    const rawIds = []
    for (let i = 0; i < obj.items.length; i++) {
      const o = obj.items[i]
      if (o && o.id != null) rawIds.push(String(o.id))
    }
    /* revive：手机端明确「重新载入」的票，先删墓碑再正常落表。
       回调里做整件事：墓碑没从盘读出来之前不能落表，否则会被误滤。
       落表时直接跳过被墓碑压住的票 —— ack 条数与真实显示条数一致 */
    const reviveIds = Array.isArray(obj.revive) ? obj.revive.map(String) : []
    removeTombstones(reviveIds, function () {
      const next = []
      let usedHidden = 0
      for (let i = 0; i < obj.items.length && next.length < maxItems; i++) {
        /* 已使用的票不进表（手机端「已使用」标记，见 HIDE_USED） */
        if (HIDE_USED && isUsedTicket(obj.items[i])) {
          usedHidden++
          continue
        }
        const row = normalize(obj.items[i])
        if (row && !isTombstoned(row.id)) next.push(row)
      }
      if (usedHidden) dbg("used_hidden", { n: usedHidden, path: "replace" })
      items = next
      prunePosters(items)
      persist()
      markSynced(items.length)
      emit()
      emitIncoming(items.length, items)
      ack(items.length)
      /* 手机端 payload 里已经没有的墓碑 = 已处理 band_delete，销账 */
      pruneTombstones(rawIds)
    })
    return
  }

  const rows = Array.isArray(obj.items) ? obj.items : [obj]
  const n = upsert(rows)
  if (n > 0) {
    markSynced(list().length)
    emitIncoming(n, rows)
    ack(n)
  }
}

/* ---------------- 连接 ---------------- */

export function startLink() {
  if (started) return
  started = true
  loadPosterMap()
  /* 预载墓碑缓存：remove/drain/replace 都在首页上下文同步路径上操作它 */
  loadTombstones(null)
  /* 容量自适应：按手环可用存储算出条数上限并上报手机端（失败保持默认 200） */
  configureCapacity()
  if (!ensureConnect()) {
    lastError = "interconnect unavailable"
    return
  }
  connect.onmessage = function (data) {
    handlePayload(data)
  }
  connect.onopen = function (data) {
    linkOpen = true
    dbg("link_open", { reconnected: !!(data && data.isReconnected) })
    /* 链路通了：把断连期间欠着的删除补报给手机端 */
    drainPendingDeletes()
    /* 容量可能是在 onopen 之后才算出来的（getAvailableStorage 异步）：
       这里再报一次，保证手机端知道本端上限 */
    reportCapacity()
    if (data && data.isReconnected) requestSync(true)
    emit()
  }
  connect.onclose = function () {
    linkOpen = false
    dbg("link_close", null)
    persistLink()
    emit()
  }
  connect.onerror = function () {
    linkOpen = false
    dbg("link_error", null)
  }
  requestSync(true)
  /* 启动上报：手机端日志里能看到 build 标 = 手环实际运行的包；
     posters = 本地已缓存封面的数量 */
  dbg("link_start", { posters: Object.keys(posterMap).length, items: items === null ? -1 : items.length })
  if (!pollTimer) {
    pollTimer = setInterval(function () {
      requestSync(false)
      drainPosterReq()
    }, POLL_INTERVAL_MS)
  }
  /* 封面请求信箱 + 离线删除补报：2 秒一轮（空转成本各只有一次 storage.get） */
  if (!posterDrainTimer) {
    posterDrainTimer = setInterval(function () {
      drainPosterReq()
      drainPendingDeletes()
    }, 2000)
  }
}

export function probeLink() {
  if (!connect || !connect.getReadyState) return
  lastProbeAt = nowMs()
  try {
    connect.getReadyState({
      success: function (data) {
        lastProbeStatus = data ? data.status : null
        if (lastProbeStatus === 1) linkOpen = true
        else if (lastProbeStatus === 2) linkOpen = false
        emit()
      },
      fail: function () {
        lastProbeStatus = -1
      }
    })
  } catch (e) {}
}

export function ensureFresh() {
  requestSync(false)
}

export function getStatus() {
  return {
    linkOpen: linkOpen,
    lastAt: lastSyncAt,
    lastCount: lastSyncCount,
    dataAt: lastDataAt,
    probeStatus: lastProbeStatus,
    probeAt: lastProbeAt,
    requestResult: lastRequestResult,
    error: lastError
  }
}

export function sendBack(payload) {
  if (!connect) return false
  if (typeof payload === "string") {
    const obj = parseJson(payload, null)
    return obj ? rawSend(obj) : false
  }
  return rawSend(payload)
}

export function teardown() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (posterDrainTimer) {
    clearInterval(posterDrainTimer)
    posterDrainTimer = null
  }
  /* 未完成的补传定时器也要清，否则页面销毁后还会发 poster_ack */
  const ids = Object.keys(posterTimers)
  for (let i = 0; i < ids.length; i++) {
    clearTimeout(posterTimers[ids[i]])
    delete posterTimers[ids[i]]
  }
  linkOpen = false
  if (!connect) return
  try {
    connect.onmessage = null
    connect.onopen = null
    connect.onclose = null
    connect.onerror = null
  } catch (e) {
    console.log("[store] teardown", e)
  }
}

export default {
  list: list,
  dbg: dbg,
  readDbgFeed: readDbgFeed,
  ensureLoaded: ensureLoaded,
  subscribe: subscribe,
  onIncoming: onIncoming,
  upsert: upsert,
  remove: remove,
  clearAll: clearAll,
  startLink: startLink,
  probeLink: probeLink,
  ensureFresh: ensureFresh,
  sendBack: sendBack,
  teardown: teardown,
  getStatus: getStatus,
  getMaxItems: getMaxItems,
  getNaviFrame: getNaviFrame,
  onNaviFrame: onNaviFrame,
  requestNavi: requestNavi,
  readStoredNaviFrame: readStoredNaviFrame,
  posterUriFresh: posterUriFresh,
  invalidatePoster: invalidatePoster,
  posterCacheCount: posterCacheCount,
  pendingDeleteCount: pendingDeleteCount,
  readFreeStorage: readFreeStorage,
  getBuild: getBuild,
  requestPoster: requestPoster,
  onPoster: onPoster,
  offPoster: offPoster
}
