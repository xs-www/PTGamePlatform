// @static-doc
// 作用：M5 受控 Docker 部署器：固定镜像构建、独立网络/卷/PostgreSQL、受限游戏容器、健康检查、回退与路由状态。
//
// ## 契约与约束
// - 只操作带 gameplatform.managed=true 标签的容器/网络/卷；容器名、端口、镜像、卷全部从固定模板与 releaseId 生成。
// - 游戏容器强制非 root、只读根文件系统、drop ALL capabilities、no-new-privileges、无端口发布/宿主 bind/设备；
//   独立内部网络只允许游戏服务与独立 PostgreSQL/控制器互通。
// - 健康响应必须同时匹配 status=ok、release 与 protocolVersion；新版本失败时优先恢复旧容器并保留旧路由。
// - 持久卷与 DB 容器不随游戏 release 创建/删除；数据卷命名稳定，回退只切回已通过健康检查的旧服务。
// @end-static-doc

import Docker from 'dockerode';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { validateServerSpec, type ServerSpec } from './spec';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const gamePattern = /^[a-z][a-z0-9-]{2,47}$/;
const sleep = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const statusCode = (error: unknown) => (error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 0);

export type ControllerConfig = {
  stateDir: string;
  selfContainer: string;
  domainSuffix: string;
  healthTimeoutMs: number;
  databaseImage: string;
};

export type BuildResult = {
  imageTag: string;
  imageDigest: string;
  architecture: string;
  os: string;
};

export type DeployResult =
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

export type Route = {
  gameId: string;
  releaseId: string;
  releaseVersion: string;
  protocolVersion: string;
  imageTag: string;
  containerName: string;
  containerId: string;
  port: number;
  healthPath: string;
  activeSince: string;
};

type PersistedState = {
  version: 1;
  routes: Record<string, Route>;
  databases: Record<string, { password: string }>;
};

export class Deployer {
  readonly docker: Docker;
  private state: PersistedState = { version: 1, routes: {}, databases: {} };
  private selfId = '';
  private readonly deploying = new Set<string>();

  constructor(readonly config: ControllerConfig, docker = new Docker()) {
    this.docker = docker;
  }

  private get stateFile() {
    return join(this.config.stateDir, 'routes.json');
  }

  async initialize() {
    await mkdir(this.config.stateDir, { recursive: true });
    try {
      const parsed = JSON.parse(await readFile(this.stateFile, 'utf8')) as Partial<PersistedState>;
      if (parsed.version === 1 && parsed.routes && typeof parsed.routes === 'object') {
        this.state = { version: 1, routes: parsed.routes, databases: parsed.databases ?? {} };
      }
    } catch {
      this.state = { version: 1, routes: {}, databases: {} };
    }
    await this.self();
    for (const route of Object.values(this.state.routes)) {
      try {
        await this.attachToNetwork(this.networkName(route.gameId));
      } catch (error) {
        console.error('controller route reattach failed:', route.gameId, errorText(error).slice(0, 300));
      }
    }
  }

