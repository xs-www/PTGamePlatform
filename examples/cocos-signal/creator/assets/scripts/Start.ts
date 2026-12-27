// @static-doc
// 作用：Cocos Creator 3.8 信号灯示例组件：运行时构建 Canvas UI、本地存档与 SDK 备份/成就接口。
//
// ## 契约与约束
// - 从 window.location.search 只读 gp_nonce/gp_host；平台连接失败仍保留本地可玩。
// - 存档键 cocos-signal-save 与 manifest.backup 来源一致；sys.localStorage 通过 Cocos adapter 备份。
// - 设计尺寸 750x1624，按 Canvas 可见尺寸缩放并居中；移动端触控用 UITransform 命中。
// @end-static-doc

import { _decorator, Color, Component, Graphics, Label, Node, sys, UITransform, view } from 'cc';
import { createGamePlatform, type GamePlatform } from './vendor/gameplatform-sdk';
import { registerCocosLocalStorageBackup } from './vendor/gameplatform-cocos-adapter';

const { ccclass } = _decorator;
const SAVE_KEY = 'cocos-signal-save';
const DESIGN_WIDTH = 750;
const DESIGN_HEIGHT = 1624;

function hex(value: string) {
  return new Color(
    Number.parseInt(value.slice(1, 3), 16),
    Number.parseInt(value.slice(3, 5), 16),
    Number.parseInt(value.slice(5, 7), 16),
    255,
  );
}

function blankLights() {
  const next = Array<boolean>(9).fill(true);
  for (const index of [0, 4, 7]) toggle(next, index);
  return next;
}

function toggle(lights: boolean[], index: number) {
  const row = Math.floor(index / 3), column = index % 3;
  for (const [y, x] of [[row,column],[row-1,column],[row+1,column],[row,column-1],[row,column+1]]) {
    if (y >= 0 && y < 3 && x >= 0 && x < 3) lights[y * 3 + x] = !lights[y * 3 + x];
  }
}

@ccclass('Start')
export class Start extends Component {
  private root!: Node;
  private cells: Node[] = [];
  private status!: Label;
  private platformStatus!: Label;
  private platformMessage!: Label;
  private achievements!: Label;
  private backupButton!: Node;
  private restoreButton!: Node;
  private lights: boolean[] = [];
  private moves = 0;
  private won = false;
  private announcedWin = false;
  private platform?: GamePlatform;

  onLoad() {
    this.lights = blankLights();
    this.buildUi();
    this.loadLocal();
    void this.connectPlatform();
  }

  onDestroy() {
    this.platform?.close();
  }

  private buildUi() {
    const root = new Node('CocosSignalRoot');
    root.layer = this.node.layer;
    root.parent = this.node;
    const transform = root.addComponent(UITransform);
    transform.setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    const canvasSize = this.node.getComponent(UITransform)?.contentSize ?? view.getVisibleSize();
    const scale = Math.min(canvasSize.width / DESIGN_WIDTH, canvasSize.height / DESIGN_HEIGHT) || 1;
    root.setScale(scale, scale, 1);
    this.root = root;

    const background = this.addNode('Background', DESIGN_WIDTH, DESIGN_HEIGHT, 0, 0);
    const graphics = background.addComponent(Graphics);
    graphics.fillColor = hex('#142636');
    graphics.rect(-DESIGN_WIDTH / 2, -DESIGN_HEIGHT / 2, DESIGN_WIDTH, DESIGN_HEIGHT);
    graphics.fill();

    this.addLabel('Title', '信号灯谜题 · Cocos', 54, '#e9f4ff', 680, 80, 714);
    this.addLabel('Subtitle', '点击任意格，翻转它及相邻格。点亮全部信号灯。', 25, '#b5c8da', 660, 66, 646);

    const cellSize = 148, gap = 18, step = cellSize + gap;
    for (let index = 0; index < 9; index++) {
      const column = index % 3, row = Math.floor(index / 3);
      const node = this.addNode(`Cell${index}`, cellSize, cellSize, (column - 1) * step, 388 + (1 - row) * step);
      node.addComponent(Graphics);
      node.on(Node.EventType.TOUCH_END, () => this.onCell(index), this);
      this.cells.push(node);
    }

    this.status = this.addLabel('Status', '', 30, '#e9f4ff', 620, 50, 128);
    this.addButton('重新开始', 230, 68, 0, 54, () => this.reset(), false);
    this.platformStatus = this.addLabel('PlatformStatus', '本地预览 · 未从平台启动', 23, '#b5c8da', 660, 44, -14);
    this.backupButton = this.addButton('保存到平台', 292, 68, -160, -84, () => void this.backup(), true);
    this.restoreButton = this.addButton('恢复最新备份', 292, 68, 160, -84, () => void this.restoreLatest(), false);
    this.backupButton.active = false;
    this.restoreButton.active = false;
    this.platformMessage = this.addLabel('PlatformMessage', '', 22, '#b5c8da', 670, 64, -158);
    this.achievements = this.addLabel('Achievements', '', 24, '#c7dcc3', 660, 100, -242);
  }

