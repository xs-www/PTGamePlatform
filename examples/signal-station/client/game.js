// @static-doc
// 作用：M5 独立服务示例客户端：SDK 握手、/game-api 状态/增加请求、版本头检查、自动刷新与成就解锁。
//
// ## 契约与约束
// - 只通过 context.server.path（默认 /game-api）访问常驻服务；请求携带 X-GP-Client-Release 以便平台拒绝旧客户端。
// - 服务不可用或版本变化时不伪造计数；错误明确显示，成就仅通过 SDK 解锁。
// @end-static-doc

const $ = id => document.getElementById(id);
const ui = {
  sdk: $('sdk-status'), count: $('count'), boots: $('boots'), message: $('message'),
  release: $('release'), protocol: $('protocol'), storage: $('storage'),
  achievement: $('achievement'), increment: $('increment'), refresh: $('refresh'),
};

let platform = null;
let context = null;
let serverPath = '/game-api';
let busy = false;
let outdated = false;
let timer;

function message(text) {
  ui.message.textContent = text;
  ui.message.className = 'note' + (text.includes('更新') || text.includes('失败') ? ' error' : '');
}

async function callService(path, method = 'GET') {
  const response = await fetch(serverPath + path, {
    method,
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'X-GP-Client-Release': context.release },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 409 || body?.code === 'RELEASE_CHANGED') {
      outdated = true;
      window.clearInterval(timer);
      ui.increment.disabled = true;
      ui.refresh.disabled = true;
      throw new Error('游戏已更新，请返回游戏库重新开始。');
    }
    throw new Error(typeof body?.message === 'string' ? body.message : `服务请求失败（${response.status}）`);
  }
  return body;
}

function renderState(value) {
  if (!value || typeof value !== 'object') throw new Error('服务返回了无效状态');
  ui.count.textContent = String(value.count ?? '—');
  ui.boots.textContent = String(value.bootCount ?? '—');
  ui.release.textContent = `v${value.release ?? context.release}`;
  ui.protocol.textContent = `v${value.protocolVersion ?? context.server?.protocolVersion ?? '—'}`;
  ui.storage.textContent = value.storage ?? '—';
}

async function refresh() {
  if (busy || outdated) return;
  try {
    renderState(await callService('/state'));
  } catch (error) {
    message(error instanceof Error ? error.message : '读取服务状态失败');
  }
}

async function increment() {
  if (!platform || !context || busy || outdated) return;
  busy = true;
  ui.increment.disabled = true;
  ui.refresh.disabled = true;
  message('正在通知常驻服务…');
  try {
    renderState(await callService('/increment', 'POST'));
    message('信号已写入独立 PostgreSQL。');
    if (context.capabilities.includes('achievements')) {
      await platform.achievements.unlock('first-signal');
      await renderAchievement();
    }
  } catch (error) {
    message(error instanceof Error ? error.message : '发送信号失败');
  } finally {
    busy = false;
    if (!outdated) {
      ui.increment.disabled = false;
      ui.refresh.disabled = false;
    }
  }
}

async function renderAchievement() {
  if (!platform || !context?.capabilities.includes('achievements')) return;
  try {
    const items = await platform.achievements.list();
    ui.achievement.textContent = items.length
      ? items.map(item => `${item.unlockedAt ? '✓' : '·'} ${item.title ?? item.id}`).join('　')
      : '当前发行没有成就。';
  } catch (error) {
    ui.achievement.textContent = error instanceof Error ? error.message : '读取成就失败';
  }
}

async function connectPlatform() {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') {
    ui.sdk.textContent = '未在平台中运行：独立服务只能通过门户播放壳启动。';
    return;
  }
  try {
    const { createGamePlatform } = await import('/api/v1/sdk/browser.js');
    platform = createGamePlatform();
    context = await platform.ready();
    serverPath = context.server?.path ?? '/game-api';
    ui.sdk.textContent = `已连接平台 · ${context.player.displayName} · v${context.release}`;
    if (!context.server) {
      message('当前发行没有分配 /game-api 服务入口。');
      return;
    }
    ui.increment.disabled = false;
    ui.refresh.disabled = false;
    await refresh();
    await renderAchievement();
    timer = window.setInterval(() => void refresh(), 3000);
  } catch (error) {
    ui.sdk.textContent = '未连接到平台：' + (error instanceof Error ? error.message : 'SDK 不可用');
  }
}

ui.increment.addEventListener('click', () => void increment());
ui.refresh.addEventListener('click', () => void refresh());
window.addEventListener('pagehide', () => {
  window.clearInterval(timer);
  platform?.close();
});

void connectPlatform();
