// @static-doc
// 作用：作品详情的“我的游玩”面板：累计时长、最近游玩、成就与当前玩家的备份列表/恢复入口。
//
// ## 契约与约束
// - 使用门户 cookie API；备份内容下载与恢复分开，恢复只在 availability=available 时可点。
// - 缺少 backup/achievements 能力时隐藏对应区块；时长始终标注为估计值。
// @end-static-doc

import { useEffect, useState } from 'react';
import type { Game } from './main';
import { call, download, errorText, size } from './storage';

type Achievement = { id: string; title: string; status: string; unlockedAt: string | null };
type Summary = { playtimeSeconds: number; lastPlayedAt: string | null; active: boolean; achievements: Achievement[] };
type Backup = {
  id: string;
  sourceId: string;
  release: string;
  createdAt: string;
  bytes: number;
  checksum: string | null;
  availability: string;
  state?: string;
  pinned?: boolean;
  notes?: string | null;
};

export type RestoreTarget = { sourceId: string; backupId: string };

const availabilityLabel: Record<string, string> = {
  available: '可用',
  archived: '冷存储',
  restoring: '恢复中',
  pending: '上传中',
  unavailable: '不可用',
};

function duration(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分 ${seconds % 60} 秒`;
}

export function GameActivity({ game, onRestore }: { game: Game; onRestore: (backup: RestoreTarget) => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const hasBackups = game.capabilities?.includes('backup');
  const hasAchievements = game.capabilities?.includes('achievements');

  const refresh = async () => {
    const [activity, list] = await Promise.all([
      call<Summary>(`/games/${game.id}/activity`),
      hasBackups
        ? call<{ backups: Backup[] }>(`/games/${game.id}/backups`)
        : Promise.resolve({ backups: [] as Backup[] }),
    ]);
    setSummary(activity);
    setBackups(list.backups);
  };

  useEffect(() => {
    setSummary(null);
    setBackups([]);
    setNotice('');
    void refresh().catch(error => setNotice(errorText(error)));
  }, [game.id]);

  const action = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setNotice('');
    try {
      await fn();
      await refresh();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const unlocked = summary?.achievements.filter(item => item.unlockedAt).length ?? 0;
  return (
    <div className="activity-area">
      <section className="panel activity-panel">
        <div className="section-head">
          <h2>我的游玩</h2>
          <button className="secondary" disabled={busy} onClick={() => void action(refresh)}>
            刷新
          </button>
        </div>
        {notice && <p className="error" role="alert">{notice}</p>}
        {!summary ? (
          <p className="muted">正在读取游玩记录…</p>
        ) : (
          <>
            <div className="stat-row">
              <div>
                <small>累计游玩</small>
                <strong>{duration(summary.playtimeSeconds)}</strong>
                <span className="muted">按可见页面与有效心跳估计</span>
              </div>
              <div>
                <small>最近游玩</small>
                <strong>{summary.lastPlayedAt ? new Date(summary.lastPlayedAt).toLocaleString() : '尚未游玩'}</strong>
                {summary.active && <span className="ok-pill">正在游玩</span>}
              </div>
              {hasAchievements && (
                <div>
                  <small>成就</small>
                  <strong>{unlocked} / {summary.achievements.length}</strong>
                  <span className="muted">由游戏通过 SDK 幂等解锁</span>
                </div>
              )}
            </div>
            {hasAchievements && (
              <div className="achievements">
                {summary.achievements.length ? summary.achievements.map(item => (
                  <div className={'achievement ' + (item.unlockedAt ? 'unlocked' : '')} key={item.id}>
                    <span className="achievement-mark">{item.unlockedAt ? '✓' : '·'}</span>
                    <div>
                      <strong>{item.title}</strong>
                      <small>
                        {item.id}
                        {item.unlockedAt ? ` · ${new Date(item.unlockedAt).toLocaleString()} 解锁` : ' · 尚未解锁'}
                        {item.status === 'retired' ? ' · 已退役' : ''}
                      </small>
                    </div>
                  </div>
                )) : <p className="muted">该版本尚未声明成就。</p>}
              </div>
            )}
          </>
        )}
      </section>

      {hasBackups && (
        <section className="panel versions backup-panel">
          <div className="section-head">
            <div>
              <h2>我的存档备份</h2>
              <p className="muted">平台保存原始不透明文件；恢复兼容性由游戏自身的适配器判断。</p>
            </div>
            <button className="secondary" disabled={busy} onClick={() => void action(refresh)}>刷新</button>
          </div>
          {backups.length ? backups.map(backup => (
            <div className="version-row" key={backup.id}>
              <div>
                <strong>
                  {backup.sourceId} · {new Date(backup.createdAt).toLocaleString()}
                  {backup.pinned && <span className="pill">已固定</span>}
                </strong>
                <small>
                  v{backup.release} · {size(backup.bytes)} · {availabilityLabel[backup.availability] ?? backup.availability}
                  {backup.checksum ? ` · SHA-256 ${backup.checksum.slice(0, 12)}…` : ''}
                </small>
                {backup.notes && <small>{backup.notes}</small>}
              </div>
              <div className="actions">
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void action(() => download(
                    `/games/${encodeURIComponent(game.id)}/backups/${encodeURIComponent(backup.id)}/content`,
                    `gameplatform-backup-${backup.id}.bin`,
                  ))}
                >
                  下载
                </button>
                <button
                  className="secondary"
                  disabled={busy || backup.availability !== 'available'}
                  title={backup.availability !== 'available' ? '请等待 NAS 恢复后可重试' : '启动游戏并让适配器恢复该存档'}
                  onClick={() => {
                    if (!confirm('恢复存档可能覆盖当前游戏进度。游戏适配器会先校验格式，是否继续？')) return;
                    onRestore({ sourceId: backup.sourceId, backupId: backup.id });
                  }}
                >
                  在游戏中恢复
                </button>
              </div>
            </div>
          )) : (
            <p className="muted">还没有备份。进入游戏后使用存档界面创建一次备份。</p>
          )}
        </section>
      )}
    </div>
  );
}
