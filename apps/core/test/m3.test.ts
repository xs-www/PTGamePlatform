import test from 'node:test';
import assert from 'node:assert/strict';
import { dailySeconds, mergeWindows, totalSeconds } from '../src/playtime';

const at = (iso: string) => new Date(iso);

test('overlapping and adjacent heartbeat windows merge and never double count', () => {
  const windows = [
    { start: at('2026-12-26T00:00:00.000Z'), end: at('2026-12-26T00:00:30.000Z') },
    { start: at('2026-12-26T00:00:15.000Z'), end: at('2026-12-26T00:00:45.000Z') },
    { start: at('2026-12-26T00:00:45.000Z'), end: at('2026-12-26T00:01:15.000Z') },
  ];
  const merged = mergeWindows(windows);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]!.start.toISOString(), '2026-12-26T00:00:00.000Z');
  assert.equal(merged[0]!.end.toISOString(), '2026-12-26T00:01:15.000Z');
  assert.equal(totalSeconds(windows), 75);
});

test('duplicate sessions for one player/game union rather than sum', () => {
  const first = { start: at('2026-12-26T01:00:00.000Z'), end: at('2026-12-26T01:01:00.000Z') };
  const second = { start: at('2026-12-26T01:00:05.000Z'), end: at('2026-12-26T01:00:55.000Z') };
  assert.equal(totalSeconds([first, second]), 60);
});

test('daily totals split at UTC midnight before rounding', () => {
  const windows = [
    { start: at('2026-12-26T23:59:40.500Z'), end: at('2026-12-27T00:00:20.000Z') },
    { start: at('2026-12-26T23:59:50.000Z'), end: at('2026-12-26T23:59:59.000Z') },
  ];
  const days = dailySeconds(windows);
  assert.equal(days.get('2026-12-26'), 19);
  assert.equal(days.get('2026-12-27'), 20);
  assert.deepEqual([...dailySeconds([]).keys()], []);
});

test('empty and reversed windows are ignored', () => {
  assert.equal(totalSeconds([{ start: at('2026-12-26T01:00:00.000Z'), end: at('2026-12-26T01:00:00.000Z') }]), 0);
  assert.equal(totalSeconds([{ start: at('2026-12-26T01:00:01.000Z'), end: at('2026-12-26T01:00:00.000Z') }]), 0);
});
