// @static-doc
// 作用：M4 隔离 PostgreSQL 冒烟：relay 房间/邀请码限流、超员、WS 转发/限速、断线重连与升版失效。
//
// ## 契约与约束
// - 使用独立 schema、临时热目录、28606 端口与改写过的 signal-duel 临时 ZIP（短重连/小消息额度）。
// - 覆盖旧启动票据/旧 SDK 令牌/旧 WS 票据在升版后被拒绝，跨房间/非成员无法读取或发送。
// - 仅清理本脚本创建的临时 schema 与 .data 目录；不触碰 public schema 或运行中的 Compose。
// @end-static-doc

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const requireFromCore = createRequire(resolve('apps/core/package.json'));
const { WebSocket } = requireFromCore('ws');
const { readZip, writeZip } = requireFromCore(resolve('apps/core/dist/zip.js'));

process.loadEnvFile('.env');
const schema = 'gp_m4_verify_' + randomBytes(6).toString('hex');
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set('schema', schema);
const root = resolve('.data', schema);
const hot = resolve(root, 'hot');
const port = 28606;
const portal = 'http://127.0.0.1:' + port;
const gameOrigin = 'http://signal-duel.localhost:' + port;
const adminKey = randomBytes(32).toString('hex');
const dbEnv = { ...process.env, DATABASE_URL: url.toString() };
const prisma = ['apps/core/node_modules/prisma/build/index.js'];
const migration = spawnSync(process.execPath, [...prisma, 'migrate', 'deploy', '--schema', 'apps/core/prisma/schema.prisma'], {
  env: dbEnv,
  stdio: 'inherit',
  windowsHide: true,
});
if (migration.status !== 0) throw new Error('Unable to prepare isolated M4 schema');

let child;
let output = '';
const openSockets = [];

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
  assert.equal(response.status, status, response.body.toString().slice(0, 800));
  return response;
};
const sdk = (token, path, options = {}) => http(gameOrigin, path, {
  ...options,
  headers: { ...(options.headers ?? {}), Authorization: `Bearer ${token}` },
});

async function until(fn, timeout = 30000, label = 'state') {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function stop() {
  for (const socket of openSockets) {
    try { socket.terminate(); } catch { /* already closed */ }
  }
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
      PLAY_HEARTBEAT_SECONDS: '30',
      SDK_SESSION_TTL_SECONDS: '900',
      LAUNCH_TICKET_TTL_SECONDS: '60',
      ROOM_INVITE_TTL_SECONDS: '300',
      ROOM_JOIN_ATTEMPTS_PER_MINUTE: '3',
      WS_TICKET_TTL_SECONDS: '10',
      WS_AUTH_TIMEOUT_SECONDS: '3',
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
  }, 30000, 'core live');
}

async function register(username, admin = false) {
  const response = expect(await http(portal, '/api/v1/auth/register', {
    method: 'POST',
    body: { username, password: 'M4_password_123', ...(admin ? { adminToken: adminKey } : {}) },
  }), 201);
  return { id: value(response).user.id, cookie: cookie(response) };
}

async function releaseZip(version) {
  const entries = readZip(await readFile('dist/signal-duel-1.0.0.zip'));
  const files = entries.filter(entry => entry.type === 'file').map(entry => ({ path: entry.path, data: entry.data }));
  const manifestEntry = files.find(entry => entry.path === 'manifest.json');
  assert(manifestEntry, 'relay example ZIP must contain manifest.json');
  const manifest = JSON.parse(manifestEntry.data.toString());
  manifest.version = version;
  manifest.room = { ...manifest.room, reconnectSeconds: 2, maxMessageBytes: 512, messagesPerSecond: 4 };
  manifestEntry.data = Buffer.from(JSON.stringify(manifest));
  return writeZip(files);
}

async function publish(adminCookie, zip) {
  return value(expect(await http(portal, '/api/v1/admin/releases', {
    method: 'POST',
    cookie: adminCookie,
    headers: { 'Content-Type': 'application/zip' },
    body: zip,
  }), 201));
}

async function launch(cookieValue, version) {
  return value(expect(await http(portal, `/api/v1/games/signal-duel/versions/${version}/launch`, {
    method: 'POST',
    cookie: cookieValue,
    body: {},
  }), 201));
}

async function exchange(launchResult) {
  return value(expect(await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST',
    body: { ticket: launchResult.session.ticket, sessionId: launchResult.session.id },
  }), 200));
}

