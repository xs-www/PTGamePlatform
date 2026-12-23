import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateManifest as validate, preflightRelease } from '../src/validate.mjs';

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const base = load('../../../examples/signal-puzzle/manifest.json');
test('example validates', () => assert(validate(base), JSON.stringify(validate.errors)));
test('dedicated release with server validates', () => assert(validate({...base,mode:'dedicated',server:{source:{type:'build',context:'server',dockerfile:'server/Dockerfile'},port:8080,healthPath:'/healthz',protocolVersion:'1'}}), JSON.stringify(validate.errors)));
test('invalid manifests are rejected', () => {
  for (const candidate of [{...base,version:'01.2.3'},{...base,mode:'dedicated'},{...base,server:{}},{...base,room:{}},{...base,capabilities:['rooms']},{...base,capabilities:['backup'],sdkVersion:'1.0.0'},{...base,unexpected:true},{...base,client:{...base.client,devices:[]}}]) assert.equal(validate(candidate),false,JSON.stringify(candidate));
});
test('combined preflight refuses invalid schema and missing declared files', () => {
  const entry = path => ({path, type:'file', bytes:1});
  assert.throws(() => preflightRelease({...base,mode:'dedicated'}, []), /INVALID_MANIFEST/);
  assert.throws(() => preflightRelease(base,[entry('manifest.json')]), /MISSING_OR_INVALID_FILE/);
  assert.equal(preflightRelease(base,[entry('manifest.json'),entry(base.client.entry),entry(base.cover)]).bytes,3);
});
