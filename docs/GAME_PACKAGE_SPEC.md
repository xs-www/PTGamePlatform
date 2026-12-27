# 游戏发行包规范 v1（草案）

规范版本与游戏版本相互独立。平台接收 ZIP，而不是引擎源工程（独立后端可携带构建源）。仅管理员可信自研包允许发布，禁止将上传入口向一般访客开放。

## 1. 目录与 Manifest

```text
game-1.0.0.zip
├── manifest.json
├── metadata/cover.webp
├── metadata/screenshots/01.webp
├── client/index.html
├── client/assets/...
└── server/                  # dedicated 才允许
    ├── Dockerfile           # build 模式
    └── ...
```

完整单机示例（JSON）：

```json
{
  "schemaVersion": 1,
  "sdkVersion": "1.0.0",
  "id": "penguin-puzzles",
  "version": "1.0.0",
  "title": "企鹅谜题",
  "description": "原创编程解谜游戏",
  "engine": "html5",
  "mode": "singleplayer",
  "cover": "metadata/cover.webp",
  "screenshots": ["metadata/screenshots/01.webp"],
  "tags": ["解谜", "编程"],
  "client": {
    "entry": "client/index.html",
    "devices": ["desktop", "mobile"],
    "orientation": "any",
    "launchModes": ["embedded", "immersive"]
  },
  "capabilities": ["backup", "achievements"],
  "assets": [{"id": "common-ui", "version": "1.0.0"}],
  "backup": {
    "sources": [{"id": "progress", "kind": "browser", "storage": "opfs", "path": "saves", "adapter": "game"}]
  },
  "achievements": [{"id": "first-level", "title": "初次通关"}]
}
```

| 字段 | 契约 |
|---|---|
| schemaVersion | 正整数；未知主版本拒绝 |
| sdkVersion | 游戏所依赖的 SDK 协议版本；无 SDK 能力的纯静态包可省略 |
| id | 永久稳定，小写 slug `[a-z][a-z0-9-]{2,47}`；不能与其他游戏冲突 |
| version | SemVer；同 ID+版本不可覆盖、不可重用；管理员显式激活版本，正常发布仅允许更高版本 |
| title/description | 纯文本，平台输出转义；title 必填 |
| engine | `html5`/`cocos`；`godot` 仅实验开关 |
| mode | `singleplayer` / `relay` / `dedicated` |
| cover/screenshots | 包内相对文件路径，封面必填 |
| tags | 搜索标签；管理员可额外配置分类 |
| client | entry 必填；支持设备、方向、运行模式，至少一种设备；入口和构建产物必须位于 client/ |
| capabilities | `backup`, `achievements`, `rooms`, `realtime`，按模式校验和授权；M4 relay 必须同时声明 `rooms` 与 `realtime`；M5 dedicated 只接受 `backup`/`achievements`，实时流量直接走自身服务 `/game-api` |
| assets | 素材包 id + 精确版本；不存在或未通过校验即阻止发布 |
| backup | 可选；声明备份源，不声明格式或存档结构 |
| achievements | 可选；唯一稳定成就 ID，文案与定义由游戏提供 |
| room | relay 可选；声明房间人数、断线窗口、单条消息与速率上限；M4 的 `provider` 只接受 `platform` 或省略 |
| server | dedicated 必填，其他模式禁止；M5 起 Core 可发布/运行 dedicated，首期仅支持 Dockerfile `build` 来源 |

路径一律 POSIX 相对路径（容器内部声明路径例外，由 volume + 相对路径表示）。禁止绝对路径、`..`、反斜杠、符号链接、硬链接、大小写冲突和重复条目。上传以实际解压字节、文件数、单项大小校验，拒绝 ZIP bomb、特殊设备及路径逃逸；文件名规范化后再校验；只用临时目录解压，禁止覆盖已有版本。

## 2. 联网字段

`relay` + `dedicated` 不允许玩家选择 release。M4/M5 的 `relay` 只接受 `room.provider: "platform"`（省略等同 platform），必须同时具有 `rooms`、`realtime` 能力和 `sdkVersion`；M5 不启用 dedicated 的平台房间，dedicated 可声明 `room.provider: "game"` 或省略，并使用自身服务端实时通信。房间参数可选：`room.maxPlayers`（默认 4，2–256）、`room.reconnectSeconds`（默认 30，0–600）、`room.maxMessageBytes`（默认 16384，256–65536 字节/条）、`room.messagesPerSecond`（默认 20，1–100 条/秒/玩家）。平台给出邀请码及房间控制面，不解析玩法逻辑、不承诺强一致帧同步，不为转发模式保存权威游戏状态。断线成员在重连窗口内保留座位/房主身份；窗口结束后离开并由最早加入的其他成员继任，无人继任则关闭房间。

dedicated 追加示例：

```json
{
  "server": {
    "source": {"type": "build", "context": "server", "dockerfile": "server/Dockerfile"},
    "port": 8080,
    "healthPath": "/healthz",
    "protocolVersion": "1",
    "volumes": [{"id": "world", "mountPath": "/app/data"}],
    "database": {"type": "postgres", "optional": false},
    "resources": {"cpu": 2, "memoryMiB": 1024},
    "migration": {"strategy": "manual-or-hook"}
  }
}
```

source 设计上三种：build（可信 Dockerfile，受控构建环境）；image-archive（包内 OCI 或 Docker image archive，导入验证平台与 digest）；registry（批准仓库、不可变 digest；凭据由平台配置）。**M5 首期只接受 `source.type="build"`**；另外两种 schema 预留，Core 发布校验会拒绝。`source.context` 必须是 `server` 或其子目录且 `source.dockerfile` 位于该 context 内；构建上下文只包含该目录中的文件，不带平台凭据。首版不接受用户任意 Compose 透传，Compose 文件即使随包上传也不会被控制器使用。

