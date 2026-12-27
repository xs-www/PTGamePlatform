# `apps/deploy-controller/src/main.ts`

> 作用：部署控制器进程入口：解析令牌/端口/Docker 配置，加载路由状态并启动控制/边缘 HTTP 服务。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `number(name: string, fallback: number)` | L15 |
| `secret(name: string)` | L20 |
| `main()` | L26 |
| `stop()` | L49 |

## 契约与约束
- 两个随机令牌必须分别配置且互不相同（至少 24 字符）；不得把控制令牌注入游戏容器或日志。
- 控制端口只在 Compose 内网使用；边缘端口只供 Caddy 的 /game-api 反向代理访问。

模块索引：[apps/deploy-controller/src](./README.md)
