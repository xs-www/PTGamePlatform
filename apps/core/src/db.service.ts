// @static-doc
// 作用：共享 PrismaClient 的 Nest provider，负责连接实例生命周期。
// @end-static-doc

import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
@Injectable()
export class DbService extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() { await this.$disconnect(); }
}
