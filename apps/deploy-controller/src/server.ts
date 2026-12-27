// @static-doc
// 作用：M5 控制器 HTTP 入口与游戏访问边缘：受令牌保护的控制面，以及按 game Host 转发 /game-api 的边缘代理。
//
// ## 契约与约束
// - 控制面与边缘使用不同端口和不同令牌；边缘只接受 Caddy 注入的令牌，未知/非匹配 Host 统一 404/503。
// - 边缘转发 /game-api 到活跃容器，重写可信 X-GP-* 头；客户端可带 X-GP-Client-Release 检查版本漂移。
// - 控制面的原始 tar 只作为镜像构建上下文，JSON deploy 描述在进入控制器前再次按白名单校验。
// @end-static-doc

import { createHash } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect as tcpConnect } from 'node:net';
import { once } from 'node:events';
import type { Duplex } from 'node:stream';
import { Deployer } from './controller';

const GAME_ID_PATTERN = /^[a-z][a-z0-9-]{2,47}$/;
const MAX_BUILD_BODY_BYTES = Number(process.env.DEPLOY_MAX_BUILD_BYTES ?? 150 * 1024 * 1024);
const MAX_JSON_BODY_BYTES = 256 * 1024;

export type ServersConfig = {
  controlPort: number;
  edgePort: number;
  controlToken: string;
  edgeToken: string;
  gameDomainSuffix: string;
};

type ServerBundle = {
  control: ReturnType<typeof createServer>;
  edge: ReturnType<typeof createServer>;
  close: () => Promise<void>;
};

const digest = (value: string) => createHash('sha256').update(value).digest();
const tokenMatches = (value: string | undefined, expected: string) =>
  Boolean(value) && digest(value!).equals(digest(expected));
const json = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
  if (res.headersSent) return;
  const data = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': data.length, ...headers });
  res.end(data);
};

function headerValue(headers: IncomingHttpHeaders, name: string) {
  const value = headers[name];
  return typeof value === 'string' ? value : Array.isArray(value) ? value[0] ?? '' : '';
}

async function readBuffer(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += data.length;
    if (total > limit) {
      const error = new Error('request body too large') as Error & { statusCode?: number };
      error.statusCode = 413;
      throw error;
    }
    chunks.push(data);
  }
  return Buffer.concat(chunks, total);
}

async function readJson(req: IncomingMessage) {
  const body = await readBuffer(req, MAX_JSON_BODY_BYTES);
  try {
    return JSON.parse(body.toString('utf8') || '{}') as unknown;
  } catch {
    const error = new Error('invalid JSON body') as Error & { statusCode?: number };
    error.statusCode = 400;
    throw error;
  }
}

function bearer(req: IncomingMessage) {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
  return match?.[1]?.trim();
}

function gameIdFromHost(hostHeader: string, suffix: string) {
  const host = hostHeader.split(',')[0]?.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '') ?? '';
  const normalizedSuffix = suffix.replace(/^\.+/, '').toLowerCase();
  if (!host || !normalizedSuffix || !host.endsWith(`.${normalizedSuffix}`)) return '';
  const gameId = host.slice(0, -(normalizedSuffix.length + 1));
  return GAME_ID_PATTERN.test(gameId) ? gameId : '';
}

function hopHeaders(headers: IncomingHttpHeaders, keepUpgrade = false): IncomingHttpHeaders {
  const skip = new Set([
    'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding',
    ...(keepUpgrade ? [] : ['connection', 'upgrade']),
    'x-gp-edge-token', 'x-gp-original-host',
  ]);
  const result: IncomingHttpHeaders = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!skip.has(key.toLowerCase()) && value !== undefined) result[key] = value;
  }
  return result;
}

export async function startServers(deployer: Deployer, config: ServersConfig): Promise<ServerBundle> {
  const control = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://controller.local');
      if (req.method === 'GET' && url.pathname === '/health/live') return json(res, 200, { ok: true });
      if (req.method === 'GET' && url.pathname === '/health/ready') {
        try { return json(res, 200, { ok: true, ...(await deployer.health()) }); }
        catch (error) { return json(res, 503, { ok: false, error: errorText(error).slice(0, 400) }); }
      }
      if (!url.pathname.startsWith('/internal/')) return json(res, 404, { code: 'NOT_FOUND', message: 'not found' });
      if (!tokenMatches(bearer(req), config.controlToken)) return json(res, 401, { code: 'UNAUTHENTICATED', message: 'controller token required' });
      if (req.method === 'GET' && url.pathname === '/internal/routes') return json(res, 200, { routes: deployer.routesSnapshot() });
      if (req.method === 'POST' && url.pathname === '/internal/build') {
        const contextTar = await readBuffer(req, MAX_BUILD_BODY_BYTES);
        const gameId = url.searchParams.get('gameId') ?? '';
        const releaseId = url.searchParams.get('releaseId') ?? '';
        const dockerfile = url.searchParams.get('dockerfile') ?? 'Dockerfile';
        return json(res, 200, await deployer.buildImage(gameId, releaseId, dockerfile, contextTar));
      }
      if (req.method === 'POST' && url.pathname === '/internal/deploy') {
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { code: 'INVALID_REQUEST', message: 'invalid deploy body' });
        const value = body as { gameId?: unknown; releaseId?: unknown; releaseVersion?: unknown; server?: unknown };
        return json(res, 200, await deployer.deploy(
          String(value.gameId ?? ''),
          String(value.releaseId ?? ''),
          String(value.releaseVersion ?? ''),
          value.server,
        ));
      }
      return json(res, 404, { code: 'NOT_FOUND', message: 'not found' });
    } catch (error) {
      const status = statusCode(error) || 400;
      return json(res, status, { code: status === 413 ? 'QUOTA_EXCEEDED' : 'DEPLOY_CONTROLLER_ERROR', message: errorText(error).slice(0, 1000) });
    }
  });

  const edge = createServer((req, res) => void proxyEdge(deployer, config, req, res));
  edge.on('upgrade', (req, socket, head) => {
    void proxyUpgrade(deployer, config, req, socket, head).catch(() => socket.destroy());
  });

  const listen = (server: ReturnType<typeof createServer>, port: number) =>
    new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(port, '0.0.0.0', () => done());
    });
  await listen(control, config.controlPort);
  await listen(edge, config.edgePort);
  return {
    control,
    edge,
    async close() {
      edge.closeAllConnections?.();
      control.closeAllConnections?.();
      await Promise.all([
        new Promise<void>(done => edge.close(() => done())),
        new Promise<void>(done => control.close(() => done())),
      ]);
    },
  };
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function statusCode(error: unknown) {
  return error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 0;
}

