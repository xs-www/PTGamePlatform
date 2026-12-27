# 信号灯谜题 · Cocos

M3 的 Cocos 示例：`engine: cocos`、SDK 1.0.0、单机、浏览器 localStorage 备份源与两个成就。`client/` 是 **Cocos Creator 3.8.8 实际 Web Mobile 导出**，不是手写引擎模拟页；`creator/` 是可重新导出的工程。

## 文件

- `manifest.json`：发行契约；`backup.sources[0].id=progress`、`path=cocos-signal-save`。
- `creator/assets/scripts/Start.ts`：运行时创建 750×1624 设计分辨率的灯阵/成就/平台按钮 UI，使用 SDK + adapter。
- `creator/assets/scripts/vendor/`：从 `packages/sdk/src/index.ts`、`packages/cocos-adapter/src/index.ts` 同步的源副本（由构建脚本自动复制，不单独维护）。
- `client/`：Creator 导出的可发布客户端（门户口令中的 runtime 路径为 `/api/v1/runtime/cocos-signal/1.0.0/client/index.html`）。

## 重新构建

需要本机 Cocos Creator 3.8.8。例如把 Creator 便携包放在 `.data/cocos-creator`（不纳入 Git），或设置环境变量：

```powershell
$env:COCOS_CREATOR_EXE = 'D:\path\to\CocosCreator.exe'
./scripts/build-cocos-example.ps1
./scripts/build-example.ps1   # 同步更新 dist/cocos-signal-1.0.0.zip
```

脚本会同步 vendor 源、调用 Creator CLI 构建 `web-mobile`，以日志成功标志确认结果后复制到 `client/`，并修正标题/语言。Creator 3.8.8 的 CLI 可能在成功构建后返回非零并留下渲染子进程；脚本只清理本次新增的进程。

## 在平台内使用

在门户管理员「发行管理」上传 `dist/cocos-signal-1.0.0.zip`，打开作品并「开始游戏」。播放壳会完成 `gp_nonce`/`gp_host` 握手；成功后可点击灯阵（真实指针/触控经 Cocos `UITransform` 命中），使用「保存到平台」「恢复最新备份」，解锁两个成就。未从平台启动时（直接把 `client/index.html` 当静态页打开）仍可本地游玩，但平台按钮隐藏并显示本地预览提示。
