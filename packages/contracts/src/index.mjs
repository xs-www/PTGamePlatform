// @static-doc
// 作用：发行包纯预检：安全相对路径、ZIP 条目基线、Manifest 语义与资源声明校验。
//
// ## 契约与约束
// - 路径只接受 NFC、无控制字符的 POSIX 相对路径；重复、大小写/前缀冲突拒绝。
// - backup/volume/server 等声明只做语义校验；真正解压与字节计数由 Core ZIP 读取器执行。
// @end-static-doc

// Pure preflight checks; actual ZIP extraction and observed-byte streaming enforcement are M1 work.
const forbiddenSegment = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/iu;
export const DEFAULT_LIMITS = Object.freeze({ maxEntries: 100_000, maxBytes: 100 * 1024 * 1024, maxFileBytes: 100 * 1024 * 1024 });

export function safeRelativePath(value) {
  // Control characters are deliberately forbidden in portable file names.
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || !value || value.length > 512 || value !== value.normalize('NFC') || /[\\:<>"|?*\u0000-\u001f\u007f]/u.test(value) || value.startsWith('/')) throw new Error('UNSAFE_PATH');
  for (const part of value.split('/')) {
    if (!part || part === '.' || part === '..' || /[. ]$/u.test(part) || part.length > 255 || forbiddenSegment.test(part)) throw new Error('UNSAFE_PATH');
  }
  return value;
}

export function inspectEntries(entries, limits = DEFAULT_LIMITS) {
  if (!Array.isArray(entries) || entries.length > limits.maxEntries) throw new Error('ENTRY_LIMIT');
  const keys = new Map();
  const implied = new Map();
  const files = new Set();
  let bytes = 0;
  for (const entry of entries) {
    if (!entry || !['file', 'directory'].includes(entry.type)) throw new Error('UNSAFE_ENTRY_TYPE');
    const relative = safeRelativePath(entry.path);
    const key = relative.toLowerCase();
    if (keys.has(key)) throw new Error('DUPLICATE_PATH');
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > limits.maxFileBytes || (entry.type === 'directory' && entry.bytes !== 0)) throw new Error('FILE_LIMIT');
    bytes += entry.bytes;
    if (!Number.isSafeInteger(bytes) || bytes > limits.maxBytes) throw new Error('PACKAGE_LIMIT');
    keys.set(key, { type: entry.type, path: relative });
    const parts = relative.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      const lower = parent.toLowerCase();
      if (implied.has(lower) && implied.get(lower) !== parent) throw new Error('CASE_COLLISION');
      implied.set(lower, parent);
    }
    if (entry.type === 'file') files.add(relative);
  }
  for (const [key, original] of implied) {
    const explicit = keys.get(key);
    if (explicit && (explicit.type === 'file' || explicit.path !== original)) throw new Error('PATH_PREFIX_CONFLICT');
  }
  return { files, bytes };
}

export function checkManifestSemantics(manifest, files, { allowGodot = false } = {}) {
  // Invoke only after JSON Schema validation. Paths below still require exact case-sensitive matches.
  if (manifest.engine === 'godot' && !allowGodot) throw new Error('ENGINE_NOT_ENABLED');
  const needFile = (value, prefix) => {
    safeRelativePath(value);
    if (!value.startsWith(prefix) || !files.has(value)) throw new Error('MISSING_OR_INVALID_FILE');
  };
  needFile('manifest.json', 'manifest.json');
  needFile(manifest.client.entry, 'client/');
  needFile(manifest.cover, 'metadata/');
  for (const screenshot of manifest.screenshots ?? []) needFile(screenshot, 'metadata/');
  const unique = (items, field = 'id') => {
    const ids = items.map(item => item[field]);
    if (new Set(ids).size !== ids.length) throw new Error('DUPLICATE_ID');
  };
  unique(manifest.assets ?? []);
  unique(manifest.achievements ?? []);
  unique(manifest.backup?.sources ?? []);
  unique(manifest.server?.volumes ?? []);
  const volumes = manifest.server?.volumes ?? [];
  unique(volumes, 'mountPath');
  for (const volume of volumes) {
    if (!volume.mountPath.startsWith('/app/') || !safeRelativePath(volume.mountPath.slice(1))) throw new Error('INVALID_VOLUME');
  }
  for (const a of volumes) for (const b of volumes) if (a !== b && a.mountPath.startsWith(`${b.mountPath}/`)) throw new Error('OVERLAPPING_VOLUME');
  for (const source of manifest.backup?.sources ?? []) {
    if (source.path) safeRelativePath(source.path);
    if (source.kind !== 'browser' && manifest.mode !== 'dedicated') throw new Error('BACKUP_MODE_MISMATCH');
    if (source.kind === 'volume' && !volumes.some(v => v.id === source.volumeId)) throw new Error('UNDECLARED_VOLUME');
    if (source.kind === 'database' && manifest.server?.database?.type !== 'postgres') throw new Error('UNDECLARED_DATABASE');
  }
  const server = manifest.server?.source;
  if (manifest.mode === 'relay') {
    const capabilities = new Set(manifest.capabilities ?? []);
    if (!capabilities.has('rooms') || !capabilities.has('realtime')) throw new Error('RELAY_CAPABILITIES_REQUIRED');
    if (manifest.room?.provider && manifest.room.provider !== 'platform') throw new Error('RELAY_PROVIDER_UNSUPPORTED');
  }
  if (server?.type === 'build') {
    safeRelativePath(server.context);
    if (server.context !== 'server' && !server.context.startsWith('server/')) throw new Error('INVALID_BUILD_CONTEXT');
    needFile(server.dockerfile, `${server.context}/`);
  } else if (server?.type === 'image-archive') needFile(server.path, 'server/');
  if (manifest.mode !== 'dedicated' && [...files].some(file => file.startsWith('server/'))) throw new Error('UNEXPECTED_SERVER_FILES');
  return true;
}
