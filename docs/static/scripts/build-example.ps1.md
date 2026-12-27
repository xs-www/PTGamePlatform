# `scripts/build-example.ps1`

> 作用：把单机 HTML5、Cocos、M4 relay 与 M5 dedicated 示例打成 dist/*.zip（含各自声明的 client/server 等顶层目录）。

- 类型：PowerShell 脚本

## 契约与约束
- ZIP 条目一律 POSIX 斜杠路径，避免 Compress-Archive 的 Windows 反斜杠；不打包 creator 源工程。
- 以错误即停方式重建四个固定文件名；server/ 仅存在时打包，Dockerfile 保持不变。

模块索引：[scripts](./README.md)
