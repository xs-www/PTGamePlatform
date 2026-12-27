import test from 'node:test';
import assert from 'node:assert/strict';
import { capabilitiesOf, roomSettings, type ReleaseManifest } from '../src/manifest';
import { formatInviteCode, generateInviteCode, normalizeInviteCode } from '../src/rooms.service';
import { runtimeOrigin } from '../src/runtime-origin';

const relay = {
  id: 'signal-duel',
  version: '1.0.0',
  title: '信号对决',
  engine: 'html5',
  mode: 'relay',
  cover: 'metadata/cover.png',
  client: { entry: 'client/index.html', devices: ['desktop'], launchModes: ['embedded'] },
  sdkVersion: '1.0.0',
  capabilities: ['rooms', 'realtime', 'unknown'],
  room: { maxPlayers: 2, reconnectSeconds: 20, maxMessageBytes: 4096, messagesPerSecond: 8 },
} satisfies ReleaseManifest;

test('room settings keep manifest overrides and protocol defaults', () => {
  assert.deepEqual(roomSettings(relay), {
    maxPlayers: 2,
    reconnectSeconds: 20,
    maxMessageBytes: 4096,
    messagesPerSecond: 8,
    provider: 'platform',
  });
  const bare = { ...relay, room: undefined } as ReleaseManifest;
  assert.deepEqual(roomSettings(bare), {
    maxPlayers: 4,
    reconnectSeconds: 30,
    maxMessageBytes: 16384,
    messagesPerSecond: 20,
    provider: 'platform',
  });
});

test('M4 capability filtering exposes relay and excludes unknown capabilities', () => {
  assert.deepEqual(capabilitiesOf(relay), ['rooms', 'realtime']);
  assert.deepEqual(capabilitiesOf({ ...relay, capabilities: ['backup', 'achievements', 'rooms', 'realtime'] }), [
    'backup',
    'achievements',
    'rooms',
    'realtime',
  ]);
});

test('invite codes use the unambiguous alphabet and normalize display separators', () => {
  for (let i = 0; i < 40; i++) assert.match(generateInviteCode(), /^[A-HJ-NP-Z2-9]{12}$/);
  assert.equal(normalizeInviteCode(' abcd-efgh jklm '), 'ABCDEFGHJKLM');
  assert.equal(formatInviteCode('abcdefghjklm'), 'ABCD-EFGH-JKLM');
});

test('runtime origin uses a game subdomain on the shared gateway port', () => {
  const previous = { scheme: process.env.GAME_SCHEME, domain: process.env.GAME_DOMAIN_SUFFIX, port: process.env.GAME_PORT };
  try {
    process.env.GAME_SCHEME = 'http';
    process.env.GAME_DOMAIN_SUFFIX = '192.168.1.50.nip.io';
    process.env.GAME_PORT = '28600';
    assert.equal(runtimeOrigin('signal-duel'), 'http://signal-duel.192.168.1.50.nip.io:28600');
    assert.throws(() => runtimeOrigin('Bad_ID'), /Invalid game id/);
  } finally {
    for (const [key, value] of Object.entries({
      GAME_SCHEME: previous.scheme,
      GAME_DOMAIN_SUFFIX: previous.domain,
      GAME_PORT: previous.port,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
