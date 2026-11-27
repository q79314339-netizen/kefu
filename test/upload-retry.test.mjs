import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server/app.mjs';
import { validateUpload } from '../server/upload.mjs';
const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9X0AAAAASUVORK5CYII=';
async function fixture(t){
  const dir=await mkdtemp(join(fileURLToPath(new URL('.',import.meta.url)),'retry-fixture-'));
  class Channel extends EventEmitter{calls=0;status={state:'ready',accountId:'fixture'};behavior=async()=>({externalId:'sent-fixture',ack:1,timestamp:Date.now()});getStatus(){return this.status;}async sync(){}async sendText(...args){this.calls++;return this.behavior(...args);}}
  const channel=new Channel();let app=createApplication({dataDir:dir,channel,publicDir:dir});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const user=app.store.setup({name:'QA',email:'retry@example.com',password:'fixture-password',workspaceName:'QA'}),token=app.store.createSession(user.id),conv=app.store.ensureConversation({chatId:'15550000001@c.us',name:'合成客户'});
  const request=async(path,{method='GET',body,auth=true}={})=>{const response=await fetch(`http://127.0.0.1:${app.server.address().port}${path}`,{method,headers:{...(auth?{Cookie:`hq_session=${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():Buffer.from(await response.arrayBuffer())};};
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50});});
  return{channel,get app(){return app;},conv,request,send:input=>request(`/api/conversations/${conv.id}/attachments`,{method:'POST',body:input}),async reopen(){await app.close();app=createApplication({dataDir:dir,channel,publicDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));}};
}

test('known pre-send failures retain private preview across restart and retry once on the same row',async t=>{
  const f=await fixture(t),input={data,caption:'说明',clientId:randomUUID()};f.channel.behavior=async()=>{throw Object.assign(new Error('private browser error'),{safeToRetry:true});};
  const failed=await f.send(input);assert.equal(failed.status,502);assert.equal(failed.body.safeToRetry,true);assert.equal(failed.body.confirmationRequired,undefined);assert(!JSON.stringify(failed.body).includes('private browser'));
  const row=failed.body.message;assert.equal(row.hasLocalMedia,true);assert.equal(row.canRetryUpload,true);assert.equal(row.confirmationRequired,false);
  const preview=`/api/messages/${row.id}/media`;assert.equal((await f.request(preview,{auth:false})).status,401);assert.deepEqual((await f.request(preview)).body,Buffer.from(data,'base64'));
  await f.reopen();assert.deepEqual((await f.request(preview)).body,Buffer.from(data,'base64'));
  f.channel.status.accountId='other';assert.equal((await f.request(preview)).status,409);f.channel.status.accountId='fixture';
  let release;f.channel.behavior=()=>new Promise(r=>{release=r;});const one=f.request(`/api/messages/${row.id}/retry`,{method:'POST',body:{}});while(!release)await new Promise(r=>setTimeout(r,5));const two=f.request(`/api/messages/${row.id}/retry`,{method:'POST',body:{}});await new Promise(r=>setTimeout(r,20));release({externalId:'safe-retry-sent',ack:1,timestamp:Date.now()});
  assert.equal((await one).body.id,row.id);assert.equal((await two).body.id,row.id);assert.equal(f.channel.calls,2);assert.equal(f.app.store.messages(f.conv.id).length,1);
});

test('unknown failures require explicit confirmation and pending device acknowledgements never resend',async t=>{
  const f=await fixture(t),input={data,caption:'',clientId:randomUUID()};f.channel.behavior=async()=>{throw Error('unknown transport result');};
  const failed=await f.send(input),row=failed.body.message;assert.equal(failed.body.confirmationRequired,true);assert.equal(row.hasLocalMedia,true);assert.equal(row.confirmationRequired,true);
  assert.equal((await f.request(`/api/messages/${row.id}/retry`,{method:'POST',body:{}})).status,409);assert.equal(f.channel.calls,1);
  assert.equal((await f.request(`/api/messages/${row.id}/retry`,{method:'POST',body:{confirmRetry:'yes'}})).status,422);
  f.channel.behavior=async()=>({externalId:'confirmed-retry-sent',ack:1,timestamp:Date.now()});const sent=await f.request(`/api/messages/${row.id}/retry`,{method:'POST',body:{confirmRetry:true}});assert.equal(sent.status,201);assert.equal(sent.body.id,row.id);assert.equal(f.channel.calls,2);
  assert.equal((await f.request(`/api/messages/${row.id}/retry`,{method:'POST',body:{confirmRetry:true}})).status,201);assert.equal(f.channel.calls,2);
  f.channel.behavior=async()=>({externalId:'pending-fixture',ack:0,timestamp:Date.now()});const pending=await f.send({...input,clientId:randomUUID()});assert.equal(pending.status,201);assert.equal(pending.body.status,'pending');assert.equal((await f.request(`/api/messages/${pending.body.id}/retry`,{method:'POST',body:{confirmRetry:true}})).status,409);assert.equal(f.channel.calls,3);
});

test('legacy failed upload can save its original file then confirm retry without a duplicate bubble',async t=>{
  const f=await fixture(t),input={data,caption:'[图片]',clientId:randomUUID()},attachment=validateUpload(input);
  const row=f.app.store.addMessage(f.conv.id,{body:'[图片]',direction:'out',type:'image',status:'failed',clientId:input.clientId}).message;f.app.store.setSetting(`upload:${input.clientId}`,attachment.hash);
  assert.equal((await f.request(`/api/messages/${row.id}/media`)).status,404);
  const first=await f.send(input);assert.equal(first.status,409);assert.equal(first.body.confirmationRequired,true);assert.equal(f.channel.calls,0);assert.deepEqual((await f.request(`/api/messages/${row.id}/media`)).body,Buffer.from(data,'base64'));
  const changed={...input,data:data.slice(0,-4)+'AAAA'};assert.equal((await f.send({...changed,confirmRetry:true})).status,409);assert.equal(f.channel.calls,0);
  const sent=await f.send({...input,confirmRetry:true});assert.equal(sent.status,201);assert.equal(sent.body.id,row.id);assert.equal(f.app.store.messages(f.conv.id).length,1);assert.equal(f.channel.calls,1);
});
