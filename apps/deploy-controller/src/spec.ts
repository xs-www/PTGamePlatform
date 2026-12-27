// @static-doc
// 作用：部署控制器对 dedicated 运行时描述的独立白名单校验：端口、健康路径、卷、数据库与资源。
//
// ## 契约与约束
// - 控制器不信任调用方已做 schema 校验，只接受固定字段并返回规范化副本；未知/Docker 参数直接拒绝。
// - 卷只能是 /app 下的具名数据路径，不接受宿主 bind、Compose、特权、设备或端口映射。
// @end-static-doc

const idPattern = /^[a-z][a-z0-9-]{2,47}$/;
const pathPattern = /^\/[a-zA-Z0-9/_-]*$/;

export type ServerSpec = {
  port: number;
  healthPath: string;
  protocolVersion: string;
  volumes: { id: string; mountPath: string }[];
  database: { type: 'none' | 'postgres'; optional: boolean };
  resources: { cpu: number; memoryMiB: number };
  migration: { strategy: 'manual-or-hook' | 'none' };
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, allowed: string[], label: string) => {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${label} contains unsupported field: ${key}`);
};

export function validateServerSpec(value: unknown): ServerSpec {
  if (!isObject(value)) throw new Error('server descriptor must be an object');
  onlyKeys(value, ['port', 'healthPath', 'protocolVersion', 'volumes', 'database', 'resources', 'migration'], 'server');
  if (!Number.isInteger(value.port) || (value.port as number) < 1 || (value.port as number) > 65535) throw new Error('server.port invalid');
  if (typeof value.healthPath !== 'string' || value.healthPath.length > 100 || !pathPattern.test(value.healthPath)) {
    throw new Error('server.healthPath invalid');
  }
  if (typeof value.protocolVersion !== 'string' || !value.protocolVersion.length || value.protocolVersion.length > 32) {
    throw new Error('server.protocolVersion invalid');
  }
  const rawVolumes = value.volumes ?? [];
  if (!Array.isArray(rawVolumes) || rawVolumes.length > 16) throw new Error('server.volumes invalid');
  const volumes: ServerSpec['volumes'] = [];
  for (const raw of rawVolumes) {
    if (!isObject(raw)) throw new Error('server.volume invalid');
    onlyKeys(raw, ['id', 'mountPath'], 'server.volume');
    if (typeof raw.id !== 'string' || !idPattern.test(raw.id)) throw new Error('server.volume.id invalid');
    if (typeof raw.mountPath !== 'string' || !raw.mountPath.startsWith('/app/')) throw new Error('server.volume.mountPath must be under /app/');
    const mountPath = raw.mountPath.replace(/\/+$/, '');
    if (!mountPath.startsWith('/app/') || !pathPattern.test(mountPath) || mountPath.includes('/../')) throw new Error('server.volume.mountPath invalid');
    if (volumes.some(volume => volume.id === raw.id || volume.mountPath === mountPath)) throw new Error('duplicate server volume');
    if (volumes.some(volume => mountPath.startsWith(`${volume.mountPath}/`) || volume.mountPath.startsWith(`${mountPath}/`))) {
      throw new Error('overlapping server volumes');
    }
    volumes.push({ id: raw.id, mountPath });
  }
  const rawDb = value.database ?? { type: 'none', optional: false };
  if (!isObject(rawDb)) throw new Error('server.database invalid');
  onlyKeys(rawDb, ['type', 'optional'], 'server.database');
  if (rawDb.type !== 'none' && rawDb.type !== 'postgres') throw new Error('server.database.type invalid');
  if (rawDb.optional !== undefined && typeof rawDb.optional !== 'boolean') throw new Error('server.database.optional invalid');
  const rawResources = value.resources ?? {};
  if (!isObject(rawResources)) throw new Error('server.resources invalid');
  onlyKeys(rawResources, ['cpu', 'memoryMiB'], 'server.resources');
  const cpu = rawResources.cpu ?? 2;
  const memoryMiB = rawResources.memoryMiB ?? 1024;
  if (typeof cpu !== 'number' || !Number.isFinite(cpu) || cpu <= 0 || cpu > 64) throw new Error('server.resources.cpu invalid');
  if (!Number.isInteger(memoryMiB) || (memoryMiB as number) < 64 || (memoryMiB as number) > 131072) {
    throw new Error('server.resources.memoryMiB invalid');
  }
  const rawMigration = value.migration ?? { strategy: 'none' };
  if (!isObject(rawMigration)) throw new Error('server.migration invalid');
  onlyKeys(rawMigration, ['strategy'], 'server.migration');
  if (rawMigration.strategy !== 'manual-or-hook' && rawMigration.strategy !== 'none') throw new Error('server.migration.strategy invalid');
  return {
    port: value.port as number,
    healthPath: value.healthPath,
    protocolVersion: value.protocolVersion,
    volumes,
    database: { type: rawDb.type, optional: rawDb.optional ?? false },
    resources: { cpu, memoryMiB: memoryMiB as number },
    migration: { strategy: rawMigration.strategy },
  };
}
