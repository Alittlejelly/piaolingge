# 商用授权说明（务必随 RPK 一起保留）

本文件夹素材来自 **Google Material Symbols** 图标库。

- 版权方：Google LLC
- 许可证：**Apache License, Version 2.0**
- 官方地址：https://fonts.google.com/icons （许可条款见 https://www.apache.org/licenses/LICENSE-2.0）
- 获取方式：Google Fonts 静态 SVG 接口（gstatic.com），2026-10-31 下载
- 本地修改：按 Apache-2.0 允许的修改范围内，仅做了两处：
  1. 画布尺寸属性 48 → 512（viewBox 未动，几何零改动）
  2. 填充色统一为 `#ffffff`（Material Symbols 官方文档明确支持任意着色）

## Apache-2.0 商用要求清单

- [x] 允许商用、修改、再分发（RPK 售卖属于此范围）
- [ ] **你需要做**：在 RPK 的"关于/设置"页或商店描述中保留如下声明：

```
This product includes icons from Material Symbols
by Google (https://fonts.google.com/icons),
licensed under the Apache License 2.0.
```

- [ ] **你需要做**：如 RPK 内附带 LICENSE 文件空间，建议把 Apache-2.0 全文放入
  （下载地址：https://www.apache.org/licenses/LICENSE-2.0.txt）

## 图标清单（33 个）

| 分组 | 文件 |
|---|---|
| 通用转向 | action0_直行 ~ action6_向右后方、左/右分岔、合流、导航箭头、起点、终点、途经点、路线 |
| 步行 | 步行、人行横道、台阶、楼梯、扶梯、电梯、地铁通道、索道、吊椅索道、轮渡、门、公园、斜坡地形 |
| 骑行 | 骑行、action7_左掉头、action8_右掉头、环岛左转、环岛右转 |

## 语义映射（对照高德动作码使用，动作码本身为功能性描述，可自由使用）

| 动作码 | 含义 | 本库文件 |
|---|---|---|
| 0 | 直行 | action0_直行 |
| 1 | 左转 | action1_左转 |
| 2 | 右转 | action2_右转 |
| 3 | 向左前方 | action3_向左前方 |
| 4 | 向右前方 | action4_向右前方 |
| 5 | 向左后方 | action5_向左后方 |
| 6 | 向右后方 | action6_向右后方 |
| 7 | 左掉头 | action7_左掉头 |
| 8 | 右掉头 | action8_右掉头 |

## 文件结构

```
svg/            33 个矢量母版（512 默认尺寸，viewBox 80 或 960，可任意缩放）
png512_透明底/  33 个 512×512 RGBA PNG（白色，resvg 渲染导出）
预览.png        全部图标真实渲染总览
```

## 再次提醒

- 本文件夹素材与高德无关，可放心商用。
- 但你的 RPK **界面整体**不要模仿高德导航的配色/布局/"高德"字样，
  那属于不正当竞争范畴，与图标版权无关，同样会被投诉。
