// @static-doc
// 作用：M4 双人联机示例：SDK 大厅创建/加入/离开、邀请码展示、重连状态与房主权威井字棋同步。
//
// ## 契约与约束
// - 平台只转发不透明 JSON；房主维护棋盘状态并通过 sync 广播，客方用 move 请求，不信任客方棋盘。
// - 断线重连只恢复房间成员与连接，不重放消息；重连后由客方 request-sync 或房主重发 sync 对齐。
// - 版本升级会关闭房间；SDK 发出 room.closed 后本示例回到大厅并提示重新启动。
// @end-static-doc

const $ = id => document.getElementById(id);
const WINS = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

const ui = {
  sdk: $('sdk-status'),
  lobby: $('lobby'),
  room: $('room'),
  create: $('create-room'),
  joinForm: $('join-form'),
  invite: $('invite-code'),
  join: $('join-room'),
  lobbyMessage: $('lobby-message'),
  release: $('release'),
  title: $('room-title'),
  code: $('join-code'),
  copy: $('copy-code'),
  members: $('members'),
  connection: $('connection'),
  turn: $('turn'),
  board: $('board'),
  reset: $('reset-board'),
  leave: $('leave-room'),
  gameMessage: $('game-message'),
};

let platform = null;
let context = null;
let room = null;
let busy = false;
let pendingMove = false;
let board = Array(9).fill(null);
let turn = 'X';
let winner = null;

const cells = [];
for (let index = 0; index < 9; index++) {
  const button = document.createElement('button');
  button.className = 'cell';
  button.type = 'button';
  button.setAttribute('aria-label', `信号格 ${index + 1}`);
  button.addEventListener('click', () => requestMove(index));
  ui.board.append(button);
  cells.push(button);
}

function myMark() {
  return room && context && room.host === context.player.id ? 'X' : 'O';
}

function otherMark(mark) {
  return mark === 'X' ? 'O' : 'X';
}

function winningCells() {
  return WINS.find(line => line.every(index => board[index] && board[index] === board[line[0]])) ?? [];
}

function resetBoard() {
  board = Array(9).fill(null);
  turn = 'X';
  winner = null;
  pendingMove = false;
}

function snapshot() {
  return { version: 1, board: [...board], turn, winner };
}

function renderBoard() {
  const winning = new Set(winningCells());
  const connected = Boolean(room && room.state === 'open' && room.connection === 'connected');
  const mine = myMark();
  const canPlay = connected && !winner && Boolean(room?.members.some(member => member.userId !== context?.player.id));
  cells.forEach((cell, index) => {
    cell.textContent = board[index] ?? '';
    cell.className = 'cell' + (board[index] === 'O' ? ' o' : '') + (winning.has(index) ? ' win' : '');
    cell.disabled = !canPlay || Boolean(board[index]) || turn !== mine || pendingMove;
    cell.setAttribute('aria-label', `信号格 ${index + 1}${board[index] ? `，${board[index]}` : ''}`);
  });
}

function renderTurn() {
  const connected = room?.connection === 'connected';
  const otherPresent = Boolean(room && room.members.some(member => member.userId !== context?.player.id));
  ui.turn.classList.toggle('waiting', !connected || !otherPresent || Boolean(winner));
  if (!room || room.connection === 'reconnecting') {
    ui.turn.textContent = '连接暂时中断，正在重连…';
  } else if (room.connection === 'closed') {
    ui.turn.textContent = '已失去连接，请离开房间后重新加入。';
  } else if (!otherPresent) {
    ui.turn.textContent = '等待另一位玩家加入…';
  } else if (winner === 'draw') {
    ui.turn.textContent = '平局，房主可以重新开局。';
  } else if (winner) {
    ui.turn.textContent = `${winner} 获胜！`;
  } else if (pendingMove) {
    ui.turn.textContent = '已发送落子，等待房主确认…';
  } else if (turn === myMark()) {
    ui.turn.textContent = `轮到你（${myMark()}）落子`;
  } else {
    ui.turn.textContent = `等待对方（${turn}）落子…`;
  }
}

