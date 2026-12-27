# `packages/contracts/src/index.mjs`

> 作用：发行包纯预检：安全相对路径、ZIP 条目基线、Manifest 语义与资源声明校验。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `DEFAULT_LIMITS` | L11 |
| `safeRelativePath(value)` | L13 |
| `inspectEntries(entries, limits = DEFAULT_LIMITS)` | L23 |
| `checkManifestSemantics(manifest, files, { allowGodot = false } = {})` | L54 |
| `needFile(value, prefix)` | L57 |
| `unique(items, field = 'id')` | L65 |

## 契约与约束
- 路径只接受 NFC、无控制字符的 POSIX 相对路径；重复、大小写/前缀冲突拒绝。
- backup/volume/server 等声明只做语义校验；真正解压与字节计数由 Core ZIP 读取器执行。

模块索引：[packages/contracts/src](./README.md)
