// @static-doc
// 作用：M3 真实 PostgreSQL HTTP 冒烟：SDK 握手、会话令牌、成就、备份所有权/配额、心跳计费与 Cocos 发行。
//
// ## 契约与约束
// - 用独立随机 schema、数据目录和 28605 端口启动构建后的 Core；结束清理 schema 与临时数据。
// - 验证 ticket origin/重放、备份原字节回读、隐藏暂停、单间隔补记上限与多会话并集不重复。
// @end-static-doc

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

process.loadEnvFile('.env');
const schema = 'gp_m3_verify_' + randomBytes(6).toString('hex');
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set('schema', schema);
const root = resolve('.data', schema);
const hot = resolve(root, 'hot');
const port = 28605;
const portal = 'http://127.0.0.1:' + port;
const gameOrigin = 'http://signal-puzzle.localhost:' + port;
const adminKey = randomBytes(32).toString('hex');
const dbEnv = { ...process.env, DATABASE_URL: url.toString() };
const prisma = ['apps/core/node_modules/prisma/build/index.js'];
const migration = spawnSync(
  process.execPath,
  [...prisma, 'migrate', 'deploy', '--schema', 'apps/core/prisma/schema.prisma'],
  { env: dbEnv, stdio: 'inherit', windowsHide: true },
);
if (migration.status !== 0) throw new Error('Unable to prepare isolated M3 schema');

