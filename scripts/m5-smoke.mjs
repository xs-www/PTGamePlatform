// @static-doc
// 作用：M5 隔离 PostgreSQL 集成冒烟：受控构建/部署 dedicated 服务、独立 DB/卷、容器安全、维护期、健康失败回退、升级持久性。
//
// ## 契约与约束
// - 本机 Core 使用随机隔离 schema，但共用运行中的 deploy-controller 与 Docker daemon；测试游戏 ID 随机，结束后清理其容器/网络/卷/镜像。
// - 通过 Caddy 的 /game-api 验证独立服务协议与旧客户端拒绝；直接 inspect Docker 验证非特权、只读根文件系统、无发布端口和受限卷。
// - 只清理标记 gameplatform.game=<randomId> 与 gp-game-<randomId> 的资源，不动其他游戏/数据卷。
// @end-static-doc

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const requireFromCore = createRequire(resolve('apps/core/package.json'));
const { readZip, writeZip } = requireFromCore(resolve('apps/core/dist/zip.js'));
process.loadEnvFile('.env');

const schema = 'gp_m5_verify_' + randomBytes(6).toString('hex');
const databaseUrl = new URL(process.env.DATABASE_URL);
databaseUrl.searchParams.set('schema', schema);
const dbEnv = { ...process.env, DATABASE_URL: databaseUrl.toString() };
const port = 28607;
const portal = `http://127.0.0.1:${port}`;
const controller = 'http://127.0.0.1:3101';
const controllerToken = process.env.DEPLOY_CONTROLLER_TOKEN ?? '';
const suffix = (process.env.GAME_DOMAIN_SUFFIX ?? 'localhost').replace(/^\.+/, '').toLowerCase();
const gameId = 'm5-' + randomBytes(3).toString('hex');
const mainOrigin = `http://${gameId}.${suffix}:28600`;
const localOrigin = `http://${gameId}.${suffix}:${port}`;
const adminKey = randomBytes(32).toString('hex');
const root = resolve('.data', schema);
const hot = resolve(root, 'hot');
const prisma = ['apps/core/node_modules/prisma/build/index.js'];
const migration = spawnSync(process.execPath, [...prisma, 'migrate', 'deploy', '--schema', 'apps/core/prisma/schema.prisma'], {
  env: dbEnv, stdio: 'inherit', windowsHide: true,
});
if (migration.status !== 0) throw new Error('Unable to prepare isolated M5 schema');

let core;
let output = '';