  private addNode(name: string, width: number, height: number, x: number, y: number) {
    const node = new Node(name);
    node.layer = this.node.layer;
    node.parent = this.root;
    const transform = node.addComponent(UITransform);
    transform.setContentSize(width, height);
    node.setPosition(x, y);
    return node;
  }

  private addLabel(name: string, text: string, fontSize: number, color: string, width: number, height: number, y: number) {
    const node = this.addNode(name, width, height, 0, y);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = fontSize;
    label.lineHeight = Math.round(fontSize * 1.35);
    label.color = hex(color);
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    label.enableWrapText = true;
    label.overflow = Label.Overflow.RESIZE_HEIGHT;
    return label;
  }

  private addButton(text: string, width: number, height: number, x: number, y: number, action: () => void, primary: boolean) {
    const node = this.addNode(`Button_${text}`, width, height, x, y);
    const graphics = node.addComponent(Graphics);
    graphics.fillColor = hex(primary ? '#b3e66b' : '#29363c');
    graphics.roundRect(-width / 2, -height / 2, width, height, 16);
    graphics.fill();
    if (!primary) {
      graphics.lineWidth = 2;
      graphics.strokeColor = hex('#3a484f');
      graphics.roundRect(-width / 2, -height / 2, width, height, 16);
      graphics.stroke();
    }
    const labelNode = new Node('Label');
    labelNode.layer = this.node.layer;
    labelNode.parent = node;
    const transform = labelNode.addComponent(UITransform);
    transform.setContentSize(width - 16, height);
    const label = labelNode.addComponent(Label);
    label.string = text;
    label.fontSize = 25;
    label.lineHeight = 32;
    label.color = hex(primary ? '#172119' : '#e9edf1');
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    node.on(Node.EventType.TOUCH_END, action, this);
    return node;
  }

  private drawCell(index: number) {
    const node = this.cells[index];
    if (!node) return;
    const graphics = node.getComponent(Graphics) ?? node.addComponent(Graphics);
    graphics.clear();
    graphics.fillColor = hex(this.lights[index] ? '#72efc5' : '#213f52');
    graphics.roundRect(-74, -74, 148, 148, 22);
    graphics.fill();
    graphics.lineWidth = 3;
    graphics.strokeColor = hex(this.lights[index] ? '#b6ffde' : '#47738b');
    graphics.roundRect(-74, -74, 148, 148, 22);
    graphics.stroke();
  }

  private render() {
    for (let index = 0; index < 9; index++) this.drawCell(index);
    this.won = this.lights.every(Boolean);
    this.status.string = this.won ? `通关！共 ${this.moves} 步。` : `已走 ${this.moves} 步`;
  }

  private onCell(index: number) {
    if (this.won) return;
    toggle(this.lights, index);
    this.moves++;
    this.saveLocal();
    this.render();
    if (this.won) void this.unlockAchievements();
  }

