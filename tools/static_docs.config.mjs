// @static-doc
// 作用：GamePlatform 静态文档配置：扫描根、模块契约、跳过项、首页与分组职责。
//
// ## 契约与约束
// - 只声明项目特有元数据，不复制生成器逻辑；修改后运行 gen_static_docs.mjs 并 --check。
// @end-static-doc

// 项目静态文档配置（code-static-documentation v3）。
// 生成：node tools/gen_static_docs.mjs  检查：node tools/gen_static_docs.mjs --check
export default {
  project: {
    title: "GamePlatform — 静态代码文档",
    summary: "个人游戏作品展馆：游戏库、不可变发行与 NAS 存储、M3 SDK、M4 relay 联机与 M5 受控 dedicated 独立游戏服务。",
    headerFile: "docs/static_headers/INDEX.md",
  },

  sourceRoots: [
    "apps/core/src",
    "apps/deploy-controller/src",
    "apps/deploy-controller/test",
    "apps/core/prisma",
    "apps/core/test",
    "apps/web/src",
    "packages/contracts/src",
    "packages/contracts/test",
    "packages/sdk/src",
    "packages/sdk/test",
    "packages/cocos-adapter/src",
    "packages/cocos-adapter/test",
    "scripts",
    "examples",
    "tools",
  ],
  outputRoot: "docs/static",
  headerRoot: "docs/static_headers",

  modules: [
    {
      path: "apps/core/src",
      intro: "NestJS Core：账号、发行、运行时、存储、M3 SDK/活动/备份、M4 房间/WS，以及 M5 dedicated 发布编排。",
      contracts: [
        "每个 Core 实例独占本机热存储；StorageService.exclusive 串行所有存储读写与回收。",
        "发行版本不可覆盖，新 active 版本仅允许 SemVer 递增；M5 接受 singleplayer、relay 与 Dockerfile dedicated，仍拒绝 image-archive/registry 来源。",
        "错误响应统一为 { code, message, requestId }；SDK 令牌与启动票据只以 SHA-256 哈希存库。",
        "relay 只有 active 版本可启动；升版事务关闭旧房间、结束旧会话并撤销令牌，WS 每条 relay 消息仍复核成员与 active。",
        "dedicated 先构建镜像，再进入维护期；控制器健康成功后才切 active/路由，健康失败优先回退旧容器，恢复失败进入 recovery_required。",
      ],
    },
    {
      path: "apps/core/prisma",
      intro: "PostgreSQL 数据契约与版本化迁移（M3 新增 9 张表；M4 新增 4 张房间/票据表；M5 新增 deployments 与 games 维护列）。",
      contracts: [
        "版本、Blob、素材与备份都是不可变对象；删除约束优先于级联。",
        "SDK 会话绑定 PlaySession；启动票据绑定目的 origin 且只能兑换一次。",
        "时长统计按用户/游戏取区间并集，日表以 UTC 日期拆分。",
        "Room 绑定 gameId+releaseId；邀请码与实时票据只存摘要，成员保留 leftAt 历史与重连窗口。",
        "Deployment 每个 release 至多一条；status=active 的每游戏唯一；Game.maintenance 在 dedicated 发布/恢复期间阻断启动。",
      ],
    },
    {
      path: "apps/web/src",
      intro: "React 门户：游戏库、版本/存储/素材管理，以及 M3 播放壳/活动/备份和 M4 联机版本锁定界面。",
      contracts: [
        "播放壳只把 gp_nonce 与 gp_host 放入 iframe URL；启动票据在验证来源后经 postMessage 传递。",
        "游戏会话令牌只保存在 SDK 闭包内；门户会话 cookie 不发送到游戏 origin。",
        "缺少 manifest 能力时不显示备份/成就入口，时长入口如实显示估计值。",
        "relay 版本面板不提供固定按钮，只允许启动 active 版本；详情页标注联机与重连窗口。",
      ],
    },
    {
      path: "apps/deploy-controller/src",
      intro: "M5 受控部署控制器：Dockerfile 构建、白名单容器/网络/独立 DB/卷、健康门禁、回退与 /game-api 边缘。",
      contracts: [
        "只操作带 gameplatform.managed 标签的受控资源；容器以 releaseId 命名，不接受任意 Docker/Compose 参数。",
        "游戏容器非 root、只读根文件系统、drop ALL、no-new-privileges、资源受限且不发布端口；只连该游戏内部网络。",
        "健康必须匹配 status=ok、release 与 protocolVersion；失败先恢复旧容器/旧路由，无法恢复进入 recovery_required；不做消息/DB 卷删除。",
      ],
    },
    {
      path: "packages/contracts/src",
      intro: "发行包与共享数据的纯预检契约：路径安全、ZIP 条目清单与 Manifest Schema 校验。",
      contracts: [
        "路径只接受 NFC、无控制字符的 POSIX 相对路径；大小写/前缀冲突直接拒绝。",
        "Manifest 语义校验只相信已校验的 schema 结果与真实文件集合。",
      ],
    },
    {
      path: "packages/sdk/src",
      intro: "浏览器/ESM 游戏 SDK：跨源握手、内存令牌、备份 adapter、成就、素材 URL 与 M4 房间/实时转发。",
      contracts: [
        "仅接受来自 window.parent、预期门户 origin 且 nonce 匹配的 gp.v1 消息。",
        "启动票据只在 postMessage 中传递；会话令牌不写 URL、localStorage 或日志。",
        "backup.create 先用 uploadToken 上传 Blob；restore 把原始 Blob 交给游戏 adapter。",
        "rooms.create/join 后以一次性票据连接 WS；断线仅在 reconnectSeconds 内重连，不重放消息，收到 room.closed 后停止。",
      ],
    },
    {
      path: "packages/cocos-adapter/src",
      intro: "Cocos Web Storage 备份适配器：导出/恢复声明的 localStorage 键，不解析游戏玩法。",
      contracts: [
        "只写入清单声明的键；来源或封套版本不匹配时拒绝且不改存储。",
        "写入失败时回滚已改键；onRestored 在成功恢复后通知游戏重载内存状态。",
      ],
    },
    {
      path: "scripts",
      intro: "示例包构建与 M1–M5 HTTP/WS/Docker 端到端冒烟脚本。",
      contracts: [
        "示例 ZIP 只用 POSIX 路径；脚本生成的 ZIP 位于被忽略的 dist/。",
        "冒烟脚本使用随机隔离 PostgreSQL schema、临时数据目录并在结束时清理。",
      ],
    },
    {
      path: "examples",
      intro: "接入 M3 SDK 的 HTML5/Cocos 样例、M4 relay 双人井字棋与 M5 dedicated 独立服务示例。",
      contracts: [
        "HTML5 示例通过 /api/v1/sdk/browser.js 加载 SDK；直接打开时降级为本地存档。",
        "Cocos 示例由 Creator CLI 生成真实 Web Mobile 导出；creator/assets/scripts/vendor 为共享包源码副本。",
        "signal-duel 通过 SDK 房间/实时接口互联；房主权威维护棋盘并用 relay 消息同步，收到版本关闭事件回大厅。",
        "signal-station 的 client 经 /game-api 调用自身常驻 Node 服务与独立 PostgreSQL；发布时只构建 server/ context 并持久化 /app/data 卷。",
      ],
    },
    {
      path: "tools",
      intro: "静态函数文档通用生成器与 GamePlatform 项目配置。",
      contracts: [
        "生成产物 docs/static 由引擎维护，禁止手改；--check 在临时目录重生成且不写工作区。",
      ],
    },
  ],

  extraSources: [
    "README.md",
    "AGENTS.md",
    "docs/M3_STATUS.md",
    "docs/M4_STATUS.md",
    "docs/M5_STATUS.md",
    "docs/GAME_SDK_SPEC.md",
    "docs/GAME_PACKAGE_SPEC.md",
    "docs/M2_STATUS.md",
    "docs/ROADMAP.md",
    "todo.md",
    "compose.yaml",
    "Dockerfile",
    "infra/Caddyfile",
    ".env.example",
  ],

  skipSources: [
    "node_modules",
    "dist",
    "build",
    ".data",
    "docs/**",
    "**/vendor/**",
    "**/temp/**",
    "**/library/**",
    "**/local/**",
    "**/profiles/**",
    "**/.creator/**",
    "**/.gitignore",
    "examples/cocos-signal/client/**",
    "apps/core/prisma/migrations/20261223000000_init/**",
    "apps/core/prisma/migrations/20261223010000_identity_registry/**",
    "apps/core/prisma/migrations/20261225000000_storage/**",
    "apps/core/prisma/migrations/migration_lock.toml",
  ],

  extractors: ["javascript"],
  headerScanLines: 120,
  mode: "compact",

  groupedRoles: {
    "README.md": "根 README：项目入口、M1–M5 快速开始与设计文档索引。",
    "AGENTS.md": "macOS 部署 agent 手册：环境、密钥配置、Mac 原生构建、验收与排错边界。",
    "docs/M3_STATUS.md": "M3 交付内容、配置、验证证据与待验证边界。",
    "docs/M4_STATUS.md": "M4 房间/转发/断线/版本锁定交付、配置、验证证据与未完成边界。",
    "docs/M5_STATUS.md": "M5 dedicated 受控容器、独立 DB/卷、维护回退、验证证据与边界。",
    "docs/M2_STATUS.md": "M2 发布存储、NAS 配置与验收记录。",
    "docs/GAME_SDK_SPEC.md": "SDK 协议与 REST 契约规范（设计基线）。",
    "docs/GAME_PACKAGE_SPEC.md": "发行包 Manifest、能力、配额与发布前验收规范。",
    "docs/ROADMAP.md": "M0–M7 阶段交付与跨阶段测试矩阵。",
    "apps/core/test": "Core 离线单测：ZIP 安全、密码、存储完整性、时长合并及 M4 房间参数/邀请码。",
    "packages/contracts/test": "契约测试：路径安全、ZIP 条目、Manifest Schema、relay 能力与示例包。",
    "packages/sdk/test": "SDK 单元测试：握手、令牌隔离、备份 adapter、素材解析与 M4 WS 重连。",
    "apps/deploy-controller/test": "M5 部署控制器白名单/危险 Docker 字段/资源边界单测。",
    "packages/cocos-adapter/test": "Cocos adapter 单元测试：导出、恢复、回滚与注册。",
    "compose.yaml": "本地开发 Compose 拓扑与 M1–M5 环境变量传递（含 deploy-controller）。",
    "Dockerfile": "Core/迁移/Web/部署控制器多阶段镜像构建；构建依赖层与源码层分离。",
    "infra/Caddyfile": "Caddy 门户/运行口路由：游戏 origin 的 /api 反向代理与门户静态资源。",
    ".env.example": "M1–M5 环境变量样例与默认值（不含真实密钥）。",
    "todo.md": "当前阶段进度、真机/环境验收与后续 M6 清单。",
  },

  // 只扫描项目实际使用的源码类型；.prisma 用于 schema 契约页。
  sourceExtensions: [".ts", ".tsx", ".mjs", ".js", ".css", ".html", ".ps1", ".sql", ".prisma"],
};
