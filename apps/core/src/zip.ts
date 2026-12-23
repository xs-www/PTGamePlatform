import { crc32, inflateRawSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

type Entry = { path: string; type: 'file'|'directory'; bytes: number; data: Buffer };
type Inventory = {path:string; type:'file'|'directory'; bytes:number};
const requireFromHere = createRequire(__filename);
const contracts = requireFromHere(resolve(__dirname,'../../../packages/contracts/src/index.mjs')) as { inspectEntries(entries: Inventory[], limits: {maxEntries:number;maxBytes:number;maxFileBytes:number}):unknown; safeRelativePath(value: string):string };
export const MAX_ZIP = 100 * 1024 * 1024;
export const safePath = contracts.safeRelativePath;
const fail = (message: string): never => { throw new Error(message); };

// Strict, bounded classic ZIP reader. ZIP64, encryption, split archives, symlinks and exotic methods are not supported.
export function readZip(buffer: Buffer): Entry[] {
  if (buffer.length > MAX_ZIP || buffer.length < 22) fail('ZIP 大小不合法');
  const end = buffer.length - 22;
  let eocd = -1;
  for (let p = end; p >= Math.max(0,end-65535); p--) if(buffer.readUInt32LE(p)===0x06054b50 && p+22+buffer.readUInt16LE(p+20)===buffer.length) { eocd=p; break; }
  if(eocd<0) fail('无效 ZIP 结束记录');
  if(buffer.readUInt16LE(eocd+4)||buffer.readUInt16LE(eocd+6)||buffer.readUInt16LE(eocd+8)!==buffer.readUInt16LE(eocd+10)) fail('不支持分卷 ZIP');
  const count=buffer.readUInt16LE(eocd+10), size=buffer.readUInt32LE(eocd+12), offset=buffer.readUInt32LE(eocd+16);
  if(!count||count>10000||offset+size!==eocd) fail('ZIP 目录无效或文件过多');
  let pos=offset, total=0;
  const meta: Array<Inventory & {compressed:number; method:number; crc:number; start:number; local:number; end:number}> = [];
  const decode = new TextDecoder('utf-8',{fatal:true});
  for(let i=0;i<count;i++) {
    if(pos+46>eocd||buffer.readUInt32LE(pos)!==0x02014b50) fail('ZIP 中央目录损坏');
    const flags=buffer.readUInt16LE(pos+8), method=buffer.readUInt16LE(pos+10), crc=buffer.readUInt32LE(pos+16), compressed=buffer.readUInt32LE(pos+20), bytes=buffer.readUInt32LE(pos+24);
    const nameLen=buffer.readUInt16LE(pos+28), extra=buffer.readUInt16LE(pos+30), comment=buffer.readUInt16LE(pos+32), disk=buffer.readUInt16LE(pos+34), attributes=buffer.readUInt32LE(pos+38), local=buffer.readUInt32LE(pos+42);
    const next=pos+46+nameLen+extra+comment;
    if(next>eocd||!nameLen||disk||flags & ~0x080e||![0,8].includes(method)||compressed===0xffffffff||bytes===0xffffffff) fail('ZIP 使用不支持的特性');
    const rawName=buffer.subarray(pos+46,pos+46+nameLen);
    const decoded=decode.decode(rawName), directory=decoded.endsWith('/');
    const path=directory?decoded.slice(0,-1):decoded;
    safePath(path);
    const unixType=(attributes>>>16)&0xf000;
    if(unixType!==0 && unixType!==(directory?0x4000:0x8000)) fail('ZIP 包含特殊文件或链接');
    if((attributes&0x10)&&!directory) fail('ZIP 文件类型冲突');
    if(directory && (bytes!==0 || compressed!==0)) fail('ZIP 目录不为空');
    total+=bytes;
    if(total>MAX_ZIP || bytes>MAX_ZIP || (bytes>1024*1024 && bytes>compressed*200)) fail('ZIP 展开大小或压缩率超限');
    if(local+30>offset || buffer.readUInt32LE(local)!==0x04034b50 || buffer.readUInt16LE(local+6)!==flags || buffer.readUInt16LE(local+8)!==method) fail('ZIP 本地头不一致');
    const ln=buffer.readUInt16LE(local+26), le=buffer.readUInt16LE(local+28), start=local+30+ln+le;
    if(start>offset || !buffer.subarray(local+30,local+30+ln).equals(rawName) || start+compressed>offset) fail('ZIP 本地文件名或数据无效');
    if(!(flags&8) && (buffer.readUInt32LE(local+14)!==crc||buffer.readUInt32LE(local+18)!==compressed||buffer.readUInt32LE(local+22)!==bytes)) fail('ZIP 本地大小或 CRC 不一致');
    let entryEnd=start+compressed;
    if(flags&8) {
      if(entryEnd+4<=offset&&buffer.readUInt32LE(entryEnd)===0x08074b50) entryEnd+=4;
      if(entryEnd+12>offset||buffer.readUInt32LE(entryEnd)!==crc||buffer.readUInt32LE(entryEnd+4)!==compressed||buffer.readUInt32LE(entryEnd+8)!==bytes) fail('ZIP 数据描述符无效');
      entryEnd+=12;
    }
    meta.push({path,type:directory?'directory':'file',bytes,compressed,method,crc,start,local,end:entryEnd});
    pos=next;
  }
  if(pos!==eocd) fail('ZIP 中央目录长度不一致');
  const ordered=[...meta].sort((a,b)=>a.local-b.local);
  for(let i=1;i<ordered.length;i++) if(ordered[i]!.local<ordered[i-1]!.end) fail('ZIP 条目互相重叠');
  contracts.inspectEntries(meta,{maxEntries:10000,maxBytes:MAX_ZIP,maxFileBytes:MAX_ZIP});
  return meta.map(m=>{
    const source=buffer.subarray(m.start,m.start+m.compressed);
    const data=m.method===0?source:inflateRawSync(source,{maxOutputLength:Math.max(1,m.bytes)});
    if(data.length!==m.bytes || crc32(data)!==m.crc) fail('ZIP 文件大小或 CRC 校验失败');
    return {path:m.path,type:m.type,bytes:m.bytes,data};
  });
}
