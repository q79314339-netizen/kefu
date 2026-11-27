import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import wweb from 'whatsapp-web.js';
import {installMessageSerialization} from '../server/compatibility.mjs';

function fixture(original) {
  const window = {WWebJS:{getMessageModel:original}};
  const client = {pupPage:{evaluate:callback=>runInNewContext(`(${callback.toString()})()`,{window})}};
  return {window,client};
}

test('new message keys and Wids become own JSON fields for public Message objects', async()=>{
  const remote={user:'15552220000',server:'c.us'};
  const raw={id:{fromMe:false,remote,id:'SYNTHETIC'},from:remote,to:{user:'15550000000',server:'c.us'}};
  const f=fixture(()=>({id:{fromMe:false,remote,id:'SYNTHETIC',$1:undefined},from:remote,to:raw.to,type:'chat',body:'synthetic unchanged content',t:1,ack:2}));
  assert.equal(await installMessageSerialization(f.client),true);
  const model=JSON.parse(JSON.stringify(f.window.WWebJS.getMessageModel(raw)));
  assert.equal(model.id._serialized,'false_15552220000@c.us_SYNTHETIC');
  assert.equal(model.id.remote,'15552220000@c.us');
  const msg=new wweb.Message(f.client,model);
  assert.equal(msg.from,'15552220000@c.us');assert.equal(msg.to,'15550000000@c.us');
  assert.equal(msg.body,'synthetic unchanged content');assert.equal(msg.id._serialized,model.id._serialized);
});

test('existing full identity survives installation and repeated installation is idempotent', async()=>{
  const key={fromMe:true,remote:'777777@lid',id:'OLD',_serialized:'true_777777@lid_OLD'};
  const f=fixture(()=>({id:key,from:'15550000000@c.us',to:'777777@lid',body:'fixture'}));
  assert.equal(await installMessageSerialization(f.client),true);const wrapped=f.window.WWebJS.getMessageModel;
  assert.equal(await installMessageSerialization(f.client),false);assert.equal(f.window.WWebJS.getMessageModel,wrapped);
  assert.equal(wrapped({id:key}).id._serialized,key._serialized);assert.equal(key._serialized,'true_777777@lid_OLD');
});

test('prototype getters and key toString are materialized without modifying raw key', async()=>{
  const key=Object.create({_serialized:'false_888888@lid_FROM_GETTER'});Object.assign(key,{fromMe:false,remote:{user:'888888',server:'lid'},id:'FROM_GETTER'});
  const f=fixture(()=>({id:{fromMe:false,remote:key.remote,id:key.id},from:key.remote}));
  await installMessageSerialization(f.client);const model=f.window.WWebJS.getMessageModel({id:key});
  assert.equal(Object.hasOwn(model.id,'_serialized'),true);assert.equal(Object.hasOwn(key,'_serialized'),false);
  assert.equal(model.id._serialized,'false_888888@lid_FROM_GETTER');
});

test('clients without a browser are skipped and missing real serializer fails clearly',async()=>{
  assert.equal(await installMessageSerialization({}),false);
  const f=fixture(undefined);await assert.rejects(installMessageSerialization(f.client),/serializer unavailable/);
});

test('models are cloned, false strings stay inbound and missing endpoints use direction',async()=>{
  const original={id:{fromMe:'false',remote:{user:'777777',server:'lid'},id:'FIXTURE_WITH_UNDERSCORES'},body:'unchanged fixture'};
  const f=fixture(()=>original);await installMessageSerialization(f.client);
  const model=f.window.WWebJS.getMessageModel({id:original.id});
  assert.notEqual(model,original);assert.notEqual(model.id,original.id);assert.equal(model.id.fromMe,false);
  assert.equal(model.from,'777777@lid');assert.equal(original.from,undefined);assert.equal(original.id._serialized,undefined);
  assert.equal(model.id._serialized,'false_777777@lid_FIXTURE_WITH_UNDERSCORES');
});
