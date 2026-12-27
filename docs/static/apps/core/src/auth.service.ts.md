# `apps/core/src/auth.service.ts`

> 作用：本地账号服务：scrypt 密码、HttpOnly 会话 cookie、Origin 校验、登录限流与受保护请求身份解析。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `COOKIE` | L14 |
| `TTL` | L15 |
| `digest(value: string)` | L16 |
| `equals(a: string, b: string)` | L17 |
| `derive(password: string, salt: string)` | L18 |
| `passwordHash(password: string)` | L21 |
| `passwordMatches(password: string, hash: string)` | L25 |
| `assertMutationOrigin(req: IncomingMessage)` | L30 |
| `token(req: IncomingMessage)` | L34 |
| `cleanUser(user: { id: string; username: string; displayName: string; role: string })` | L37 |
| `cookie(res: ServerResponse, value: string, age: number)` | L40 |
| `AuthService` | L46 |

## 契约与约束
- 密码用带随机盐的 scrypt 存储；会话 token 只存摘要，改密会撤销该用户全部旧会话。
- 写操作先校验 Origin 是否属于 PORTAL_ORIGINS；require() 是 M1/M2/M3 的门户鉴权边界。

模块索引：[apps/core/src](./README.md)