function http(base, path, { method = 'GET', headers = {}, body, cookie, timeoutMs = 20000 } = {}) {
  return new Promise((ok, fail) => {
    const target = new URL(base + path);
    const requestHeaders = {
      Host: target.host,
      Origin: target.origin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined && typeof body === 'object' && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    };
    const payload = body === undefined
      ? undefined
      : Buffer.isBuffer(body) || typeof body === 'string' ? body : Buffer.from(JSON.stringify(body));
    if (payload !== undefined) requestHeaders['Content-Length'] = String(Buffer.byteLength(payload));
    const req = request({ hostname: '127.0.0.1', port: target.port, path: target.pathname + target.search, method, headers: requestHeaders, timeout: timeoutMs }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(payload);
  });
}

const value = response => JSON.parse(response.body.toString());
const cookie = response => response.headers['set-cookie'][0].split(';')[0];
const expect = (response, status) => {
  assert.equal(response.status, status, response.body.toString().slice(0, 800));
  return response;
};

async function until(fn, timeout = 30000, label = 'state') {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function docker(...args) {
  return spawnSync('docker', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 20 * 1024 * 1024 });
}

function managed(filter, all = false) {
  const args = all ? ['ps', '-aq'] : ['ps', '-q'];
  args.push('--filter', `label=gameplatform.game=${gameId}`, '--filter', `label=gameplatform.role=${filter}`);
  const result = docker(...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split(/\s+/).filter(Boolean);
}

function inspectContainer(id) {
  const result = docker('inspect', id);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout)[0];
}

async function stop() {
  if (core && core.exitCode === null && core.signalCode === null) {
    const done = new Promise(ok => core.once('exit', ok));
    core.kill();
    await done;
  }
}

async function start() {
  core = spawn(process.execPath, ['apps/core/dist/main.js'], {
    env: {
      ...dbEnv,
      CORE_PORT: String(port),
      GAME_PORT: String(port),
      GAME_DOMAIN_SUFFIX: suffix,
      GAME_SCHEME: 'http',
      PORTAL_ORIGINS: portal,
      ADMIN_SETUP_TOKEN: adminKey,
      REGISTRATION_CODE: '',
      GAME_DATA_ROOT: hot,
      STORAGE_POLL_MS: '1000',
      HOT_RESERVE_BYTES: '0',
      PLAY_HEARTBEAT_SECONDS: '30',
      SDK_SESSION_TTL_SECONDS: '900',
      LAUNCH_TICKET_TTL_SECONDS: '60',
      DEPLOY_CONTROLLER_URL: controller,
      DEPLOY_CONTROLLER_TOKEN: controllerToken,
      DEPLOY_BUILD_TIMEOUT_SECONDS: '900',
      DEPLOY_TIMEOUT_SECONDS: '300',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  core.stdout.on('data', chunk => { output += chunk; });
  core.stderr.on('data', chunk => { output += chunk; });
  await until(async () => {
    if (core.exitCode !== null) throw new Error('Core exited');
    try { return (await http(portal, '/api/v1/health/live')).status === 200; } catch { return false; }
  }, 30000, 'core live');
}

async function register(username, admin = false) {
  const response = expect(await http(portal, '/api/v1/auth/register', {
    method: 'POST',
    body: { username, password: 'M5_password_123', ...(admin ? { adminToken: adminKey } : {}) },
  }), 201);
  return { id: value(response).user.id, cookie: cookie(response) };
}

async function stationZip(version, mutate = manifest => manifest) {
  const entries = readZip(await readFile('dist/signal-station-1.0.0.zip'));
  const files = entries.filter(entry => entry.type === 'file').map(entry => ({ path: entry.path, data: entry.data }));
  const manifestFile = files.find(entry => entry.path === 'manifest.json');
  const manifest = mutate(JSON.parse(manifestFile.data.toString()));
  manifest.id = gameId;
  manifest.version = version;
  manifest.title = 'M5 信号站测试';
  manifestFile.data = Buffer.from(JSON.stringify(manifest));
  return writeZip(files);
}

function publishRaw(cookieValue, zip) {
  return http(portal, '/api/v1/admin/releases', {
    method: 'POST', cookie: cookieValue, headers: { 'Content-Type': 'application/zip' }, body: zip, timeoutMs: 900000,
  });
}

async function playerLaunch(cookieValue, version) {
  const launched = expect(await http(portal, `/api/v1/games/${gameId}/versions/${version}/launch`, {
    method: 'POST', cookie: cookieValue, body: {},
  }), 201);
  const session = value(launched).session;
  const exchanged = value(expect(await http(localOrigin, '/api/v1/launch/exchange', {
    method: 'POST', body: { ticket: session.ticket, sessionId: session.id },
  }), 200));
  return { session, exchanged };
}

function serviceFetch(path, options = {}) {
  return http(mainOrigin, '/game-api' + path, options);
}

async function cleanup() {
  for (const id of [gameId]) {
    const ids = docker('ps', '-aq', '--filter', `label=gameplatform.game=${id}`).stdout.split(/\s+/).filter(Boolean);
    if (ids.length) docker('rm', '-f', ...ids);
    const network = `gpnet-${id}`;
    docker('network', 'disconnect', network, 'gameplatform-deploy-controller');
    const networks = docker('network', 'ls', '-q', '--filter', `label=gameplatform.game=${id}`).stdout.split(/\s+/).filter(Boolean);
    if (networks.length) docker('network', 'rm', ...networks);
    const volumes = docker('volume', 'ls', '-q', '--filter', `label=gameplatform.game=${id}`).stdout.split(/\s+/).filter(Boolean);
    if (volumes.length) docker('volume', 'rm', ...volumes);
    const images = docker('images', '--format', '{{.Repository}}:{{.Tag}}').stdout.split(/\r?\n/).filter(name => name.startsWith(`gp-game-${id}:`));
    if (images.length) docker('image', 'rm', '-f', ...images);
  }
}

try {
  await mkdir(hot, { recursive: true });
  const controllerReady = await http(controller, '/health/ready').catch(error => ({ status: 0, body: Buffer.from(String(error)) }));
  assert.equal(controllerReady.status, 200, 'deploy-controller must be running on loopback 3101: ' + controllerReady.body.toString().slice(0, 400));
  await start();
  const admin = await register('m5admin', true);
  const player = await register('m5player');

  const v1zip = await stationZip('1.0.0');
  const v1 = value(expect(await publishRaw(admin.cookie, v1zip), 201));
  assert.equal(v1.id, gameId);
  const catalog = value(expect(await http(portal, '/api/v1/games', { cookie: player.cookie }), 200)).games;
  const game = catalog.find(item => item.id === gameId);
  assert(game, 'dedicated game must be listed');
  assert.equal(game.mode, 'dedicated');
  assert.equal(game.maintenance, false);
  assert.equal(game.server.path, '/game-api');
  assert.equal(game.server.protocolVersion, '1');
  assert.equal(new URL(game.entry).origin, localOrigin);

  const versions1 = value(expect(await http(portal, `/api/v1/games/${gameId}/versions`, { cookie: player.cookie }), 200));
  const firstVersion = versions1.find(item => item.version === '1.0.0');
  assert.equal(firstVersion.active, true);
  assert.equal(firstVersion.deployment.status, 'active');
  assert(firstVersion.deployment.imageDigest);

  const state0 = value(expect(await serviceFetch('/state', { headers: { 'X-GP-Client-Release': '1.0.0' } }), 200));
  assert.equal(state0.count, 0);
  assert.equal(state0.release, '1.0.0');
  assert.equal(state0.protocolVersion, '1');
  assert.equal(state0.storage, 'postgres');
  expect(await serviceFetch('/increment', { method: 'POST', headers: { 'X-GP-Client-Release': '1.0.0' } }), 200);
  const state2 = value(expect(await serviceFetch('/increment', { method: 'POST', headers: { 'X-GP-Client-Release': '1.0.0' } }), 200));
  assert.equal(state2.count, 2);
  const stale = await serviceFetch('/state', { headers: { 'X-GP-Client-Release': '0.9.0' } });
  assert.equal(stale.status, 409, stale.body.toString());
  assert.equal(value(stale).code, 'RELEASE_CHANGED');
  const initialBoots = state2.bootCount;
  assert(initialBoots >= 1);

  const publicEntry = expect(await http(localOrigin, `/api/v1/runtime/${gameId}/1.0.0/client/index.html`), 200);
  assert(publicEntry.body.toString().includes('信号站'));
  assert.equal((await http(controller, '/internal/routes')).status, 401);
  const routes = value(expect(await http(controller, '/internal/routes', { headers: { Authorization: `Bearer ${controllerToken}` } }), 200));
  assert(routes.routes[gameId]);

  const serverIds = managed('game-server');
  const dbIds = managed('database');
  assert.equal(serverIds.length, 1);
  assert.equal(dbIds.length, 1);
  const serverId = serverIds[0];
  const dbId = dbIds[0];
  const serverInfo = inspectContainer(serverId);
  const dbInfo = inspectContainer(dbId);
  const networkName = `gpnet-${gameId}`;
  assert.equal(serverInfo.Config.User, '1000:1000');
  assert.equal(serverInfo.HostConfig.Privileged, false);
  assert.equal(serverInfo.HostConfig.ReadonlyRootfs, true);
  assert.deepEqual(serverInfo.HostConfig.CapDrop, ['ALL']);
  assert(serverInfo.HostConfig.SecurityOpt.includes('no-new-privileges:true'));
  assert.equal(serverInfo.HostConfig.PidsLimit, 128);
  assert.equal(serverInfo.HostConfig.Memory, 256 * 1024 * 1024);
  assert.equal(serverInfo.HostConfig.NanoCpus, 1_000_000_000);
  assert.equal(serverInfo.HostConfig.RestartPolicy.Name, 'unless-stopped');
  assert(!(serverInfo.HostConfig.PortBindings && Object.keys(serverInfo.HostConfig.PortBindings).length));
  assert.deepEqual(Object.keys(serverInfo.NetworkSettings.Networks), [networkName]);
  assert(serverInfo.Mounts.some(mount => mount.Type === 'volume' && mount.Name === `gpvol-${gameId}-state` && mount.Destination === '/app/data'));
  assert(!serverInfo.Mounts.some(mount => mount.Type === 'bind'));
  assert.equal(serverInfo.Config.Labels['gameplatform.managed'], 'true');
  assert.equal(dbInfo.HostConfig.NetworkMode, networkName);
  assert(dbInfo.Mounts.some(mount => mount.Type === 'volume' && mount.Name === `gpvol-${gameId}-db`));
  assert(!(dbInfo.HostConfig.PortBindings && Object.keys(dbInfo.HostConfig.PortBindings).length));
  assert(Object.values(dbInfo.NetworkSettings.Ports ?? {}).every(bindings => !bindings || bindings.length === 0));
  const networkInfo = JSON.parse(docker('network', 'inspect', networkName).stdout)[0];
  assert.equal(networkInfo.Internal, true);
  const attachedNames = Object.values(networkInfo.Containers ?? {}).map(item => item.Name.replace(/^\//, ''));
  assert(attachedNames.includes(serverInfo.Name.replace(/^\//, '')));
  assert(attachedNames.includes(dbInfo.Name.replace(/^\//, '')));

  const firstLaunch = await playerLaunch(player.cookie, '1.0.0');
  assert.equal(firstLaunch.exchanged.context.release, '1.0.0');
  assert.equal(firstLaunch.exchanged.context.server.path, '/game-api');
  assert.equal(firstLaunch.exchanged.context.server.protocolVersion, '1');
  const oldToken = firstLaunch.exchanged.token;
  expect(await http(localOrigin, '/api/v1/achievements', { headers: { Authorization: `Bearer ${oldToken}` } }), 200);

  const badZip = await stationZip('1.0.1', manifest => {
    manifest.server.healthPath = '/definitely-missing-health';
    return manifest;
  });
  const badPublish = publishRaw(admin.cookie, badZip).catch(error => ({ networkError: error }));
  await until(async () => {
    const games = value(expect(await http(portal, '/api/v1/games', { cookie: player.cookie }), 200)).games;
    return games.find(item => item.id === gameId)?.maintenance === true;
  }, 120000, 'maintenance before bad deployment');
  const blockedLaunch = await http(portal, `/api/v1/games/${gameId}/versions/1.0.0/launch`, {
    method: 'POST', cookie: player.cookie, body: {},
  });
  assert.equal(blockedLaunch.status, 409, blockedLaunch.body.toString());
  assert.equal(value(blockedLaunch).code, 'GAME_MAINTENANCE');
  const badResponse = await badPublish;
  assert.equal(badResponse.status, 409, badResponse.body?.toString().slice(0, 500));
  assert.equal(value(badResponse).code, 'DEPLOYMENT_FAILED');
  await until(async () => {
    const games = value(expect(await http(portal, '/api/v1/games', { cookie: player.cookie }), 200)).games;
    return games.find(item => item.id === gameId)?.maintenance === false;
  }, 10000, 'maintenance cleared after rollback');
  const afterBad = value(expect(await serviceFetch('/state', { headers: { 'X-GP-Client-Release': '1.0.0' } }), 200));
  assert.equal(afterBad.count, 2);
  assert.equal(afterBad.release, '1.0.0');
  const versionsBad = value(expect(await http(portal, `/api/v1/games/${gameId}/versions`, { cookie: player.cookie }), 200));
  assert.equal(versionsBad.find(item => item.version === '1.0.1').deployment.status, 'failed');
  assert.equal(versionsBad.find(item => item.version === '1.0.0').active, true);
  assert.equal(managed('game-server').length, 1);
  assert.equal(managed('database')[0], dbId);
  assert.equal((await http(localOrigin, '/api/v1/achievements', { headers: { Authorization: `Bearer ${oldToken}` } })).status, 401);
  const secondLaunch = await playerLaunch(player.cookie, '1.0.0');
  const secondToken = secondLaunch.exchanged.token;

  const goodZip = await stationZip('1.0.2');
  const goodPublish = publishRaw(admin.cookie, goodZip).catch(error => ({ networkError: error }));
  await until(async () => {
    const games = value(expect(await http(portal, '/api/v1/games', { cookie: player.cookie }), 200)).games;
    return games.find(item => item.id === gameId)?.maintenance === true;
  }, 120000, 'maintenance before good deployment');
  const blockedAgain = await http(portal, `/api/v1/games/${gameId}/versions/1.0.0/launch`, {
    method: 'POST', cookie: player.cookie, body: {},
  });
  assert.equal(blockedAgain.status, 409, blockedAgain.body.toString());
  const goodResponse = await goodPublish;
  assert.equal(goodResponse.status, 201, goodResponse.body?.toString().slice(0, 600));
  const updated = value(expect(await serviceFetch('/state', { headers: { 'X-GP-Client-Release': '1.0.2' } }), 200));
  assert.equal(updated.count, 2);
  assert.equal(updated.release, '1.0.2');
  assert.equal(updated.protocolVersion, '1');
  assert(updated.bootCount > initialBoots, 'named volume boot counter should survive restarts/upgrades');
  assert.equal((await serviceFetch('/state', { headers: { 'X-GP-Client-Release': '1.0.0' } })).status, 409);
  assert.equal((await http(localOrigin, `/api/v1/runtime/${gameId}/1.0.0/client/index.html`)).status, 404);
  expect(await http(localOrigin, `/api/v1/runtime/${gameId}/1.0.2/client/index.html`), 200);
  assert.equal((await http(localOrigin, '/api/v1/achievements', { headers: { Authorization: `Bearer ${secondToken}` } })).status, 401);
  const versionsGood = value(expect(await http(portal, `/api/v1/games/${gameId}/versions`, { cookie: player.cookie }), 200));
  assert.equal(versionsGood.find(item => item.version === '1.0.2').active, true);
  assert.equal(versionsGood.find(item => item.version === '1.0.2').deployment.status, 'active');
  assert.equal(versionsGood.find(item => item.version === '1.0.0').deployment.status, 'superseded');
  const afterUpgradeServers = managed('game-server');
  assert.equal(afterUpgradeServers.length, 1);
  assert.equal(managed('database')[0], dbId, 'dedicated game database container must persist across releases');
  const newServerInfo = inspectContainer(afterUpgradeServers[0]);
  assert.equal(newServerInfo.HostConfig.ReadonlyRootfs, true);
  assert.equal(newServerInfo.HostConfig.Privileged, false);
  const oldLaunch = await http(portal, `/api/v1/games/${gameId}/versions/1.0.0/launch`, {
    method: 'POST', cookie: player.cookie, body: {},
  });
  assert.equal(oldLaunch.status, 409, oldLaunch.body.toString());
  assert.equal(value(oldLaunch).code, 'VERSION_LOCKED');
  const latest = await playerLaunch(player.cookie, '1.0.2');
  assert.equal(latest.exchanged.context.release, '1.0.2');
  const countAfterUpgrade = value(expect(await serviceFetch('/increment', {
    method: 'POST', headers: { 'X-GP-Client-Release': '1.0.2' },
  }), 200));
  assert.equal(countAfterUpgrade.count, 3);

  console.log('M5 E2E PASS: controlled Dockerfile build, constrained container/net/DB/volumes, health gate, maintenance, rollback, data persistence and version lock.');
} catch (error) {
  console.error(error);
  console.error(output.slice(-8000));
  process.exitCode = 1;
} finally {
  await stop();
  await cleanup().catch(error => console.error('cleanup:', error instanceof Error ? error.message : String(error)));
  const cleanupSchema = spawnSync(
    process.execPath,
    [...prisma, 'db', 'execute', '--schema', 'apps/core/prisma/schema.prisma', '--stdin'],
    { env: dbEnv, input: 'DROP SCHEMA "' + schema + '" CASCADE;', stdio: ['pipe', 'inherit', 'inherit'] },
  );
  if (cleanupSchema.status !== 0) process.exitCode = 1;
  await rm(root, { recursive: true, force: true });
}
