# `packages/contracts/src`

> 发行包与共享数据的纯预检契约：路径安全、ZIP 条目清单与 Manifest Schema 校验。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `index.mjs` | 发行包纯预检：安全相对路径、ZIP 条目基线、Manifest 语义与资源声明校验。 | [查看](./index.mjs.md) |
| `validate.mjs` | AJV Manifest Schema 校验与 preflightRelease 组合入口（Schema + 条目 + 文件语义）。 | [查看](./validate.mjs.md) |

## 模块契约

- 路径只接受 NFC、无控制字符的 POSIX 相对路径；大小写/前缀冲突直接拒绝。
- Manifest 语义校验只相信已校验的 schema 结果与真实文件集合。
