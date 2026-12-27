// @static-doc
// 作用：健康检查 HTTP 入口：live 仅表示进程存活，ready 通过 HealthService 检查依赖。
// @end-static-doc

import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get('live')
  live() { return { status: 'ok', service: 'core' }; }

  @Get('ready')
  async ready() {
    const result = await this.health.check();
    if (result.status !== 'ok') throw new ServiceUnavailableException(result);
    return result;
  }
}
