# `apps/core/src/api-exception.filter.ts`

> 作用：把 Nest/未知异常统一为 { code, message, requestId }，并写入 X-Request-Id。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `ApiExceptionFilter` | L26 |

## 契约与约束
- 保留显式 HttpException 的状态码与业务 code；未知异常只返回通用错误，详细栈仅写日志。
- 不二次提交已发送的响应，避免流式响应后破坏连接。

模块索引：[apps/core/src](./README.md)
