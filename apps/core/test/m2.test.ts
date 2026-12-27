import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { blobPath, checkNas, digest, putBlob, verifyBlob } from '../src/storage.service';
import { readZip, writeZip } from '../src/zip';

async function temporary(fn:(root:string)=>Promise<void>){
  const base=resolve(__dirname,'../../../.data');await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'m2-test-'));
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
test('identical bytes use a single immutable SHA-256 object',()=>temporary(async root=>{
  const data=Buffer.from('shared asset');
  const hash=await putBlob(root,data);
  assert.equal(hash,digest(data));assert.equal(await putBlob(root,data),hash);
  assert.deepEqual(await readdir(join(root,'blobs','sha256',hash.slice(0,2))),[hash]);
  assert.deepEqual(await verifyBlob(root,hash,BigInt(data.length)),data);
  assert.throws(()=>blobPath(root,'../escape'));
}));
test('checksum mismatch is detected without overwriting damaged content',()=>temporary(async root=>{
  const data=Buffer.from('hello'),hash=await putBlob(root,data);
  await writeFile(blobPath(root,hash),'wrong');
  await assert.rejects(verifyBlob(root,hash,5n),/checksum/);
  await assert.rejects(putBlob(root,data),/checksum/);
  assert.equal(await readFile(blobPath(root,hash),'utf8'),'wrong');
}));
test('NAS requires an existing correct administrator marker and a read/write probe',()=>temporary(async root=>{
  const nas=join(root,'nas');await mkdir(nas);
  await assert.rejects(checkNas(nas,'expected'));
  assert.deepEqual(await readdir(nas),[]);
  await writeFile(join(nas,'.gameplatform-nas-id'),'wrong');
  await assert.rejects(checkNas(nas,'expected'),/marker/);
  await writeFile(join(nas,'.gameplatform-nas-id'),'expected\n');
  await checkNas(nas,'expected');
  assert.deepEqual(await readdir(nas),['.gameplatform-nas-id']);
}));
test('download ZIP preserves exact paths and content including Unicode and empty files',()=>{
  const files=[{path:'manifest.json',data:Buffer.from('{}')},{path:'client/测试.txt',data:Buffer.from('abc')},{path:'client/empty.txt',data:Buffer.alloc(0)}];
  assert.deepEqual(readZip(writeZip(files)).map(({path,data})=>({path,data})),files);
});