async function connectSocket(ticket, { origin = gameOrigin } = {}) {
  return new Promise((resolvePromise, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, { origin });
    openSockets.push(ws);
    const client = {
      ws,
      frames: [],
      closed: false,
      close: null,
      wait: async (predicate, timeout = 6000) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          const found = client.frames.find(predicate);
          if (found) return found;
          await sleep(20);
        }
        throw new Error('Timed out waiting for WS frame; frames=' + JSON.stringify(client.frames.slice(-8)));
      },
      waitClosed: async (timeout = 6000) => {
        const end = Date.now() + timeout;
        while (Date.now() < end && !client.closed) await sleep(20);
        if (!client.closed) throw new Error('Timed out waiting for WS close');
      },
    };
    ws.on('message', data => {
      try { client.frames.push(JSON.parse(data.toString())); } catch { /* ignored */ }
    });
    ws.on('close', (code, reason) => {
      client.closed = true;
      client.close = { code, reason: String(reason) };
    });
    ws.on('error', () => { /* close follows */ });
    ws.on('open', () => {
      ws.send(JSON.stringify({ protocol: 'gp.v1', type: 'auth', ticket }));
      resolvePromise(client);
    });
    ws.on('unexpected-response', (_request, response) => {
      reject(new Error('WS upgrade failed with HTTP ' + response.statusCode));
    });
  });
}

function sendRaw(client, requestId, type, payload, extra = {}) {
  client.ws.send(JSON.stringify({
    protocol: 'gp.v1',
    type: 'relay',
    requestId,
    payload: { type, payload, ...extra },
  }));
}

function latestState(client) {
  return client.frames.filter(frame => frame.type === 'room.state').at(-1)?.payload;
}

