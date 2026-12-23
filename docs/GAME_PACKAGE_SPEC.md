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
| capabilities | `backup`, `achievements`, `rooms`, `realtime`，按模式校验和授权 |
| assets | 素材包 id + 精确版本；不存在或未通过校验即阻止发布 |
| backup | 可选；声明备份源，不声明格式或存档结构 |
| achievements | 可选；唯一稳定成就 ID，文案与定义由游戏提供 |
| server | dedicated 必填，其他模式禁止；详见下方 |

路径一律 POSIX 相对路径（容器内部声明路径例外，由 volume + 相对路径表示）。禁止绝对路径、`..`、反斜杠、符号链接、硬链接、大小写冲突和重复条目。上传以实际解压字节、文件数、单项大小校验，拒绝 ZIP bomb、特殊设备及路径逃逸；文件名规范化后再校验；只用临时目录解压，禁止覆盖已有版本。

## 2. 联网字段

`relay` + `dedicated` 不允许玩家选择 release。房间参数可声明 `room.maxPlayers`（默认 4）、`room.reconnectSeconds`（默认 30）；平台给出邀请码及房间控制面。独立服务可选择 `room.provider: "platform" | "game"`，后者实现自身后台逻辑，并可使用 SDK 同步房间概要。平台不在 relay 方式承诺权威游戏状态或持久世界模拟。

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

source 三种：build（可信 Dockerfile，受控构建环境）；image-archive（包内 OCI 或 Docker image archive，导入验证平台与 digest）；registry（批准仓库、不可变 digest；凭据由平台配置）。首版不接受用户任意 Compose 透传；可允许附带 Compose 作为导入建议，但只解析支持的声明、重新生成受约束 Compose，其余字段拒绝。数据库可选 none/postgres 或游戏自管服务（扩展验证后支持），独立凭据、命名卷和私有网络。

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
