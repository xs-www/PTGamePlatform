// @static-doc
// 作用：NestJS 组合根：集中注册 M1–M5 控制器与共享服务。
//
// ## 契约与约束
// - 所有控制器共享同一个 DbService；StorageService 是单进程串行化存储访问的唯一入口。
// - M3 的 ActivityService/BackupService 作为单例注入，不跨进程共享内存队列。
// - M4 的 RealtimeService 在 Core HTTP 服务器上挂载 /api/v1/ws；房间控制面与 WebSocket 共用单例。
// - M5 的 DeploymentService 通过内网令牌调用 deploy-controller，只有发布编排时会等待受控容器结果。
// @end-static-doc

import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { DbService } from './db.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { GameService } from './game.service';
import { GameController } from './game.controller';
import { StorageService } from './storage.service';
import { AssetService } from './asset.service';
import { ActivityService } from './activity.service';
import { BackupService } from './backup.service';
import { SdkController } from './sdk.controller';
import { BackupController } from './backup.controller';
import { RoomController } from './room.controller';
import { RoomsService } from './rooms.service';
import { RealtimeService } from './realtime.service';
import { DeploymentService } from './deployment.service';

@Module({ controllers: [HealthController, AuthController, GameController, SdkController, BackupController, RoomController], providers: [HealthService, DbService, AuthService, GameService, StorageService, AssetService, ActivityService, BackupService, RoomsService, RealtimeService, DeploymentService] })
export class AppModule {}
