// @static-doc
// 作用：本地账号服务：scrypt 密码、HttpOnly 会话 cookie、Origin 校验、登录限流与受保护请求身份解析。
//
// ## 契约与约束
// - 密码用带随机盐的 scrypt 存储；会话 token 只存摘要，改密会撤销该用户全部旧会话。
// - 写操作先校验 Origin 是否属于 PORTAL_ORIGINS；require() 是 M1/M2/M3 的门户鉴权边界。
// @end-static-doc

import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';
import { DbService } from './db.service';

const COOKIE = 'gp_session';
const TTL = 7 * 86400;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const equals = (a: string, b: string) => timingSafeEqual(Buffer.from(digest(a), 'hex'), Buffer.from(digest(b), 'hex'));
function derive(password: string, salt: string) {
  return new Promise<Buffer>((ok, fail) => scrypt(password, salt, 64, { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 }, (error, key) => error ? fail(error) : ok(key)));
}
export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${(await derive(password, salt)).toString('hex')}`;
}
export async function passwordMatches(password: string, hash: string) {
  const [algorithm, salt, key] = hash.split(':');
  if (algorithm !== 'scrypt' || !salt || !key || !/^[a-f0-9]{128}$/.test(key)) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(key, 'hex'));
}
export function assertMutationOrigin(req: IncomingMessage) {
  const allowed = (process.env.PORTAL_ORIGINS ?? 'http://localhost:28600,http://127.0.0.1:28600,http://localhost:5173,http://127.0.0.1:5173').split(',').map(s => s.trim());
  if (!req.headers.origin || !allowed.includes(req.headers.origin)) throw new ForbiddenException('请求来源不受信任');
}
function token(req: IncomingMessage) {
  return req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
}
function cleanUser(user: { id: string; username: string; displayName: string; role: string }) {
  return { id: user.id, username: user.username, displayName: user.displayName, role: user.role };
}
function cookie(res: ServerResponse, value: string, age: number) {
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${process.env.COOKIE_SECURE === 'true' ? '; Secure' : ''}`);
}
type AuthInput = { username?: unknown; password?: unknown; displayName?: unknown; adminToken?: unknown; inviteCode?: unknown };