try {
  await mkdir(hot, { recursive: true });
  await start();
  const admin = await register('m4admin', true);
  const a = await register('m4a');
  const b = await register('m4b');
  const c = await register('m4c');
  const d = await register('m4d');
  const e = await register('m4e');
  const f = await register('m4f');

  await publish(admin.cookie, await releaseZip('1.0.0'));
  const game = value(expect(await http(portal, '/api/v1/games', { cookie: a.cookie }), 200)).games.find(item => item.id === 'signal-duel');
  assert(game, 'relay game must be listed');
  assert.equal(game.mode, 'relay');
  assert.deepEqual(game.capabilities.sort(), ['realtime', 'rooms']);
  assert.equal(game.room.maxPlayers, 2);
  assert.equal(new URL(game.entry).origin, gameOrigin);
  const blockedPin = expect(await http(portal, '/api/v1/games/signal-duel/pin', {
    method: 'POST', cookie: a.cookie, body: { version: '1.0.0' },
  }), 409);
  assert.equal(value(blockedPin).code, 'VERSION_LOCKED');

  const accounts = { a, b, c, d, e };
  for (const account of Object.values(accounts)) {
    const started = await launch(account.cookie, '1.0.0');
    const exchanged = await exchange(started);
    assert.equal(exchanged.context.gameId, 'signal-duel');
    assert.equal(exchanged.context.release, '1.0.0');
    assert(exchanged.context.capabilities.includes('rooms'));
    assert(exchanged.context.capabilities.includes('realtime'));
    account.token = exchanged.token;
    account.sessionId = started.session.id;
  }

  const wrongOriginCreate = await sdk(a.token, '/api/v1/rooms', {
    method: 'POST', headers: { Origin: portal }, body: {},
  });
  assert.equal(wrongOriginCreate.status, 403, wrongOriginCreate.body.toString());
  assert.equal(value(wrongOriginCreate).code, 'FORBIDDEN');

  const room1 = value(expect(await sdk(a.token, '/api/v1/rooms', { method: 'POST', body: {} }), 200));
  assert.equal(room1.host, a.id);
  assert.equal(room1.release, '1.0.0');
  assert.equal(room1.maxPlayers, 2);
  assert.equal(room1.reconnectSeconds, 2);
  assert.equal(room1.maxMessageBytes, 512);
  assert.equal(room1.messagesPerSecond, 4);
  assert.match(room1.joinCode, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(room1.members.length, 1);

  const joined = value(expect(await sdk(b.token, '/api/v1/rooms/join', {
    method: 'POST', body: { code: room1.joinCode.toLowerCase() },
  }), 200));
  assert.equal(joined.members.length, 2);
  assert.equal(joined.host, a.id);
  assert.equal(joined.members.find(member => member.userId === a.id).role, 'host');
  assert.equal(joined.members.find(member => member.userId === b.id).role, 'member');
  assert.equal(joined.joinCode, room1.joinCode);

  const full = await sdk(c.token, '/api/v1/rooms/join', { method: 'POST', body: { code: room1.joinCode } });
  assert.equal(full.status, 409, full.body.toString());
  assert.equal(value(full).code, 'ROOM_FULL');

  for (let i = 0; i < 3; i++) {
    const invalid = await sdk(d.token, '/api/v1/rooms/join', { method: 'POST', body: { code: 'AAAA-AAAA-AAAA' } });
    assert.equal(invalid.status, 404, invalid.body.toString());
    assert.equal(value(invalid).code, 'ROOM_INVITE_INVALID');
  }
  const throttled = await sdk(d.token, '/api/v1/rooms/join', { method: 'POST', body: { code: room1.joinCode } });
  assert.equal(throttled.status, 429, throttled.body.toString());
  assert.equal(value(throttled).code, 'RATE_LIMITED');

  const room2 = value(expect(await sdk(e.token, '/api/v1/rooms', { method: 'POST', body: {} }), 200));
  assert.notEqual(room2.roomId, room1.roomId);
  assert.equal((await sdk(a.token, `/api/v1/rooms/${room2.roomId}`)).status, 404);
  assert.equal((await sdk(a.token, '/api/v1/ws-ticket', { method: 'POST', body: { roomId: room2.roomId } })).status, 403);
  assert.equal((await sdk(c.token, '/api/v1/ws-ticket', { method: 'POST', body: { roomId: room1.roomId } })).status, 403);
  assert.equal((await http(gameOrigin, '/api/v1/rooms', { method: 'POST', cookie: a.cookie, body: {} })).status, 401);
  const wrongOriginTicket = await sdk(a.token, '/api/v1/ws-ticket', {
    method: 'POST', headers: { Origin: portal }, body: { roomId: room1.roomId },
  });
  assert.equal(wrongOriginTicket.status, 403, wrongOriginTicket.body.toString());

  const invalidClient = await connectSocket('invalid-ticket-for-smoke-test-1234567890');
  const invalidError = await invalidClient.wait(frame => frame.type === 'auth.error');
  assert.equal(invalidError.payload.code, 'INVALID_WS_TICKET');
  await invalidClient.waitClosed();

  const ticketA = value(expect(await sdk(a.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: room1.roomId },
  }), 200)).ticket;
  const wrongOriginClient = await connectSocket(ticketA, { origin: 'http://evil.test' });
  const wrongOriginError = await wrongOriginClient.wait(frame => frame.type === 'auth.error');
  assert.equal(wrongOriginError.payload.code, 'FORBIDDEN');
  await wrongOriginClient.waitClosed();

  // The origin rejection rolled back ticket consumption; the same one-time ticket remains usable once.
  const socketA1 = await connectSocket(ticketA);
  const stateA = (await socketA1.wait(frame => frame.type === 'room.state')).payload;
  assert.equal(stateA.members.length, 2);
  assert.equal(stateA.members.find(member => member.userId === a.id).online, true);
  const ticketB = value(expect(await sdk(b.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: room1.roomId },
  }), 200)).ticket;
  const socketB1 = await connectSocket(ticketB);
  await socketB1.wait(frame => frame.type === 'room.state');
  await until(() => {
    const state = latestState(socketB1);
    return state?.members.length === 2 && state.members.every(member => member.online);
  }, 4000, 'both online in room state');
  await until(() => {
    const state = latestState(socketA1);
    return state?.members.length === 2 && state.members.every(member => member.online);
  }, 4000, 'host sees second member online');

  const ticketE = value(expect(await sdk(e.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: room2.roomId },
  }), 200)).ticket;
  const socketE = await connectSocket(ticketE);
  await socketE.wait(frame => frame.type === 'room.state');

  const firstId = randomUUID();
  sendRaw(socketA1, firstId, 'move', { cell: 4 });
  const firstForA = await socketA1.wait(frame => frame.type === 'room.message' && frame.payload.seq === 1);
  const firstForB = await socketB1.wait(frame => frame.type === 'room.message' && frame.payload.seq === 1);
  const ackOne = await socketA1.wait(frame => frame.type === 'relay.ack' && frame.requestId === firstId);
  assert.equal(firstForA.payload.senderId, a.id);
  assert.equal(firstForA.payload.senderName, 'm4a');
  assert.equal(firstForA.payload.type, 'move');
  assert.deepEqual(firstForA.payload.payload, { cell: 4 });
  assert.deepEqual(firstForB.payload, firstForA.payload);
  assert.equal(ackOne.payload.seq, 1);
  await sleep(100);
  assert.equal(socketE.frames.some(frame => frame.type === 'room.message'), false);

  const spoofId = randomUUID();
  sendRaw(socketA1, spoofId, 'move', { cell: 2 }, {
    senderId: b.id, seq: 999, roomId: room2.roomId, sentAt: '2000-01-01T00:00:00.000Z',
  });
  const spoofed = await socketB1.wait(frame => frame.type === 'room.message' && frame.payload.seq === 2);
  assert.equal(spoofed.payload.senderId, a.id);
  assert.equal(spoofed.payload.roomId, room1.roomId);
  assert.deepEqual(spoofed.payload.payload, { cell: 2 });
  assert.notEqual(spoofed.payload.sentAt, '2000-01-01T00:00:00.000Z');

  const largeId = randomUUID();
  sendRaw(socketA1, largeId, 'move', { blob: 'x'.repeat(600) });
  const tooLarge = await socketA1.wait(frame => frame.type === 'relay.error' && frame.requestId === largeId);
  assert.equal(tooLarge.payload.code, 'MESSAGE_TOO_LARGE');

  await sleep(1100);
  for (let i = 0; i < 5; i++) sendRaw(socketA1, `rate-${i}`, 'move', { cell: i });
  const limited = await socketA1.wait(frame => frame.type === 'relay.error' && frame.requestId === 'rate-4');
  assert.equal(limited.payload.code, 'RATE_LIMITED');
  for (let i = 0; i < 4; i++) {
    await socketA1.wait(frame => frame.type === 'relay.ack' && frame.requestId === `rate-${i}`);
  }

  const room2Id = randomUUID();
  sendRaw(socketE, room2Id, 'ping', { only: 'room-2' });
  await socketE.wait(frame => frame.type === 'relay.ack' && frame.requestId === room2Id);
  await sleep(120);
  assert.equal(socketA1.frames.some(frame => frame.type === 'room.message' && frame.payload.senderId === e.id), false);
  assert.equal(socketB1.frames.some(frame => frame.type === 'room.message' && frame.payload.senderId === e.id), false);

  const seqBefore = socketB1.frames.filter(frame => frame.type === 'room.message').at(-1).payload.seq;
  socketA1.ws.terminate();
  await until(() => {
    const state = latestState(socketB1);
    return state?.members.length === 2 && state.members.find(member => member.userId === a.id)?.online === false;
  }, 4000, 'host offline state');
  assert.equal(latestState(socketB1).host, a.id);

  const reused = await connectSocket(ticketA);
  const reusedError = await reused.wait(frame => frame.type === 'auth.error');
  assert.equal(reusedError.payload.code, 'INVALID_WS_TICKET');
  await reused.waitClosed();

  const ticketA2 = value(expect(await sdk(a.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: room1.roomId },
  }), 200)).ticket;
  const socketA2 = await connectSocket(ticketA2);
  await socketA2.wait(frame => frame.type === 'room.state');
  await until(() => {
    const state = latestState(socketB1);
    return state?.members.length === 2 && state.members.every(member => member.online);
  }, 4000, 'host reconnected state');
  await sleep(1100);
  const afterReconnectId = randomUUID();
  sendRaw(socketA2, afterReconnectId, 'move', { cell: 7 });
  const afterReconnect = await socketB1.wait(frame => frame.type === 'room.message' && frame.requestId === undefined && frame.payload.senderId === a.id && frame.payload.seq > seqBefore);
  assert.equal(afterReconnect.payload.seq, seqBefore + 1, 'room sequence must continue across reconnect');

  socketA2.ws.terminate();
  await until(() => {
    const state = latestState(socketB1);
    return state?.host === b.id && state.members.length === 1 && state.members[0].userId === b.id;
  }, 5000, 'host succession after reconnect expiry');
  assert.equal(latestState(socketB1).members[0].role, 'host');
  const expiredTicket = await sdk(a.token, '/api/v1/ws-ticket', { method: 'POST', body: { roomId: room1.roomId } });
  assert.equal(expiredTicket.status, 403, expiredTicket.body.toString());

  const staleWsTicket = value(expect(await sdk(b.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: room1.roomId },
  }), 200)).ticket;
  const staleLaunch = await launch(d.cookie, '1.0.0');

  await publish(admin.cookie, await releaseZip('1.0.1'));
  const closed = await socketB1.wait(frame => frame.type === 'room.closed');
  assert.equal(closed.payload.reason, 'RELEASE_CHANGED');
  assert.equal(closed.payload.roomId, room1.roomId);
  await socketB1.waitClosed();

  const staleWsClient = await connectSocket(staleWsTicket);
  const staleWsError = await staleWsClient.wait(frame => frame.type === 'auth.error');
  assert(['UNAUTHENTICATED', 'RELEASE_CHANGED', 'ROOM_CLOSED', 'INVALID_WS_TICKET'].includes(staleWsError.payload.code));
  await staleWsClient.waitClosed();

  const staleExchange = await http(gameOrigin, '/api/v1/launch/exchange', {
    method: 'POST', body: { ticket: staleLaunch.session.ticket, sessionId: staleLaunch.session.id },
  });
  assert([401, 409].includes(staleExchange.status), staleExchange.body.toString());
  assert(['INVALID_LAUNCH_TICKET', 'RELEASE_CHANGED'].includes(value(staleExchange).code));

  const revokedRoom = await sdk(b.token, `/api/v1/rooms/${room1.roomId}`);
  assert.equal(revokedRoom.status, 401, revokedRoom.body.toString());
  assert.equal(value(revokedRoom).code, 'UNAUTHENTICATED');

  const oldLaunch = await http(portal, '/api/v1/games/signal-duel/versions/1.0.0/launch', {
    method: 'POST', cookie: b.cookie, body: {},
  });
  assert.equal(oldLaunch.status, 409, oldLaunch.body.toString());
  assert.equal(value(oldLaunch).code, 'VERSION_LOCKED');
  const newLaunch = await launch(b.cookie, '1.0.1');
  const newExchange = await exchange(newLaunch);
  assert.equal(newExchange.context.release, '1.0.1');
  const newRoom = value(expect(await sdk(newExchange.token, '/api/v1/rooms', { method: 'POST', body: {} }), 200));
  assert.equal(newRoom.release, '1.0.1');
  assert.equal(newRoom.host, b.id);

  const fExchange = await exchange(await launch(f.cookie, '1.0.1'));
  const fJoined = value(expect(await sdk(fExchange.token, '/api/v1/rooms/join', {
    method: 'POST', body: { code: newRoom.joinCode },
  }), 200));
  assert.equal(fJoined.members.length, 2);
  const ticketBNew = value(expect(await sdk(newExchange.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: newRoom.roomId },
  }), 200)).ticket;
  const ticketFNew = value(expect(await sdk(fExchange.token, '/api/v1/ws-ticket', {
    method: 'POST', body: { roomId: newRoom.roomId },
  }), 200)).ticket;
  const socketBNew = await connectSocket(ticketBNew);
  const socketFNew = await connectSocket(ticketFNew);
  await socketBNew.wait(frame => frame.type === 'room.state');
  await socketFNew.wait(frame => frame.type === 'room.state');
  await until(() => latestState(socketFNew)?.members.length === 2 && latestState(socketFNew).members.every(member => member.online), 4000, 'new release room both online');

  const bLeft = value(expect(await sdk(newExchange.token, `/api/v1/rooms/${newRoom.roomId}/leave`, {
    method: 'POST', body: {},
  }), 200));
  assert.equal(bLeft.left, true);
  assert.equal(bLeft.closed, false);
  await until(() => {
    const state = latestState(socketFNew);
    return state?.host === f.id && state.members.length === 1 && state.members[0].role === 'host';
  }, 4000, 'websocket receives promoted host after explicit leave');
  await socketBNew.waitClosed();
  const fHost = value(expect(await sdk(fExchange.token, `/api/v1/rooms/${newRoom.roomId}`), 200));
  assert.equal(fHost.host, f.id);
  assert.equal(fHost.members.length, 1);
  assert.equal(fHost.members[0].role, 'host');
  const fLeft = value(expect(await sdk(fExchange.token, `/api/v1/rooms/${newRoom.roomId}/leave`, {
    method: 'POST', body: {},
  }), 200));
  assert.equal(fLeft.closed, true);
  await socketFNew.waitClosed();
  assert.equal((await sdk(fExchange.token, `/api/v1/rooms/${newRoom.roomId}`)).status, 404);

  console.log('M4 E2E PASS: relay publish/pin lock, invite throttle, capacity, room isolation, WS origin/replay/message limits, reconnect/host succession, explicit leave promotion, and release upgrade invalidation.');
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