  private async persist() {
    const temporary = `${this.stateFile}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(this.state, null, 2), 'utf8');
    await rename(temporary, this.stateFile);
  }

  private async self() {
    if (this.selfId) return this.selfId;
    const info = await this.docker.getContainer(this.config.selfContainer).inspect();
    this.selfId = info.Id;
    return this.selfId;
  }

  async health() {
    const version = await this.docker.version();
    return { docker: version.Version, architecture: version.Arch, os: version.Os, routes: Object.keys(this.state.routes).length };
  }

  routesSnapshot() {
    return { ...this.state.routes };
  }

  routeFor(gameId: string): Route | undefined {
    return this.state.routes[gameId];
  }

  private imageTag(gameId: string, releaseId: string) {
    return `gp-game-${gameId}:${releaseId}`;
  }

  private networkName(gameId: string) {
    return `gpnet-${gameId}`;
  }

  private serverName(gameId: string, releaseId: string) {
    return `gp-${gameId}-${releaseId.slice(0, 8)}`;
  }

  private dbName(gameId: string) {
    return `gpdb-${gameId}`;
  }

  private volumeName(gameId: string, volumeId: string) {
    return `gpvol-${gameId}-${volumeId}`;
  }

  private labels(gameId: string, role: string, releaseId?: string): Record<string, string> {
    return {
      'gameplatform.managed': 'true',
      'gameplatform.game': gameId,
      'gameplatform.role': role,
      ...(releaseId ? { 'gameplatform.release': releaseId } : {}),
    };
  }

  private assertIds(gameId: unknown, releaseId: unknown) {
    if (typeof gameId !== 'string' || !gamePattern.test(gameId)) throw new Error('invalid gameId');
    if (typeof releaseId !== 'string' || !uuidPattern.test(releaseId)) throw new Error('invalid releaseId');
  }

  async buildImage(gameId: string, releaseId: string, dockerfile: string, contextTar: Buffer): Promise<BuildResult> {
    this.assertIds(gameId, releaseId);
    if (!dockerfile || dockerfile.length > 256 || dockerfile.startsWith('/') || dockerfile.split('/').some(part => !part || part === '..' || part === '.' || part.includes('\\'))) {
      throw new Error('invalid Dockerfile path');
    }
    if (!contextTar.length) throw new Error('empty build context');
    const tag = this.imageTag(gameId, releaseId);
    const stream = await this.docker.buildImage(Readable.from([contextTar]), {
      t: tag,
      dockerfile,
      version: '2',
      rm: true,
      forcerm: true,
    });
    await consumeBuild(stream);
    const [image, daemon] = await Promise.all([this.docker.getImage(tag).inspect(), this.docker.version()]);
    if (image.Os !== daemon.Os || image.Architecture !== daemon.Arch) {
      throw new Error(`image architecture mismatch: image=${image.Os}/${image.Architecture} daemon=${daemon.Os}/${daemon.Arch}`);
    }
    return { imageTag: tag, imageDigest: image.Id, architecture: image.Architecture, os: image.Os };
  }

  private async attachToNetwork(networkName: string) {
    const network = this.docker.getNetwork(networkName);
    const inspected = await network.inspect();
    const selfId = await this.self();
    if (!inspected.Containers || !inspected.Containers[selfId]) {
      await network.connect({ Container: selfId });
    }
  }

  private async ensureNetwork(gameId: string) {
    const name = this.networkName(gameId);
    try {
      await this.docker.getNetwork(name).inspect();
    } catch (error) {
      if (statusCode(error) !== 404) throw error;
      await this.docker.createNetwork({
        Name: name,
        Driver: 'bridge',
        Internal: true,
        Labels: this.labels(gameId, 'network'),
      });
    }
    await this.attachToNetwork(name);
    return name;
  }

  private async ensureVolume(gameId: string, volumeId: string, role: string) {
    const name = this.volumeName(gameId, volumeId);
    try {
      await this.docker.createVolume({ Name: name, Labels: this.labels(gameId, role) });
    } catch (error) {
      if (statusCode(error) !== 409) throw error;
    }
    return name;
  }

  private async ensureVolumes(gameId: string, spec: ServerSpec) {
    for (const volume of spec.volumes) await this.ensureVolume(gameId, volume.id, 'game-data');
  }

  private async inspectContainer(name: string) {
    try {
      return await this.docker.getContainer(name).inspect();
    } catch (error) {
      if (statusCode(error) === 404) return null;
      throw error;
    }
  }

  private async removeManagedContainer(name: string, gameId: string) {
    const info = await this.inspectContainer(name);
    if (!info) return;
    const labels = info.Config.Labels ?? {};
    if (labels['gameplatform.managed'] !== 'true' || labels['gameplatform.game'] !== gameId) {
      throw new Error(`refusing to remove non-managed container ${name}`);
    }
    const container = this.docker.getContainer(info.Id);
    try {
      await container.remove({ force: true, v: true });
    } catch (error) {
      if (statusCode(error) !== 404) throw error;
    }
  }

  private async stopContainer(name: string) {
    const info = await this.inspectContainer(name);
    if (!info?.State.Running) return false;
    await this.docker.getContainer(info.Id).stop({ t: 10 });
    return true;
  }

  private async startContainer(name: string) {
    const info = await this.inspectContainer(name);
    if (!info) throw new Error(`container ${name} does not exist`);
    if (!info.State.Running) await this.docker.getContainer(info.Id).start();
  }

  private async waitForPort(host: string, port: number, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    let last = 'not checked';
    while (Date.now() < deadline) {
      try {
        await new Promise<void>((ok, fail) => {
          const socket = createConnection({ host, port, timeout: 1500 });
          socket.setTimeout(1500);
          socket.once('connect', () => { socket.end(); ok(); });
          socket.once('timeout', () => socket.destroy(new Error('port timeout')));
          socket.once('error', fail);
        });
        return;
      } catch (error) {
        last = errorText(error);
        await sleep(400);
      }
    }
    throw new Error(`database port wait failed: ${last}`);
  }

  private async ensureDatabase(gameId: string, networkName: string) {
    const name = this.dbName(gameId);
    const info = await this.inspectContainer(name);
    let password = this.state.databases[gameId]?.password;
    if (info) {
      const existing = (info.Config.Env ?? []).find(item => item.startsWith('POSTGRES_PASSWORD='));
      if (existing) password = existing.slice('POSTGRES_PASSWORD='.length);
      if (!password) throw new Error('existing game database credential is unavailable');
    }
    if (!info) {
      password = password ?? randomBytes(24).toString('base64url');
      await this.ensureVolume(gameId, 'db', 'database-data');
      const volume = this.volumeName(gameId, 'db');
      const memory = 256 * 1024 * 1024;
      await this.docker.createContainer({
        name,
        Image: this.config.databaseImage,
        Env: ['POSTGRES_USER=game', `POSTGRES_PASSWORD=${password}`, 'POSTGRES_DB=game', 'PGDATA=/var/lib/postgresql/data/pgdata'],
        Labels: this.labels(gameId, 'database'),
        HostConfig: {
          NetworkMode: networkName,
          Mounts: [{ Type: 'volume', Source: volume, Target: '/var/lib/postgresql/data' }],
          RestartPolicy: { Name: 'unless-stopped' },
          Memory: memory,
          MemorySwap: memory,
          NanoCpus: 500_000_000,
          LogConfig: { Type: 'json-file', Config: { 'max-size': '5m', 'max-file': '2' } },
          SecurityOpt: ['no-new-privileges:true'],
        },
        Healthcheck: {
          Test: ['CMD-SHELL', 'pg_isready -U game -d game'],
          Interval: 5_000_000_000,
          Timeout: 2_000_000_000,
          Retries: 10,
          StartPeriod: 5_000_000_000,
        },
      });
      this.state.databases[gameId] = { password };
      await this.persist();
    }
    const container = this.docker.getContainer(name);
    const latest = await this.inspectContainer(name);
    if (!latest?.State.Running) await container.start();
    await this.waitForPort(name, 5432, Math.max(20_000, Math.min(this.config.healthTimeoutMs, 60_000)));
    return `postgresql://game:${encodeURIComponent(password!)}@${name}:5432/game`;
  }