@Injectable()
export class AuthService {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  private hashing = 0;
  constructor(@Inject(DbService) private readonly db: DbService) {}
  private throttle(key: string) {
    const now = Date.now();
    for (const [k, v] of this.attempts) if (v.until <= now) this.attempts.delete(k);
    if (this.attempts.size > 5000) throw new HttpException('请稍后重试', 429);
    const previous = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (++previous.count > 12) throw new HttpException('尝试过于频繁，请稍后重试', 429);
    this.attempts.set(key, previous);
  }
  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.hashing >= 2) throw new HttpException('服务繁忙，请稍后重试', 429);
    this.hashing++;
    try { return await fn(); } finally { this.hashing--; }
  }
  private input(body: AuthInput) {
    if (!body || typeof body.username !== 'string' || typeof body.password !== 'string') throw new BadRequestException('请输入用户名和密码');
    const username = body.username.trim().toLowerCase();
    if (!/^[a-z0-9_-]{3,32}$/.test(username) || body.password.length < 8 || body.password.length > 128) throw new BadRequestException('用户名为3-32位字母数字、下划线或短横线，密码为8-128字符');
    return { username, password: body.password };
  }
  private async session(user: { id: string; username: string; displayName: string; role: string }, res: ServerResponse) {
    const value = randomBytes(32).toString('hex');
    await this.db.authSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.db.authSession.create({ data: { userId: user.id, tokenHash: digest(value), expiresAt: new Date(Date.now() + TTL * 1000) } });
    cookie(res, value, TTL);
    return cleanUser(user);
  }
  async register(body: AuthInput, req: IncomingMessage, res: ServerResponse) {
    assertMutationOrigin(req);
    const { username, password } = this.input(body);
    this.throttle('register-global');
    const displayName = typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : username;
    if (displayName.length > 80) throw new BadRequestException('昵称过长');
    const adminKey = process.env.ADMIN_SETUP_TOKEN;
    const wantsAdmin = typeof body.adminToken === 'string' && body.adminToken.length > 0;
    if (wantsAdmin && (!adminKey || adminKey.length < 24 || !equals(body.adminToken as string, adminKey))) throw new ForbiddenException('管理员初始化密钥无效');
    const invite = process.env.REGISTRATION_CODE;
    if (!wantsAdmin && invite && (typeof body.inviteCode !== 'string' || !equals(body.inviteCode, invite))) throw new ForbiddenException('注册邀请码错误');
    const hash = await this.limited(() => passwordHash(password));
    try {
      const user = await this.db.$transaction(async tx => {
        if (wantsAdmin) {
          if (await tx.user.count({where:{role:'admin'}})) throw new ConflictException('管理员已初始化');
          await tx.systemMetadata.create({ data: { key: 'admin-initialized', value: 'true' } });
        }
        return tx.user.create({ data: { username, displayName, passwordHash: hash, role: wantsAdmin ? 'admin' : 'player' } });
      });
      return this.session(user, res);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') throw new ConflictException('用户名已存在或管理员已初始化');
      throw error;
    }
  }
  async login(body: AuthInput, req: IncomingMessage, res: ServerResponse) {
    assertMutationOrigin(req);
    const {username, password} = this.input(body);
    this.throttle('login-global'); this.throttle(`login:${username}`);
    const user = await this.db.user.findUnique({ where: {username} });
    const fallback = `scrypt:${'0'.repeat(32)}:${'0'.repeat(128)}`;
    const valid = await this.limited(() => passwordMatches(password, user?.passwordHash ?? fallback));
    if (!user || !valid) throw new UnauthorizedException('用户名或密码错误');
    return this.session(user,res);
  }
  async current(req: IncomingMessage) {
    const value = token(req);
    if (!value || !/^[a-f0-9]{64}$/.test(value)) return null;
    const session = await this.db.authSession.findUnique({ where: { tokenHash: digest(value) }, include: { user:true } });
    return session && session.expiresAt > new Date() ? cleanUser(session.user) : null;
  }
  async require(req: IncomingMessage, admin = false) {
    const user = await this.current(req);
    if (!user) throw new UnauthorizedException('请登录');
    if (admin && user.role !== 'admin') throw new ForbiddenException('仅管理员可操作');
    return user;
  }
  async logout(req: IncomingMessage, res: ServerResponse) {
    assertMutationOrigin(req);
    const value = token(req);
    if (value) await this.db.authSession.deleteMany({where:{tokenHash:digest(value)}});
    cookie(res, '', 0);
    return {ok:true};
  }
  async profile(body:{displayName?:unknown},req:IncomingMessage) {
    assertMutationOrigin(req);const user=await this.require(req);
    if(typeof body?.displayName!=='string'||!body.displayName.trim()||body.displayName.trim().length>80)throw new BadRequestException('昵称需为1–80字符');
    return cleanUser(await this.db.user.update({where:{id:user.id},data:{displayName:body.displayName.trim()}}));
  }
  async changePassword(body:{oldPassword?:unknown;newPassword?:unknown},req:IncomingMessage,res:ServerResponse) {
    assertMutationOrigin(req);const user=await this.require(req);this.throttle(`password:${user.id}`);
    const {oldPassword,newPassword}=body??{};
    if(typeof oldPassword!=='string'||oldPassword.length>128||typeof newPassword!=='string'||newPassword.length<8||newPassword.length>128)throw new BadRequestException('新密码需为8–128字符');
    const record=await this.db.user.findUniqueOrThrow({where:{id:user.id}});
    if(!await this.limited(()=>passwordMatches(oldPassword,record.passwordHash)))throw new UnauthorizedException('原密码错误');
    const hash=await this.limited(()=>passwordHash(newPassword));
    await this.db.$transaction(async tx=>{
      const result=await tx.user.updateMany({where:{id:user.id,passwordHash:record.passwordHash},data:{passwordHash:hash}});
      if(result.count!==1)throw new ConflictException('密码已修改，请重新登录');
      await tx.authSession.deleteMany({where:{userId:user.id}});
    });
    return this.session(user,res);
  }
}