function renderRoom() {
  const open = Boolean(room && room.state === 'open');
  ui.lobby.hidden = open;
  ui.room.hidden = !open;
  if (!room) {
    renderBoard();
    return;
  }
  ui.release.textContent = `v${room.release}`;
  ui.title.textContent = room.members.length < 2 ? '等待另一位玩家…' : '对战进行中';
  ui.code.textContent = room.joinCode ?? '—';
  ui.copy.disabled = !room.joinCode;
  ui.members.replaceChildren(...room.members.map(member => {
    const item = document.createElement('li');
    const mark = member.userId === room.host ? 'X' : 'O';
    item.className = member.online ? '' : 'offline';
    const badge = document.createElement('span');
    badge.className = 'mark';
    badge.textContent = mark;
    const name = document.createTextNode(
      `${member.displayName}${member.userId === context?.player.id ? '（你）' : ''} · ${member.role === 'host' ? '房主' : '玩家'} · ${member.online ? '在线' : '重连中'}`,
    );
    item.append(badge, name);
    return item;
  }));
  ui.connection.textContent =
    room.connection === 'connected'
      ? `已连接房间 · ${room.members.filter(member => member.online).length}/${room.maxPlayers} 人在线 · 断线后可重连 ${room.reconnectSeconds} 秒`
      : room.connection === 'reconnecting'
        ? '实时连接中断，正在重连并同步房间状态…'
        : '连接已断开，请离开房间后重新加入。';
  const host = room.host === context?.player.id;
  ui.reset.disabled = !host || room.connection !== 'connected';
  ui.leave.disabled = busy;
  renderTurn();
  renderBoard();
}

function renderLobby(message = '') {
  room = null;
  pendingMove = false;
  resetBoard();
  ui.lobby.hidden = false;
  ui.room.hidden = true;
  if (message) ui.lobbyMessage.textContent = message;
  renderBoard();
}

function setBusy(value) {
  busy = value;
  ui.create.disabled = value || !platform;
  ui.join.disabled = value || !platform;
  ui.joinForm.querySelector('input').disabled = value || !platform;
  if (room) ui.leave.disabled = value;
}

function errorText(error) {
  return error instanceof Error ? error.message : '操作失败';
}

async function sendSync() {
  if (!platform || !room || room.connection !== 'connected' || room.host !== context?.player.id) return;
  try {
    await platform.realtime.send('sync', snapshot());
    ui.gameMessage.textContent = '';
  } catch (error) {
    ui.gameMessage.textContent = errorText(error);
  }
}

async function requestSync() {
  if (!platform || !room || room.connection !== 'connected' || room.host === context?.player.id) return;
  try {
    await platform.realtime.send('request-sync', {});
  } catch (error) {
    ui.gameMessage.textContent = errorText(error);
  }
}

function applySync(payload) {
  const value = payload;
  if (
    !value ||
    !Array.isArray(value.board) ||
    value.board.length !== 9 ||
    value.board.some(item => item !== null && item !== 'X' && item !== 'O') ||
    (value.turn !== 'X' && value.turn !== 'O') ||
    ![null, 'X', 'O', 'draw'].includes(value.winner)
  ) {
    ui.gameMessage.textContent = '收到无法识别的棋盘状态，等待房主重新同步。';
    return;
  }
  board = [...value.board];
  turn = value.turn;
  winner = value.winner;
  pendingMove = false;
  renderRoom();
}

function checkWinner(mark) {
  const line = WINS.find(win => win.every(index => board[index] === mark));
  if (line) {
    winner = mark;
    return;
  }
  if (board.every(Boolean)) winner = 'draw';
  else turn = otherMark(mark);
}

function requestMove(index) {
  if (!platform || !room || room.connection !== 'connected' || winner || board[index]) return;
  if (turn !== myMark()) return;
  if (room.host === context.player.id) {
    board[index] = myMark();
    checkWinner(myMark());
    renderRoom();
    void sendSync();
  } else {
    pendingMove = true;
    renderRoom();
    void platform.realtime.send('move', { cell: index }).catch(error => {
      pendingMove = false;
      ui.gameMessage.textContent = errorText(error);
      renderRoom();
    });
  }
}

