// @static-doc
// 作用：运行时游戏 origin 的纯计算：由游戏 slug 与 GAME_SCHEME/GAME_DOMAIN_SUFFIX/GAME_PORT 得出。
//
// ## 契约与约束
// - 浏览器 origin 是房间、启动票据与 WebSocket 的来源边界；域名后缀不是完整 URL。
// - 房间与活动服务共用该函数，避免门户 origin 与游戏 origin 混用。
// @end-static-doc

export const GAME_ID_PATTERN = /^[a-z][a-z0-9-]{2,47}$/;

export function runtimeOrigin(id: string) {
  if (!GAME_ID_PATTERN.test(id)) throw new Error('Invalid game id');
  const scheme = process.env.GAME_SCHEME ?? 'http';
  const domain = process.env.GAME_DOMAIN_SUFFIX ?? 'localhost';
  const port = process.env.GAME_PORT ?? '28600';
  return `${scheme}://${id}.${domain}${port ? `:${port}` : ''}`;
}
