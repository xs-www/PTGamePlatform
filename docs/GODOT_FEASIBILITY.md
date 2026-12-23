# Godot Web 游戏接入可行性调研

2026-12-23 | 文档调研，尚未运行 Godot 样例或实测设备。

## 结论

建议预留 `engine: godot` 实验能力，后续接入轻量 2D、使用 GDScript 和单线程 Web 构建的游戏。它不需要新增桌面运行器；主要增量在静态文件 MIME、加载体积、浏览器性能和 SDK bridge。暂不承诺 Godot 兼容全部项目，不要求 Unity。不得仅凭能打开页面便宣布支持。

## 1. 官方资料与影响

| 项 | 调研结果 | 平台措施 |
|---|---|---|
| Web export | 基于 WebAssembly 与 WebGL 2 | 静态托管完整 export（HTML、JS、WASM、PCK 等）；WASM正确 MIME `application/wasm` |
| 单线程 | Godot 4.3 起提供单线程 Web export，官方文档推荐更广泛兼容的路径 | 首次实验只允许单线程；HTTPS、输入和音频测试 |
| 多线程/GDExtension | 跨源隔离要求更复杂；扩展须专门为 Web 编译 | 不纳入首批；单独顶层 origin/COOP/COEP/Permissions-Policy 原型通过后再考虑，不全站设置隔离头破坏现有游戏 |
| 渲染 | Web 运行需适配 WebGL，使用 Compatibility 渲染方案作为目标 | 游戏自行限制资源与特效；移动 Safari、Android Chrome 实测 |
| C# | 所查 Godot 4 Web 导出官方资料列明 C# 项目限制 | 不承诺 .NET 导出；对最终采用版本重新核验，初期只测 GDScript |
| JavaScript 互操作 | 可通过 Web HTML 外壳与 JavaScriptBridge 对接 | 使用自定义 HTML shell/adapter，对应统一 SDK；不修改引擎本身 |
| 持久存档 | 浏览器中游戏数据由自身虚拟文件系统管理 | Godot 游戏导出/导入声明目录的文件，再由 JS SDK 发送原始 blob，验证 user 数据持久化 |

Godot 的编译产物运行于玩家浏览器，与 Mac Studio Docker ARM64 无直接引擎架构耦合；若包含独立游戏后端，后端仍遵守平台 ARM64 与网络规范。Web 客户端不能依赖桌面原生插件、任意本机路径或 UDP 直连，联机按平台 WSS 或另行验证的 Web 协议设计。

## 2. 比较与成本估计

| 工作 | HTML5 | Cocos Web | Godot Web 单线程 |
|---|---|---|---|
| 发行包静态服务 | 基础 | 基础 | 基础 + MIME 检查 |
| SDK 接入 | TS/JS 直接使用 | TS adapter | JavaScriptBridge + HTML shell |
| 手机兼容 | 由游戏决定 | 由游戏决定 | 更需关注内存、音频、WebGL |
| 资源复用 | 可按 URL | 引擎资源映射 | PCK 内资源未必可自动跨包去重 |
| 工程增量 | 基线 | 低 | 低到中，需实测 |

不可把各引擎 PCK 或打包后的二进制内部资源自动拆解去重；只按可见文件字节去重。平台应支持大文件流式下载、合理压缩与版本化缓存。Godot 加载体积与 FPS 取决于项目，不给未经测量的固定数字。

## 3. 建议验证项目

原创最小 2D 测试：按钮、移动物体、音频、触摸/键鼠、存取一份不透明存档、SDK 获取玩家/解锁成就。采用 Godot 当前稳定版的指定精确版本，记录导出选项（Compatibility、single-thread、GDScript），在同样的游戏包路径发行。测试 Windows Chrome/Edge、macOS Safari/Chrome、iOS Safari、Android Chrome，嵌入及沉浸两模式、HTTPS LAN、重启、版本切换、退出账号、存档恢复。记录总下载体积、首屏时间、FPS/内存观察、异常日志，不以模拟设备代替真实移动测试。

准入门槛：两种模式可正常输入和加载；游戏隔离与 SDK 鉴权通过；保存和恢复字节一致或游戏定义的等价结果；不需要放宽平台安全边界；资源限制满足游戏配置且移动端可接受。失败时保持实验开关，不阻碍 HTML5/Cocos MVP。多线程/插件、复杂 3D 与 C# 单独评估。

## 4. 官方参考

- Godot Exporting for the Web（官方文档仓库）：https://github.com/godotengine/godot-docs/blob/master/tutorials/export/exporting_for_web.rst
- 固定 4.3 参考：https://docs.godotengine.org/en/4.3/tutorials/export/exporting_for_web.html
- Stable Web export options：https://docs.godotengine.org/en/stable/classes/class_editorexportplatformweb.html
- JavaScriptBridge（引擎和浏览器 JavaScript 上下文互操作）：https://docs.godotengine.org/en/stable/classes/class_javascriptbridge.html
- Cocos Web：https://docs.cocos.com/creator/3.7/manual/en/editor/publish/publish-web.html
- Web cross-origin messages：https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage

官方文档会演进；实验实施时重新核对具体 Godot 版本、JavaScriptBridge API 和浏览器兼容，不将文档调研视为已完成适配。
