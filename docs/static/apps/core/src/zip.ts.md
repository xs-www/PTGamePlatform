# `apps/core/src/zip.ts`

> 作用：无第三方依赖的经典 ZIP 严格读写：校验中央目录/本地头/CRC/大小/路径并重建可移植 ZIP。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `MAX_ZIP` | L17 |
| `writeZip(files:{path:string;data:Buffer}[])` | L20 |
| `readZip(buffer: Buffer)` | L35 |

## 契约与约束
- 拒绝 ZIP64、加密、分卷、符号链接、重复/大小写冲突、越界展开与声明大小欺骗。
- writeZip 只从不可变文件字节重建，输出 POSIX 路径；不作为上传 ZIP 的字节副本。

模块索引：[apps/core/src](./README.md)