function applyGuestMove(payload) {
  if (!room || room.host !== context.player.id) return;
  if (!payload || !Number.isInteger(payload.cell) || payload.cell < 0 || payload.cell > 8) return;
  if (winner || turn !== 'O' || board[payload.cell]) return;
  board[payload.cell] = 'O';
  checkWinner('O');
  renderRoom();
  void sendSync();
}

function handleMessage(message) {
  if (!room || message.roomId !== room.roomId || message.senderId === context?.player.id) return;
  if (message.type === 'sync') {
    if (message.senderId === room.host) applySync(message.payload);
  } else if (message.type === 'request-sync') {
    if (room.host === context?.player.id) void sendSync();
  } else if (message.type === 'move') {
    if (message.senderId !== room.host) applyGuestMove(message.payload);
  }
}

function handleRoomState(next) {
  const previous = room;
  room = next;
  if (next.state === 'closed') {
    const reason =
      next.closedReason === 'RELEASE_CHANGED'
        ? '游戏已更新，旧房间已关闭；请返回游戏库重新开始。'
        : next.closedReason === 'LEFT'
          ? '已离开房间。'
          : '房间已关闭。';
    renderLobby(reason);
    return;
  }
  renderRoom();
  if (next.connection === 'connected') {
    if (next.host !== previous?.host) resetBoard();
    if (next.host === context?.player.id) void sendSync();
    else if (
      previous?.connection !== 'connected' ||
      next.host !== previous.host ||
      previous.members.length !== next.members.length
    ) {
      void requestSync();
    }
  }
}

async function createRoom() {
  if (!platform || busy) return;
  setBusy(true);
  ui.lobbyMessage.textContent = '正在创建房间…';
  try {
    await platform.rooms.create();
    ui.lobbyMessage.textContent = '';
  } catch (error) {
    ui.lobbyMessage.textContent = errorText(error);
  } finally {
    setBusy(false);
    renderRoom();
  }
}

async function joinRoom(event) {
  event?.preventDefault();
  if (!platform || busy) return;
  const code = ui.invite.value.trim();
  if (!code) {
    ui.lobbyMessage.textContent = '请输入邀请码。';
    return;
  }
  setBusy(true);
  ui.lobbyMessage.textContent = '正在加入房间…';
  try {
    await platform.rooms.join(code);
    ui.lobbyMessage.textContent = '';
  } catch (error) {
    ui.lobbyMessage.textContent = errorText(error);
  } finally {
    setBusy(false);
    renderRoom();
  }
}

async function leaveRoom() {
  if (!platform || busy) return;
  setBusy(true);
  try {
    await platform.rooms.leave();
    renderLobby('已离开房间。');
  } catch (error) {
    ui.lobbyMessage.textContent = errorText(error);
    renderRoom();
  } finally {
    setBusy(false);
  }
}

ui.create.addEventListener('click', () => void createRoom());
ui.join.addEventListener('click', () => void joinRoom());
ui.invite.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void joinRoom();
  }
});
ui.leave.addEventListener('click', () => void leaveRoom());
ui.reset.addEventListener('click', () => {
  if (!room || room.host !== context?.player.id) return;
  resetBoard();
  renderRoom();
  void sendSync();
});
ui.copy.addEventListener('click', async () => {
  if (!room?.joinCode) return;
  try {
    await navigator.clipboard.writeText(room.joinCode);
    ui.gameMessage.textContent = '邀请码已复制。';
  } catch {
    window.prompt('复制邀请码', room.joinCode);
  }
});

async function connectPlatform() {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') {
    ui.sdk.textContent = '未在平台中运行：联机游戏需要通过门户启动。';
    return;
  }
  try {
    const { createGamePlatform } = await import('/api/v1/sdk/browser.js');
    platform = createGamePlatform();
    context = await platform.ready();
    if (!context.capabilities.includes('rooms') || !context.capabilities.includes('realtime')) {
      ui.sdk.textContent = '当前发行未启用平台联机能力。';
      return;
    }
    platform.realtime.onMessage(handleMessage);
    platform.rooms.onState(handleRoomState);
    ui.sdk.textContent = `已连接平台 · ${context.player.displayName} · v${context.release}`;
    setBusy(false);
    renderRoom();
  } catch (error) {
    ui.sdk.textContent = '未连接到平台：' + errorText(error);
  }
}

resetBoard();
renderBoard();
void connectPlatform();
