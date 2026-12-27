# `examples/cocos-signal/creator/assets/scripts/Start.ts`

> 作用：Cocos Creator 3.8 信号灯示例组件：运行时构建 Canvas UI、本地存档与 SDK 备份/成就接口。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `SAVE_KEY` | L15 |
| `DESIGN_WIDTH` | L16 |
| `DESIGN_HEIGHT` | L17 |
| `hex(value: string)` | L19 |
| `blankLights()` | L28 |
| `toggle(lights: boolean[], index: number)` | L34 |
| `Start` | L42 |

## 契约与约束
- 从 window.location.search 只读 gp_nonce/gp_host；平台连接失败仍保留本地可玩。
- 存档键 cocos-signal-save 与 manifest.backup 来源一致；sys.localStorage 通过 Cocos adapter 备份。
- 设计尺寸 750x1624，按 Canvas 可见尺寸缩放并居中；移动端触控用 UITransform 命中。

模块索引：[examples](../../../../README.md)
