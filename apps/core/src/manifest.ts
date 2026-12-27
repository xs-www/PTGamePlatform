// @static-doc
// 作用：M4/M5 发行 manifest 的类型切片、能力过滤、房间参数、server 描述与 SDK context 纯函数。
//
// ## 契约与约束
// - 只暴露 M4 已实现的 backup/achievements/rooms/realtime 能力；dedicated 专属能力由发布校验拒绝。
// - 房间上限/重连/消息限额在创建房间时快照到 Room，不在每次消息时重新读取 manifest。
// - sdkContext 仅从发行 manifest 的 assets 声明生成可解析素材表。
// @end-static-doc

export type BackupSource = {
  id: string;
  kind: 'browser' | 'volume' | 'database' | string;
  storage?: string;
  path?: string;
  adapter?: string;
  volumeId?: string;
  hook?: string;
};

export type AchievementDefinition = { id: string; title: string };
export type RoomSettings = {
  maxPlayers: number;
  reconnectSeconds: number;
  maxMessageBytes: number;
  messagesPerSecond: number;
  provider: 'platform' | 'game';
};
export type ServerSource =
  | { type: 'build'; context: string; dockerfile: string }
  | { type: 'image-archive'; path: string }
  | { type: 'registry'; image: string };
export type ServerManifest = {
  source: ServerSource;
  port: number;
  healthPath: string;
  protocolVersion: string;
  volumes?: { id: string; mountPath: string }[];
  database?: { type: 'none' | 'postgres'; optional?: boolean };
  resources?: { cpu?: number; memoryMiB?: number };
  migration?: { strategy: 'manual-or-hook' | 'none' };
};

export type ReleaseManifest = {
  id: string;
  version: string;
  title: string;
  description?: string;
  sdkVersion?: string;
  engine: string;
  mode: string;
  cover: string;
  screenshots?: string[];
  tags?: string[];
  client: { entry: string; devices: string[]; launchModes: string[]; orientation?: string };
  capabilities?: string[];
  assets?: { id: string; version: string }[];
  backup?: { sources: BackupSource[] };
  achievements?: AchievementDefinition[];
  room?: Partial<RoomSettings>;
  server?: ServerManifest;
};

export const M4_CAPABILITIES = new Set(['backup', 'achievements', 'rooms', 'realtime']);
export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  maxPlayers: 4,
  reconnectSeconds: 30,
  maxMessageBytes: 16384,
  messagesPerSecond: 20,
  provider: 'platform',
};

export function capabilitiesOf(manifest: ReleaseManifest): string[] {
  return (manifest.capabilities ?? []).filter(capability => M4_CAPABILITIES.has(capability));
}

export function roomSettings(manifest: ReleaseManifest): RoomSettings {
  const room = manifest.room ?? {};
  return {
    maxPlayers: room.maxPlayers ?? DEFAULT_ROOM_SETTINGS.maxPlayers,
    reconnectSeconds: room.reconnectSeconds ?? DEFAULT_ROOM_SETTINGS.reconnectSeconds,
    maxMessageBytes: room.maxMessageBytes ?? DEFAULT_ROOM_SETTINGS.maxMessageBytes,
    messagesPerSecond: room.messagesPerSecond ?? DEFAULT_ROOM_SETTINGS.messagesPerSecond,
    provider: room.provider ?? 'platform',
  };
}

export function sdkContext(manifest: ReleaseManifest) {
  return {
    capabilities: capabilitiesOf(manifest),
    assets: manifest.assets ?? [],
  };
}
