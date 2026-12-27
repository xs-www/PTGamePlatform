# `apps/deploy-controller/src/server.ts`

> 作用：M5 控制器 HTTP 入口与游戏访问边缘：受令牌保护的控制面，以及按 game Host 转发 /game-api 的边缘代理。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `GAME_ID_PATTERN` | L17 |
| `MAX_BUILD_BODY_BYTES` | L18 |
| `MAX_JSON_BODY_BYTES` | L19 |
| `digest(value: string)` | L35 |
| `tokenMatches(value: string \| undefined, expected: string)` | L36 |
| `json(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {})` | L38 |
| `headerValue(headers: IncomingHttpHeaders, name: string)` | L45 |
| `readBuffer(req: IncomingMessage, limit: number)` | L50 |
| `readJson(req: IncomingMessage)` | L66 |
| `bearer(req: IncomingMessage)` | L77 |
| `gameIdFromHost(hostHeader: string, suffix: string)` | L82 |
| `hopHeaders(headers: IncomingHttpHeaders, keepUpgrade = false)` | L90 |
| `startServers(deployer: Deployer, config: ServersConfig)` | L103 |
| `listen(server: ReturnType<typeof createServer>, port: number)` | L145 |
| `errorText(error: unknown)` | L166 |
| `statusCode(error: unknown)` | L170 |
| `edgeRequest(deployer: Deployer, config: ServersConfig, req: IncomingMessage)` | L176 |
| `proxyEdge(deployer: Deployer, config: ServersConfig, req: IncomingMessage, res: ServerResponse)` | L192 |
| `proxyUpgrade(deployer: Deployer, config: ServersConfig, req: IncomingMessage, socket: Duplex, head: Buffer)` | L225 |

## 契约与约束
- 控制面与边缘使用不同端口和不同令牌；边缘只接受 Caddy 注入的令牌，未知/非匹配 Host 统一 404/503。
- 边缘转发 /game-api 到活跃容器，重写可信 X-GP-* 头；客户端可带 X-GP-Client-Release 检查版本漂移。
- 控制面的原始 tar 只作为镜像构建上下文，JSON deploy 描述在进入控制器前再次按白名单校验。

模块索引：[apps/deploy-controller/src](./README.md)
