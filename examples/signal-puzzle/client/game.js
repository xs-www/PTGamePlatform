// @static-doc
// 作用：M3 信号灯谜题 HTML5 示例：本地存储存档、SDK 平台备份/恢复、成就解锁与移动可用界面。
//
// ## 契约与约束
// - 存档键 signal-puzzle-save 与 manifest.backup.sources[progress].path 一致；导出原始 JSON Blob。
// - 仅在 http(s) 且从播放壳启动时动态加载 /api/v1/sdk/browser.js；失败时继续本地离线可玩。
// @end-static-doc

const SAVE_KEY = 'signal-puzzle-save';
const board = document.getElementById('board');
const status = document.getElementById('status');
const sdkStatus = document.getElementById('sdk-status');
const platformMessage = document.getElementById('platform-message');
const achievementsList = document.getElementById('achievements');
const backupButton = document.getElementById('backup');
const restoreButton = document.getElementById('restore');
let platform = null;
let lights = [], moves = 0, announcedWin = false;

function blankLights() {
  const next = Array(9).fill(true);
  for (const index of [0, 4, 7]) {
    const r = Math.floor(index / 3), c = index % 3;
    for (const [y, x] of [[r,c],[r-1,c],[r+1,c],[r,c-1],[r,c+1]]) {
      if (y >= 0 && y < 3 && x >= 0 && x < 3) next[y * 3 + x] = !next[y * 3 + x];
    }
  }
  return next;
}

function flip(index) {
  const r = Math.floor(index / 3), c = index % 3;
  for (const [y, x] of [[r,c],[r-1,c],[r+1,c],[r,c-1],[r,c+1]]) {
    if (y >= 0 && y < 3 && x >= 0 && x < 3) lights[y * 3 + x] = !lights[y * 3 + x];
  }
}

function snapshot() {
  return JSON.stringify({ version: 1, lights, moves, savedAt: new Date().toISOString() });
}

function saveLocal() {
  try {
    localStorage.setItem(SAVE_KEY, snapshot());
  } catch {
    platformMessage.textContent = '浏览器本地存储不可用，本次进度可能不会保留。';
  }
}

function applySave(text) {
  const value = JSON.parse(text);
  if (!value || value.version !== 1 || !Array.isArray(value.lights) || value.lights.length !== 9 ||
      value.lights.some(light => typeof light !== 'boolean') || !Number.isInteger(value.moves) || value.moves < 0) {
    throw new Error('存档格式不兼容');
  }
  lights = [...value.lights];
  moves = value.moves;
  announcedWin = lights.every(Boolean);
  saveLocal();
  render();
}

function loadLocal() {
  try {
    const saved = localStorage.getItem(SAVE_KEY);
    if (saved) {
      applySave(saved);
      return;
    }
  } catch {
    // Fall through to a fresh board when storage is unavailable/incompatible.
  }
  reset();
}

function render() {
  [...board.children].forEach((button, i) => {
    button.classList.toggle('on', lights[i]);
    button.setAttribute('aria-pressed', String(lights[i]));
    button.disabled = lights.every(Boolean);
  });
  status.textContent = lights.every(Boolean) ? `通关！共 ${moves} 步。` : `已走 ${moves} 步`;
}

function reset() {
  lights = blankLights();
  moves = 0;
  announcedWin = false;
  saveLocal();
  render();
}

async function platformWin() {
  if (!platform || announcedWin || !lights.every(Boolean)) return;
  announcedWin = true;
  try {
    await platform.achievements.unlock('first-light');
    await platform.achievements.unlock('perfect-nine');
    await renderAchievements();
    platformMessage.textContent = '成就已同步到平台。';
  } catch (error) {
    platformMessage.textContent = error instanceof Error ? error.message : '成就解锁失败';
  }
}

async function renderAchievements() {
  if (!platform) return;
  const items = await platform.achievements.list();
  achievementsList.replaceChildren(...items.map(item => {
    const li = document.createElement('li');
    li.className = item.unlockedAt ? 'unlocked' : '';
    li.textContent = `${item.unlockedAt ? '✓' : '·'} ${item.title ?? item.id}`;
    return li;
  }));
}

for (let i = 0; i < 9; i++) {
  const button = document.createElement('button');
  button.className = 'cell';
  button.setAttribute('aria-label', `信号灯 ${i + 1}`);
  button.addEventListener('click', () => {
    flip(i);
    moves++;
    saveLocal();
    render();
    if (lights.every(Boolean)) void platformWin();
  });
  board.append(button);
}
document.getElementById('reset').addEventListener('click', reset);

async function connectPlatform() {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') {
    sdkStatus.textContent = '未在平台中运行：仅使用浏览器本地存档。';
    return;
  }
  try {
    const { createGamePlatform } = await import('/api/v1/sdk/browser.js');
    platform = createGamePlatform();
    platform.backup.registerAdapter({
      async export() {
        saveLocal();
        return new Blob([snapshot()], { type: 'application/json' });
      },
      async restore(_sourceId, payload) {
        applySave(await payload.text());
      },
    });
    const context = await platform.ready();
    sdkStatus.textContent = `已连接平台 · ${context.player.displayName} · ${context.release}`;
    backupButton.disabled = false;
    restoreButton.disabled = false;
    await renderAchievements();
  } catch (error) {
    sdkStatus.textContent = '未连接到平台：' + (error instanceof Error ? error.message : 'SDK 不可用');
  }
}

backupButton.addEventListener('click', async () => {
  if (!platform) return;
  platformMessage.textContent = '正在保存原始存档…';
  try {
    const result = await platform.backup.create('progress');
    platformMessage.textContent = `已保存到平台 · 备份 ${result.backupId.slice(0, 8)}…`;
  } catch (error) {
    platformMessage.textContent = error instanceof Error ? error.message : '备份失败';
  }
});

restoreButton.addEventListener('click', async () => {
  if (!platform) return;
  platformMessage.textContent = '正在读取备份…';
  try {
    const backups = await platform.backup.list('progress');
    const latest = backups[0];
    if (!latest) {
      platformMessage.textContent = '还没有平台备份。';
      return;
    }
    await platform.backup.restore('progress', latest.id);
    platformMessage.textContent = `已恢复 ${new Date(latest.createdAt).toLocaleString()} 的备份。`;
  } catch (error) {
    platformMessage.textContent = error instanceof Error ? error.message : '恢复失败';
  }
});

loadLocal();
void connectPlatform();
