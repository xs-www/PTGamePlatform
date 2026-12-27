# `examples/signal-station/client/index.html`

> 作用：M5 dedicated 示例入口页：通过同源 /game-api 读取常驻服务、独立数据库计数与持久卷启动次数。

- 类型：HTML 页面

## 契约与约束
- 只在平台播放壳中经 SDK 握手；所有服务端请求携带客户端 release 头，由平台边缘与常驻服务检查版本一致。

模块索引：[examples](../../README.md)
