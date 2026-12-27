// @static-doc
// 作用：React 门户主界面：登录/游戏库/详情/版本/管理视图，并挂载 M3 活动面板、M4/M5 服务标识与播放壳。
//
// ## 契约与约束
// - Playing 状态持有启动会话；点击游玩只从 launchVersion 获取 LaunchSession 后进入 Player。
// - 详情页在游戏声明 backup/achievements 时显示对应入口；恢复备份用当前详情版本重新启动。
// - 联网/独立服务游戏全部入口只使用 active 版本；维护期显示原因，版本面板不提供固定或历史版本启动。
// @end-static-doc

import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { Assets, StorageAdmin, Versions, launchVersion } from './storage';
import type { LaunchSession } from './storage';
import { Player, type RestoreRequest } from './player';
import { GameActivity, type RestoreTarget } from './activity';

export type User = { id: string; username: string; displayName: string; role: string };
export type Game = {
  id: string;
  title: string;
  description: string;
  tags: string[];
  version: string;
  engine?: string;
  mode?: string;
  devices: string[];
  launchModes: string[];
  cover: string;
  screenshots: string[];
  entry: string;
  favorite: boolean;
  assets?: { id: string; version: string }[];
  sdkVersion?: string | null;
  capabilities?: string[];
  achievements?: { id: string; title: string }[];
  backupSources?: { id: string; kind: string }[];
  playtimeSeconds?: number;
  lastPlayedAt?: string | null;
  achievementsUnlocked?: number;
  achievementsTotal?: number;
  room?: { maxPlayers: number; reconnectSeconds: number; maxMessageBytes?: number; messagesPerSecond?: number } | null;
  server?: { path: string; protocolVersion: string } | null;
  maintenance?: boolean;
  maintenanceReason?: string | null;
};

type View = 'library' | 'favorites' | 'admin' | 'health' | 'account' | 'assets' | 'storage';
type Playing = { game: Game; immersive: boolean; session: LaunchSession; restore?: RestoreRequest };

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch('/api/v1' + path, { ...options, credentials: 'same-origin', cache: 'no-store' });
  const data = await res.json().catch(() => ({ message: '服务响应异常' }));
  if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join('；') : data.message ?? '请求失败');
  return data as T;
}
const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const err = (e: unknown) => e instanceof Error ? e.message : '操作失败';
function shortDuration(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟`;
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor((seconds % 3600) / 60)} 分`;
}
function modeName(mode: string | undefined) {
  return mode === 'relay' ? '联机' : mode === 'dedicated' ? '独立服务' : '单机';
}

