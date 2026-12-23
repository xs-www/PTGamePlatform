import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { DbService } from './db.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { GameService } from './game.service';
import { GameController } from './game.controller';

@Module({ controllers: [HealthController, AuthController, GameController], providers: [HealthService, DbService, AuthService, GameService] })
export class AppModule {}
