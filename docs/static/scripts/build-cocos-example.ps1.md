# `scripts/build-cocos-example.ps1`

> 作用：同步 SDK/adapter 源码到 Cocos 资产并调用 Cocos Creator 3.8.8 CLI 生成真实 Web Mobile 导出。

- 类型：PowerShell 脚本

## 契约与约束
- 需要 COCOS_CREATOR_EXE 或 -CreatorExe；从 packages/*/src 复制 vendor 副本，避免包内路径依赖。
- CLI 以 build Task Finished 标志判成功，随后复制到 examples/cocos-signal/client 并修正标题/语言。
- 仅清理本次新增的 CocosCreator 进程，不触碰用户已开的编辑器。

模块索引：[scripts](./README.md)
