// @static-doc
// 作用：把 Nest/未知异常统一为 { code, message, requestId }，并写入 X-Request-Id。
//
// ## 契约与约束
// - 保留显式 HttpException 的状态码与业务 code；未知异常只返回通用错误，详细栈仅写日志。
// - 不二次提交已发送的响应，避免流式响应后破坏连接。
// @end-static-doc

import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';

const codes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  410: 'GONE',
  413: 'QUOTA_EXCEEDED',
  429: 'RATE_LIMITED',
  503: 'UNAVAILABLE',
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const request = context.getRequest<IncomingMessage>();
    const response = context.getResponse<ServerResponse>();
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = '服务内部错误';
    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = codes[status] ?? 'REQUEST_FAILED';
      const body = exception.getResponse();
      if (typeof body === 'string') message = body;
      else if (body && typeof body === 'object') {
        const value = body as { code?: unknown; message?: unknown };
        if (typeof value.code === 'string') code = value.code;
        if (Array.isArray(value.message)) message = value.message.join('；');
        else if (typeof value.message === 'string') message = value.message;
      }
    } else {
      console.error('Unhandled request error:', exception instanceof Error ? exception.stack : String(exception));
    }
    const header = request.headers['x-request-id'];
    const requestId = (Array.isArray(header) ? header[0] : header)?.slice(0, 128) || randomUUID();
    if (!response.headersSent) {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.setHeader('X-Request-Id', requestId);
      response.setHeader('Cache-Control', 'no-store');
    }
    response.end(JSON.stringify({ code, message, requestId }));
  }
}
