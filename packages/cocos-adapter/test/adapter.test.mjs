import test from 'node:test';
import assert from 'node:assert/strict';
import { createCocosLocalStorageBackupAdapter, registerCocosLocalStorageBackup } from '../dist/index.js';

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
}

test('Cocos adapter snapshots declared keys and restores the same bytes', async () => {
  const db = storage({ 'save-a': '{"level":2}', 'save-b': null, unrelated: 'keep' });
  let restoredSource;
  const adapter = createCocosLocalStorageBackupAdapter({
    storage: db,
    keys: { progress: ['save-a', 'save-b'] },
    onRestored(sourceId) { restoredSource = sourceId; },
  });
  const backup = await adapter.export('progress');
  const envelope = JSON.parse(await backup.text());
  assert.equal(envelope.format, 'gameplatform.cocos-localstorage');
  assert.equal(envelope.sourceId, 'progress');
  assert.deepEqual(envelope.entries, { 'save-a': '{"level":2}', 'save-b': null });

  db.setItem('save-a', '{"level":9}');
  db.setItem('save-b', 'new');
  await adapter.restore('progress', backup);
  assert.equal(db.getItem('save-a'), '{"level":2}');
  assert.equal(db.getItem('save-b'), null);
  assert.equal(db.getItem('unrelated'), 'keep');
  assert.equal(restoredSource, 'progress');
});

test('Cocos adapter rejects other sources and malformed envelopes without writing', async () => {
  const db = storage({ 'save-a': 'keep' });
  const adapter = createCocosLocalStorageBackupAdapter({ storage: db, keys: { progress: ['save-a'] } });
  await assert.rejects(adapter.restore('progress', new Blob(['not json'])), /兼容/);
  await assert.rejects(adapter.restore('other', await adapter.export('progress')), /未声明/);
  const wrong = new Blob([JSON.stringify({ format: 'gameplatform.cocos-localstorage', version: 1, sourceId: 'other', entries: { 'save-a': 'x' } })]);
  await assert.rejects(adapter.restore('progress', wrong), /兼容/);
  assert.equal(db.getItem('save-a'), 'keep');
});

test('Cocos adapter rolls back earlier keys when a write fails', async () => {
  const db = storage({ 'save-a': 'old-a', 'save-b': 'old-b' });
  let failB = true;
  const original = db.setItem;
  db.setItem = (key, value) => {
    if (key === 'save-b' && failB) {
      failB = false;
      throw new Error('quota');
    }
    original(key, value);
  };
  const adapter = createCocosLocalStorageBackupAdapter({ storage: db, keys: { progress: ['save-a', 'save-b'] } });
  const good = new Blob([JSON.stringify({ format: 'gameplatform.cocos-localstorage', version: 1, sourceId: 'progress', entries: { 'save-a': 'new-a', 'save-b': 'new-b' } })]);
  await assert.rejects(adapter.restore('progress', good), /quota/);
  assert.equal(db.getItem('save-a'), 'old-a');
  assert.equal(db.getItem('save-b'), 'old-b');
});

test('registerCocosLocalStorageBackup registers the adapter on the SDK facade', () => {
  let registered;
  const platform = { backup: { registerAdapter(adapter) { registered = adapter; } } };
  const adapter = registerCocosLocalStorageBackup(platform, { storage: storage(), keys: { progress: ['save'] } });
  assert.equal(registered, adapter);
});
