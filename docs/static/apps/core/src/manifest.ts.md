# `apps/core/src/manifest.ts`

> 作用：M4/M5 发行 manifest 的类型切片、能力过滤、房间参数、server 描述与 SDK context 纯函数。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `M4_CAPABILITIES` | L63 |
| `capabilitiesOf(manifest: ReleaseManifest)` | L72 |
| `roomSettings(manifest: ReleaseManifest)` | L76 |
| `sdkContext(manifest: ReleaseManifest)` | L87 |

## 契约与约束
- 只暴露 M4 已实现的 backup/achievements/rooms/realtime 能力；dedicated 专属能力由发布校验拒绝。
- 房间上限/重连/消息限额在创建房间时快照到 Room，不在每次消息时重新读取 manifest。
- sdkContext 仅从发行 manifest 的 assets 声明生成可解析素材表。

模块索引：[apps/core/src](./README.md)