let child;
let output = '';
function http(base, path, { method = 'GET', headers = {}, body, cookie } = {}) {
  return new Promise((ok, fail) => {
    const target = new URL(base + path);
    const requestHeaders = {
      Host: target.host,
      Origin: target.origin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined && typeof body === 'object' && !Buffer.isBuffer(body)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...headers,
    };
    const payload = body === undefined
      ? undefined
      : Buffer.isBuffer(body) || typeof body === 'string' ? body : Buffer.from(JSON.stringify(body));
    if (payload !== undefined) requestHeaders['Content-Length'] = String(Buffer.byteLength(payload));
    const req = request(
      { hostname: '127.0.0.1', port: target.port, path: target.pathname + target.search, method, headers: requestHeaders, timeout: 20000 },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', fail);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(payload);
  });
}
const value = response => JSON.parse(response.body.toString());
const cookie = response => response.headers['set-cookie'][0].split(';')[0];
const expect = (response, status) => {
  assert.equal(response.status, status, response.body.toString().slice(0, 600));
  return response;
};
async function until(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(250);
  }
  throw new Error('Timed out waiting for state');
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = new Promise(ok => child.once('exit', ok));
    child.kill();
    await done;
  }
}
async function start() {
  child = spawn(process.execPath, ['apps/core/dist/main.js'], {
    env: {
      ...dbEnv,
      CORE_PORT: String(port),
      GAME_PORT: String(port),
      GAME_DOMAIN_SUFFIX: 'localhost',
      GAME_SCHEME: 'http',
      PORTAL_ORIGINS: portal,
      ADMIN_SETUP_TOKEN: adminKey,
      REGISTRATION_CODE: '',
      GAME_DATA_ROOT: hot,
      STORAGE_POLL_MS: '1000',
      STORAGE_LEASE_MS: '1000',
      HOT_RESERVE_BYTES: '0',
      PLAY_HEARTBEAT_SECONDS: '1',
      SDK_SESSION_TTL_SECONDS: '60',
      LAUNCH_TICKET_TTL_SECONDS: '10',
      BACKUP_UPLOAD_TTL_SECONDS: '30',
      BACKUP_MAX_BYTES: '4096',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  await until(async () => {
    if (child.exitCode !== null) throw new Error('Core exited');
    try {
      return (await http(portal, '/api/v1/health/live')).status === 200;
    } catch {
      return false;
    }
  });
}

try {
  await mkdir(hot, { recursive: true });
  await start();
  const adminResponse = expect(await http(portal, '/api/v1/auth/register', {
    method: 'POST', body: { username: 'm3admin', password: 'M3_password_123', adminToken: adminKey },
  }), 201);
  const ac = cookie(adminResponse);
  assert.equal(value(adminResponse).user.role, 'admin');
  const playerResponse = expect(await http(portal, '/api/v1/auth/register', {
    method: 'POST', body: { username: 'm3player', password: 'M3_password_123' },
  }), 201);
  const pc = cookie(playerResponse);
  const playerId = value(playerResponse).user.id;
  const otherResponse = expect(await http(portal, '/api/v1/auth/register', {
    method: 'POST', body: { username: 'm3other', password: 'M3_password_123' },
  }), 201);
  const oc = cookie(otherResponse);

  const zip = await readFile('dist/signal-puzzle-1.0.0.zip');
  const published = expect(await http(portal, '/api/v1/admin/releases', {
    method: 'POST', cookie: ac, headers: { 'Content-Type': 'application/zip' }, body: zip,
  }), 201);
  assert.equal(value(published).id, 'signal-puzzle');
  const cocosPublished = expect(await http(portal, '/api/v1/admin/releases', {
    method: 'POST', cookie: ac, headers: { 'Content-Type': 'application/zip' }, body: await readFile('dist/cocos-signal-1.0.0.zip'),
  }), 201);
  assert.equal(value(cocosPublished).id, 'cocos-signal');

  const catalog = value(expect(await http(portal, '/api/v1/games', { cookie: pc }), 200)).games;
  const game = catalog.find(item => item.id === 'signal-puzzle');
  assert(game, 'published game must be listed');
  assert.equal(game.sdkVersion, '1.0.0');
  assert(game.capabilities.includes('backup') && game.capabilities.includes('achievements'));
  assert.equal(new URL(game.entry).origin, gameOrigin);
  const cocosGame = catalog.find(item => item.id === 'cocos-signal');
  assert.equal(cocosGame?.engine, 'cocos');
  assert.equal(cocosGame?.orientation, 'portrait');
  const cocosOrigin = 'http://cocos-signal.localhost:' + port;
  assert.equal(new URL(cocosGame.entry).origin, cocosOrigin);
  const cocosEntry = expect(await http(cocosOrigin, '/api/v1/runtime/cocos-signal/1.0.0/client/index.html'), 200);
  assert(cocosEntry.body.toString().includes('GameCanvas'));

  const browserSdk = expect(await http(portal, '/api/v1/sdk/browser.js'), 200);
  assert.match(String(browserSdk.headers['content-type']), /javascript/);
  assert(browserSdk.body.toString().includes('createGamePlatform'));
  const cocosSdk = expect(await http(portal, '/api/v1/sdk/cocos.js'), 200);
  assert(cocosSdk.body.toString().includes('createCocosLocalStorageBackupAdapter'));

  const launchResponse = expect(await http(portal, '/api/v1/games/signal-puzzle/versions/1.0.0/launch', {
    method: 'POST', cookie: pc, body: {},
  }), 201);
  const launch = value(launchResponse);
  assert.equal(launch.state, 'available');
  assert.equal(typeof launch.session.ticket, 'string');
  assert.equal(typeof launch.session.nonce, 'string');
  assert(!JSON.stringify(launch.game).includes(launch.session.ticket), 'ticket must not be put in the iframe URL/game');
  const sessionId = launch.session.id;

  const wrongOrigin = await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST', headers: { Origin: 'http://evil.test' }, body: { ticket: launch.session.ticket, sessionId },
  });
  assert.equal(wrongOrigin.status, 401, wrongOrigin.body.toString());
  assert.equal(value(wrongOrigin).code, 'INVALID_LAUNCH_TICKET');

  const exchanged = expect(await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST', body: { ticket: launch.session.ticket, sessionId },
  }), 200);
  const exchange = value(exchanged);
  assert.equal(typeof exchange.token, 'string');
  assert.equal(exchange.context.player.id, playerId);
  assert.equal(exchange.context.gameId, 'signal-puzzle');
  assert.equal(exchange.context.release, '1.0.0');
  assert.equal(exchange.context.sessionId, sessionId);
  assert.equal(exchange.heartbeatIntervalMs, 1000);
  const token = exchange.token;
  const replay = await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST', body: { ticket: launch.session.ticket, sessionId },
  });
  assert.equal(replay.status, 401, replay.body.toString());

  const sdk = (accessToken, path, options = {}) => http(gameOrigin, path, {
    ...options,
    headers: { ...(options.headers ?? {}), Authorization: `Bearer ${accessToken}` },
  });
  const beat = async (accessToken, id, foreground = true) => value(expect(await sdk(accessToken, `/api/v1/play-sessions/${id}/heartbeat`, {
    method: 'POST', body: { foreground },
  }), 200));

  const achievementList = value(expect(await sdk(token, '/api/v1/achievements'), 200)).achievements;
  assert.equal(achievementList.length, 2);
  assert.equal(achievementList.find(item => item.id === 'first-light').unlockedAt, null);
  const unlocked = value(expect(await sdk(token, '/api/v1/achievements/first-light/unlock', { method: 'POST', body: {} }), 200));
  assert.equal(unlocked.id, 'first-light');
  assert.equal(unlocked.alreadyUnlocked, false);
  const unlockedAgain = value(expect(await sdk(token, '/api/v1/achievements/first-light/unlock', { method: 'POST', body: {} }), 200));
  assert.equal(unlockedAgain.alreadyUnlocked, true);
  assert.equal(unlockedAgain.unlockedAt, unlocked.unlockedAt);
  const unknownAchievement = await sdk(token, '/api/v1/achievements/not-defined/unlock', { method: 'POST', body: {} });
  assert.equal(unknownAchievement.status, 404, unknownAchievement.body.toString());
  assert.equal(value(unknownAchievement).code, 'ACHIEVEMENT_UNKNOWN');
  const portalAchievements = value(expect(await http(portal, '/api/v1/games/signal-puzzle/achievements', { cookie: pc }), 200)).achievements;
  assert(portalAchievements.find(item => item.id === 'first-light').unlockedAt);
  const otherAchievements = value(expect(await http(portal, '/api/v1/games/signal-puzzle/achievements', { cookie: oc }), 200)).achievements;
  assert.equal(otherAchievements.find(item => item.id === 'first-light').unlockedAt, null);

  const invalidSource = await sdk(token, '/api/v1/backups', { method: 'POST', body: { sourceId: 'missing' } });
  assert.equal(invalidSource.status, 400, invalidSource.body.toString());
  assert.equal(value(invalidSource).code, 'INVALID_BACKUP_SOURCE');
  const created = value(expect(await sdk(token, '/api/v1/backups', { method: 'POST', body: { sourceId: 'progress' } }), 200));
  assert(created.backupId && created.uploadToken && created.uploadToken !== token);
  const original = Buffer.concat([Buffer.from([0, 1, 2, 255]), randomBytes(96)]);
  const wrongUploadToken = await http(gameOrigin, `/api/v1/backups/${created.backupId}/content`, {
    method: 'PUT', headers: { Authorization: 'Bearer wrong', 'Content-Type': 'application/octet-stream' }, body: original,
  });
  assert.equal(wrongUploadToken.status, 401, wrongUploadToken.body.toString());
  const uploaded = value(expect(await http(gameOrigin, `/api/v1/backups/${created.backupId}/content`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${created.uploadToken}`, 'Content-Type': 'application/octet-stream' },
    body: original,
  }), 200));
  assert.equal(uploaded.state, 'ready');
  assert.equal(uploaded.bytes, original.length);
  assert.equal(uploaded.checksum, createHash('sha256').update(original).digest('hex'));
  const duplicateUpload = await http(gameOrigin, `/api/v1/backups/${created.backupId}/content`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${created.uploadToken}`, 'Content-Type': 'application/octet-stream' },
    body: original,
  });
  assert.equal(duplicateUpload.status, 409, duplicateUpload.body.toString());
  assert.equal(value(duplicateUpload).code, 'BACKUP_ALREADY_UPLOADED');
  const backups = value(expect(await sdk(token, '/api/v1/backups?sourceId=progress'), 200)).backups;
  assert.equal(backups.length, 1);
  assert.equal(backups[0].id, created.backupId);
  assert.equal(backups[0].checksum, uploaded.checksum);
  assert.equal(backups[0].availability, 'available');
  const originalDownload = expect(await sdk(token, `/api/v1/backups/${created.backupId}/content`), 200);
  assert.deepEqual(originalDownload.body, original);
  assert.match(String(originalDownload.headers['content-security-policy']), /sandbox/);

  const portalBackups = value(expect(await http(portal, '/api/v1/games/signal-puzzle/backups', { cookie: pc }), 200)).backups;
  assert.equal(portalBackups[0].id, created.backupId);
  assert.deepEqual(expect(await http(portal, `/api/v1/games/signal-puzzle/backups/${created.backupId}/content`, { cookie: pc }), 200).body, original);
  assert.equal((await http(portal, `/api/v1/games/signal-puzzle/backups/${created.backupId}/content`, { cookie: oc })).status, 404);
  assert.equal((await http(portal, '/api/v1/backups')).status, 401);

  const emptyCreated = value(expect(await sdk(token, '/api/v1/backups', { method: 'POST', body: { sourceId: 'progress' } }), 200));
  expect(await http(gameOrigin, `/api/v1/backups/${emptyCreated.backupId}/content`, {
    method: 'PUT', headers: { Authorization: `Bearer ${emptyCreated.uploadToken}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(0),
  }), 200);
  assert.equal(expect(await sdk(token, `/api/v1/backups/${emptyCreated.backupId}/content`), 200).body.length, 0);
  const oversizedCreated = value(expect(await sdk(token, '/api/v1/backups', { method: 'POST', body: { sourceId: 'progress' } }), 200));
  const oversized = await http(gameOrigin, `/api/v1/backups/${oversizedCreated.backupId}/content`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${oversizedCreated.uploadToken}`, 'Content-Type': 'application/octet-stream' },
    body: Buffer.alloc(4097, 1),
  });
  assert.equal(oversized.status, 413, oversized.body.toString());
  assert.equal(value(oversized).code, 'QUOTA_EXCEEDED');

  const baseline = await beat(token, sessionId);
  await sleep(1150);
  const beatLater = await beat(token, sessionId);
  assert.equal(beatLater.creditedSeconds, baseline.creditedSeconds + 1);
  const repeated = await beat(token, sessionId);
  assert.equal(repeated.creditedSeconds, beatLater.creditedSeconds, 'repeated immediate heartbeat must not add a second');
  assert.equal(repeated.playtimeSeconds, beatLater.playtimeSeconds);
  await sleep(2150);
  const longGap = await beat(token, sessionId);
  assert.equal(longGap.creditedSeconds, repeated.creditedSeconds + 1, 'no-heartbeat gap credits at most one interval');
  assert.equal(longGap.playtimeSeconds - repeated.playtimeSeconds, 1);
  const hidden = await beat(token, sessionId, false);
  assert.equal(hidden.playtimeSeconds, longGap.playtimeSeconds);
  const stillHidden = await beat(token, sessionId, false);
  assert.equal(stillHidden.playtimeSeconds, longGap.playtimeSeconds);
  const resumed = await beat(token, sessionId, true);
  assert.equal(resumed.playtimeSeconds, longGap.playtimeSeconds);
  await sleep(1150);
  const afterResume = await beat(token, sessionId, true);
  assert.equal(afterResume.creditedSeconds, longGap.creditedSeconds + 1);
  assert.equal(afterResume.playtimeSeconds, longGap.playtimeSeconds + 1);

  const activity = value(expect(await http(portal, '/api/v1/games/signal-puzzle/activity', { cookie: pc }), 200));
  assert.equal(activity.playtimeSeconds, afterResume.playtimeSeconds);
  assert(activity.lastPlayedAt);
  assert.equal(activity.active, true);
  assert.equal(activity.achievements.find(item => item.id === 'first-light').unlockedAt, unlocked.unlockedAt);

  const multiResponse = expect(await http(portal, '/api/v1/auth/register', {
    method: 'POST', body: { username: 'm3multi', password: 'M3_password_123' },
  }), 201);
  const multiCookie = cookie(multiResponse);
  const multiLaunch1 = value(expect(await http(portal, '/api/v1/games/signal-puzzle/versions/1.0.0/launch', {
    method: 'POST', cookie: multiCookie, body: {},
  }), 201));
  const multiExchange1 = value(expect(await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST', body: { ticket: multiLaunch1.session.ticket, sessionId: multiLaunch1.session.id },
  }), 200));
  const multiLaunch2 = value(expect(await http(portal, '/api/v1/games/signal-puzzle/versions/1.0.0/launch', {
    method: 'POST', cookie: multiCookie, body: {},
  }), 201));
  const multiExchange2 = value(expect(await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST', body: { ticket: multiLaunch2.session.ticket, sessionId: multiLaunch2.session.id },
  }), 200));
  const beforeMultiple = value(expect(await http(portal, '/api/v1/games/signal-puzzle/activity', { cookie: multiCookie }), 200)).playtimeSeconds;
  await sleep(1150);
  const multiBeat1 = await beat(multiExchange1.token, multiLaunch1.session.id);
  const multiBeat2 = await beat(multiExchange2.token, multiLaunch2.session.id);
  const afterMultiple = value(expect(await http(portal, '/api/v1/games/signal-puzzle/activity', { cookie: multiCookie }), 200)).playtimeSeconds;
  assert.equal(multiBeat1.creditedSeconds, 1);
  assert.equal(multiBeat2.creditedSeconds, 1);
  assert.equal(afterMultiple - beforeMultiple, 1, 'overlapping sessions must union, not double count');

  expect(await sdk(multiExchange2.token, `/api/v1/play-sessions/${multiLaunch2.session.id}/end`, { method: 'POST', body: {} }), 200);
  const revokedSecond = await sdk(multiExchange2.token, '/api/v1/achievements');
  assert.equal(revokedSecond.status, 401, revokedSecond.body.toString());
  const replayEnd = await http(portal, `/api/v1/play-sessions/${multiLaunch2.session.id}/end`, {
    method: 'POST', cookie: multiCookie, body: {},
  });
  assert.equal(replayEnd.status, 200, replayEnd.body.toString());
  assert.equal(value(replayEnd).state, 'ended');
  expect(await http(portal, `/api/v1/play-sessions/${multiLaunch1.session.id}/end`, {
    method: 'POST', cookie: multiCookie, body: {},
  }), 200);

  const ended = value(expect(await http(portal, `/api/v1/play-sessions/${sessionId}/end`, {
    method: 'POST', cookie: pc, body: {},
  }), 200));
  assert.equal(ended.state, 'ended');
  assert.equal((await sdk(token, '/api/v1/achievements')).status, 401);
  const afterEnd = await http(portal, `/api/v1/play-sessions/${sessionId}/heartbeat`, {
    method: 'POST', cookie: pc, body: { foreground: true },
  });
  assert.equal(afterEnd.status, 409, afterEnd.body.toString());
  assert.equal(value(afterEnd).code, 'SESSION_ENDED');
  assert.equal(value(expect(await http(portal, '/api/v1/games/signal-puzzle/activity', { cookie: pc }), 200)).active, false);

  console.log('M3 E2E PASS: launch ticket/session token handshake, origin and replay checks, idempotent achievements, opaque backup upload/download/ownership/quota, heartbeat cap, hidden pause, multi-session union and session end.');
} catch (error) {
  console.error(error);
  console.error(output);
  process.exitCode = 1;
} finally {
  await stop();
  const cleanup = spawnSync(
    process.execPath,
    [...prisma, 'db', 'execute', '--schema', 'apps/core/prisma/schema.prisma', '--stdin'],
    { env: dbEnv, input: 'DROP SCHEMA "' + schema + '" CASCADE;', stdio: ['pipe', 'inherit', 'inherit'] },
  );
  if (cleanup.status !== 0) process.exitCode = 1;
  await rm(root, { recursive: true, force: true });
}
