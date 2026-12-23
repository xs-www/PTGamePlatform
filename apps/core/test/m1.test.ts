import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { readZip } from '../src/zip';
import { isGreater } from '../src/game.service';
import { passwordHash, passwordMatches } from '../src/auth.service';

type RecordInput={name:string;content?:string;attributes?:number;method?:number;badCrc?:boolean;declaredSize?:number};
function zip(records:RecordInput[]){
  const locals:Buffer[]=[],centrals:Buffer[]=[];let offset=0;
  for(const record of records){
    const name=Buffer.from(record.name),data=Buffer.from(record.content??'hello'),method=record.method??0,packed=method===8?deflateRawSync(data):data;
    const crc=record.badCrc?0:crc32(data),bytes=record.declaredSize??data.length;
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(method,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(bytes,22);local.writeUInt16LE(name.length,26);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(0x314,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(bytes,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(record.attributes??0,38);central.writeUInt32LE(offset,42);
    const combined=Buffer.concat([local,name,packed]);locals.push(combined);centrals.push(Buffer.concat([central,name]));offset+=combined.length;
  }
  const central=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(records.length,8);end.writeUInt16LE(records.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,central,end]);
}
test('classic stored and deflated ZIP entries',()=>{const r=readZip(zip([{name:'client/index.html',content:'hi'},{name:'client/a.js',content:'script',method:8}]));assert.deepEqual(r.map(e=>e.data.toString()),['hi','script']);});
test('ZIP path traversal and case collision',()=>{assert.throws(()=>readZip(zip([{name:'../escape'}])));assert.throws(()=>readZip(zip([{name:'client/A'},{name:'client/a'}])));});
test('ZIP symlink and CRC mismatch rejected',()=>{assert.throws(()=>readZip(zip([{name:'client/link',attributes:0xa0000000}])));assert.throws(()=>readZip(zip([{name:'client/index.html',badCrc:true}])));});
test('ZIP forged size and expansion limit rejected',()=>{assert.throws(()=>readZip(zip([{name:'client/a',declaredSize:101*1024*1024}])));assert.throws(()=>readZip(zip([{name:'client/a',content:'longer',method:8,declaredSize:1}])));});
test('invalid ZIP data and unsupported compression rejected',()=>{assert.throws(()=>readZip(Buffer.from('not a zip')));assert.throws(()=>readZip(zip([{name:'client/a',method:99}])));});
test('SemVer ordering rejects equal build metadata and old version',()=>{assert(isGreater('2.0.0','1.9.9'));assert(isGreater('1.0.0','1.0.0-rc.1'));assert(isGreater('1.0.0-rc.2','1.0.0-rc.1'));assert(!isGreater('1.0.0+new','1.0.0'));assert(!isGreater('1.0.0-alpha','1.0.0'));});
test('scrypt salted hash verifies correct password only',async()=>{const a=await passwordHash('correct-password'),b=await passwordHash('correct-password');assert.notEqual(a,b);assert(await passwordMatches('correct-password',a));assert.equal(await passwordMatches('another-password',a),false);});
