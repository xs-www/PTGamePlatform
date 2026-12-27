# M2 发布存储与版本管理

状态：代码已实现；本地类型检查、lint、离线单测、Web 构建通过。PostgreSQL 端到端及真实 NAS 挂载验证待执行。仍以 M1 的 HTML5 单机游戏为运行范围，SDK、Cocos、联机及生产部署分别留在 M3–M6。

## 1. 实现与行为

- 发布包校验后按未压缩原始文件字节计算 SHA-256。热存储目录为 `GAME_DATA_ROOT/blobs/sha256/<前两位>/<完整hash>`。同一文件跨游戏、版本、素材包复用。发布文件清单、Blob 元信息、素材依赖、归档队列与 active 版本切换在同一 PostgreSQL 事务中记录。旧版本不可覆盖。
- 既有 M1 版本首次后台扫描/访问时从原 storageKey 目录导入 Blob 仓库，数据库提交成功后才清除该旧目录。建议升级前先备份数据库和旧游戏数据卷；迁移期间需要额外空间。
- 玩家在详情页浏览历史版本、下载 ZIP、固定或取消固定一个版本；默认游玩自己的固定版本，否则最新版本。所有玩家共享文件。下载 ZIP 从文件清单重建，字节内容保持不变，但不是上传 ZIP 的二进制副本。
- 冷版本通过固定、游玩或下载触发恢复请求；恢复完成前不会启动，玩家通过刷新或自动轮询查看状态。运行页面每分钟刷新五分钟租约，浏览器退出后到期释放。
- 公共素材包使用不可变 ID + SemVer，发布时在事务内锁定每个精确版本。发布游戏时缺少依赖或依赖未缓存将拒绝，未缓存的依赖同时提交恢复请求。素材预览为常规位图；禁止上传脚本、HTML、SVG。M2 不开放永久删除素材/发行版本接口。
- 管理页面显示 NAS 状态、已注册 Blob 的逻辑用量、热缓存去重用量、潜在可回收用量、各游戏逻辑及热缓存占用、持久化任务状态和最近错误。跨游戏用量会共享文件，不能直接相加。
- 手动清理只回收所有引用均已经归档且不受保护的本机 Blob；当前 active、用户固定、未归档、恢复任务、运行租约及对应素材依赖均受到保护。先检查 NAS 标记与校验归档清单及对象，再删除热副本。归档副本不会被清理。文件是否在热存储由文件系统状态判断，进程中断后无需依赖旧缓存状态恢复。

## 2. 启动与 M1 升级（Windows）

不覆盖已经配置好的 `.env`，必要时从 `.env.example` 手动增补 M2 配置。Docker 默认使用已有的 game-data 持久卷，未配置 NAS 时仍能发布、游玩和固定，归档任务会等待。不要执行 `docker compose down -v`。

```powershell
pnpm check
docker compose up -d --build
docker compose ps -a
docker compose logs migrate core
```

浏览器打开 http://localhost:28600，进入游戏详情的“版本管理”，管理员进入“公共素材库”及“存储与归档”。

## 3. NAS 冷存储配置（Mac Studio）

Mac Studio 的本地 SSD 存放热数据（默认 Docker game-data 卷），NAS 只用于冷归档。以下路径均为示例，替换为实际、允许 Docker Desktop 访问的已挂载共享。不要让应用自行创建 NAS 标记，也不要在未挂载的空目录创建标记。

```bash
# 确认共享已真实挂载后执行；首次初始化专用归档目录。
mkdir -p /Volumes/GameArchive/gameplatform
openssl rand -hex 16 > /Volumes/GameArchive/gameplatform/.gameplatform-nas-id
cat /Volumes/GameArchive/gameplatform/.gameplatform-nas-id
```

在现有 `.env` 添加：

```dotenv
NAS_HOST_ROOT=/Volumes/GameArchive/gameplatform
NAS_ID=替换成标记文件中的唯一值
STORAGE_POLL_MS=5000
NAS_TIMEOUT_MS=15000
HOT_RESERVE_BYTES=536870912
PIN_QUOTA_BYTES=1073741824
```

