// @static-doc
// 作用：M5 dedicated 示例服务：独立 PostgreSQL 计数、持久卷启动计数、发布/协议版本健康标识与同源 API。
//
// ## 契约与约束
// - 只监听容器端口 PORT（平台以非 root、只读根文件系统运行）；读取平台注入的 GAME_RELEASE/GAME_PROTOCOL_VERSION/DATABASE_URL。
// - /healthz 必须同时返回 status=ok、release、protocolVersion；平台确认后才切流量。
// - 数据保存在独立 PostgreSQL；/app/data 仅用于展示重启/升级仍保留的卷计数；不接触平台核心数据库。
// @end-static-doc

import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';

const PORT = Number(process.env.PORT ?? 8080);
const RELEASE = process.env.GAME_RELEASE ?? '0.0.0';
const PROTOCOL_VERSION = process.env.GAME_PROTOCOL_VERSION ?? '1';
const DATABASE_URL = process.env.DATABASE_URL;
const DATA_DIR = '/app/data';

if (!DATABASE_URL) {
  console.error('DATABASE_URL is required for signal-station');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4, connectionTimeoutMillis: 3000 });
let boots = 0;

async function bootCount() {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    const saved = JSON.parse(await readFile(`${DATA_DIR}/boot-count.json`, 'utf8'));
    boots = Number.isInteger(saved.boots) ? saved.boots : 0;
  } catch {
    boots = 0;
  }
  boots += 1;
  await writeFile(`${DATA_DIR}/boot-count.json`, JSON.stringify({ boots }), 'utf8');
}

async function initializeDatabase() {
  let last;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS station_state (
          id INTEGER PRIMARY KEY,
          signals BIGINT NOT NULL DEFAULT 0
        )
      `);
      await pool.query('INSERT INTO station_state (id, signals) VALUES (1, 0) ON CONFLICT (id) DO NOTHING');
      return;
    } catch (error) {
      last = error;
      await new Promise(done => setTimeout(done, 500));
    }
  }
  throw last instanceof Error ? last : new Error('database initialization failed');
}

async function state() {
  const result = await pool.query('SELECT signals FROM station_state WHERE id = 1');
  return {
    count: Number(result.rows[0]?.signals ?? 0),
    bootCount: boots,
    release: RELEASE,
    protocolVersion: PROTOCOL_VERSION,
    storage: 'postgres',
  };
}

function respond(res, status, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

async function handler(req, res) {
  const url = new URL(req.url ?? '/', 'http://station.local');
  if (url.pathname === '/healthz') {
    return respond(res, 200, { status: 'ok', release: RELEASE, protocolVersion: PROTOCOL_VERSION });
  }
  const trustedRelease = req.headers['x-gp-release'];
  if (typeof trustedRelease === 'string' && trustedRelease !== RELEASE) {
    return respond(res, 409, { code: 'RELEASE_CHANGED', message: '客户端与服务端版本不一致' });
  }
  if (req.method === 'GET' && url.pathname === '/state') return respond(res, 200, await state());
  if (req.method === 'POST' && url.pathname === '/increment') {
    await pool.query('UPDATE station_state SET signals = signals + 1 WHERE id = 1');
    return respond(res, 200, await state());
  }
  return respond(res, 404, { code: 'NOT_FOUND', message: 'not found' });
}

await bootCount();
await initializeDatabase();
const server = http.createServer((req, res) => {
  handler(req, res).catch(error => {
    console.error('signal-station request failed:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) respond(res, 500, { code: 'SERVER_ERROR', message: 'server error' });
    else res.destroy();
  });
});
server.listen(PORT, '0.0.0.0', () => console.log(`signal-station ${RELEASE} listening on ${PORT}`));

async function stop() {
  server.close();
  await pool.end().catch(() => undefined);
  process.exit(0);
}
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
