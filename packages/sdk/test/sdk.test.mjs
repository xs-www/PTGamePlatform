import test from 'node:test';
import assert from 'node:assert/strict';
import { createGamePlatform } from '../dist/index.js';

const hostOrigin = 'http://portal.test';
const gameOrigin = 'http://game.localhost:28600';
const query = `gp_nonce=nonce-1&gp_host=${encodeURIComponent(hostOrigin)}`;
const context = {
  player: { id: 'player-1', displayName: '玩家' },
  gameId: 'signal-puzzle',
  release: '1.0.0',
  sessionId: 'session-1',
  capabilities: ['backup', 'achievements'],
  assets: [{ id: 'shared-pack', version: '2.0.0' }],
};

function harness(respond = async () => new Response('{}')) {
  const listeners = [];
  const sent = [];
  const calls = [];
  const parent = {
    postMessage(message, targetOrigin) {
      sent.push({ message, targetOrigin });
    },
  };
  const location = {
    origin: gameOrigin,
    href: `${gameOrigin}/client/index.html?${query}`,
    search: `?${query}`,
  };
  const win = {
    parent,
    location,
    addEventListener(type, listener) {
      if (type === 'message') listeners.push(listener);
    },
    removeEventListener(type, listener) {
      if (type !== 'message') return;
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  let sequence = 0;
  const fetcher = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return respond(new URL(String(url)), init);
  };
  const client = createGamePlatform({
    window: win,
    location,
    fetch: fetcher,
    randomUUID: () => `request-${++sequence}`,
    readyTimeoutMs: 1000,
  });
  return {
    client,
    sent,
    calls,
    listeners,
    parent,
    host(data, { origin = hostOrigin, source = parent } = {}) {
      for (const listener of [...listeners]) listener({ origin, source, data });
    },
  };
}

function launchEnvelope(nonce = 'nonce-1', ticket = 'launch-ticket') {
  return {
    protocol: 'gp.v1',
    requestId: 'launch-request',
    type: 'gp.host.launch',
    nonce,
    payload: { ticket, sessionId: context.sessionId },
  };
}

async function readyClient(respond) {
  const h = harness(respond);
  const ready = h.client.ready();
  assert.equal(h.sent.length > 0, true);
  assert.equal(h.sent[0].targetOrigin, hostOrigin);
  assert.equal(h.sent[0].message.protocol, 'gp.v1');
  assert.equal(h.sent[0].message.type, 'gp.sdk.ready');
  assert.equal(h.sent[0].message.nonce, 'nonce-1');
  assert.equal(JSON.stringify(h.sent[0].message).includes('ticket'), false);
  h.host(launchEnvelope());
  await ready;
  return h;
}

function baseResponse(url) {
  if (url.pathname === '/api/v1/launch/exchange') {
    return new Response(JSON.stringify({
      token: 'session-token',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      heartbeatIntervalMs: 30_000,
      context,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
}

test('handshake verifies host origin, source and nonce; token stays in request headers', async () => {
  const h = harness(async url => baseResponse(url));
  try {
    const ready = h.client.ready();
    h.host(launchEnvelope('nonce-1'), { origin: 'http://evil.test' });
    h.host(launchEnvelope('wrong-nonce'));
    h.host(launchEnvelope('nonce-1'), { source: {} });
    await Promise.resolve();
    assert.equal(h.calls.length, 0);
    h.host(launchEnvelope('nonce-1'));
    const value = await ready;
    assert.deepEqual(value, context);
    assert.equal(h.calls.length, 1);
    const exchange = h.calls[0];
    assert.equal(exchange.url, `${gameOrigin}/api/v1/launch/exchange`);
    assert.equal(exchange.init.method, 'POST');
    assert.equal(exchange.init.credentials, 'omit');
    assert.deepEqual(JSON.parse(exchange.init.body), { ticket: 'launch-ticket', sessionId: 'session-1' });
    assert.equal(h.sent.some(item => item.message.type === 'gp.sdk.initialized'), true);

    h.calls.length = 0;
    const response = await h.client.achievements.list();
    assert.deepEqual(response, []);
    const list = h.calls[0];
    assert.equal(list.url, `${gameOrigin}/api/v1/achievements`);
    assert.equal(list.init.headers.Authorization, 'Bearer session-token');
    assert.equal(list.init.credentials, 'omit');
    assert.equal(JSON.stringify(h.sent).includes('session-token'), false);
  } finally {
    h.client.close();
  }
});

test('backup adapter round-trip uses upload token separately from the in-memory session token', async () => {
  const exported = new Blob(['{"version":1,"moves":3}'], { type: 'application/json' });
  let restored;
  let mockUrl;
  const respond = async (url, init) => {
    if (url.pathname === '/api/v1/launch/exchange') return baseResponse(url);
    if (url.pathname === '/api/v1/backups' && init.method === 'POST') {
      return new Response(JSON.stringify({ backupId: 'backup-1', uploadToken: 'upload-token' }), { status: 200 });
    }
    if (url.pathname === '/api/v1/backups/backup-1/content' && init.method === 'PUT') {
      return new Response(JSON.stringify({ id: 'backup-1', state: 'ready' }), { status: 200 });
    }
    if (url.pathname === '/api/v1/backups' && init.method === 'GET') {
      return new Response(JSON.stringify({
        backups: [{ id: 'backup-1', sourceId: 'progress', release: '1.0.0', createdAt: new Date().toISOString(), bytes: 25, checksum: 'a'.repeat(64), availability: 'available' }],
      }), { status: 200 });
    }
    if (url.pathname === '/api/v1/backups/backup-1/content' && (init.method ?? 'GET') === 'GET') {
      return new Response('opaque-original-bytes', { status: 200 });
    }
    throw new Error('Unexpected request: ' + url.pathname + ' ' + (init.method ?? 'GET'));
  };
  const h = await readyClient(respond);
  try {
    h.client.backup.registerAdapter({
      async export(sourceId) {
        assert.equal(sourceId, 'progress');
        return exported;
      },
      async restore(sourceId, payload) {
        assert.equal(sourceId, 'progress');
        restored = await payload.text();
      },
    });
    h.calls.length = 0;
    const created = await h.client.backup.create('progress');
    assert.deepEqual(created, { backupId: 'backup-1' });
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].init.headers.Authorization, 'Bearer upload-token');
    assert.equal(h.calls[1].init.headers.Authorization === 'Bearer session-token', false);
    assert.equal(h.calls[1].init.body, exported);
    assert.equal(h.calls[1].init.credentials, 'omit');

    const backups = await h.client.backup.list('progress');
    assert.equal(backups.length, 1);
    assert.equal(backups[0].id, 'backup-1');
    assert.match(h.calls[2].url, /\/api\/v1\/backups\?sourceId=progress$/);
    await h.client.backup.restore('progress', 'backup-1');
    assert.equal(restored, 'opaque-original-bytes');
    mockUrl = h.calls[3].url;
    assert.match(mockUrl, /\/api\/v1\/backups\/backup-1\/content$/);
    assert.equal(h.calls[3].init.headers.Authorization, 'Bearer session-token');
  } finally {
    h.client.close();
  }
});

test('asset resolution uses declared versions and rejects traversal', async () => {
  const h = await readyClient(async url => baseResponse(url));
  try {
    const resolved = h.client.assets.resolve('shared-pack', 'cover.png');
    assert.equal(resolved, `${gameOrigin}/api/v1/runtime/signal-puzzle/1.0.0/assets/shared-pack/2.0.0/cover.png`);
    assert.throws(() => h.client.assets.resolve('shared-pack', '../secret'), /素材相对路径无效/);
    assert.throws(() => h.client.assets.resolve('unknown-pack', 'cover.png'), /未声明/);
  } finally {
    h.client.close();
  }
});

test('ready rejects a missing host configuration without leaking timers', async () => {
  const listeners = [];
  const parent = { postMessage() {} };
  const win = {
    parent,
    location: { origin: gameOrigin, href: `${gameOrigin}/client/index.html`, search: '' },
    addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
    removeEventListener() {},
  };
  const client = createGamePlatform({ window: win, location: win.location, fetch: async () => new Response('{}'), readyTimeoutMs: 20 });
  await assert.rejects(client.ready(), /gp_host/);
  client.close();
  assert.equal(listeners.length, 0);
});
