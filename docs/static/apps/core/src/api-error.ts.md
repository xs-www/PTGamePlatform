# `apps/core/src/api-error.ts`

> 作用：构造带业务 error code 的 HttpException，供全局异常过滤器统一序列化。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `apiError(status: number, code: string, message: string)` | L10 |

## 契约与约束
- 调用方传入稳定的机器可读 code；requestId 由 ApiExceptionFilter 追加。

模块索引：[apps/core/src](./README.md)
