// @static-doc
// 作用：部署控制器进程入口：解析令牌/端口/Docker 配置，加载路由状态并启动控制/边缘 HTTP 服务。
//
// ## 契约与约束
// - 两个随机令牌必须分别配置且互不相同（至少 24 字符）；不得把控制令牌注入游戏容器或日志。
// - 控制端口只在 Compose 内网使用；边缘端口只供 Caddy 的 /game-api 反向代理访问。
// @end-static-doc

import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { Deployer } from './controller';
import { startServers } from './server';

const env = process.env;
const number = (name: string, fallback: number) => {
  const parsed = Number(env[name]);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return fallback;
  return parsed;
};
const secret = (name: string) => {
  const value = env[name] ?? '';
  if (value.length < 24) throw new Error(`${name} must contain at least 24 characters`);
  return value;
};

async function main() {
  const controlToken = secret('DEPLOY_CONTROLLER_TOKEN');
  const edgeToken = secret('DEPLOY_EDGE_TOKEN');
  if (controlToken === edgeToken) throw new Error('DEPLOY_CONTROLLER_TOKEN and DEPLOY_EDGE_TOKEN must differ');
  const timeoutSeconds = Number(env.DEPLOY_HEALTH_TIMEOUT_SECONDS ?? 30);
  const deployer = new Deployer({
    stateDir: resolve(env.CONTROLLER_STATE_DIR ?? '/data'),
    selfContainer: env.SELF_CONTAINER || hostname(),
    domainSuffix: (env.GAME_DOMAIN_SUFFIX ?? 'localhost').replace(/^\.+/, '').toLowerCase(),
    healthTimeoutMs: Math.max(5, Number.isFinite(timeoutSeconds) ? timeoutSeconds : 30) * 1000,
    databaseImage: env.DATABASE_IMAGE ?? 'postgres:17-alpine',
  });
  await deployer.initialize();
  const controlPort = number('DEPLOY_CONTROL_PORT', 3101);
  const edgePort = number('DEPLOY_EDGE_PORT', 3100);
  const servers = await startServers(deployer, {
    controlPort,
    edgePort,
    controlToken,
    edgeToken,
    gameDomainSuffix: deployer.config.domainSuffix,
  });
  console.log(`deploy-controller ready: control :${controlPort}, edge :${edgePort}, routes=${Object.keys(deployer.routesSnapshot()).length}`);
  const stop = async () => {
    await servers.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

main().catch(error => {
  console.error('deploy-controller failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