  private reset() {
    this.lights = blankLights();
    this.moves = 0;
    this.won = false;
    this.announcedWin = false;
    this.saveLocal();
    this.render();
  }

  private snapshot() {
    return JSON.stringify({ version: 1, lights: this.lights, moves: this.moves, savedAt: new Date().toISOString() });
  }

  private saveLocal() {
    try {
      sys.localStorage.setItem(SAVE_KEY, this.snapshot());
    } catch {
      this.showMessage('浏览器本地存储不可用，本次进度可能不会保留。');
    }
  }

  private applySave(text: string) {
    const value = JSON.parse(text) as { version?: unknown; lights?: unknown; moves?: unknown };
    if (
      value.version !== 1 ||
      !Array.isArray(value.lights) ||
      value.lights.length !== 9 ||
      value.lights.some(light => typeof light !== 'boolean') ||
      !Number.isInteger(value.moves) ||
      (value.moves as number) < 0
    ) {
      throw new Error('存档格式不兼容');
    }
    this.lights = [...value.lights] as boolean[];
    this.moves = value.moves as number;
    this.announcedWin = this.lights.every(Boolean);
    this.saveLocal();
    this.render();
  }

  private loadLocal() {
    try {
      const saved = sys.localStorage.getItem(SAVE_KEY);
      if (saved) {
        this.applySave(saved);
        return;
      }
    } catch {
      // Fall back to a fresh board when storage is unavailable or incompatible.
    }
    this.reset();
  }

  private showMessage(text: string) {
    this.platformMessage.string = text;
  }

  private async connectPlatform() {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('gp_host') || !params.has('gp_nonce')) {
      this.platformStatus.string = '本地预览 · 未从平台启动，仅使用本地存档';
      return;
    }
    try {
      const platform = createGamePlatform();
      this.platform = platform;
      registerCocosLocalStorageBackup(platform, {
        storage: sys.localStorage,
        keys: { progress: [SAVE_KEY] },
        onRestored: () => this.loadLocal(),
      });
      const context = await platform.ready();
      this.platformStatus.string = `平台已连接 · ${context.player.displayName} · v${context.release}`;
      this.backupButton.active = true;
      this.restoreButton.active = true;
      await this.refreshAchievements();
    } catch (error) {
      this.platformStatus.string = '未连接平台：' + (error instanceof Error ? error.message : 'SDK 不可用');
    }
  }

  private async refreshAchievements() {
    if (!this.platform) return;
    try {
      const items = await this.platform.achievements.list();
      this.achievements.string = items.length
        ? '成就  ' + items.map(item => `${item.unlockedAt ? '✓' : '·'} ${item.title ?? item.id}`).join('   ')
        : '';
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : '成就读取失败');
    }
  }

  private async unlockAchievements() {
    if (!this.platform || this.announcedWin) return;
    this.announcedWin = true;
    try {
      await this.platform.achievements.unlock('first-light');
      await this.platform.achievements.unlock('perfect-nine');
      await this.refreshAchievements();
      this.showMessage('成就已同步到平台。');
    } catch (error) {
      this.announcedWin = false;
      this.showMessage(error instanceof Error ? error.message : '成就解锁失败');
    }
  }

  private async backup() {
    if (!this.platform) return;
    this.showMessage('正在保存原始存档…');
    try {
      const result = await this.platform.backup.create('progress');
      this.showMessage(`已保存 · 备份 ${result.backupId.slice(0, 8)}…`);
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : '备份失败');
    }
  }

  private async restoreLatest() {
    if (!this.platform) return;
    this.showMessage('正在读取备份…');
    try {
      const backups = await this.platform.backup.list('progress');
      const latest = backups[0];
      if (!latest) {
        this.showMessage('还没有平台备份。');
        return;
      }
      await this.platform.backup.restore('progress', latest.id);
      this.showMessage(`已恢复 ${new Date(latest.createdAt).toLocaleString()} 的备份`);
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : '恢复失败');
    }
  }
}
