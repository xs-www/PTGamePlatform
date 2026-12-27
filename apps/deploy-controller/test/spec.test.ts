import test from 'node:test';
import assert from 'node:assert/strict';
import { validateServerSpec } from '../src/spec';

const valid = {
  port: 8080,
  healthPath: '/healthz',
  protocolVersion: '1',
  volumes: [{ id: 'world', mountPath: '/app/data' }],
  database: { type: 'postgres', optional: false },
  resources: { cpu: 2, memoryMiB: 256 },
  migration: { strategy: 'manual-or-hook' },
};

test('server descriptor is normalized to the M5 allowlist with defaults', () => {
  assert.deepEqual(validateServerSpec(valid), {
    port: 8080,
    healthPath: '/healthz',
    protocolVersion: '1',
    volumes: [{ id: 'world', mountPath: '/app/data' }],
    database: { type: 'postgres', optional: false },
    resources: { cpu: 2, memoryMiB: 256 },
    migration: { strategy: 'manual-or-hook' },
  });
  assert.deepEqual(validateServerSpec({ port: 8080, healthPath: '/healthz', protocolVersion: '1' }), {
    port: 8080,
    healthPath: '/healthz',
    protocolVersion: '1',
    volumes: [],
    database: { type: 'none', optional: false },
    resources: { cpu: 2, memoryMiB: 1024 },
    migration: { strategy: 'none' },
  });
});

test('Docker-dangerous fields, unsafe volumes and invalid bounds are rejected', () => {
  for (const extra of ['privileged', 'networkMode', 'hostPath', 'ports', 'capAdd', 'devices', 'binds']) {
    assert.throws(() => validateServerSpec({ ...valid, [extra]: true }), /unsupported field/);
  }
  assert.throws(() => validateServerSpec({ ...valid, volumes: [{ id: 'world', mountPath: '/etc/passwd' }] }), /under \/app/);
  assert.throws(() => validateServerSpec({ ...valid, volumes: [{ id: 'world', mountPath: '/app/a' }, { id: 'other', mountPath: '/app/a/b' }] }), /overlapping/);
  assert.throws(() => validateServerSpec({ ...valid, port: 70000 }), /port invalid/);
  assert.throws(() => validateServerSpec({ ...valid, healthPath: 'healthz' }), /healthPath invalid/);
  assert.throws(() => validateServerSpec({ ...valid, resources: { cpu: 0 } }), /resources.cpu invalid/);
  assert.throws(() => validateServerSpec({ ...valid, resources: { memoryMiB: 1 } }), /resources.memoryMiB invalid/);
  assert.throws(() => validateServerSpec({ ...valid, database: { type: 'mysql' } }), /database.type invalid/);
});
