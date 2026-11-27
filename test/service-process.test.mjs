import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {inspectWindowsService,matchesServiceProcess} from '../server/service-process.mjs';
import {command,serviceConfig} from '../server/service.mjs';
const birth='2026-11-05T12:07:08.0000000Z',later='2026-11-13T00:00:00.0000000Z';
const record={pid:26484,processStartedAt:birth,updatedAt:'2026-11-05T12:07:09.000Z'};
const processInfo={pid:26484,isDaemon:true,startedAt:birth};
test('a recycled PID never proves service ownership for an unrelated process or a newer same-script process',()=>{
 assert.equal(matchesServiceProcess(record,{...processInfo,isDaemon:false}),false);
 assert.equal(matchesServiceProcess(record,{...processInfo,startedAt:later}),false);
 assert.equal(matchesServiceProcess(record,{...processInfo,pid:999}),false);
 assert.equal(matchesServiceProcess(record,null),false);
 assert.equal(matchesServiceProcess(record,processInfo),true);
});
test('legacy process records require a verified daemon born no later than their lock update',()=>{
 const legacy={pid:26484,updatedAt:record.updatedAt};
 assert.equal(matchesServiceProcess(legacy,processInfo),true);
 assert.equal(matchesServiceProcess(legacy,{...processInfo,startedAt:later}),false);
 assert.equal(matchesServiceProcess({pid:26484},processInfo),false);
 assert.equal(matchesServiceProcess(legacy,{...processInfo,startedAt:'invalid'}),false);
});
test('invalid PIDs never reach the Windows process query',async()=>{
 for(const value of [0,-1,'26484',NaN,Infinity])assert.equal(await inspectWindowsService(value,'unused'),null);
});
async function fixture(t){const dir=await mkdtemp(path.join(fileURLToPath(new URL('.',import.meta.url)),'service-process-fixture-'));const config=serviceConfig({DATA_DIR:dir});config.runtime=dir;config.lock=path.join(dir,'service.json');config.stopFile=path.join(dir,'stop.request');config.health='http://127.0.0.1:0/api/health';const original=JSON.stringify(record);await writeFile(config.lock,original);t.after(()=>rm(dir,{recursive:true,force:true}));return{config,original};}
test('stop cannot write an exit request for a recycled foreign process',async t=>{
 const {config,original}=await fixture(t);let probes=0;
 assert.equal(await command('stop',{config,isManaged:async state=>{probes++;assert.equal(state.pid,26484);return false;}}),0);
 assert.equal(probes,1);assert.equal(existsSync(config.stopFile),false);assert.equal(await readFile(config.lock,'utf8'),original);
});
test('unknown process identity blocks start and stop while retaining their original state',async t=>{
 const {config,original}=await fixture(t);
 const isManaged=async()=>{throw Error('process query unavailable');};
 await assert.rejects(command('start',{config,noOpen:true,isManaged}),/query unavailable/);
 await assert.rejects(command('stop',{config,isManaged}),/query unavailable/);
 assert.equal(existsSync(config.stopFile),false);assert.equal(await readFile(config.lock,'utf8'),original);
});
