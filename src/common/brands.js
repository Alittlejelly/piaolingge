/**
 * 品牌映射：手机端传来的 brand 字段 → rpk 内置资源 key。
 *
 * 资源由 tools/gen_assets.py 从「小爱-取码上岛-图标」生成，颜色取自图标像素。
 * 新增品牌：放图标到 小爱-取码上岛-图标/<中文名>.png，在 ZH2KEY 加一行，重跑脚本。
 */
import { IMG_BASE } from "./asset-rev.js"

const ZH2KEY = {
  瑞幸: "luckin",
  星巴克: "starbucks",
  蜜雪冰城: "mixue",
  霸王茶姬: "chagee",
  幸运咖: "lucky",
  茶百道: "chabaidao",
  沪上阿姨: "hushang",
  麦当劳: "mcd",
  肯德基: "kfc",
  汉堡王: "bk",
  普通饮品: "drink",
  普通取餐: "pickup",
  普通快递: "express",
  顺丰: "sf",
  圆通: "yto",
  中通: "zto",
  申通: "sto",
  韵达: "yunda",
  极兔: "jt",
  邮政: "ems",
  寄存柜: "locker"
};

/** 手机端可能发来的各种写法（含大小写/空格/英文品牌名） */
const ALIAS = {
  luckin: "luckin",
  luckincoffee: "luckin",
  瑞幸咖啡: "luckin",
  starbucks: "starbucks",
  星巴克咖啡: "starbucks",
  mixue: "mixue",
  蜜雪: "mixue",
  chagee: "chagee",
  霸王茶: "chagee",
  lucky: "lucky",
  幸运咖啡: "lucky",
  chabaidao: "chabaidao",
  hushang: "hushang",
  沪上: "hushang",
  mcd: "mcd",
  mcdonalds: "mcd",
  麦当劳: "mcd",
  kfc: "kfc",
  肯德基: "kfc",
  bk: "bk",
  burgerking: "bk",
  drink: "drink",
  饮品: "drink",
  奶茶: "drink",
  pickup: "pickup",
  取餐: "pickup",
  express: "express",
  快递: "express",
  sf: "sf",
  顺丰速运: "sf",
  yto: "yto",
  圆通速递: "yto",
  zto: "zto",
  中通快递: "zto",
  sto: "sto",
  申通快递: "sto",
  yunda: "yunda",
  韵达快递: "yunda",
  jt: "jt",
  jitu: "jt",
  极兔速递: "jt",
  ems: "ems",
  中国邮政: "ems",
  locker: "locker",
  柜子: "locker",
  智能柜: "locker"
};

const DEFAULT_KEY = "pickup";

/**
 * 归一化 brand 输入，得到资源 key。
 * @param {string} brand 中文名 / 英文 key / 别名
 * @returns {string} 例如 "luckin"
 */
export function resolveKey(brand) {
  if (!brand) return DEFAULT_KEY;
  const raw = String(brand).trim();
  if (ZH2KEY[raw]) return ZH2KEY[raw];
  const lower = raw.toLowerCase().replace(/[\s_-]/g, "");
  if (ALIAS[lower]) return ALIAS[lower];
  if (ALIAS[raw]) return ALIAS[raw];
  return DEFAULT_KEY;
}

/** 展示名：手机端没给 name 时，用中文名兜底 */
export function displayName(brand, name) {
  if (name) return String(name).trim();
  const raw = String(brand || "").trim();
  return raw || "取餐码";
}

/** 卡片/详情页用到的资源路径。
 *  IMG_BASE 带构建号（由 tools/sync_assets.mjs 生成），确保换图后不会命中旧缓存。 */
export function assetsOf(key) {
  return {
    cardSrc: IMG_BASE + "/card_" + key + ".png",
    cardSmSrc: IMG_BASE + "/cardsm_" + key + ".png",
    iconSrc: IMG_BASE + "/icon_" + key + ".png",
    bigSrc: IMG_BASE + "/big_" + key + ".png",
    bgSrc: IMG_BASE + "/bg_" + key + ".png"
  };
}

/** 演唱会票专用卡图（小果冻素材）。
 *  ych = 琥珀金底 + 黄色票根图标（brand_event_ticket 生成）；
 *  tastien = 塔斯特红底 + 红色脸谱标识。
 *  背景渐变都烘焙在图里，手环端只贴图不做渐变。 */
export function musicAssets(tastien) {
  const key = tastien ? "tastien" : "ych";
  return {
    cardSrc: IMG_BASE + "/card_" + key + ".png",
    cardSmSrc: IMG_BASE + "/cardsm_" + key + ".png",
    iconSrc: IMG_BASE + "/icon_" + key + ".png",
    bigSrc: IMG_BASE + "/big_" + key + ".png",
    /* 详情页背景（演唱会封面遮住整页，这张只在封面缺失时兜底可见） */
    bgSrc: IMG_BASE + "/bg_gray.png"
  };
}

/** 演唱会票里是否属于「塔斯特」品牌（手机端 music 票不带 brand，回落看标题） */
export function isTastien(brand, name) {
  const s = (String(brand || "") + " " + String(name || "")).toLowerCase();
  return s.indexOf("塔斯特") >= 0 || s.indexOf("tastien") >= 0;
}

/** 行程时长：出发/到达 "HH:MM" → "1小时30分"；跨零点自动 +24h；解析失败返回 "" */
export function travelDuration(from, to) {
  const m1 = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(from || ""));
  const m2 = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(to || ""));
  if (!m1 || !m2) return "";
  const a = (Number(m1[1]) % 24) * 60 + Number(m1[2]);
  const b = (Number(m2[1]) % 24) * 60 + Number(m2[2]);
  let d = b - a;
  if (d < 0) d += 24 * 60;
  if (d <= 0) return "";
  const h = Math.floor(d / 60);
  const mm = d % 60;
  if (h === 0) return mm + "分";
  return mm === 0 ? h + "小时" : h + "小时" + mm + "分";
}

/** 其他票种（非取餐码）统一灰卡：#2C323F，tools/gen_other.py 生成。
 *  占位图标用 icon_ych（黄色票根，brand_event_ticket 生成），不用灰块 icon_gray */
export function grayAssets() {
  const g = assetsOf("gray");
  g.iconSrc = IMG_BASE + "/icon_ych.png";
  return g;
}

/** 与品牌无关的共用图 */
export function commonAssets() {
  return {
    delChipSrc: IMG_BASE + "/del_chip.png",
    trashSrc: IMG_BASE + "/trash.png",
    /* 关于页（tools/gen_about.py 生成，尺寸与模板 1:1） */
    caretSrc: IMG_BASE + "/caret_left.png",
    /* 应用图标：用户在 assets/img/appicon.png 里的原图，脚本不做任何加工，
       这里只是走带构建号的路径引用它（绕开 <image> 按路径缓存旧图） */
    appIconSrc: IMG_BASE + "/appicon.png",
    /* 关于页人员卡头像：photo1/photo2 圆裁 64x64（tools/gen_about_assets.py） */
    dev1Src: IMG_BASE + "/dev1.png",
    dev2Src: IMG_BASE + "/dev2.png",
    checkSrc: IMG_BASE + "/ab_check.png",
    alertSrc: IMG_BASE + "/ab_alert.png",
    stOnSrc: IMG_BASE + "/st_bg_on.png",
    stOffSrc: IMG_BASE + "/st_bg_off.png"
  };
}

export default { resolveKey, displayName, assetsOf, grayAssets, commonAssets, musicAssets, isTastien };
