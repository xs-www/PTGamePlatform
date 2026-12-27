# `apps/core/src/deployment.service.ts`

> 作用：M5 Core 侧部署编排客户端：把发行包的 server/ 上下文打包交给受控控制器、触发构建并等待健康部署结果。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `timeoutMs(value: number, fallback: number)` | L42 |
| `controllerUrl()` | L44 |
| `controllerToken()` | L47 |
| `buildServerContext(manifest: ReleaseManifest, files: ServerBuildFile[])` | L51 |
| `DeploymentService` | L82 |
| `sha256Hex(value: string)` | L164 |

## 契约与约束
- 只向 DEPLOY_CONTROLLER_URL 的内网控制端口发送带令牌请求；构建上下文只包含 manifest 声明的 server context。
- 控制器返回的镜像/健康结果作为 deployment 记录来源；未知网络错误统一转成可显示的部署失败。
- 不把模型/用户提供的任意 Docker 参数拼进命令；实际参数仅由控制器的 validateServerSpec 白名单生成。

模块索引：[apps/core/src](./README.md)
