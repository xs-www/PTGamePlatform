# `apps/deploy-controller/src/spec.ts`

> 作用：部署控制器对 dedicated 运行时描述的独立白名单校验：端口、健康路径、卷、数据库与资源。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `onlyKeys(value: Record<string, unknown>, allowed: string[], label: string)` | L24 |
| `validateServerSpec(value: unknown)` | L28 |

## 契约与约束
- 控制器不信任调用方已做 schema 校验，只接受固定字段并返回规范化副本；未知/Docker 参数直接拒绝。
- 卷只能是 /app 下的具名数据路径，不接受宿主 bind、Compose、特权、设备或端口映射。

模块索引：[apps/deploy-controller/src](./README.md)
