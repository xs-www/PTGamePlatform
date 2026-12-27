// @static-doc
// 作用：游玩时长纯计算：合并重叠/相邻区间、累计秒数并按 UTC 日拆账。
//
// ## 契约与约束
// - 输入窗口先合并再求和，单用户多会话重叠不会被重复计时。
// - dailySeconds 在 UTC 午夜切分后再向下取整；调用方负责仅写入服务器确认的窗口。
// @end-static-doc

export type TimeWindow = { start: Date; end: Date };

/**
 * Merge overlapping or adjacent one-shot windows. Used both for a single
 * session's credited total and for the user/game union across devices.
 */
export function mergeWindows(windows: readonly TimeWindow[]): TimeWindow[] {
  const ordered = windows
    .filter(window => window.end.getTime() > window.start.getTime())
    .map(window => ({ start: window.start.getTime(), end: window.end.getTime() }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const current of ordered) {
    const previous = merged[merged.length - 1];
    if (previous && current.start <= previous.end) previous.end = Math.max(previous.end, current.end);
    else merged.push({ ...current });
  }
  return merged.map(window => ({ start: new Date(window.start), end: new Date(window.end) }));
}

export function totalSeconds(windows: readonly TimeWindow[]): number {
  return Math.floor(mergeWindows(windows).reduce((total, window) => total + window.end.getTime() - window.start.getTime(), 0) / 1000);
}

/**
 * Split merged windows at UTC midnights before rounding to whole seconds.
 * Daily totals are authoritative for the portal summary; a session's
 * credited_seconds is its own (non-cross-session) estimate.
 */
export function dailySeconds(windows: readonly TimeWindow[]): Map<string, number> {
  const milliseconds = new Map<string, number>();
  for (const window of mergeWindows(windows)) {
    let cursor = window.start.getTime();
    const end = window.end.getTime();
    while (cursor < end) {
      const date = new Date(cursor);
      const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
      const nextMidnight = dayStart + 86_400_000;
      const pieceEnd = Math.min(end, nextMidnight);
      const key = new Date(dayStart).toISOString().slice(0, 10);
      milliseconds.set(key, (milliseconds.get(key) ?? 0) + pieceEnd - cursor);
      cursor = pieceEnd;
    }
  }
  return new Map([...milliseconds].map(([day, ms]) => [day, Math.floor(ms / 1000)]));
}
