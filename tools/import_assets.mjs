/**
 * 反向同步：把当前 src/common/imgv<N>/（构建产物目录）里被直接改过的图
 * 导回 assets/img/，让 assets/img 重新成为唯一素材源。
 *
 * 背景：素材的正确修改位置是 assets/img（npm run assets 从这里灌进新的
 * imgv<N>）。但有时会在 imgv 目录里直接换图救急 —— 换图后如果不导回，
 * 下次跑 npm run assets 会用 assets/img 的旧图把新图盖掉（丢图事故）。
 *
 * 用法：node tools/import_assets.mjs      （npm run assets:import）
 * 行为：只覆盖同名文件、只新增不删除；assets/img 独有的文件保持不动。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DST = path.join(ROOT, 'assets', 'img')

function currentImgvDir() {
  const common = path.join(ROOT, 'src', 'common')
  const dirs = fs.readdirSync(common).filter(d => /^imgv\d+$/.test(d))
  if (!dirs.length) {
    console.error('src/common 下没有 imgv<N> 目录，无需导入')
    process.exit(1)
  }
  dirs.sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
  return path.join(common, dirs[dirs.length - 1])
}

function main() {
  const src = currentImgvDir()
  console.log(`导入源: ${path.relative(ROOT, src)}  ->  assets/img/`)
  if (!fs.existsSync(DST)) fs.mkdirSync(DST, { recursive: true })

  let replaced = 0, added = 0, same = 0
  for (const f of fs.readdirSync(src)) {
    if (!f.toLowerCase().endsWith('.png')) continue
    const from = path.join(src, f)
    const to = path.join(DST, f)
    if (!fs.existsSync(to)) {
      fs.copyFileSync(from, to)
      added++
      console.log(`  + 新增 ${f}`)
      continue
    }
    if (fs.readFileSync(from).equals(fs.readFileSync(to))) { same++; continue }
    fs.copyFileSync(from, to)
    replaced++
    console.log(`  ~ 覆盖 ${f}`)
  }
  console.log(`完成：覆盖 ${replaced}，新增 ${added}，相同 ${same}`)
  console.log('下一步：npm run assets（生成新 imgv 目录）→ 打包')
}

main()
