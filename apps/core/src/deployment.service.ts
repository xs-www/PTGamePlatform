// @static-doc
// 作用：M5 Core 侧部署编排客户端：把发行包的 server/ 上下文打包交给受控控制器、触发构建并等待健康部署结果。
//
// ## 契约与约束
// - 只向 DEPLOY_CONTROLLER_URL 的内网控制端口发送带令牌请求；构建上下文只包含 manifest 声明的 server context。
// - 控制器返回的镜像/健康结果作为 deployment 记录来源；未知网络错误统一转成可显示的部署失败。
// - 不把模型/用户提供的任意 Docker 参数拼进命令；实际参数仅由控制器的 validateServerSpec 白名单生成。
// @end-static-doc

import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { pack } from 'tar-stream';
import { DbService } from './db.service';
import { apiError } from './api-error';
import type { ReleaseManifest } from './manifest';

export type ControllerBuildResult = {
  imageTag: string;
  imageDigest: string;
  architecture: string;
  os: string;
};

export type ControllerDeployResult =
  | {
      ok: true;
      containerName: string;
      containerId: string;
      upstreamHost: string;
      upstreamPort: number;
      protocolVersion: string;
      healthAt: string;
      releaseId: string;
      releaseVersion: string;
    }
  | { ok: false; error: string; rolledBack: boolean; previousServing: boolean };

export type ServerBuildFile = { path: string; data: Buffer; type?: string };

const buildTimeoutSeconds = Number(process.env.DEPLOY_BUILD_TIMEOUT_SECONDS ?? 900);
const deployTimeoutSeconds = Number(process.env.DEPLOY_TIMEOUT_SECONDS ?? 300);
const timeoutMs = (value: number, fallback: number) => Math.max(30, Number.isFinite(value) && value > 0 ? value : fallback) * 1000;

function controllerUrl() {
  return (process.env.DEPLOY_CONTROLLER_URL ?? 'http://deploy-controller:3101').replace(/\/+$/, '');
}
function controllerToken() {
  return process.env.DEPLOY_CONTROLLER_TOKEN ?? '';
}

export async function buildServerContext(manifest: ReleaseManifest, files: ServerBuildFile[]) {
  const source = manifest.server?.source;
  if (!source || source.type !== 'build') throw apiError(400, 'INVALID_DEPLOYMENT', 'M5 只支持 Dockerfile 构建的 dedicated 发行');
  const prefix = `${source.context.replace(/\/+$/, '')}/`;
  if (!source.dockerfile.startsWith(prefix)) throw apiError(400, 'INVALID_DEPLOYMENT', 'Dockerfile 必须位于 server context 内');
  const selected = files
    .filter(file => (file.type ?? 'file') === 'file' && file.path.startsWith(prefix))
    .map(file => ({ path: file.path.slice(prefix.length), data: file.data }));
  if (!selected.length || !selected.some(file => file.path === source.dockerfile.slice(prefix.length))) {
    throw apiError(400, 'INVALID_DEPLOYMENT', 'server 构建上下文或 Dockerfile 缺失');
  }
  const archive = pack();
  const chunks: Buffer[] = [];
  const ended = new Promise<void>((done, fail) => {
    archive.on('data', (chunk: unknown) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    });
    archive.on('end', () => done());
    archive.on('error', fail);
  });
  for (const file of selected.sort((a, b) => a.path.localeCompare(b.path))) {
    await new Promise<void>((done, fail) => {
      archive.entry({ name: file.path, size: file.data.length, mode: 0o644, mtime: new Date(0) }, file.data, error => error ? fail(error) : done());
    });
  }
  archive.finalize();
  await ended;
  return { tar: Buffer.concat(chunks), dockerfile: source.dockerfile.slice(prefix.length) };
}

@Injectable()
export class DeploymentService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private async controller<T>(path: string, init: RequestInit, timeoutSeconds: number): Promise<T> {
    const token = controllerToken();
    if (!token) throw apiError(503, 'DEPLOYMENT_UNAVAILABLE', '部署控制器令牌未配置');
    let response: Response;
    try {
      response = await fetch(`${controllerUrl()}${path}`, {
        ...init,
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(timeoutMs(timeoutSeconds, 300)),
      });
    } catch (error) {
      throw apiError(502, 'DEPLOYMENT_UNAVAILABLE', `部署控制器不可用：${error instanceof Error ? error.message : '网络错误'}`);
    }
    const text = await response.text();
    let data: unknown = null;
    try { data = JSON.parse(text); } catch { /* non-JSON controller error */ }
    if (!response.ok) {
      const message = data && typeof data === 'object' && 'message' in data && typeof data.message === 'string'
        ? data.message
        : `部署控制器 HTTP ${response.status}`;
      throw apiError(502, 'DEPLOYMENT_FAILED', message);
    }
    return data as T;
  }

  async build(gameId: string, releaseId: string, manifest: ReleaseManifest, files: ServerBuildFile[]) {
    const { tar, dockerfile } = await buildServerContext(manifest, files);
    if (tar.length > 150 * 1024 * 1024) throw apiError(413, 'QUOTA_EXCEEDED', 'server 构建上下文超过 150 MiB');
    const query = new URLSearchParams({ gameId, releaseId, dockerfile });
    return this.controller<ControllerBuildResult>(`/internal/build?${query.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-tar' },
      body: tar,
    }, buildTimeoutSeconds);
  }

  async deploy(gameId: string, releaseId: string, version: string, manifest: ReleaseManifest) {
    const server = manifest.server;
    if (!server) throw apiError(400, 'INVALID_DEPLOYMENT', 'dedicated 发行缺少 server 描述');
    return this.controller<ControllerDeployResult>('/internal/deploy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId,
        releaseId,
        releaseVersion: version,
        server: {
          port: server.port,
          healthPath: server.healthPath,
          protocolVersion: server.protocolVersion,
          volumes: server.volumes ?? [],
          database: server.database ?? { type: 'none', optional: false },
          resources: server.resources ?? {},
          migration: server.migration ?? { strategy: 'none' },
        },
      }),
    }, deployTimeoutSeconds);
  }

  async markDeployment(gameId: string, releaseId: string, patch: {
    status?: string;
    imageTag?: string | null;
    imageDigest?: string | null;
    containerName?: string | null;
    containerId?: string | null;
    upstreamHost?: string | null;
    upstreamPort?: number | null;
    protocolVersion?: string | null;
    healthAt?: Date | null;
    lastError?: string | null;
    activatedAt?: Date | null;
    stoppedAt?: Date | null;
  }) {
    const deployment = await this.db.deployment.findUnique({ where: { releaseId } });
    if (!deployment) throw apiError(404, 'DEPLOYMENT_NOT_FOUND', '部署记录不存在');
    return this.db.deployment.update({ where: { releaseId }, data: { gameId, ...patch } });
  }
}

export function sha256Hex(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
