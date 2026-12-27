// @static-doc
// 作用：PostgreSQL 与 Redis 就绪探测，向 ready 路由返回依赖状态。
// @end-static-doc

import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createClient } from 'redis';

function within<T>(promise: Promise<T>, ms = 3000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([promise, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('dependency timeout')), ms);
  })]).finally(() => { if (timer) clearTimeout(timer); });
}

@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly db = new PrismaClient();
  private readonly redis = createClient({
    url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    socket: { connectTimeout: 2000, reconnectStrategy: false },
  });
  private pending?: Promise<{ status: string; dependencies: { postgres: string; redis: string } }>;

  constructor() { this.redis.on('error', () => { /* readiness exposes only dependency status */ }); }

  async check() {
    if (!this.pending) this.pending = this.checkDependencies().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async checkDependencies() {
    const [dbStatus, redisStatus] = await Promise.allSettled([
      within(this.db.systemMetadata.count()),
      within((async () => {
        if (!this.redis.isOpen) await this.redis.connect();
        if (await this.redis.ping() !== 'PONG') throw new Error('unexpected response');
      })()),
    ]);
    const dependencies = {
      postgres: dbStatus.status === 'fulfilled' ? 'ok' : 'unavailable',
      redis: redisStatus.status === 'fulfilled' ? 'ok' : 'unavailable',
    };
    return { status: Object.values(dependencies).every((value) => value === 'ok') ? 'ok' : 'degraded', dependencies };
  }

  async onModuleDestroy() {
    if (this.redis.isOpen) this.redis.destroy();
    await this.db.$disconnect();
  }
}
