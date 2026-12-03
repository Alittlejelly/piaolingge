/**
 * 资源完整性检查：brands.js 里每个品牌 key 的 5 个资源文件都必须存在，
 * 否则环上会显示占位灰图。同时校验 demo.js 的候选品牌都能解析到真实 key。
 *
 * 用法：node tools/check-assets.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** 资源目录带构建号（imgv<N>），由 brands.assetsOf 推导，不能写死 */
let IMG = ''

let failures = 0
function check(label, ok, detail) {
  if (!ok) failures++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  -> ' + detail : ''}`)
}

async function main() {
  const brands = await import(pathToFileURL(path.join(ROOT, 'src', 'common', 'brands.js')).href)
  IMG = path.join(ROOT, 'src', path.dirname(brands.assetsOf('luckin').iconSrc).replace(/^\//, ''))

  console.log('\n[A] 每个品牌 key 的 5 个资源齐全')
  const keys = new Set()
  // 通过 resolveKey 遍历所有中文名与别名，收集实际会用到的 key
  const probes = [
    '瑞幸', '星巴克', '蜜雪冰城', '霸王茶姬', '幸运咖', '茶百道', '沪上阿姨',
    '麦当劳', '肯德基', '汉堡王', '普通饮品', '普通取餐', '普通快递',
    '顺丰', '圆通', '中通', '申通', '韵达', '极兔', '邮政', '寄存柜',
    'luckin', 'starbucks', 'mixue', 'chagee', 'lucky', 'chabaidao', 'hushang',
    'mcd', 'kfc', 'bk', 'drink', 'pickup', 'express', 'sf', 'yto', 'zto',
    'sto', 'yunda', 'jt', 'ems', 'locker'
  ]
  for (const p of probes) keys.add(brands.resolveKey(p))

  const suffixes = ['card_', 'cardsm_', 'icon_', 'big_', 'bg_']
  const missing = []
  for (const k of keys) {
    for (const s of suffixes) {
      const f = path.join(IMG, s + k + '.png')
      if (!fs.existsSync(f)) missing.push(s + k + '.png')
    }
  }
  check(`${keys.size} 个品牌 × ${suffixes.length} 类资源全部存在`, missing.length === 0, missing.join(', '))

  console.log('\n[B] 共用资源（含关于页）')
  // 尺寸契约一律以 assets/img（可编辑源）为准：aiot 打包时会重编码资源，
  // src/common/imgv<N> 里的宽高可能被压缩工具微调（实测 330 -> 331）。
  const SRC_IMG = path.join(ROOT, 'assets', 'img')
  const pngHead = p => {
    const b = fs.readFileSync(p)
    return b.readUInt32BE(16) + 'x' + b.readUInt32BE(20)
  }
  const sizeInSrc = (name, want) => {
    const abs = path.join(SRC_IMG, name)
    if (!fs.existsSync(abs)) return name + ' 缺失'
    if (!want) return null
    const got = pngHead(abs)
    if (got === want) return null
    /* 允许 ±1px：aiot 打包重编码会把 330 微调成 331，用户从产物导出的
       重绘图带着 331 回来属正常，运行时 1px 缩差不可见 */
    const [gw, gh] = got.split('x').map(Number)
    const [ww, wh] = want.split('x').map(Number)
    if (Math.abs(gw - ww) <= 1 && gh === wh) return null
    return `${name} ${got}≠${want}`
  }
  const common = brands.commonAssets()
  const commonWant = {
    delChipSrc: ['del_chip.png', '80x132'],
    trashSrc: ['trash.png', null],
    caretSrc: ['caret_left.png', '32x32'],
    appIconSrc: ['appicon.png', null],  // 用户自己的图标：只查存在，不校验尺寸
    dev1Src: ['dev1.png', '64x64'],
    dev2Src: ['dev2.png', '64x64'],
    checkSrc: ['ab_check.png', '64x64'],
    alertSrc: ['ab_alert.png', '64x64'],
    stOnSrc: ['st_bg_on.png', '328x138'],
    stOffSrc: ['st_bg_off.png', '328x138']
  }
  const commonBad = []
  for (const [field, src] of Object.entries(common)) {
    if (!fs.existsSync(path.join(ROOT, 'src', src.replace(/^\//, '')))) commonBad.push(field + ' 未打包')
    const want = commonWant[field]
    if (want) { const bad = sizeInSrc(want[0], want[1]); if (bad) commonBad.push(bad) }
  }
  check('共用资源齐全且源图尺寸与模板一致', commonBad.length === 0, commonBad.join(', '))
  check('appicon.png 存在（manifest 固定路径）', fs.existsSync(path.join(ROOT, 'src', 'common', 'appicon.png')))

  console.log('\n[C] 未知品牌回落')
  const fb = brands.resolveKey('某家没见过的店')
  check('回落到 pickup', fb === 'pickup', fb)
  check('回落资源可用', fs.existsSync(path.join(IMG, 'card_pickup.png')))

  console.log('\n[D] 模板里的静态资源路径能在包内找到')
  const uxFiles = ['src/pages/index/index.ux', 'src/pages/detail/index.ux']
  const hardcoded = []
  for (const rel of uxFiles) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/"(\/common\/[^"]+)"/g)) hardcoded.push(m[1])
  }
  const bad = [...new Set(hardcoded)].filter(p => !fs.existsSync(path.join(ROOT, 'src', p.slice(1))))
  check(`模板内 ${new Set(hardcoded).size} 个静态路径全部有效`, bad.length === 0, bad.join(', '))

  console.log('\n[E] 资源路径已带构建号（避免实机图片缓存）')
  const rev = path.basename(path.dirname(brands.assetsOf('luckin').cardSrc))
  check('assetsOf 指向 imgv<N> 目录', /^imgv\d+$/.test(rev), rev)

  console.log('\n[F] 卡片素材尺寸契约（静止 330x132 / 左滑 242x132 / 按钮 80x132）')
  // 读 assets/img：打包时 aiot 会重编码资源，imgv<N> 里可能出现 331 这类微调
  const wantCard = '330x132'
  const wantSm = '242x132'
  const wantChip = '80x132'
  const sizeBad = []
  for (const k of keys) {
    for (const [name, want] of [['card_' + k + '.png', wantCard], ['cardsm_' + k + '.png', wantSm]]) {
      const bad = sizeInSrc(name, want)
      if (bad) sizeBad.push(bad)
    }
  }
  check(`${keys.size} 组卡片源图尺寸符合契约`, sizeBad.length === 0, sizeBad.slice(0, 6).join(', '))
  const chipBad = sizeInSrc('del_chip.png', wantChip)
  check(`删除按钮源图尺寸 = ${wantChip}`, !chipBad, chipBad)

  console.log('\n' + (failures === 0 ? '✅ 全部通过' : `❌ ${failures} 项失败`))
  process.exit(failures === 0 ? 0 : 1)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