  private async waitHealth(route: { containerName: string; port: number; healthPath: string }, expected: { version: string; protocolVersion: string }, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    let last = 'no response';
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://${route.containerName}:${route.port}${route.healthPath}`, { signal: AbortSignal.timeout(2500) });
        const body = await response.json().catch(() => null) as { status?: unknown; release?: unknown; protocolVersion?: unknown } | null;
        if (response.status === 200 && body?.status === 'ok' && body.release === expected.version && body.protocolVersion === expected.protocolVersion) {
          return new Date().toISOString();
        }
        last = `health mismatch HTTP ${response.status} ${JSON.stringify(body)}`;
      } catch (error) {
        last = errorText(error);
      }
      await sleep(500);
    }
    throw new Error(`health check failed: ${last.slice(0, 300)}`);
  }

  private serverEnv(gameId: string, releaseId: string, version: string, spec: ServerSpec, databaseUrl?: string) {
    const env = [
      `GAME_ID=${gameId}`,
      `GAME_RELEASE=${version}`,
      `GAME_RELEASE_ID=${releaseId}`,
      `GAME_PROTOCOL_VERSION=${spec.protocolVersion}`,
      `PORT=${spec.port}`,
    ];
    if (databaseUrl) env.push(`DATABASE_URL=${databaseUrl}`);
    return env;
  }

  private serverHostConfig(gameId: string, spec: ServerSpec, networkName: string): Docker.HostConfig {
    const memory = spec.resources.memoryMiB * 1024 * 1024;
    return {
      NetworkMode: networkName,
      Mounts: spec.volumes.map(volume => ({
        Type: 'volume' as const,
        Source: this.volumeName(gameId, volume.id),
        Target: volume.mountPath,
      })),
      Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=32m' },
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      Privileged: false,
      PublishAllPorts: false,
      PidsLimit: 128,
      Memory: memory,
      MemorySwap: memory,
      NanoCpus: Math.round(spec.resources.cpu * 1_000_000_000),
      RestartPolicy: { Name: 'no' },
      LogConfig: { Type: 'json-file', Config: { 'max-size': '5m', 'max-file': '2' } },
    };
  }

  private async createServerContainer(gameId: string, releaseId: string, version: string, spec: ServerSpec, networkName: string, databaseUrl?: string) {
    const name = this.serverName(gameId, releaseId);
    await this.removeManagedContainer(name, gameId);
    await this.ensureVolumes(gameId, spec);
    await this.docker.createContainer({
      name,
      Image: this.imageTag(gameId, releaseId),
      User: '1000:1000',
      WorkingDir: '/app',
      Env: this.serverEnv(gameId, releaseId, version, spec, databaseUrl),
      Labels: { ...this.labels(gameId, 'game-server', releaseId), 'gameplatform.version': version },
      HostConfig: this.serverHostConfig(gameId, spec, networkName),
      Tty: false,
      OpenStdin: false,
      AttachStdin: false,
      AttachStdout: false,
      AttachStderr: false,
      NetworkDisabled: false,
    });
    return name;
  }

  async deploy(gameId: string, releaseId: string, releaseVersion: string, rawSpec: unknown): Promise<DeployResult> {
    this.assertIds(gameId, releaseId);
    if (!releaseVersion || releaseVersion.length > 128) throw new Error('invalid release version');
    if (this.deploying.has(gameId)) throw new Error('deployment already in progress for this game');
    this.deploying.add(gameId);
    const spec = validateServerSpec(rawSpec);
    const tag = this.imageTag(gameId, releaseId);
    let candidateName = this.serverName(gameId, releaseId);
    const previous = this.routeFor(gameId);
    let previousWasRunning = false;
    try {
      const [image, daemon] = await Promise.all([this.docker.getImage(tag).inspect(), this.docker.version()]);
      if (image.Os !== daemon.Os || image.Architecture !== daemon.Arch) {
        throw new Error(`image architecture mismatch: image=${image.Os}/${image.Architecture} daemon=${daemon.Os}/${daemon.Arch}`);
      }
      const networkName = await this.ensureNetwork(gameId);
      let databaseUrl: string | undefined;
      if (spec.database.type === 'postgres') databaseUrl = await this.ensureDatabase(gameId, networkName);
      await this.ensureVolumes(gameId, spec);
      candidateName = await this.createServerContainer(gameId, releaseId, releaseVersion, spec, networkName, databaseUrl);
      if (previous) {
        const previousInfo = await this.inspectContainer(previous.containerName);
        previousWasRunning = Boolean(previousInfo?.State.Running);
        await this.stopContainer(previous.containerName);
      }
      const candidate = this.docker.getContainer(candidateName);
      await candidate.start();
      const healthAt = await this.waitHealth(
        { containerName: candidateName, port: spec.port, healthPath: spec.healthPath },
        { version: releaseVersion, protocolVersion: spec.protocolVersion },
        this.config.healthTimeoutMs,
      );
      await candidate.update({ RestartPolicy: { Name: 'unless-stopped' } });
      const candidateInfo = await candidate.inspect();
      this.state.routes[gameId] = {
        gameId,
        releaseId,
        releaseVersion,
        protocolVersion: spec.protocolVersion,
        imageTag: tag,
        containerName: candidateName,
        containerId: candidateInfo.Id,
        port: spec.port,
        healthPath: spec.healthPath,
        activeSince: healthAt,
      };
      await this.persist();
      if (previous) {
        try { await this.removeManagedContainer(previous.containerName, gameId); } catch (error) { console.error('old container cleanup failed:', errorText(error).slice(0, 200)); }
      }
      return {
        ok: true,
        containerName: candidateName,
        containerId: candidateInfo.Id,
        upstreamHost: candidateName,
        upstreamPort: spec.port,
        protocolVersion: spec.protocolVersion,
        healthAt,
        releaseId,
        releaseVersion,
      };
    } catch (error) {
      const message = errorText(error).slice(0, 1000);
      try { await this.removeManagedContainer(candidateName, gameId); } catch { /* best effort */ }
      let previousServing = false;
      if (previous) {
        try {
          await this.startContainer(previous.containerName);
          await this.waitHealth(
            { containerName: previous.containerName, port: previous.port, healthPath: previous.healthPath },
            { version: previous.releaseVersion, protocolVersion: previous.protocolVersion },
            this.config.healthTimeoutMs,
          );
          previousServing = true;
        } catch (recoveryError) {
          console.error('previous deployment recovery failed:', errorText(recoveryError).slice(0, 300));
          delete this.state.routes[gameId];
          await this.persist().catch(() => undefined);
        }
      } else {
        previousServing = !previousWasRunning;
      }
      return { ok: false, error: message, rolledBack: previousServing, previousServing };
    } finally {
      this.deploying.delete(gameId);
    }
  }
}

async function consumeBuild(stream: NodeJS.ReadableStream) {
  return await new Promise<void>((done, fail) => {
    let buffer = '';
    let buildError = '';
    let tail = '';
    const line = (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      try {
        const value = JSON.parse(trimmed) as { error?: unknown; errorDetail?: { message?: unknown }; stream?: unknown; aux?: unknown };
        if (typeof value.error === 'string' && value.error) buildError = value.error;
        if (value.errorDetail && typeof value.errorDetail.message === 'string') buildError = value.errorDetail.message;
        if (typeof value.stream === 'string') tail = (tail + value.stream).slice(-4000);
      } catch {
        tail = (tail + trimmed + '\n').slice(-4000);
      }
    };
    stream.on('data', chunk => {
      buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        line(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
      }
    });
    stream.on('error', fail);
    stream.on('end', () => {
      if (buffer.trim()) line(buffer);
      if (buildError) fail(new Error(`docker build failed: ${buildError.slice(0, 900)}`));
      else done();
    });
  });
}
