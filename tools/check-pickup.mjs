/**
 * 手环端数据层回归检查 —— 不需要设备、不依赖 aiot-toolkit
 *
 * 覆盖：
 *   1. 首次启动播种一条随机取餐码（列表为空 + 未播种过）
 *   2. 删光之后不会再冒出来（播种标记生效）
 *   3. 已有数据时不播种
 *   4. DEMO_ENABLED=false 时完全不播种
 *   5. interconnect 收码：单条 / items 批量 / 同 code+brand 覆盖置顶 / 超上限裁剪
 *   6. 消息容错：包一层 { data }、非法 JSON、protocol 不匹配、action=clear
 *   7. 品牌归一化：中文名 / 英文 key / 别名 / 未知品牌回落
 *   8. 冷启动回放：storage 里已有的数据能被读出来
 *
 * 用法：node tools/check-pickup.mjs
 * 说明：直接用 src/common 下的真实代码，只把 @system.storage / @system.interconnect
 *      换成内存桩。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/common')
const WORKROOT = path.join(os.tmpdir(), 'piaolingge-band-check')

let failures = 0
function check(label, ok, detail) {
  if (!ok) failures++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  -> ' + detail : ''}`)
}

/** 每次运行前清掉临时目录，保证 globalThis.__store 是干净的 */
const STUB_STORAGE = `
// 惰性取 globalThis：模块会被 Node 缓存，不能在加载时捕获
const S = () => (globalThis.__store = globalThis.__store || {});
export default {
  get(o) {
    const st = S();
    const has = Object.prototype.hasOwnProperty.call(st, o.key);
    const value = has ? st[o.key] : (o.default !== undefined ? o.default : '');
    if (o.success) setTimeout(() => o.success(value), 0);
    if (o.complete) setTimeout(() => o.complete(), 0);
  },
  set(o) {
    const st = S();
    if (o.value === '' || o.value == null) delete st[o.key];
    else st[o.key] = String(o.value);
    if (o.success) setTimeout(() => o.success(), 0);
    if (o.complete) setTimeout(() => o.complete(), 0);
  },
  delete(o) { delete S()[o.key]; if (o.success) setTimeout(() => o.success(), 0); },
  clear(o) { const st = S(); for (const k of Object.keys(st)) delete st[k]; if (o.success) setTimeout(() => o.success(), 0); }
};
`

/** 可控的 interconnect 桩：测试里手动触发 onmessage */
const STUB_INTERCONNECT = `
const C = () => (globalThis.__conn = globalThis.__conn || { sent: [] });
const api = {
  instance() {
    const c = C();
    c.sent = c.sent || [];
    c.send = function (o) { this.sent.push(o.data); if (o.success) setTimeout(() => o.success(), 0); };
    c.getReadyState = function (o) { if (o.success) setTimeout(() => o.success({ status: 1 }), 0); };
    c.diagnosis = function (o) { if (o.success) setTimeout(() => o.success({ status: 0 }), 0); };
    c.fire = function (raw) {
      if (this.onmessage) this.onmessage(typeof raw === 'string' ? raw : { data: JSON.stringify(raw) });
    };
    return c;
  }
};
export default api;
`

/**
 * store.js 还 import 了 @system.file / @system.app / @system.device。
 * 不补这三个桩，Node 会把它当成非法包名直接抛
 * ERR_INVALID_MODULE_SPECIFIER —— 整套数据层回归就跑不起来了。
 */
const STUB_FILE = `
const ok = (o) => { if (o && o.success) setTimeout(() => o.success(), 0); if (o && o.complete) setTimeout(() => o.complete(), 0); };
export default {
  writeArrayBuffer: ok,
  writeText: ok,
  delete: ok,
  readText: (o) => { if (o && o.fail) setTimeout(() => o.fail({}, 0), 0); if (o && o.complete) setTimeout(() => o.complete(), 0); }
};
`

const STUB_APP = `
export default { getInfo: () => ({ versionName: '1.0.1', versionCode: 101 }) };
`

