# TODO

## 已完成（M5）
- [x] `deploy-controller` 独立进程/Socket 权限、令牌控制面、Dockerfile 构建与 `/game-api` 边缘
- [x] 受限游戏容器（非 root、只读根、drop ALL、no-new-privileges、CPU/内存/PID 限额、无端口/宿主 bind/设备） 
- [x] 每游戏内部网络、命名卷、独立 PostgreSQL 容器与凭据；升级/回退保留数据
- [x] dedicated manifest/健康门禁（status/release/protocol）、维护期禁启动、事务切换 active、旧容器回退与 recovery_required
- [x] 门户独立服务/维护状态与版本锁定；`signal-station` 常驻 Node+PostgreSQL 示例与 `/game-api` 版本头检查
- [x] M5 单测/隔离 PostgreSQL 冒烟/安全 inspect/单 Chrome 浏览器 E2E；Docker 迁移与 M1–M4 回归
- [x] README/M5_STATUS/todo/静态文档同步

## 已完成（M4）
- [x] relay manifest/能力校验与唯一 active 版本锁定（禁止固定与启动历史版本）
- [x] rooms / room_invites / room_members / realtime_tickets 迁移，邀请码摘要/限流/满员/房主继任
- [x] 一次性 WS 票据、首帧认证、消息转发（服务器填 senderId/seq）、大小/速率限制、跨房间隔离
- [x] 断线重连窗口、心跳回收、显式离开、超时晋升/关闭，单成员连接替换
- [x] 升版事务关闭旧房间/结束旧会话/撤销令牌，room.closed 与旧票据失效
- [x] SDK rooms/realtime API、自动重连与状态同步；门户 version lock UI；signal-duel 双人示例
- [x] M4 单测/隔离 PostgreSQL 冒烟/双 Chrome 浏览器 E2E；M1–M3 回归、`pnpm check`
- [x] Docker 本机重建、应用 M4 迁移、Caddy 单端口 WS 升级、README/M4_STATUS/静态文档

## 已完成（M3）
- [x] 启动票据 / SDK 会话令牌与受信播放壳握手
- [x] 不透明存档备份（adapter、上传令牌、所有权、SHA-256、NAS 归档队列）与门户 UI
- [x] 游玩时长（心跳上限、前后台、区间并集、UTC 日统计）与成就幂等解锁/列表
- [x] HTML5 示例接入与 Cocos Creator 3.8.8 真实 Web Mobile 导出示例
- [x] M1/M2/M3 HTTP 冒烟、SDK/Cocos adapter 单测、390×844 真实浏览器 Cocos+HTML5 流程
- [x] M3_STATUS、README、静态函数文档与 `docs/static` 生成
- [x] Windows 本机 Docker core/web/migrate 重建、public schema 增量迁移与 Compose 网关/健康检查
- [x] Docker 网关固定 `0.0.0.0:28600` 单端口：门户与所有游戏子域共用端口，Caddy 配置校验与局域网 IP 可达

## 待验证 / 后续
- [ ] 物理手机/平板实测触控、方向提示与安全上下文
- [ ] Mac 上配置通配子域（nip.io 或本地 DNS）+ `PORTAL_ORIGINS` 后，手机走单端口访问的实测
- [ ] 真实 Mac Studio + NAS 的 M3 备份归档/冷恢复与 ARM64 镜像验证
- [ ] M5 后续：镜像包/registry digest 来源、平台备份/恢复/迁移钩子、管理员恢复操作页、持续健康看门狗
- [ ] M5 后续：独立游戏服务端通过私有作用域凭据验证玩家票据（当前仅 `/game-api` 边缘转发与 release 一致性检查）
- [ ] 多 Core 时把 M4 房间在线态/消息序号/限速迁到 Redis 或数据库协调（当前重启关闭开放房间、转发在进程内存）
- [ ] 如需要：更新房间 stage、邀请码刷新/旋转与房间历史清理/管理 UI
- [ ] 如需大型存档，备份上传改为流式落盘；多 Core 时把时长串行队列换成数据库协调
