// @static-doc
// 作用：构造带业务 error code 的 HttpException，供全局异常过滤器统一序列化。
//
// ## 契约与约束
// - 调用方传入稳定的机器可读 code；requestId 由 ApiExceptionFilter 追加。
// @end-static-doc

import { HttpException } from '@nestjs/common';

export function apiError(status: number, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}