type EdgeRequest = { ok: false; body: { code: string; message: string }; status: number } | { ok: true; route: NonNullable<ReturnType<Deployer['routeFor']>>; gameId: string };

function edgeRequest(deployer: Deployer, config: ServersConfig, req: IncomingMessage): EdgeRequest {
  if (!tokenMatches(headerValue(req.headers, 'x-gp-edge-token'), config.edgeToken)) {
    return { ok: false, status: 404, body: { code: 'NOT_FOUND', message: 'not found' } };
  }
  const host = headerValue(req.headers, 'x-gp-original-host') || req.headers.host || '';
  const gameId = gameIdFromHost(host, config.gameDomainSuffix);
  if (!gameId) return { ok: false, status: 404, body: { code: 'NOT_FOUND', message: 'unknown game host' } };
  const route = deployer.routeFor(gameId);
  if (!route) return { ok: false, status: 503, body: { code: 'GAME_SERVICE_UNAVAILABLE', message: '游戏服务暂不可用' } };
  const clientRelease = headerValue(req.headers, 'x-gp-client-release');
  if (clientRelease && clientRelease !== route.releaseVersion) {
    return { ok: false, status: 409, body: { code: 'RELEASE_CHANGED', message: '游戏客户端版本与服务端不一致，请重新开始游戏' } };
  }
  return { ok: true, route, gameId };
}

async function proxyEdge(deployer: Deployer, config: ServersConfig, req: IncomingMessage, res: ServerResponse) {
  const match = edgeRequest(deployer, config, req);
  if (!match.ok) {
    return json(res, match.status, match.body);
  }
  if (!req.url?.startsWith('/') || req.method === 'CONNECT') return json(res, 400, { code: 'INVALID_REQUEST', message: 'invalid path' });
  const headers = hopHeaders(req.headers);
  headers.host = headerValue(req.headers, 'x-gp-original-host') || req.headers.host || '';
  headers['x-gp-game-id'] = match.gameId;
  headers['x-gp-release'] = match.route.releaseVersion;
  headers['x-gp-protocol-version'] = match.route.protocolVersion;
  const proxy = httpRequest({
    hostname: match.route.containerName,
    port: match.route.port,
    path: req.url,
    method: req.method,
    headers,
  }, response => {
    const responseHeaders = { ...response.headers };
    delete responseHeaders.connection;
    delete responseHeaders['keep-alive'];
    delete responseHeaders['transfer-encoding'];
    responseHeaders['x-gp-active-release'] = match.route.releaseVersion;
    res.writeHead(response.statusCode ?? 502, responseHeaders);
    response.pipe(res);
  });
  proxy.on('error', () => {
    if (!res.headersSent) json(res, 503, { code: 'GAME_SERVICE_UNAVAILABLE', message: '游戏服务连接失败' });
    else res.destroy();
  });
  req.pipe(proxy);
}

async function proxyUpgrade(deployer: Deployer, config: ServersConfig, req: IncomingMessage, socket: Duplex, head: Buffer) {
  const match = edgeRequest(deployer, config, req);
  if (!match.ok) {
    socket.end(`HTTP/1.1 ${match.status} Error\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n${JSON.stringify(match.body)}`);
    return;
  }
  const headers = hopHeaders(req.headers, true);
  headers.host = headerValue(req.headers, 'x-gp-original-host') || req.headers.host || '';
  headers['x-gp-game-id'] = match.gameId;
  headers['x-gp-release'] = match.route.releaseVersion;
  headers['x-gp-protocol-version'] = match.route.protocolVersion;
  const upstream = tcpConnect(match.route.port, match.route.containerName);
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
  await once(upstream, 'connect');
  let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) for (const item of value) raw += `${key}: ${item}\r\n`;
    else if (value !== undefined) raw += `${key}: ${value}\r\n`;
  }
  upstream.write(raw + '\r\n');
  if (head.length) upstream.write(head);
  socket.pipe(upstream);
  upstream.pipe(socket);
}
