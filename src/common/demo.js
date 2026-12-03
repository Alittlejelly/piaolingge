/**
 * 演示数据：手机端源码还没到位时，首次启动内置一条随机取餐码，方便环上看效果。
 *
 * 规则：
 *   - 仅当本地列表为空 且 从未播种过 才写入（播种标记 pickup_demo_seeded）
 *   - 所以「删掉演示码」之后不会又冒出来
 *   - 手机端正式接入后，把 DEMO_ENABLED 改成 false 即可彻底关闭
 *
 * 取餐码格式按业态区分，贴近真实小票：
 *   咖啡/茶饮 4~5 位数字；快餐 5~6 位；快递 12 位数字；寄存柜 6 位
 */
import storage from "@system.storage"

/** 演示数据开关：手机端接好后改 false */
export const DEMO_ENABLED = true

/** 播种标记（与数据列表分开存，避免改数据格式） */
export const SEEDED_KEY = "pickup_demo_seeded"

/** 候选品牌：brand 用中文名，与 brands.js 的 ZH2KEY 对应；goods = 演示餐品名（首页第三行） */
const CANDIDATES = [
  { brand: "瑞幸", name: "瑞幸咖啡", kind: "drink", goods: "生椰拿铁（首创）" },
  { brand: "星巴克", name: "星巴克咖啡", kind: "drink", goods: "燕麦拿铁" },
  { brand: "蜜雪冰城", name: "蜜雪冰城", kind: "drink", goods: "冰鲜柠檬水" },
  { brand: "霸王茶姬", name: "霸王茶姬", kind: "drink", goods: "伯牙绝弦" },
  { brand: "幸运咖", name: "幸运咖", kind: "drink", goods: "经典拿铁" },
  { brand: "茶百道", name: "茶百道", kind: "drink", goods: "杨枝甘露" },
  { brand: "沪上阿姨", name: "沪上阿姨", kind: "drink", goods: "血糯米奶茶" },
  { brand: "麦当劳", name: "麦当劳", kind: "fastfood", goods: "巨无霸套餐" },
  { brand: "肯德基", name: "肯德基", kind: "fastfood", goods: "疯狂星期四桶" },
  { brand: "汉堡王", name: "汉堡王", kind: "fastfood", goods: "皇堡套餐" },
  { brand: "顺丰", name: "顺丰速运", kind: "express", goods: "快递取件码" },
  { brand: "中通", name: "中通快递", kind: "express", goods: "快递取件码" },
  { brand: "寄存柜", name: "智能寄存柜", kind: "locker", goods: "储物柜取件" },
  { brand: "普通取餐", name: "取餐码", kind: "drink", goods: "" }
]

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)]
}

function digits(n) {
  let s = ""
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10)
  return s
}

function randomCode(kind) {
  if (kind === "express") return digits(12)
  if (kind === "fastfood") return digits(5 + Math.floor(Math.random() * 2))
  if (kind === "locker") return digits(6)
  // 咖啡/茶饮：4~5 位，避免出现 0 开头的观感
  return String(1 + Math.floor(Math.random() * 9)) + digits(3 + Math.floor(Math.random() * 2))
}

/** 生成一条随机演示码 */
export function makeRandomItem() {
  const c = pick(CANDIDATES)
  const code = randomCode(c.kind)
  return {
    brand: c.brand,
    name: c.name,
    goods: c.goods || "",
    code: code,
    /* 演示数据给一个可扫的二维码内容，方便环上验证"左滑看码" */
    hasQr: true,
    qr: code
  }
}

function readStoredValue(data) {
  if (data == null) return ""
  if (typeof data === "string") return data
  if (typeof data === "object" && typeof data.value === "string") return data.value
  if (typeof data === "object" && typeof data.data === "string") return data.data
  return ""
}

/**
 * 需要播种时回调 cb(true)（调用方随后写入演示数据），否则 cb(false)。
 * 判断条件：列表为空 + 没播种过。
 */
export function maybeSeed(items, cb) {
  if (!DEMO_ENABLED) {
    cb(false)
    return
  }
  if (items && items.length > 0) {
    cb(false)
    return
  }
  storage.get({
    key: SEEDED_KEY,
    default: "",
    success: function (data) {
      if (readStoredValue(data) === "1") {
        cb(false)
        return
      }
      storage.set({
        key: SEEDED_KEY,
        value: "1",
        complete: function () {
          cb(true)
        }
      })
    },
    fail: function () {
      // 读不到标记就不播种，避免每次冷启动都塞一条
      cb(false)
    }
  })
}

export default { DEMO_ENABLED, maybeSeed, makeRandomItem, SEEDED_KEY }
