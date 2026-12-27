# M1 游戏库 MVP 实施记录

2026-12-23。已完成 Windows 开发主线的代码、类型检查、编译与真实 PostgreSQL HTTP 联调；用户确认 M1 实机验证通过，可进入 M2。

## 已实现

- PostgreSQL 新增 Users、UserIdentity（外部 OIDC 绑定预留）、AuthSession、Game、Release、Favorite；保留 M0 数据，新增迁移。发布版本不可覆盖，active partial unique index，事务切换版本。
- 本地注册/登录/退出、昵称修改、密码修改并撤销旧会话、一次性管理员初始化（私有密钥），可配置普通注册邀请码；HTTP-only host-only session cookie、哈希化 session、请求 Origin 校验及登录/注册限流。当前使用 Node 内置 scrypt 密码派生而非原设计 Argon2id，避免额外原生依赖，后续可引入多算法迁移。
- 深色响应式作品库、搜索、标签筛选、收藏、作品详情、截图、设备和版本信息、个人中心、发行管理、服务状态、嵌入和沉浸式播放。
- 管理员 ZIP 原始二进制上传，限制压缩及展开总大小 100 MiB、最多 10,000 条目；classic ZIP stored/deflate，校验目录/local header、CRC、声明与实际展开大小、路径、特殊文件、压缩率、条目重叠与 schema/语义。拒绝 ZIP64、加密和非 HTML5 单机包；不支持 SDK/公共素材依赖的发布直到其功能实现。当前最多同时处理一个上传，压缩包和已解压内容有界缓冲在内存（尚未改为流式落盘，100 MiB 配额内）。校验通过后写私有暂存、原子重命名并提交 DB；失败删除本次文件，异常断电造成的孤立对象在 M2 做对账回收。
- 游戏运行文件保存于本机独立 `game-data` 持久化卷。默认 `http://<game-id>.localhost:28601`，门户在 28600，独立 Host 检查，Caddy 运行口仅服务 runtime，门户拒绝 runtime 路由（这是 M1 当时的双端口配置；M3 起 Docker 网关改为共用单端口 28600，游戏仍按 `<game-id>.localhost` 子域隔离）；iframe sandbox、CSP 和精确来源。游戏自身静态资源仅在本机运行口可直接请求，M1 尚未实现逐次启动票据或静态资源访问授权（M3），不可将当前配置对公网开放。生产域名/DNS/TLS、手机真实设备验证留到 M6。

## 测试

`pnpm check` 执行 lint、TypeScript、25 项路径/语义、4 项 AJV Schema、7 项 M1 ZIP/版本/密码测试、前后端生产构建。HTTP 冒烟脚本 `scripts/m1-smoke.mjs` 对实际本机 PostgreSQL 的独立随机测试 schema 执行两次迁移、账号注册及登录、未授权拒绝、管理员发布真实示例、重复拒绝、列表/收藏、错误 runtime Host 拒绝、静态读取、Origin 校验、昵称/密码修改及会话撤销。结束清理独立测试 schema 与测试游戏目录。没有改动主数据库的 public schema。

## 实机验收与后续事项

用户于 2026-12-23 确认验证通过。实机验收以用户确认作为依据，代理终端未独立操作 Docker daemon 或浏览器重跑。NAS 历史版本固定、素材库、SDK、Cocos、联机功能均未在 M1 实现；ARM64 与真实移动设备部署仍待后续验证。
