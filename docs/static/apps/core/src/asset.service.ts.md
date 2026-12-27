# `apps/core/src/asset.service.ts`

> 作用：公共素材包发布/下载/预览：校验 manifest、非执行扩展名与位图字节，复用 StorageService。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `validImage(data:Buffer,extension:string)` | L23 |
| `AssetService` | L36 |

## 契约与约束
- 只允许 files/ 下的非执行文件和已校验位图预览；素材版本不可覆盖。
- 预览读取受路径与发布数据约束，响应由 GameController 加 no-sniff/沙箱 CSP。

模块索引：[apps/core/src](./README.md)