M5 受控运行契约：

- 控制器以 `releaseId` 为中心构建本地镜像 `gp-game-<id>:<releaseId>`，只接收由 Core 打包的 `server/` context tar；不执行宿主 shell，不接受 Docker `Binds`/`PortBindings`/`Privileged`/宿主网络/PID/IPC/设备/任意环境变量。游戏容器固定以 `1000:1000` 运行、根文件系统只读、`CapDrop=ALL`、`no-new-privileges`、`PidsLimit=128`、声明 CPU/内存、无发布端口、只连该游戏的内部 Docker 网络；`/tmp` 是 32MiB 无执行 tmpfs，根文件系统其余部分不可写。声明卷挂载到 `/app/<...>`，需要镜像预先创建可被 UID 1000 写入的挂载目录（空命名卷会继承镜像目录的属主/权限）。
- `database.type` 可为 `none` 或 `postgres`。postgres 会为每游戏创建独立的 `postgres:17-alpine` 容器和专属命名卷，不发布端口，仅在该游戏内部网络上；`optional` 字段目前保留语义但 M5 仍要求独立 DB 健康后启动游戏。平台核心数据库不挂载、不注入游戏容器。
- 平台向游戏容器只注入 `GAME_ID`、`GAME_RELEASE`、`GAME_RELEASE_ID`、`GAME_PROTOCOL_VERSION`、`PORT`，以及使用独立库时的 `DATABASE_URL`。游戏 `/healthz`（即 `healthPath`）必须返回 200 JSON：`{"status":"ok","release":"<manifest.version>","protocolVersion":"<manifest.server.protocolVersion>"}`；任一字段不匹配都导致候选发布失败，不切流量。
- 同源 `/game-api/*` 经 Caddy 转发到控制器边缘，再转发到当前活跃游戏容器并去掉 `/game-api` 前缀；控制器不把容器端口发布到宿主。边缘会覆盖/注入 `X-GP-Game-Id`、`X-GP-Release`、`X-GP-Protocol-Version`；若客户端携带 `X-GP-Client-Release` 且与当前 release 不一致，返回 409 `RELEASE_CHANGED`。游戏客户端应发送当前 `PlatformContext.release`，避免旧页面误连新服务端。
- dedicated 发布在构建镜像期间旧版本继续服务；候选镜像构建成功后进入每游戏维护期（禁止新启动、结束旧会话/撤销 SDK 令牌），由控制器停止旧容器、启动新容器并做健康检查，成功后原子切换 active release、路由与 deployment 状态。健康失败时优先重启旧容器并验证旧健康响应与旧路由；无法恢复则保持维护并标记 `recovery_required`。失败候选被移除，已命名数据卷、独立 DB 容器与数据保留；控制器不清空/复制数据库，游戏入口必须使用向后兼容或自行幂等的迁移（M5 首期不自动执行备份/恢复/迁移钩子）。
- `volumes` 为命名 Docker 卷（跨 release 重用），不是宿主 bind；Docker 容器/网络/卷都带 `gameplatform.managed=true`、`gameplatform.game` 标签，控制器只会清理匹配标签的旧资源。部署状态和镜像摘要记录在 `deployments` 表；旧 active release 被标记为非 active，历史版本禁止启动（版本锁定）。

## 3. 构建产物要求

原生 HTML5：相对路径加载，避免假设 `/` 是游戏根路径；支持指定 viewport、触摸按需。Cocos Creator：导出 Web Mobile 或适合自适应 UI 的 Web 构建产物，把完整发布目录作为 client/；严禁上传半成品或依赖 Creator 编辑器。Cocos 的资产动态加载从配置的基址解析，不能未经验证改写引擎内部资源路径。首版本地化资源；远程依赖须明确声明及审核。

Godot 实验规范见专文，默认不纳入正式支持。游戏不得注册超出自己版本目录的 Service Worker，不得假定页面顶层、同源平台、固定 IPv4/IPv6 或服务端端口。静态资源不可变缓存；严禁内容依赖隐式网络地址。SDK 能力可选，最小静态游戏只需 manifest、入口、封面。

## 4. 资源配额（建议默认，可配置）

| 项 | 默认 |
|---|---:|
| 前端解压总大小 | 100 MiB（大型游戏可设 500 MiB） |
| 封面文件 | 2 MiB |
| 单次存档备份 | 100 MiB（游戏可覆盖） |
| 素材包 | 500 MiB |
| 最大包目录数/文件数 | 100,000 条目 |
| 服务端镜像归档 | 2 GiB（可覆盖） |
| CPU / 内存 | 2 核 / 1 GiB（可覆盖，数据库单独） |

平台须在上传前估算本机暂存、旧版、构建缓存及展开资源的峰值空间，磁盘不足拒绝，并在后台显示原因。包大小限制控制存储而非保证首屏速度。

## 5. 发布前验收

校验 manifest、依赖、实际资源大小、架构、入口/MIME、健康检查、SDK 协议；平台至少执行启动 smoke test，移动设备、触控、存取档 roundtrip 与联机逻辑需作者测试。所有失败保留诊断且不激活。这是实施规范草案，待 schema 与示例 fixture 在开发第一阶段由测试固化。

参考：https://docs.cocos.com/creator/3.7/manual/en/editor/publish/publish-web.html