const STUB_DEVICE = `
export default {
  getAvailableStorage: (o) => {
    if (o && o.success) setTimeout(() => o.success({ availableStorage: 32 * 1024 * 1024 }), 0);
    if (o && o.complete) setTimeout(() => o.complete(), 0);
  },
  getInfo: (o) => { if (o && o.success) setTimeout(() => o.success({ screenWidth: 212, screenHeight: 520 }), 0); }
};
`

const tick = (n = 6) => new Promise(r => setTimeout(r, n))
let runId = 0

async function fresh(opts = {}) {
  const { demoEnabled = true, prestore = null } = opts
  if (prestore) globalThis.__store = Object.assign({}, prestore)
  else delete globalThis.__store
  globalThis.__conn = { sent: [] }

  fs.rmSync(WORKROOT, { recursive: true, force: true })
  fs.mkdirSync(WORKROOT, { recursive: true })

  // 每轮用独立子目录：Node 按解析后的 URL 缓存 ESM，换目录即换模块实例，
  // 这样 DEMO_ENABLED 的改写不会跨轮复用
  const dir = path.join(WORKROOT, 'r' + (++runId))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, '__stub-storage.js'), STUB_STORAGE)
  fs.writeFileSync(path.join(dir, '__stub-interconnect.js'), STUB_INTERCONNECT)
  fs.writeFileSync(path.join(dir, '__stub-file.js'), STUB_FILE)
  fs.writeFileSync(path.join(dir, '__stub-app.js'), STUB_APP)
  fs.writeFileSync(path.join(dir, '__stub-device.js'), STUB_DEVICE)

  for (const f of ['brands.js', 'store.js', 'demo.js', 'asset-rev.js']) {
    let code = fs.readFileSync(path.join(SRC, f), 'utf8')
    code = code
      .replace(/from ['"]@system\.storage['"]/g, "from './__stub-storage.js'")
      .replace(/from ['"]@system\.interconnect['"]/g, "from './__stub-interconnect.js'")
      .replace(/from ['"]@system\.file['"]/g, "from './__stub-file.js'")
      .replace(/from ['"]@system\.app['"]/g, "from './__stub-app.js'")
      .replace(/from ['"]@system\.device['"]/g, "from './__stub-device.js'")
      // Vela 允许省略扩展名，Node ESM 不允许
      .replace(/from ['"]\.\/demo['"]/g, "from './demo.js'")
      .replace(/from ['"]\.\/brands['"]/g, "from './brands.js'")
    if (f === 'demo.js' && !demoEnabled) {
      code = code.replace('export const DEMO_ENABLED = true', 'export const DEMO_ENABLED = false')
    }
    fs.writeFileSync(path.join(dir, f), code)
  }

  const load = async f => (await import(pathToFileURL(path.join(dir, f)).href)).default
  const store = await load('store.js')
  const brands = await load('brands.js')
  return { store, brands, conn: globalThis.__conn }
}

function codes(store) {
  return store.list().map(x => x.code)
}

async function main() {
  console.log('\n[1] 首次启动播种随机演示码')
  {
    const { store } = await fresh()
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    check('列表被播种为 1 条', store.list().length === 1, JSON.stringify(codes(store)))
    const it = store.list()[0]
    check('取餐码非空', !!it.code)
    check('品牌可解析到资源 key', /^[A-Za-z\u4e00-\u9fa5]+$/.test(it.brand), it.brand)
    check('演示码带可用二维码（hasQr=true）', it.hasQr === true && !!it.qr, it.qr)
    check('播种标记已写入', globalThis.__store.pickup_demo_seeded === '1')
  }

  console.log('\n[2] 删光后不再冒出来')
  {
    const { store } = await fresh()
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    const seeded = store.list()[0]
    store.remove(seeded.id)
    check('删除后列表为空', store.list().length === 0)
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    check('再次加载不会重新播种', store.list().length === 0, JSON.stringify(codes(store)))
  }

  console.log('\n[3] 已有真实数据时不播种')
  {
    const seeded = JSON.stringify([
      { id: 'real-1', brand: '瑞幸', name: '瑞幸咖啡', code: '88888', qr: '88888', at: 1 }
    ])
    const { store } = await fresh({ prestore: { pickup_list_v1: seeded } })
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    check('列表非空时不播种演示码', store.list().length === 1, JSON.stringify(codes(store)))
    check('保留的是真实数据', store.list()[0].code === '88888')
    check('未写播种标记', globalThis.__store.pickup_demo_seeded === undefined)
  }

  console.log('\n[4] DEMO_ENABLED=false 时不播种')
  {
    const { store } = await fresh({ demoEnabled: false })
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    check('关闭开关后列表为空', store.list().length === 0, JSON.stringify(codes(store)))
    check('未写播种标记', globalThis.__store.pickup_demo_seeded === undefined)
  }

  console.log('\n[5] interconnect 收码')
  {
    const { store, conn } = await fresh()
    store.startLink()
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    const before = store.list().length

    conn.fire({ protocol: 'piaolingge.pickup', brand: '蜜雪冰城', name: '蜜雪冰城', code: 'A077' })
    await tick()
    check('单条推送入库', store.list().some(x => x.code === 'A077'), JSON.stringify(codes(store)))
    check('新码置顶', store.list()[0].code === 'A077')
    check('回执已发送', conn.sent.some(d => d.type === 'ack' && d.count === 1), JSON.stringify(conn.sent))

    conn.fire({
      protocol: 'piaolingge.pickup',
      items: [
        { brand: '肯德基', code: 'K1234' },
        { brand: '顺丰', code: 'SF9988776655' }
      ]
    })
    await tick()
    check('批量推送 2 条', store.list().length === before + 3, JSON.stringify(codes(store)))

    conn.fire({ protocol: 'piaolingge.pickup', brand: '蜜雪冰城', code: 'A077', name: '蜜雪(改)' })
    await tick()
    check('同 code+brand 覆盖不新增', store.list().filter(x => x.code === 'A077').length === 1)
    check('覆盖后排到最前', store.list()[0].code === 'A077')

    /* hasQr：详情页「左滑看码」提示胶囊的显隐依据。
       没有真实二维码时不能回落到 code，否则每张票都会长出一个假二维码。 */
    conn.fire({ protocol: 'piaolingge.pickup', brand: '瑞幸', code: 'N1' })
    await tick()
    const noQr = store.list().find(x => x.code === 'N1')
    check('无 qr 时 hasQr=false', noQr.hasQr === false, String(noQr.hasQr))
    check('无 qr 时 qr 为空（不回落 code）', noQr.qr === '', JSON.stringify(noQr.qr))

    conn.fire({ protocol: 'piaolingge.pickup', brand: '瑞幸', code: 'N2', hasQr: true, qr: 'https://qr.demo/n2' })
    await tick()
    const withQr = store.list().find(x => x.code === 'N2')
    check('有 qr 时 hasQr=true', withQr.hasQr === true, String(withQr.hasQr))
    check('二维码内容原样保留', withQr.qr === 'https://qr.demo/n2', withQr.qr)
  }

  console.log('\n[6] 消息容错')
  {
    const { store, conn } = await fresh()
    store.startLink()
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    const n0 = store.list().length

    conn.fire('not a json {{{')
    await tick()
    check('非法 JSON 被忽略', store.list().length === n0)

    conn.fire({ protocol: 'other.app', brand: '瑞幸', code: '7777' })
    await tick()
    check('protocol 不匹配被拒绝', !store.list().some(x => x.code === '7777'), (store.getStatus() || {}).error)

    conn.fire({ code: '1' })
    conn.fire({ code: '2' })
    await tick()
    conn.fire({ protocol: 'piaolingge.pickup', action: 'clear' })
    await tick()
    check('action=clear 清空列表', store.list().length === 0, JSON.stringify(codes(store)))

    conn.fire(JSON.stringify({ protocol: 'piaolingge.pickup', brand: '瑞幸', code: '5555' }))
    await tick()
    check('字符串 payload 可解析', store.list().some(x => x.code === '5555'))
  }

  console.log('\n[6b] action=replace 整表替换（手机端删除同步）')
  {
    const { store, conn } = await fresh()
    store.startLink()
    await new Promise(r => store.ensureLoaded(r))
    await tick()

    conn.fire({
      protocol: 'piaolingge.pickup', version: 1, action: 'replace',
      items: [
        { id: '101', brand: '瑞幸', name: '瑞幸咖啡', code: 'A1', qr: 'A1' },
        { id: '102', brand: '肯德基', name: '肯德基', code: 'B2', qr: 'B2' }
      ]
    })
    await tick()
    check('replace 写入 2 条', store.list().length === 2, JSON.stringify(codes(store)))

    // 模拟手机上删掉一张后重新整表推送
    conn.fire({
      protocol: 'piaolingge.pickup', version: 1, action: 'replace',
      items: [{ id: '101', brand: '瑞幸', name: '瑞幸咖啡', code: 'A1', qr: 'A1' }]
    })
    await tick()
    check('replace 后旧条目消失', store.list().length === 1 && store.list()[0].code === 'A1', JSON.stringify(codes(store)))
    check('回执 count 为替换后的总数', conn.sent.some(d => d.type === 'ack' && d.count === 1), JSON.stringify(conn.sent.slice(-1)))

    // 空 items 的 replace 等价清空
    conn.fire({ protocol: 'piaolingge.pickup', version: 1, action: 'replace', items: [] })
    await tick()
    check('空 replace 清空列表', store.list().length === 0)
  }

  console.log('\n[6b2] 高德导航帧（amap_island）')
  {
    const { store, conn } = await fresh()
    store.startLink()
    await new Promise(r => store.ensureLoaded(r))
    await tick()

    let got = null
    store.onNaviFrame(f => { got = f })
    const n0 = store.list().length

    conn.fire({ type: 'amap_island', seq: 3, mode: 'walk', active: true, title: '左转', content: '中关村大街', distance: '30米后', duration: '5分钟', eta: '18:42', posted_at: Date.now() })
    await tick()
    check('导航帧入库', !!store.getNaviFrame() && store.getNaviFrame().title === '左转', JSON.stringify(store.getNaviFrame()))
    check('订阅回调收到帧', !!got && got.mode === 'walk')
    check('导航帧不进票列表', store.list().length === n0, n0 + ' -> ' + store.list().length)

    // 乱序：旧 seq 丢弃
    conn.fire({ type: 'amap_island', seq: 2, mode: 'walk', active: true, title: '直行', posted_at: Date.now() })
    await tick()
    check('旧 seq 帧被丢弃', store.getNaviFrame().title === '左转', store.getNaviFrame().title)

    // 新 seq 覆盖
    conn.fire({ type: 'amap_island', seq: 9, mode: 'ride', active: false, title: '', posted_at: Date.now() })
    await tick()
    check('新 seq 覆盖且 active=false 可表达', store.getNaviFrame().active === false && store.getNaviFrame().mode === 'ride')

    // 手机 App 重启：seq 归零但 posted_at 更新 → 必须收下（否则重启后导航帧永远进不来）
    conn.fire({ type: 'amap_island', seq: 1, mode: 'walk', active: true, title: '直行', posted_at: Date.now() + 60000 })
    await tick()
    check('对端重启（seq 回退+时间戳更新）重置基线收下', store.getNaviFrame().title === '直行', store.getNaviFrame().title)

    // 导航页轮询请求：sendBack 通道里有 navi_request
    store.requestNavi()
    await tick()
    check('requestNavi 发出 navi_request', conn.sent.some(d => d.action === 'navi_request'), JSON.stringify(conn.sent.slice(-1)))
  }

  console.log('\n[6c] 冷启动主动拉取（action=request）')
  {
    const { store, conn } = await fresh()
    store.startLink()
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    // 模拟连接建立
    conn.onopen && conn.onopen({ isReconnected: false })
    await tick()
    check('连接建立后发出 request 拉取', conn.sent.some(d => d.action === 'request'), JSON.stringify(conn.sent))

    // 模拟手机端回推整表
    conn.fire({
      protocol: 'piaolingge.pickup', version: 1, action: 'replace',
      items: [{ id: 'p1', brand: '蜜雪冰城', name: '蜜雪冰城', code: 'M1', qr: 'M1' }]
    })
    await tick()
    check('回推数据落库', store.list().some(x => x.code === 'M1'), JSON.stringify(codes(store)))
  }

  console.log('\n[7] 品牌归一化')
  {
    const { brands } = await fresh()
    const cases = [
      ['瑞幸', 'luckin'],
      ['瑞幸咖啡', 'luckin'],
      ['luckin', 'luckin'],
      ['Luckin Coffee', 'luckin'],
      ['蜜雪冰城', 'mixue'],
      ['星巴克', 'starbucks'],
      ['  霸王茶姬  ', 'chagee'],
      ['顺丰速运', 'sf'],
      ['智能柜', 'locker'],
      ['完全没听过的牌子', 'pickup'],
      ['', 'pickup'],
      [null, 'pickup']
    ]
    let bad = []
    for (const [input, want] of cases) {
      const got = brands.resolveKey(input)
      if (got !== want) bad.push(`${JSON.stringify(input)}->${got},want ${want}`)
    }
    check('12 组品牌别名全部正确', bad.length === 0, bad.join(' | '))
    check(
      '未知品牌资源路径回落到 pickup',
      /^\/common\/imgv\d+\/card_pickup\.png$/.test(brands.assetsOf(brands.resolveKey('xxx')).cardSrc),
      brands.assetsOf(brands.resolveKey('xxx')).cardSrc
    )
    check('displayName 无 name 时用 brand', brands.displayName('瑞幸', '') === '瑞幸')
    check('displayName 兜底非空', brands.displayName('', '') === '取餐码')
  }

  console.log('\n[8] 冷启动回放 + 上限裁剪')
  {
    const { store } = await fresh()
    await new Promise(r => store.ensureLoaded(r))
    await tick()
    const seededId = store.list()[0] ? store.list()[0].id : null
    check('播种数据已落盘', !!globalThis.__store.pickup_list_v1)

    /* 上限按 store.getMaxItems() 走：标准版 200，Pro 工程临时锁 20，
       两边共用同一份测试，硬编码 200 在 Pro 上会误报 */
    const cap = store.getMaxItems()
    const manyN = Math.min(25, cap - 1)
    const many = []
    for (let i = 0; i < manyN; i++) many.push({ brand: '瑞幸', code: 'C' + i })
    store.upsert(many)
    await tick()
    check('上限内不裁剪（上限=' + cap + '）', store.list().length === manyN + 1, String(store.list().length))
    check('保留最新的在前', store.list()[0].code === 'C' + (manyN - 1), store.list()[0].code)

    /* 超上限时仍按新到旧裁剪，防止异常数据撑爆内存 */
    const hugeN = cap + 60
    const huge = []
    for (let i = 0; i < hugeN; i++) huge.push({ brand: '瑞幸', code: 'H' + i })
    store.upsert(huge)
    await tick()
    check('超过上限被裁剪到 ' + cap, store.list().length === cap, String(store.list().length))
    check('裁剪后保留最新（H' + (hugeN - 1) + '）', store.list()[0].code === 'H' + (hugeN - 1), store.list()[0].code)
    if (seededId) {
      check('播种的演示码可被删除且不复活', !store.list().some(x => x.id === seededId))
    }
  }

  console.log('\n' + (failures === 0 ? '✅ 全部通过' : `❌ ${failures} 项失败`))
  fs.rmSync(WORKROOT, { recursive: true, force: true })
  process.exit(failures === 0 ? 0 : 1)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