function SignIn({ onUser }: { onUser: (u: User) => void }) {
  const [register, setRegister] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="login">
      <aside className="login-brand">
        <div className="brand"><b>G</b> GamePlatform</div>
        <div className="intro">
          <div className="orbit"><i /><i /><i /></div>
          <h1>自己的游戏，<br />自己的世界。</h1>
          <p>属于亲友的个人游戏作品馆。</p>
        </div>
        <span>PlayThought · GamePlatform</span>
      </aside>
      <main className="login-main">
        <form
          onSubmit={async e => {
            e.preventDefault();
            setBusy(true);
            setError('');
            const form = new FormData(e.currentTarget);
            try {
              onUser((await api<{ user: User }>(
                register ? '/auth/register' : '/auth/login',
                post(Object.fromEntries(form)),
              )).user);
            } catch (e) {
              setError(err(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="brand mobile-brand"><b>G</b> GamePlatform</div>
          <h2>{register ? '创建账号' : '欢迎回来'}</h2>
          <p className="muted">登录你的个人游戏库。</p>
          {register && <label>昵称<input name="displayName" placeholder="显示名称" maxLength={80} /></label>}
          <label>用户名<input name="username" required autoComplete="username" placeholder="3–32 位字母、数字或下划线" /></label>
          <label>
            密码
            <input
              name="password"
              type="password"
              required
              minLength={8}
              maxLength={128}
              autoComplete={register ? 'new-password' : 'current-password'}
              placeholder="至少 8 个字符"
            />
          </label>
          {register && (
            <>
              <label className="checkline">
                <input type="checkbox" checked={admin} onChange={e => setAdmin(e.target.checked)} /> 初始化管理员
              </label>
              {admin
                ? <label>管理员初始化密钥<input name="adminToken" type="password" required /></label>
                : <label>注册邀请码（如已配置）<input name="inviteCode" type="password" /></label>}
            </>
          )}
          {error && <p role="alert" className="error">{error}</p>}
          <button className="primary" disabled={busy}>{busy ? '处理中…' : register ? '注册' : '登录'}</button>
          <button
            type="button"
            className="text-btn"
            onClick={() => { setRegister(!register); setAdmin(false); setError(''); }}
          >
            {register ? '已有账号？登录' : '没有账号？创建账号'}
          </button>
        </form>
      </main>
    </div>
  );
}

function Admin({ games, onPublished }: { games: Game[]; onPublished: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  async function publish() {
    if (!file) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const r = await api<{ title: string; version: string }>('/admin/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: file,
      });
      setMessage(r.title + ' v' + r.version + ' 已发布');
      setFile(null);
      onPublished();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="heading">
        <h1>发行管理</h1>
        <p>发布 HTML5 / Cocos 单机、平台房间 relay，或由受控容器与独立数据库承载的 dedicated 独立服务。</p>
      </div>
      <div className="admin-grid">
        <section className="panel">
          <h2>上传游戏包</h2>
          <p className="muted">ZIP 根目录需包含 manifest.json，上限 100 MiB。</p>
          <label className="drop">
            <span>↑</span>
            <strong>{file?.name ?? '选择 ZIP 文件'}</strong>
            <small>{file ? (file.size / 1048576).toFixed(2) + ' MiB' : '点击选择发行包'}</small>
            <input
              type="file"
              accept=".zip,application/zip"
              disabled={busy}
              onChange={e => { setFile(e.target.files?.[0] ?? null); setMessage(''); setError(''); }}
            />
          </label>
          {error && <p className="error">{error}</p>}
          {message && <p className="success">{message}</p>}
          <button className="primary" disabled={!file || busy} onClick={() => void publish()}>
            {busy ? '正在校验并发布…' : '校验并发布'}
          </button>
        </section>
        <section className="panel">
          <h2>已发行作品</h2>
          {games.length
            ? games.map(g => (
              <div className="release" key={g.id}>
                <img src={g.cover} alt="" />
                <div><strong>{g.title}</strong><small>{g.id} · v{g.version}</small></div>
                <span className="dot" />
              </div>
            ))
            : <p className="muted">暂未发布游戏。</p>}
        </section>
      </div>
    </>
  );
}

function Health() {
  const [data, setData] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState('');
  const refresh = async () => {
    try {
      setError('');
      setData((await api<{ dependencies: Record<string, string> }>('/health/ready')).dependencies);
    } catch (e) {
      setError(err(e));
    }
  };
  useEffect(() => { void refresh(); }, []);
  return (
    <section className="panel">
      <h2>服务状态</h2>
      {error && <p className="error">{error}</p>}
      {data && Object.entries(data).map(([k, v]) => (
        <div className="health-row" key={k}>{k}<span>{v === 'ok' ? '就绪' : v}</span></div>
      ))}
      <button className="secondary" onClick={() => void refresh()}>重新检测</button>
    </section>
  );
}

function Account({ user, onUser }: { user: User; onUser: (u: User) => void }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>, path: string) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api<{ user: User }>(path, post(Object.fromEntries(new FormData(form))));
      onUser(result.user);
      setMessage(path === '/auth/password' ? '密码已修改，其他会话已退出' : '昵称已保存');
      if (path === '/auth/password') form.reset();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="heading"><h1>个人中心</h1><p>管理个人信息和登录凭据。</p></div>
      {error && <p className="error">{error}</p>}
      {message && <p className="success">{message}</p>}
      <div className="admin-grid">
        <form className="panel account-form" onSubmit={e => void submit(e, '/auth/profile')}>
          <h2>个人资料</h2>
          <label>用户名<input disabled value={user.username} /></label>
          <label>昵称<input name="displayName" defaultValue={user.displayName} required maxLength={80} /></label>
          <button className="primary" disabled={busy}>保存昵称</button>
        </form>
        <form className="panel account-form" onSubmit={e => void submit(e, '/auth/password')}>
          <h2>修改密码</h2>
          <label>原密码<input name="oldPassword" type="password" required autoComplete="current-password" /></label>
          <label>新密码<input name="newPassword" type="password" required minLength={8} maxLength={128} autoComplete="new-password" /></label>
          <button className="primary" disabled={busy}>修改密码</button>
        </form>
      </div>
    </>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('library');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('全部');
  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);

  useEffect(() => {
    api<{ user: User | null }>('/auth/me')
      .then(r => setUser(r.user))
      .catch(e => setError(err(e)))
      .finally(() => setChecking(false));
  }, []);
  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      setGames((await api<{ games: Game[] }>('/games')).games);
    } catch (e) {
      setError(err(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { if (user) void refresh(); }, [user?.id]);

  const favorite = async (g: Game) => {
    try {
      const r = await api<{ favorite: boolean }>('/games/' + g.id + '/favorite', post({ enabled: !g.favorite }));
      setGames(old => old.map(x => x.id === g.id ? { ...x, favorite: r.favorite } : x));
    } catch (e) {
      setError(err(e));
    }
  };
  const go = (v: View) => {
    setView(v);
    setSelected(null);
    setPlaying(null);
    setQuery('');
    setTag('全部');
  };
  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
      setUser(null);
      setGames([]);
      go('library');
    } catch (e) {
      setError(err(e));
    }
  };
  const restoreBackup = async (target: RestoreTarget) => {
    const current = games.find(g => g.id === selected);
    if (!current) return;
    setError('');
    try {
      const launched = await launchVersion(current);
      setPlaying({
        ...launched,
        immersive: false,
        restore: { sourceId: target.sourceId, backupId: target.backupId },
      });
    } catch (e) {
      setError(err(e));
    }
  };

  if (checking) return <div className="loading">GamePlatform · 正在连接</div>;
  if (!user) return <SignIn onUser={u => { setUser(u); go('library'); }} />;
  if (playing) {
    return (
      <Player
        game={playing.game}
        immersive={playing.immersive}
        session={playing.session}
        restore={playing.restore}
        onExit={() => setPlaying(null)}
      />
    );
  }

  const current = games.find(g => g.id === selected);
  const tags = ['全部', ...new Set(games.flatMap(g => g.tags))];
  const filtered = games.filter(g =>
    (view !== 'favorites' || g.favorite) &&
    (tag === '全部' || g.tags.includes(tag)) &&
    [g.title, g.description, g.id, ...g.tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><b>G</b> GamePlatform</div>
        <nav>
          <button className={view === 'library' ? 'active' : ''} onClick={() => go('library')}>▦ 游戏库</button>
          <button className={view === 'favorites' ? 'active' : ''} onClick={() => go('favorites')}>♡ 我的收藏</button>
          <button className={view === 'account' ? 'active' : ''} onClick={() => go('account')}>◉ 个人中心</button>
          <button className={view === 'assets' ? 'active' : ''} onClick={() => go('assets')}>▧ 公共素材库</button>
          {user.role === 'admin' && (
            <>
              <small className="nav-label">管理</small>
              <button className={view === 'storage' ? 'active' : ''} onClick={() => go('storage')}>▤ 存储与归档</button>
              <button className={view === 'admin' ? 'active' : ''} onClick={() => go('admin')}>↑ 发行管理</button>
              <button className={view === 'health' ? 'active' : ''} onClick={() => go('health')}>◎ 服务状态</button>
            </>
          )}
        </nav>
        <div className="profile">
          <div className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</div>
          <div><strong>{user.displayName}</strong><small>{user.role === 'admin' ? '管理员' : '玩家'}</small></div>
          <button title="退出登录" aria-label="退出登录" onClick={() => void logout()}>↪</button>
        </div>
      </aside>
      <main className="content">
        <header className="topbar">
          <span>{view === 'admin' ? '管理控制台' : view === 'health' ? '系统' : '作品展馆'}</span>
          <span>{user.displayName}</span>
        </header>
        {error && (
          <div className="error" role="alert">
            {error} <button onClick={() => setError('')}>关闭</button>
          </div>
        )}
        {view === 'admin' && user.role === 'admin'
          ? <Admin games={games} onPublished={() => void refresh()} />
          : view === 'health' && user.role === 'admin'
            ? <Health />
            : view === 'storage' && user.role === 'admin'
              ? <StorageAdmin />
              : view === 'assets'
                ? <Assets admin={user.role === 'admin'} />
                : view === 'account'
                  ? <Account user={user} onUser={setUser} />
                  : current
                    ? (
                      <>
                        <button className="text-btn" onClick={() => setSelected(null)}>← 返回游戏库</button>
                        <section className="detail">
                          <img src={current.cover} alt={current.title} />
                          <div>
                            <div className="chips">
                              <span>{current.engine === 'cocos' ? 'Cocos' : 'HTML5'}</span>
                              <span>{modeName(current.mode)}</span>
                              <span>v{current.version}</span>
                              {current.sdkVersion && <span>SDK {current.sdkVersion}</span>}
                              {current.room && <span>每房最多 {current.room.maxPlayers} 人</span>}
                            </div>
                            <h1>{current.title}</h1>
                            <p>{current.description || '暂无作品介绍。'}</p>
                            <div className="chips">
                              {current.tags.map(t => <span key={t}>{t}</span>)}
                            </div>
                            <div className="actions">
                              <button className="secondary" onClick={() => void favorite(current)}>
                                {current.favorite ? '♥ 已收藏' : '♡ 收藏'}
                              </button>
                            </div>
                            <p className="muted">
                              支持设备：{current.devices.map(d => d === 'desktop' ? '电脑' : '移动端').join(' / ')}
                              {typeof current.playtimeSeconds === 'number' && current.playtimeSeconds > 0
                                ? ` · 已游玩 ${shortDuration(current.playtimeSeconds)}` : ''}
                              {current.lastPlayedAt ? ` · 最近 ${new Date(current.lastPlayedAt).toLocaleString()}` : ''}
                            </p>
                            {current.mode === 'relay' && (
                              <p className="muted">
                                平台联机：版本锁定为当前发行，进入游戏后创建房间或输入邀请码。断线重连窗口为 {current.room?.reconnectSeconds ?? 30} 秒。
                              </p>
                            )}
                            {current.mode === 'dedicated' && (
                              <p className="muted">
                                独立游戏服务：前端与常驻服务端属于同一发行版本，平台在同源 /game-api 转发到当前健康实例。{current.server?.protocolVersion ? `服务协议 v${current.server.protocolVersion}。` : ''}
                              </p>
                            )}
                            {current.maintenance && (
                              <p className="error" role="status">该游戏正在更新维护：{current.maintenanceReason ?? '请稍后重试'}</p>
                            )}
                          </div>
                        </section>
                        <Versions
                          key={current.id}
                          game={current}
                          onPlay={launch => setPlaying(launch)}
                        />
                        <GameActivity key={current.id + ':activity'} game={current} onRestore={target => void restoreBackup(target)} />
                        {current.screenshots.length > 0 && (
                          <section>
                            <h2>游戏截图</h2>
                            <div className="screenshots">
                              {current.screenshots.map(src => <img key={src} src={src} alt="游戏截图" />)}
                            </div>
                          </section>
                        )}
                      </>
                    )
                    : (
                      <>
                        <div className="heading library-heading">
                          <div>
                            <h1>{view === 'favorites' ? '我的收藏' : '游戏库'}</h1>
                            <p>{view === 'favorites' ? '随时回到喜欢的作品。' : '探索和游玩个人开发的游戏作品。'}</p>
                          </div>
                          <div className="search">
                            ⌕ <input
                              aria-label="搜索游戏"
                              placeholder="搜索游戏、标签..."
                              value={query}
                              onChange={e => setQuery(e.target.value)}
                            />
                          </div>
                        </div>
                        <div className="filters">
                          <div>
                            {tags.map(t => (
                              <button key={t} className={tag === t ? 'selected' : ''} onClick={() => setTag(t)}>{t}</button>
                            ))}
                          </div>
                          <span>{filtered.length} 款游戏</span>
                        </div>
                        {loading
                          ? <div className="empty">正在加载游戏库…</div>
                          : filtered.length
                            ? (
                              <div className="grid">
                                {filtered.map(g => (
                                  <article className="card" key={g.id}>
                                    <button className="cover" aria-label={'查看 ' + g.title} onClick={() => setSelected(g.id)}>
                                      <img src={g.cover} alt={g.title} />
                                      <span>{g.engine === 'cocos' ? 'Cocos' : 'HTML5'}</span>
                                    </button>
                                    <div className="card-body">
                                      <div>
                                        <button className="card-title" onClick={() => setSelected(g.id)}>{g.title}</button>
                                        <button
                                          aria-label={g.favorite ? '取消收藏' : '收藏游戏'}
                                          className={'heart ' + (g.favorite ? 'saved' : '')}
                                          onClick={() => void favorite(g)}
                                        >
                                          {g.favorite ? '♥' : '♡'}
                                        </button>
                                      </div>
                                      <small>
                                        {g.tags.slice(0, 2).join(' · ') || (g.mode === 'relay' ? '联机游戏' : g.mode === 'dedicated' ? '独立服务' : '单机游戏')} <span>v{g.version}</span>
                                        {typeof g.playtimeSeconds === 'number' && g.playtimeSeconds > 0
                                          ? ` · 已玩 ${shortDuration(g.playtimeSeconds)}` : ''}
                                      </small>
                                    </div>
                                  </article>
                                ))}
                              </div>
                            )
                            : (
                              <div className="empty">
                                <span className="empty-icon">▦</span>
                                <h2>
                                  {query || tag !== '全部'
                                    ? '没有符合条件的游戏'
                                    : view === 'favorites' ? '还没有收藏' : '游戏库尚未上架作品'}
                                </h2>
                                <p>
                                  {query || tag !== '全部'
                                    ? '试试其他关键字或标签。'
                                    : view === 'favorites' ? '收藏喜欢的游戏，方便下次游玩。' : '发行游戏后，它们会显示在这里。'}
                                </p>
                                {user.role === 'admin' && view === 'library' && !games.length && (
                                  <button className="primary" onClick={() => go('admin')}>发布游戏</button>
                                )}
                              </div>
                            )}
                      </>
                    )}
      </main>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing root');
createRoot(root).render(<App />);