使用附加 Compose 文件（NAS bind mount 不自动创建宿主机目录）：

```bash
docker compose -f compose.yaml -f compose.nas.yaml up -d --build
docker compose -f compose.yaml -f compose.nas.yaml logs core
```

确认 NAS 共享允许容器的 node 用户读写。对于本地非 Docker 开发，设置 `NAS_ROOT` 与 `NAS_ID` 即可。标记匹配后会读写探测，归档中的对象与清单必须完整校验；任务失败会自动指数退避重试。若操作系统 SMB I/O 卡住，Core 在设定预算后停止等待，避免并发重复操作；需让底层挂载恢复或重新挂载，Docker Desktop 如不能观察到重新挂载则重启 Core 容器（任务仍保存在 PostgreSQL）。真实 Mac Studio/NAS 挂载表现尚待 M6 实测。

归档不是独立灾备。NAS 标记不可跨不同归档卷复用；应另行备份 PostgreSQL、配置以及重要发布/素材数据。

## 4. 素材包协议与运行时

素材 ZIP 示例：

```text
manifest.json
files/
  cover.png
  soundtrack.ogg
  data.json
```

`manifest.json`：

```json
{
  "id": "forest-assets",
  "version": "1.0.0",
  "title": "Forest Assets",
  "category": "环境素材",
  "tags": ["森林", "UI"],
  "preview": "files/cover.png"
}
```

ZIP 解压及上传均受 100 MiB 限制，最多 10,000 条目。支持常规位图、音频、文本、JSON、CSV、字体及非执行二进制。预览可选，必须为不超过 2 MiB 的有效图像文件。游戏 manifest 中声明：

```json
"assets": [{"id": "forest-assets", "version": "1.0.0"}]
```

HTML5 游戏使用同源 URL（游戏入口路径假设在 `client/` 的直接子级）：

```javascript
const cover = new URL("../assets/forest-assets/1.0.0/cover.png", location.href);
```

也可使用绝对路径 `/api/v1/runtime/<game-id>/<release-version>/assets/<asset-id>/<asset-version>/<files 下相对路径>`。服务端仅允许该发布已锁定的素材版本。SDK resolve 接口及跨域 SDK 鉴权将在 M3 接入。

## 5. 验收步骤

```powershell
pnpm check
./scripts/build-example.ps1
node scripts/m1-smoke.mjs
node scripts/m2-smoke.mjs
```

M2 脚本创建独立随机 PostgreSQL schema、临时热/NAS 目录和 Core 端口 28604，不修改正常用户数据。检查：未配置标记时离线发布、素材依赖缺失拒绝、跨版本/素材去重、用户无管理员权限、固定状态在重启后保留、补齐标记后自动归档、多玩家固定保护、取消固定后回收、错误标记阻止清理、旧版恢复并下载及运行时素材依赖隔离。真实 NAS 还需拔线/卸载、重连及途中中断测试。

## 6. 当前约束

- 一个 Core 实例独占热存储与队列处理；不支持多个 Core 写入同一数据卷。单进程互斥保护发布、恢复、清理及读取。
- 当前使用轮询队列与 PostgreSQL 状态，不需要额外 Redis 任务持久化；超时重试间隔逐步增加至约 4 分钟。
- 新增文件在 DB 发布事务前落盘，若事务失败可能保留无引用 Blob；当前统计为已注册文件，不自动删除未知/孤立文件。处理磁盘异常或孤立对象审计需另行维护。缓存清理只删除已确认归档的引用文件。
- 运行读取与 ZIP 重建受原发行包 100 MiB 解压上限保护，使用缓冲区而非流式重建；后续大型资源可改为流式读写。
- 没有自动定时淘汰、永久删除、归档定期巡检或独立数据库备份流程；M2 当前为管理员手动清理并在清理前重新校验归档。
