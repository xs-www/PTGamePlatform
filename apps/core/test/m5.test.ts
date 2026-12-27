import test from 'node:test';
import assert from 'node:assert/strict';
import { extract } from 'tar-stream';
import { buildServerContext } from '../src/deployment.service';
import type { ReleaseManifest } from '../src/manifest';

const manifest = {
  id: 'signal-station',
  version: '1.0.0',
  title: '信号站',
  engine: 'html5',
  mode: 'dedicated',
  cover: 'metadata/cover.png',
  client: { entry: 'client/index.html', devices: ['desktop'], launchModes: ['embedded'] },
  sdkVersion: '1.0.0',
  capabilities: ['achievements'],
  server: {
    source: { type: 'build', context: 'server', dockerfile: 'server/Dockerfile' },
    port: 8080,
    healthPath: '/healthz',
    protocolVersion: '1',
  },
} satisfies ReleaseManifest;

async function unpack(tar: Buffer) {
  const files = new Map<string, string>();
  const archive = extract();
  archive.on('entry', (header, stream, next) => {
    const chunks: Buffer[] = [];
    stream.on('data', chunk => chunks.push(Buffer.from(chunk)));
    stream.on('end', () => {
      files.set(header.name, Buffer.concat(chunks).toString('utf8'));
      next();
    });
    stream.resume();
  });
  await new Promise<void>((resolve, reject) => {
    archive.on('finish', resolve);
    archive.on('error', reject);
    archive.end(tar);
  });
  return files;
}

test('dedicated build context contains only server files at context root', async () => {
  const result = await buildServerContext(manifest, [
    { path: 'manifest.json', data: Buffer.from('{}') },
    { path: 'client/index.html', data: Buffer.from('<html>') },
    { path: 'server/Dockerfile', data: Buffer.from('FROM node:22\n') },
    { path: 'server/server.mjs', data: Buffer.from('console.log(1)\n') },
  ]);
  assert.equal(result.dockerfile, 'Dockerfile');
  const files = await unpack(result.tar);
  assert.deepEqual([...files.keys()].sort(), ['Dockerfile', 'server.mjs']);
  assert.match(files.get('Dockerfile')!, /FROM node/);
  assert.equal(files.has('manifest.json'), false);
  assert.equal(files.has('client/index.html'), false);
});

test('build context rejects missing Dockerfile and non-build source modes', async () => {
  await assert.rejects(
    buildServerContext(manifest, [{ path: 'server/server.mjs', data: Buffer.from('x') }]),
    /Dockerfile|构建上下文/,
  );
  const image = { ...manifest, server: { ...manifest.server, source: { type: 'registry', image: 'repo@sha256:' + 'a'.repeat(64) } } } as ReleaseManifest;
  await assert.rejects(buildServerContext(image, []), /只支持 Dockerfile/);
});
