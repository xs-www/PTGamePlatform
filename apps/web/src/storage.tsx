// @static-doc
// 作用：门户的版本管理（M4 relay / M5 dedicated 活跃版本锁定）、公共素材库、存储与归档管理；同时导出 launchVersion 的会话结果。
//
// ## 契约与约束
// - launchVersion 只在 state=available 且 Core 返回 LaunchSession 时成功，供 Player 握手。
// - 素材/归档状态保持 M2 文案；backup 类型 StorageBundle 在归档队列里显示为“存档”。
// @end-static-doc

import {useEffect,useState} from 'react';
import type {Game} from './main';

const base='/api/v1';
export async function call<T>(path:string,options:RequestInit={}):Promise<T>{
 const res=await fetch(base+path,{...options,credentials:'same-origin',cache:'no-store'});
 const data=await res.json();if(!res.ok)throw new Error(data.message??'请求失败');return data;
}
export const post=(body:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
export const errorText=(e:unknown)=>e instanceof Error?e.message:'操作失败';
export const size=(n:number)=>n>=1048576?(n/1048576).toFixed(2)+' MiB':(n/1024).toFixed(1)+' KiB';
const route=(id:string,version:string)=>'/games/'+encodeURIComponent(id)+'/versions/'+encodeURIComponent(version);
const status:Record<string,string>={available:'本地可用',pending:'等待恢复',unavailable:'未缓存',queued:'等待归档',copying:'归档中',retry:'等待重试',archived:'已归档',migration:'迁移中'};
export type LaunchSession={id:string;nonce:string;ticket:string;expiresAt:string;heartbeatIntervalMs:number};
export type LaunchResult={game:Game;session:LaunchSession};
export async function launchVersion(game:Game):Promise<LaunchResult>{
 const r=await call<{state:string;game?:Game;session?:LaunchSession}>(route(game.id,game.version)+'/launch',post({}));
 if(r.state!=='available'||!r.game)throw new Error('已提交恢复任务，请稍后刷新版本列表。');
 if(!r.session)throw new Error('服务未返回启动会话，请刷新页面后重试。');
 return {game:{...r.game,favorite:game.favorite},session:r.session};
}
export async function download(path:string,name:string){
 const res=await fetch(base+path,{credentials:'same-origin'});
 if(!res.ok){const body=await res.json();throw new Error(body.message??'下载失败');}
 const url=URL.createObjectURL(await res.blob()),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
type Version=Game&{active:boolean;pinned:boolean;bytes:number;createdAt:string;archiveState:string;state:string;deployment?:{status:string;lastError?:string|null;healthAt?:string|null;imageDigest?:string|null}|null};
const deploymentStatus:Record<string,string>={building:'构建中',deploying:'部署中',active:'运行中',failed:'部署失败',superseded:'已被替换',recovery_required:'需要恢复'};
export function Versions({game,onPlay}:{game:Game;onPlay:(launch:LaunchResult & {immersive:boolean})=>void}){
 const [versions,setVersions]=useState<Version[]>([]),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const locked=game.mode==='relay'||game.mode==='dedicated';
 const refresh=async()=>{setVersions(await call<Version[]>('/games/'+game.id+'/versions'));};
 useEffect(()=>{setVersions([]);void refresh().catch(e=>setNotice(errorText(e)));const timer=setInterval(()=>void refresh().catch(()=>{}),5000);return()=>clearInterval(timer);},[game.id]);
 const action=async(fn:()=>Promise<unknown>)=>{setBusy(true);setNotice('');try{await fn();await refresh();}catch(e){setNotice(errorText(e));}finally{setBusy(false);}};
 const pin=locked?undefined:versions.find(v=>v.pinned);
 const active=versions.find(v=>v.active);
 const preferred=locked?active:pin??active;
 const maintenance=Boolean(game.maintenance);
 const lockText=game.mode==='dedicated'?'独立服务版本锁定为当前活跃版本，不能固定或启动历史版本。发布新版本会进入维护期，健康检查通过后再原子切换服务并替换旧容器；失败时保留数据卷并回到旧版本。':'联机游戏锁定为当前活跃版本，不能固定或启动历史版本。发布新版本会关闭旧房间并使旧会话失效。';
 return <section className="panel versions">
  <div className="section-head"><h2>版本管理</h2><button className="secondary" onClick={()=>void action(refresh)}>刷新</button></div>
  <p className="muted">{locked?lockText:'默认进入'+(pin?'固定版本 '+pin.version:'最新版本')+'。固定版本将保留在本机；取消固定后可由管理员清理缓存。'}</p>
  {notice&&<p className="error" role="alert">{notice}</p>}
  {preferred&&<div className="actions">{preferred.launchModes.map(mode=><button key={mode} className={mode==='embedded'?'primary':'secondary'} disabled={busy||maintenance} onClick={()=>void action(async()=>{const launched=await launchVersion(preferred);onPlay({...launched,immersive:mode==='immersive'});})}>{maintenance?'维护中':(mode==='embedded'?'▶ 开始游戏':'沉浸模式')} · v{preferred.version}</button>)}</div>}
  {versions.map(v=><div className="version-row" key={v.version}>
   <div>
    <strong>v{v.version} {v.active&&<span className="pill">{locked?'当前版本':'最新'}</span>} {v.pinned&&<span className="pill">已固定</span>} {locked&&!v.active&&<span className="pill">已停用</span>}</strong>
    <small>{new Date(v.createdAt).toLocaleString()} · {size(v.bytes)} · {status[v.state]} · {status[v.archiveState]}{v.deployment?` · 服务：${deploymentStatus[v.deployment.status]??v.deployment.status}`:''}</small>
    {v.deployment?.lastError&&<small className="error">{v.deployment.lastError}</small>}
    {v.assets?.length? <small>素材：{v.assets.map(a=>a.id+'@'+a.version).join('、')}</small>:null}
   </div>
   <div className="actions">
    {!locked&&<button className="secondary" disabled={busy} onClick={()=>void action(async()=>{await call('/games/'+game.id+'/pin',post({version:v.pinned?null:v.version}));})}>{v.pinned?'取消固定':'固定'}</button>}
    <button className="secondary" disabled={busy} onClick={()=>void action(()=>download(route(game.id,v.version)+'/download',game.id+'-'+v.version+'.zip'))}>下载</button>
    {(!locked||v.active)&&v.launchModes.map(mode=><button key={mode} className="secondary" disabled={busy||maintenance} onClick={()=>void action(async()=>{const launched=await launchVersion(v);onPlay({...launched,immersive:mode==='immersive'});})}>{maintenance?'维护中':v.state==='available'?(mode==='embedded'?'游玩':'沉浸'):'恢复'}</button>)}
   </div>
  </div>)}
  {!versions.length&&<p className="muted">正在读取历史版本…</p>}
 </section>;
}
type Asset={id:string;version:string;title:string;category:string;tags:string[];preview?:string;archiveState:string;available:boolean;references:number};
export function Assets({admin}:{admin:boolean}){
 const [items,setItems]=useState<Asset[]>([]),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const refresh=async()=>setItems(await call<Asset[]>('/assets'));
 useEffect(()=>{void refresh().catch(e=>setNotice(errorText(e)));},[]);
 const action=async(fn:()=>Promise<unknown>)=>{setBusy(true);setNotice('');try{await fn();await refresh();}catch(e){setNotice(errorText(e));}finally{setBusy(false);}};
 return <><div className="heading"><h1>公共素材库</h1><p>浏览和下载游戏共享的精确版本素材包。</p></div>{notice&&<p className="error" role="alert">{notice}</p>}{admin&&<section className="panel"><h2>上传素材包</h2><p className="muted">ZIP 包含 manifest.json 和 files/，仅支持非执行素材。</p><input type="file" accept=".zip" onChange={e=>setFile(e.target.files?.[0]??null)}/><button className="primary" disabled={!file||busy} onClick={()=>void action(async()=>{await call('/admin/assets',{method:'POST',headers:{'Content-Type':'application/zip'},body:file!});setFile(null);})}>发布素材</button></section>}
 <section className="panel versions"><div className="section-head"><h2>素材版本</h2><button className="secondary" onClick={()=>void action(refresh)}>刷新</button></div>{items.map(a=><div className="version-row" key={a.id+'@'+a.version}>{a.preview&&a.available&&<img className="asset-preview" src={base+'/assets/'+a.id+'/'+encodeURIComponent(a.version)+'/preview'} alt="素材预览"/>}<div><strong>{a.title} · v{a.version}</strong><small>{a.id} · {a.category} · {a.tags.join(' / ')}</small><small>{status[a.archiveState]} · {a.references} 个发行引用 · {a.available?'本地可用':'未缓存'}</small></div><button className="secondary" disabled={busy} onClick={()=>void action(()=>download('/assets/'+a.id+'/'+encodeURIComponent(a.version)+'/download',a.id+'-'+a.version+'.zip'))}>下载</button></div>)}{!items.length&&<p className="muted">暂无素材包。</p>}</section></>;
}
type StorageStats={nasOnline:boolean;hotBytes:number;logicalBytes:number;reclaimableBytes:number;games:{id:string;logicalBytes:number;hotBytes:number}[];jobs:{id:string;kind:string;manifest:{id:string;version:string};state:string;restorePending:boolean;error:string|null;attempts:number;bytes:number}[]};
export function StorageAdmin(){
 const [data,setData]=useState<StorageStats|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const refresh=async()=>setData(await call<StorageStats>('/admin/storage'));
 useEffect(()=>{void refresh().catch(e=>setNotice(errorText(e)));const timer=setInterval(()=>void refresh().catch(()=>{}),5000);return()=>clearInterval(timer);},[]);
 return <><div className="heading"><h1>存储与归档</h1><p>本机共享内容、NAS 归档与缓存清理。</p></div>{notice&&<p role="status" className="muted">{notice}</p>}{data&&<><div className="admin-grid"><section className="panel"><h2>存储用量</h2><div className="health-row">NAS<span>{data.nasOnline?'在线':'离线 / 未配置'}</span></div><div className="health-row">本机去重占用<span>{size(data.hotBytes)}</span></div><div className="health-row">逻辑文件总量<span>{size(data.logicalBytes)}</span></div><div className="health-row">潜在可清理<span>{size(data.reclaimableBytes)}</span></div><button className="primary" disabled={busy||!data.nasOnline||!data.reclaimableBytes} onClick={async()=>{if(!confirm('仅清理已校验归档、未固定且无运行租约的历史文件？'))return;setBusy(true);try{const result=await call<{freedBytes:number}>('/admin/storage/cleanup',post({}));setNotice('已释放 '+size(result.freedBytes));await refresh();}catch(e){setNotice(errorText(e));}finally{setBusy(false);}}}>清理历史缓存</button></section><section className="panel"><h2>游戏占用</h2><p className="muted">共享文件在每款游戏内仅计一次；跨游戏不宜直接相加。</p>{data.games.map(g=><div className="health-row" key={g.id}>{g.id}<span>{size(g.hotBytes)} / {size(g.logicalBytes)}</span></div>)}</section></div><section className="panel versions"><h2>归档队列 · {data.jobs.filter(j=>j.state!=='archived'||j.restorePending).length} 个待处理</h2>{data.jobs.map(j=><div className="version-row" key={j.id}><div><strong>{j.manifest.id} · v{j.manifest.version}</strong><small>{j.kind==='asset'?'素材':j.kind==='backup'?'存档':'游戏'} · {size(j.bytes)} · {j.attempts} 次重试</small>{j.error&&<small>{j.error}</small>}</div><span>{j.restorePending?'等待恢复':status[j.state]??j.state}</span></div>)}</section></>}</>;
}
