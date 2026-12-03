/**
 * 设备能力探测（首页 / 详情页共用）。
 *
 * designWidth 固定 336 共包：小米手环 Pro（336x480）与 Redmi Watch 6（432x514）
 * 装的是同一个 rpk。宽屏要在运行时把贴边内容往内收、把中部大图缩小，
 * 否则贴边会被圆角屏裁掉、大图会溢出。
 * 为什么不用 CSS 媒体查询：Vela 实测 @import 里的媒体查询不命中（参考工程踩过）。
 *
 * 注意：本文件刻意不 import @system.* —— Vela 构建器只对 .ux 里的 @system 引用
 * 做 manifest feature 校验，写在 .js 里会报 "missing feature"。
 * 所以 device 由调用方（.ux 的 script）传进来。
 */

/** 宽屏阈值（Redmi Watch 6 = 432；手环 Pro = 336，不命中） */
export const WIDE_MIN_W = 400

/**
 * 读屏幕尺寸并回调 { w, h, wide }；失败时回全 0。
 * 一个页面只探测一次，宽屏类名与封面请求尺寸都从这一次结果里取。
 * @param {object} device @system.device 模块实例
 * @param {(info: {w:number,h:number,wide:boolean}) => void} cb
 */
export function probeDevice(device, cb) {
  const done = function (w, h) {
    cb({ w: w, h: h, wide: w >= WIDE_MIN_W })
  }
  try {
    device.getInfo({
      success: function (info) {
        done((info && info.screenWidth) || 0, (info && info.screenHeight) || 0)
      },
      fail: function () {
        done(0, 0)
      }
    })
  } catch (e) {
    console.log("[platform] device.getInfo unavailable", e)
    done(0, 0)
  }
}
