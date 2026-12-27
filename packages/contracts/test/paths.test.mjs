import test from 'node:test';
import assert from 'node:assert/strict';
import { safeRelativePath, inspectEntries, checkManifestSemantics } from '../src/index.mjs';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../examples/signal-puzzle/', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const relayRoot = fileURLToPath(new URL('../../../examples/signal-duel/', import.meta.url));
const relay = JSON.parse(readFileSync(join(relayRoot, 'manifest.json'), 'utf8'));
const stationRoot = fileURLToPath(new URL('../../../examples/signal-station/', import.meta.url));
const station = JSON.parse(readFileSync(join(stationRoot, 'manifest.json'), 'utf8'));
const file = (path, bytes = 1) => ({ path, bytes, type: 'file' });
const dir = (path) => ({ path, bytes: 0, type: 'directory' });

test('valid portable paths and zero-byte file', () => {
  assert.equal(safeRelativePath('client/素材/图像.png'), 'client/素材/图像.png');
  const result = inspectEntries([dir('client'), file('client/a.txt', 0)]);
  assert.equal(result.bytes, 0);
  assert(result.files.has('client/a.txt'));
});
for (const path of ['../x','a/../../x','/etc/passwd','C:/a','a\\b','a//b','a/./b','a/','a/NUL.txt','COM1','a/aux','a/b.','a/b ','a\u0000b','a:b','e\u0301.png','a?b']) {
  test(`reject unsafe path ${JSON.stringify(path)}`, () => assert.throws(() => safeRelativePath(path), /UNSAFE_PATH/));
}
test('case collision and duplicates', () => {
  assert.throws(() => inspectEntries([file('Client/a'), file('client/A')]), /DUPLICATE_PATH/);
  assert.throws(() => inspectEntries([file('Client/a'), file('client/b')]), /CASE_COLLISION/);
  assert.throws(() => inspectEntries([file('a'), file('a')]), /DUPLICATE_PATH/);
});
test('file ancestor collision in either order', () => {
  for (const list of [[file('a'),file('a/b')],[file('a/b'),file('a')],[dir('a'),file('A/b')]]) assert.throws(() => inspectEntries(list), /PATH_PREFIX_CONFLICT/);
});
test('reject link, special entry and invalid byte count', () => {
  for (const type of ['symlink','hardlink','device']) assert.throws(() => inspectEntries([{path:'a',bytes:1,type}]), /UNSAFE_ENTRY_TYPE/);
  for (const n of [-1,0.5,Infinity,NaN]) assert.throws(() => inspectEntries([file('a',n)]), /FILE_LIMIT/);
});
test('quota checks', () => {
  const limits = { maxEntries: 2, maxBytes: 10, maxFileBytes: 8 };
  assert.throws(() => inspectEntries([file('a'), file('b'),file('c')], limits), /ENTRY_LIMIT/);
  assert.throws(() => inspectEntries([file('a',9)], limits), /FILE_LIMIT/);
  assert.throws(() => inspectEntries([file('a',8),file('b',3)], limits), /PACKAGE_LIMIT/);
});
function walk(folder) {
  return readdirSync(folder).flatMap(name => {
    const path = join(folder,name); const info = lstatSync(path);
    const entry = { path: relative(root,path).split(sep).join('/'), bytes: info.isDirectory() ? 0 : info.size, type: info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'special' };
    return info.isDirectory() ? [entry,...walk(path)] : [entry];
  });
}
function listFiles(base, folder = base) {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? listFiles(base, path) : [relative(base, path).split(sep).join('/')];
  });
}
test('actual example files satisfy semantic and quota checks', () => {
  const {files} = inspectEntries(walk(root));
  assert(checkManifestSemantics(manifest,files));
});
test('relay example requires rooms, realtime and the platform provider', () => {
  const files = new Set(['manifest.json', relay.client.entry, relay.cover]);
  assert(checkManifestSemantics(relay, files));
  assert.throws(() => checkManifestSemantics({...relay,capabilities:['rooms']},files), /RELAY_CAPABILITIES_REQUIRED/);
  assert.throws(() => checkManifestSemantics({...relay,capabilities:['realtime']},files), /RELAY_CAPABILITIES_REQUIRED/);
  assert.throws(() => checkManifestSemantics({...relay,room:{...relay.room,provider:'game'}},files), /RELAY_PROVIDER_UNSUPPORTED/);
});
test('dedicated example carries server build context and semantic checks', () => {
  const files = new Set(listFiles(stationRoot));
  assert(files.has('server/Dockerfile'));
  assert(checkManifestSemantics(station, files));
  assert.throws(() => checkManifestSemantics({ ...station, mode: 'relay', capabilities: ['rooms', 'realtime'], room: { provider: 'platform' } }, files), /UNEXPECTED_SERVER_FILES/);
});
test('missing entry, unsafe cover, Godot gating, extra server', () => {
  const {files} = inspectEntries(walk(root));
  assert.throws(() => checkManifestSemantics({...manifest,client:{...manifest.client,entry:'client/missing.html'}},files), /MISSING_OR_INVALID_FILE/);
  assert.throws(() => checkManifestSemantics({...manifest,cover:'../cover.png'},files), /UNSAFE_PATH/);
  assert.throws(() => checkManifestSemantics({...manifest,engine:'godot'},files), /ENGINE_NOT_ENABLED/);
  assert(checkManifestSemantics({...manifest,engine:'godot'},files,{allowGodot:true}));
  assert.throws(() => checkManifestSemantics(manifest,new Set([...files,'server/Dockerfile'])), /UNEXPECTED_SERVER_FILES/);
});
test('backup path and volume declarations', () => {
  const {files} = inspectEntries(walk(root));
  assert.throws(() => checkManifestSemantics({...manifest,backup:{sources:[{id:'save',kind:'browser',path:'../x'}]}},files), /UNSAFE_PATH/);
  assert.throws(() => checkManifestSemantics({...manifest,backup:{sources:[{id:'save',kind:'volume',volumeId:'world',path:'saves'}]}},files), /BACKUP_MODE_MISMATCH/);
  assert.throws(() => checkManifestSemantics({...manifest,mode:'dedicated',server:{volumes:[]},backup:{sources:[{id:'save',kind:'volume',volumeId:'world',path:'saves'}]}},files), /UNDECLARED_VOLUME/);
});
