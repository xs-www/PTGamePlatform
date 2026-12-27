import test from 'node:test';
import assert from 'node:assert/strict';
import { createGamePlatform } from '../dist/index.js';

const hostOrigin = 'http://portal.test';
const gameOrigin = 'http://signal-duel.localhost:28600';
const query = `gp_nonce=nonce-m4&gp_host=${encodeURIComponent(hostOrigin)}`;
const context = {
  player: { id: 'player-1', displayName: '房主' },
  gameId: 'signal-duel',
  release: '1.0.0',
  sessionId: 'session-m4',
  capabilities: ['rooms', 'realtime'],
  assets: [],
};
const room = {
  roomId: 'room-1',
  gameId: 'signal-duel',
  joinCode: 'ABCD-EFGH-JKLM',
  host: 'player-1',
  members: [{ userId: 'player-1', displayName: '房主', role: 'host', online: false, lastSeenAt: new Date().toISOString() }],
  release: '1.0.0',
  stage: null,
  state: 'open',
  closedReason: null,
  maxPlayers: 2,
  reconnectSeconds: 1,
  maxMessageBytes: 16384,
  messagesPerSecond: 20,
  createdAt: new Date().toISOString(),
};

function makeHarness({ ticketError } = {}) {
  const sockets = [];
  let ticketCount = 0;
  let relayHandler = () => {};
  const h = {
    calls: [],
    states: [],
    messages: [],
    sockets,
    onRelay(handler) {
      relayHandler = handler;
    },
  };
  class MockSocket {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.harness = h;
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.closed = null;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      sockets.push(this);
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.({ type: 'open' });
      });
    }
    send(data) {
      const frame = JSON.parse(data);
      this.sent.push(frame);
      queueMicrotask(() => {
        if (frame.type === 'auth') this.harness.onAuth(this, frame);
        else if (frame.type === 'relay') relayHandler(this, frame);
      });
    }
    close(code = 1000, reason = '') {
      this.closed = { code, reason };
      if (this.readyState === 3) return;
      this.readyState = 3;
      queueMicrotask(() => this.onclose?.({ code, reason }));
    }
    serverSend(frame) {
      queueMicrotask(() => {
        if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) });
      });
    }
    serverClose(code, reason) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      queueMicrotask(() => this.onclose?.({ code, reason }));
    }
  }
  const listeners = [];
  const sentToHost = [];
  const parent = { postMessage: message => sentToHost.push(message) };
  const location = { origin: gameOrigin, href: `${gameOrigin}/client/index.html?${query}`, search: `?${query}` };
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
    h.calls.push({ url: String(url), init });
    const target = new URL(String(url));
    if (target.pathname === '/api/v1/launch/exchange') {
      return Response.json({
        token: 'sdk-token',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        heartbeatIntervalMs: 30_000,
        context,
      });
    }
    if (target.pathname === '/api/v1/rooms' && init.method === 'POST') return Response.json(room);
    if (target.pathname === '/api/v1/ws-ticket') {
      if (ticketError) return Response.json(ticketError, { status: ticketError.status ?? 409 });
      const ticket = `ticket-${++ticketCount}`;
      return Response.json({ ticket, expiresAt: new Date(Date.now() + 10_000).toISOString() });
    }
    if (target.pathname === '/api/v1/rooms/room-1/leave') return Response.json({ roomId: 'room-1', left: true, closed: true });
    return Response.json({});
  };
  h.client = createGamePlatform({
    window: win,
    location,
    fetch: fetcher,
    webSocket: MockSocket,
    randomUUID: () => `request-${++sequence}`,
    readyTimeoutMs: 1000,
  });
  h.onAuth = (ws, frame) => {
    if (ticketError) return;
    assert.equal(frame.protocol, 'gp.v1');
    assert.match(frame.ticket, /^ticket-/);
    ws.serverSend({ protocol: 'gp.v1', type: 'room.state', payload: room });
  };
  h.client.rooms.onState(value => h.states.push(value));
  h.client.realtime.onMessage(value => h.messages.push(value));
  h.host = data => {
    for (const listener of [...listeners]) listener({ origin: hostOrigin, source: parent, data });
  };
  h.ready = async () => {
    const ready = h.client.ready();
    h.host({
      protocol: 'gp.v1',
      requestId: 'launch',
      type: 'gp.host.launch',
      nonce: 'nonce-m4',
      payload: { ticket: 'launch-ticket', sessionId: context.sessionId },
    });
    await ready;
  };
  return h;
}

async function waitFor(predicate, timeout = 1500) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting for SDK state');
}

