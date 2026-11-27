import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {createStore} from '../server/store.mjs';
import {createApplication} from '../server/app.mjs';
import {waitingMessage} from '../server/message-types.mjs';

const event=(extra={})=>({externalId:'receive-fixture',chatId:'15550000001@c.us',phone:'15550000001',name:'Fixture',body:'真实回复',type:'chat',direction:'in',timestamp:Date.now(),isHistorical:false,...extra});
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'hq-receive-'));const store=createStore(dir);t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});return store;}

test('WhatsApp system notifications never become customer replies or unread messages',async t=>{
  const store=await fixture(t);
  for(const type of ['e2e_notification','notification_template','protocol','gp2'])assert.equal(store.ingest(event({externalId:type,type,body:`[${type}]`})),null);
  assert.deepEqual(store.conversations(),[]);assert.equal(store.stats().messagesToday,0);
});

test('legacy system placeholders remain stored but are excluded from the conversation and latest preview',async t=>{
  const store=await fixture(t);const result=store.ingest(event());
  store.addMessage(result.conversationId,{externalId:'old-system',body:'[e2e_notification]',direction:'in',type:'e2e_notification',status:'received',createdAt:new Date(Date.now()+1000).toISOString()});
  assert.equal(store.messages(result.conversationId).length,1);assert.equal(store.conversation(result.conversationId).lastMessage,'真实回复');
  assert.equal(store.stats().inboundToday,1);assert.equal(store.db.prepare('SELECT COUNT(*) n FROM messages').get().n,2);
});

test('a decrypted reply replaces the same-ID waiting placeholder once and becomes unread once',async t=>{
  const store=await fixture(t);const placeholder=store.ingest(event({type:'ciphertext',body:waitingMessage}));
  assert.equal(store.conversation(placeholder.conversationId).unread,0);
  const decoded=store.ingest(event());assert.equal(decoded.inserted,false);assert.equal(decoded.changed,true);assert.equal(decoded.becameReadable,true);
  const messages=store.messages(placeholder.conversationId);assert.equal(messages.length,1);assert.equal(messages[0].id,placeholder.message.id);assert.equal(messages[0].body,'真实回复');assert.equal(messages[0].type,'chat');
  assert.equal(store.conversation(placeholder.conversationId).unread,1);
  assert.equal(store.ingest(event()).becameReadable,false);assert.equal(store.conversation(placeholder.conversationId).unread,1);
});

test('history recovery updates placeholder content without marking old messages unread',async t=>{
  const store=await fixture(t);const old=store.ingest(event({type:'unknown',body:'[unknown]',isHistorical:true}));
  const recovered=store.ingest(event({body:'已恢复的历史文字',isHistorical:true}));
  assert.equal(recovered.becameReadable,true);assert.equal(store.messages(old.conversationId)[0].body,'已恢复的历史文字');assert.equal(store.conversation(old.conversationId).unread,0);
});

test('normal duplicates preserve text but explicit message edits update the original row',async t=>{
  const store=await fixture(t);const old=store.ingest(event());store.ingest(event({body:'任意重复包'}));assert.equal(store.messages(old.conversationId)[0].body,'真实回复');
  const edit=store.ingest(event({body:'客户修改后的文字',isEdit:true}));assert.equal(edit.changed,true);assert.equal(edit.becameReadable,false);assert.equal(store.messages(old.conversationId).length,1);assert.equal(store.messages(old.conversationId)[0].body,'客户修改后的文字');assert.equal(store.conversation(old.conversationId).unread,1);
});

test('delayed decryption broadcasts and can trigger one keyword reply while system notifications cannot',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hq-receive-app-'));class Channel extends EventEmitter{sent=[];getStatus(){return{state:'ready',accountId:'receive-fixture'};}async sync(){}async sendText(chatId,body){this.sent.push({chatId,body});return{externalId:'reply-fixture',ack:1,timestamp:Date.now()};}}
  const channel=new Channel(),app=createApplication({dataDir:dir,channel,publicDir:join(dir,'public')});t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  app.store.setSetting('automation',{enabled:true,keywords:['价格'],reply:'请告诉我们型号。',cooldownSeconds:10});
  channel.emit('message',event({type:'notification_template',body:'价格'}));
  channel.emit('message',event({type:'ciphertext',body:waitingMessage}));
  channel.emit('message',event({body:'价格是多少？'}));channel.emit('message',event({body:'价格是多少？'}));
  await new Promise(resolve=>setImmediate(resolve));assert.equal(channel.sent.length,1);const conv=app.store.conversations()[0];assert.equal(app.store.messages(conv.id).filter(m=>m.direction==='in').length,1);assert.equal(app.store.messages(conv.id)[0].body,'价格是多少？');
});
