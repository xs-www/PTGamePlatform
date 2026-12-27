// @static-doc
// 作用：M3 受信播放壳：加载带 gp_nonce/gp_host 的 iframe，验证 SDK 消息并回传一次性启动票据。
//
// ## 契约与约束
// - 只接受 iframe.contentWindow、game origin、gp.v1、nonce 全部匹配的 sdk.ready。
// - 票据只经 postMessage 发送且发送后立即从 ref 清除；每 30s（可配置）用门户 cookie 心跳。
// - 卸载/pagehide 发送结束请求；可选 restore 在 SDK 初始化后请求适配器恢复。
// @end-static-doc

import { useEffect, useRef, useState } from 'react';
import type { Game } from './main';
import type { LaunchSession } from './storage';

export type RestoreRequest = { sourceId: string; backupId: string };
type Props = { game: Game; immersive: boolean; session: LaunchSession; restore?: RestoreRequest; onExit: () => void };

function requestId() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function startHeartbeat(session: LaunchSession, onError: (message: string) => void) {
  let stopped = false;
  const beat = async () => {
    if (stopped) return;
    try {
      const response = await fetch(`/api/v1/play-sessions/${encodeURIComponent(session.id)}/heartbeat`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ foreground: document.visibilityState === 'visible' }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        onError(body?.message ?? '时长同步失败');
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : '时长同步失败');
    }
  };
  const end = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', beat);
    window.removeEventListener('pagehide', end);
    void fetch(`/api/v1/play-sessions/${encodeURIComponent(session.id)}/end`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      keepalive: true,
    }).catch(() => undefined);
  };
  const timer = window.setInterval(() => void beat(), Math.max(1000, session.heartbeatIntervalMs));
  document.addEventListener('visibilitychange', () => void beat());
  window.addEventListener('pagehide', end);
  return end;
}

export function Player({ game, immersive, session, restore, onExit }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const iframe = useRef<HTMLIFrameElement>(null);
  const ticket = useRef<string | null>(session.ticket);
  const sdkReady = useRef(false);
  const restoreRequest = useRef<string | null>(null);
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(false);
  const origin = new URL(game.entry).origin;
  const frameUrl = new URL(game.entry);
  frameUrl.searchParams.set('gp_nonce', session.nonce);
  frameUrl.searchParams.set('gp_host', window.location.origin);

  useEffect(() => {
    const end = startHeartbeat(session, message => setNotice(message));
    return end;
  }, [session.id, session.heartbeatIntervalMs]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow || event.origin !== origin) return;
      const data = event.data as {
        protocol?: unknown;
        requestId?: unknown;
        type?: unknown;
        nonce?: unknown;
        payload?: { message?: unknown; ok?: unknown; error?: { message?: unknown } };
      } | null;
      if (!data || data.protocol !== 'gp.v1' || data.nonce !== session.nonce) return;
      if (data.type === 'gp.sdk.ready') {
        if (ticket.current) {
          const launchTicket = ticket.current;
          ticket.current = null;
          iframe.current?.contentWindow?.postMessage(
            {
              protocol: 'gp.v1',
              requestId: typeof data.requestId === 'string' ? data.requestId : requestId(),
              type: 'gp.host.launch',
              nonce: session.nonce,
              payload: { ticket: launchTicket, sessionId: session.id },
            },
            origin,
          );
        } else if (!sdkReady.current) {
          setNotice('游戏页面已重新载入，请返回后重新开始游戏。');
        }
      } else if (data.type === 'gp.sdk.initialized') {
        sdkReady.current = true;
        setConnected(true);
        setNotice('');
      } else if (data.type === 'gp.sdk.error') {
        setNotice(typeof data.payload?.message === 'string' ? data.payload.message : 'SDK 初始化失败');
      } else if (data.type === 'gp.sdk.response' && data.requestId === restoreRequest.current) {
        restoreRequest.current = null;
        if (data.payload?.ok) setNotice('存档已恢复到游戏。');
        else {
          setNotice(
            typeof data.payload?.error?.message === 'string'
              ? data.payload.error.message
              : '游戏未能恢复该存档。',
          );
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin, session.id, session.nonce]);

  useEffect(() => {
    if (!restore || !connected || restoreRequest.current || !iframe.current?.contentWindow) return;
    const id = requestId();
    restoreRequest.current = id;
    setNotice('正在请求游戏恢复存档…');
    iframe.current.contentWindow.postMessage(
      {
        protocol: 'gp.v1',
        requestId: id,
        type: 'gp.host.backup.restore',
        nonce: session.nonce,
        payload: restore,
      },
      origin,
    );
    const timeout = window.setTimeout(() => {
      if (restoreRequest.current === id) {
        restoreRequest.current = null;
        setNotice('游戏未确认存档恢复，请查看游戏内提示。');
      }
    }, 15000);
    return () => window.clearTimeout(timeout);
  }, [connected, restore, origin, session.nonce]);

  return (
    <main className={'player ' + (immersive ? 'immersive' : '')}>
      <header>
        <div>
          <button className="secondary" onClick={onExit}>
            ← 返回
          </button>
          <strong>{game.title}</strong>
          <span className="muted">v{game.version}</span>
          {(game.sdkVersion || game.capabilities?.length) ? (
            <span className="pill">{connected ? 'SDK 已连接' : '等待 SDK 握手'}</span>
          ) : null}
        </div>
        <button
          className="secondary"
          onClick={async () => {
            try {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await frame.current?.requestFullscreen();
            } catch {
              setNotice('此浏览器不支持全屏');
            }
          }}
        >
          全屏
        </button>
      </header>
      {notice && <p className="player-notice" role="status">{notice}</p>}
      <div className="frame" ref={frame}>
        <iframe
          ref={iframe}
          title={game.title}
          src={frameUrl.toString()}
          sandbox="allow-scripts allow-same-origin allow-pointer-lock"
          allow="fullscreen"
          referrerPolicy="no-referrer"
        />
      </div>
    </main>
  );
}