test('create exchanges a one-time WS ticket, authenticates and relays opaque game messages', async () => {
  const h = makeHarness();
  await h.ready();
  h.onRelay((ws, frame) => {
    ws.serverSend({
      protocol: 'gp.v1',
      type: 'room.message',
      payload: {
        roomId: 'room-1',
        seq: 1,
        senderId: 'player-2',
        senderName: '朋友',
        type: frame.payload.type,
        payload: frame.payload.payload,
        sentAt: new Date().toISOString(),
      },
    });
    ws.serverSend({ protocol: 'gp.v1', type: 'relay.ack', requestId: frame.requestId, payload: { seq: 1 } });
  });
  try {
    const created = await h.client.rooms.create();
    assert.equal(created.connection, 'connected');
    assert.equal(h.states.at(-1).connection, 'connected');
    const ws = h.sockets[0];
    assert.equal(ws.url, 'ws://signal-duel.localhost:28600/api/v1/ws');
    assert.deepEqual(ws.sent[0], { protocol: 'gp.v1', type: 'auth', ticket: 'ticket-1' });
    assert.equal(h.calls.some(call => call.url.endsWith('/ws-ticket')), true);
    assert.equal(h.calls.filter(call => call.url.endsWith('/ws-ticket')).length, 1);
    const ticketCall = h.calls.find(call => call.url.endsWith('/ws-ticket'));
    assert.equal(ticketCall.init.headers.Authorization, 'Bearer sdk-token');
    assert.deepEqual(JSON.parse(ticketCall.init.body), { roomId: 'room-1' });

    await h.client.realtime.send('move', { cell: 4 });
    assert.equal(h.messages.length, 1);
    assert.equal(h.messages[0].senderId, 'player-2');
    assert.deepEqual(h.messages[0].payload, { cell: 4 });
    const relayFrame = ws.sent.find(frame => frame.type === 'relay');
    assert.deepEqual(relayFrame.payload, { type: 'move', payload: { cell: 4 } });
    assert.equal('senderId' in relayFrame.payload, false);

    h.onRelay((_socket, frame) => {
      _socket.serverSend({
        protocol: 'gp.v1',
        type: 'relay.error',
        requestId: frame.requestId,
        payload: { code: 'RATE_LIMITED', message: '消息发送过于频繁' },
      });
    });
    await assert.rejects(h.client.realtime.send('move', { cell: 5 }), error => error.code === 'RATE_LIMITED');
  } finally {
    h.client.close();
  }
});

test('an unexpected socket close reconnects within the room window and room.closed stops retry', async () => {
  const h = makeHarness();
  await h.ready();
  try {
    await h.client.rooms.create();
    const first = h.sockets[0];
    first.serverClose(1006, 'network');
    await waitFor(() => h.states.some(value => value.connection === 'reconnecting'));
    await waitFor(() => h.sockets.length === 2 && h.states.at(-1).connection === 'connected');
    assert.equal(h.calls.filter(call => call.url.endsWith('/ws-ticket')).length, 2);
    assert.deepEqual(h.sockets[1].sent[0], { protocol: 'gp.v1', type: 'auth', ticket: 'ticket-2' });

    h.sockets[1].serverSend({
      protocol: 'gp.v1',
      type: 'room.closed',
      payload: { roomId: 'room-1', reason: 'RELEASE_CHANGED' },
    });
    await waitFor(() => h.states.at(-1).state === 'closed');
    assert.equal(h.states.at(-1).closedReason, 'RELEASE_CHANGED');
    h.sockets[1].serverClose(4002, 'ROOM_CLOSED');
    const tickets = h.calls.filter(call => call.url.endsWith('/ws-ticket')).length;
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(h.calls.filter(call => call.url.endsWith('/ws-ticket')).length, tickets);
    assert.equal(h.sockets.length, 2);
    await assert.rejects(h.client.realtime.send('move', { cell: 0 }), /尚未连接房间/);
  } finally {
    h.client.close();
  }
});

test('leave closes the socket, emits LEFT and does not schedule reconnect', async () => {
  const h = makeHarness();
  await h.ready();
  try {
    await h.client.rooms.create();
    await h.client.rooms.leave();
    assert.equal(h.calls.some(call => call.url.endsWith('/rooms/room-1/leave')), true);
    assert.equal(h.states.at(-1).state, 'closed');
    assert.equal(h.states.at(-1).closedReason, 'LEFT');
    assert.equal(h.sockets[0].closed?.code, 1000);
    const tickets = h.calls.filter(call => call.url.endsWith('/ws-ticket')).length;
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(h.calls.filter(call => call.url.endsWith('/ws-ticket')).length, tickets);
    await assert.rejects(h.client.realtime.send('move', { cell: 0 }), /尚未连接房间/);
  } finally {
    h.client.close();
  }
});

test('terminal ticket rejection marks the local room closed', async () => {
  const h = makeHarness({ ticketError: { code: 'RELEASE_CHANGED', message: '已更新', status: 409 } });
  await h.ready();
  try {
    const info = await h.client.rooms.create();
    assert.equal(info.state, 'closed');
    assert.equal(info.closedReason, 'RELEASE_CHANGED');
    assert.equal(h.sockets.length, 0);
  } finally {
    h.client.close();
  }
});

test('a replaced socket closes locally instead of fighting a newer connection', async () => {
  const h = makeHarness();
  await h.ready();
  try {
    await h.client.rooms.create();
    h.sockets[0].serverClose(4001, 'REPLACED');
    await waitFor(() => h.states.at(-1).connection === 'closed');
    assert.equal(h.states.at(-1).closedReason, 'REPLACED');
    const tickets = h.calls.filter(call => call.url.endsWith('/ws-ticket')).length;
    await new Promise(resolve => setTimeout(resolve, 320));
    assert.equal(h.calls.filter(call => call.url.endsWith('/ws-ticket')).length, tickets);
    assert.equal(h.sockets.length, 1);
  } finally {
    h.client.close();
  }
});
