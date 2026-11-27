// Synthetic async frontend regression. No server, browser profile or AI network.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

let source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
source=source.slice(0,source.lastIndexOf('(async()=>{try{const me='));
const nodes=new Map(),listeners=new Map();let uuid=0;
const document={activeElement:null,visibilityState:'visible',querySelector:selector=>node(selector),addEventListener:(event,handler)=>{if(!listeners.has(event))listeners.set(event,[]);listeners.get(event).push(handler);}};
function node(selector){if(!nodes.has(selector))nodes.set(selector,{id:/^#[\w-]+$/.test(selector)?selector.slice(1):'',innerHTML:'',textContent:'',value:'',dataset:{},disabled:false,isConnected:true,scrollHeight:100,scrollTop:0,clientHeight:100,contains:()=>false,closest:()=>null,querySelector:()=>null,setAttribute(name,value){this[name]=value;},focus(){document.activeElement=this;},setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;},setRangeText(text,start,end){this.value=this.value.slice(0,start)+text+this.value.slice(end);this.selectionStart=this.selectionEnd=start+text.length;}});return nodes.get(selector);}
class FakeFormData{constructor(form){this.values=form.values;}has(key){return Object.hasOwn(this.values,key);}[Symbol.iterator](){return Object.entries(this.values)[Symbol.iterator]();}}
const context={document,window:{addEventListener:()=>{}},URL,FormData:FakeFormData,crypto:{randomUUID:()=>`00000000-0000-4000-8000-${String(++uuid).padStart(12,'0')}`},setTimeout:()=>0,setInterval:()=>0,clearTimeout:()=>{},clearInterval:()=>{},console};
vm.createContext(context);
vm.runInContext(source+`
globalThis.qa={state,setDraftValue,saveDraft,submitMessage,reconcileDraftMessages,requestAiSuggestion,renderAiSuggestion,renderAi,renderAiConversationStatus,localAiEndpoint,resetAuth};
globalThis.toasts=[];api=(...args)=>globalThis.apiHandler(...args);refresh=async()=>{};toast=(message)=>globalThis.toasts.push(message);renderMessages=()=>{};renderAuth=()=>{};
`,context);
const ui=context.qa,requests=[],confirmationReads=[];let assertions=0,confirmationRows=()=>[];
const equal=(actual,expected)=>{assert.equal(actual,expected);assertions++;};
const includes=(actual,expected)=>{assert.ok(actual.includes(expected));assertions++;};
const excludes=(actual,expected)=>{assert.ok(!actual.includes(expected));assertions++;};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const button=()=>({disabled:false,innerHTML:'发送',isConnected:false,dataset:{}});
ui.state.user={id:'admin',name:'Synthetic Admin',role:'admin'};
ui.state.channel={state:'ready'};
ui.state.ai={configured:true,enabled:false};
ui.state.allConversations=[{id:'A',contactId:'CA',name:'Synthetic A',phone:'155****0001',ai:{mode:'auto'}},{id:'B',contactId:'CB',name:'Synthetic B',phone:'155****0002',ai:{mode:'auto'}}];
ui.state.conversations=ui.state.allConversations;
function editor(id,text){ui.state.activeId=id;const input=node('#composer-input');input.dataset.conversationId=id;input.value=text;input.setSelectionRange(text.length,text.length);ui.setDraftValue(id,text,true);return input;}
function deferredApi(){context.apiHandler=(path,options)=>{if((options?.method||'GET')==='GET'){confirmationReads.push(path);return Promise.resolve().then(()=>confirmationRows(path));}return new Promise((resolve,reject)=>requests.push({path,options,resolve,reject}));};}
const inputEvent=input=>listeners.get('input')[0]({target:input});

// Success clears the exact submitted draft, including when whitespace was trimmed.
deferredApi();let input=editor('A','  submitted draft  ');let pending=ui.submitMessage(button());
equal(requests.at(-1).options.body.body,'submitted draft');equal(input.disabled,false);
requests.at(-1).resolve({id:'sent-1',status:'sent',body:'submitted draft'});await pending;
equal(input.value,'');equal(ui.state.drafts.A,'');equal(ui.state.sendingIds.has('A'),false);

// Editing while sending must preserve the newer version after success.
input=editor('A','old draft');pending=ui.submitMessage(button());const editedRequest=requests.at(-1);
input.value='new draft after send';inputEvent(input);
editedRequest.resolve({id:'sent-2',status:'delivered'});await pending;
equal(input.value,'new draft after send');equal(ui.state.drafts.A,'new draft after send');

// Duplicate no-change input is not a new draft; a clear/retype sequence is.
input=editor('A','same text');pending=ui.submitMessage(button());
const beforeDuplicate=ui.state.draftVersions.A;inputEvent(input);equal(ui.state.draftVersions.A,beforeDuplicate);
requests.at(-1).resolve({id:'sent-3-duplicate',status:'sent'});await pending;
equal(input.value,'');equal(ui.state.drafts.A,'');
input=editor('A','same text');pending=ui.submitMessage(button());
input.value='';inputEvent(input);input.value='same text';inputEvent(input);requests.at(-1).resolve({id:'sent-3-retyped',status:'sent'});await pending;
equal(input.value,'same text');equal(ui.state.drafts.A,'same text');

// Switching conversations cannot erase another conversation's draft.
input=editor('A','send from A');pending=ui.submitMessage(button());const switchedRequest=requests.at(-1);
editor('B','keep B draft');switchedRequest.resolve({id:'sent-4',status:'read'});await pending;
equal(ui.state.drafts.A,'');equal(ui.state.drafts.B,'keep B draft');equal(node('#composer-input').value,'keep B draft');

// Failure keeps the original draft; edits made during failure remain intact too.
input=editor('A','keep failed draft');pending=ui.submitMessage(button());requests.at(-1).reject(Object.assign(new Error('Synthetic confirmed failure'),{status:502}));await pending;
equal(input.value,'keep failed draft');equal(ui.state.drafts.A,'keep failed draft');
pending=ui.submitMessage(button());const failingEdit=requests.at(-1);input.value='newer failed draft';inputEvent(input);failingEdit.reject(Object.assign(new Error('Synthetic provider failure'),{status:502}));await pending;
equal(ui.state.drafts.A,'newer failed draft');

// Even an inconsistent 2xx failed message never clears the user's draft.
input=editor('A','2xx failure draft');pending=ui.submitMessage(button());requests.at(-1).resolve({id:'failed-1',status:'failed'});await pending;
equal(input.value,'2xx failure draft');

// A dropped HTTP response may be confirmed only by the exact request UUID.
input=editor('A','confirmed after lost response');pending=ui.submitMessage(button());const confirmedRequest=requests.at(-1),confirmedUuid=confirmedRequest.options.body.clientId;
equal(/^[0-9a-f-]{36}$/.test(confirmedUuid),true);
confirmationRows=()=>[{id:'confirmed-message',clientRequestId:confirmedUuid,status:'delivered'}];
confirmedRequest.reject(new Error('Synthetic lost HTTP response'));await pending;
equal(input.value,'');equal(ui.state.drafts.A,'');equal(Object.hasOwn(ui.state.pendingDrafts,confirmedUuid),false);
equal(confirmationReads.at(-1),'/api/conversations/A/messages');

// Identical message text under another UUID is never evidence for this request.
input=editor('A','same body unrelated UUID');pending=ui.submitMessage(button());const unrelatedRequest=requests.at(-1),unrelatedUuid=unrelatedRequest.options.body.clientId;
confirmationRows=()=>[{id:'unrelated-message',clientRequestId:'ffffffff-ffff-4fff-8fff-ffffffffffff',body:'same body unrelated UUID',status:'sent'}];
unrelatedRequest.reject(new Error('Synthetic ambiguous HTTP response'));await pending;
equal(input.value,'same body unrelated UUID');equal(ui.state.drafts.A,'same body unrelated UUID');equal(Object.hasOwn(ui.state.pendingDrafts,unrelatedUuid),true);
equal(ui.state.translatedReplyPending.A.clientId,unrelatedUuid);
const requestsBeforeRetry=requests.length;
await ui.submitMessage(button());equal(requests.length,requestsBeforeRetry);
ui.reconcileDraftMessages([{id:'exact-confirmation',clientRequestId:unrelatedUuid,status:'delivered'}],'A');
equal(ui.state.translatedReplyPending.A,undefined);equal(input.value,'');

// An exact old confirmation cannot erase newer text entered while it was pending.
input=editor('A','old confirmed draft');pending=ui.submitMessage(button());const oldConfirmedRequest=requests.at(-1),oldConfirmedUuid=oldConfirmedRequest.options.body.clientId;
input.value='new text after old request';inputEvent(input);
confirmationRows=()=>[{id:'old-confirmed-message',clientRequestId:oldConfirmedUuid,status:'read'}];
oldConfirmedRequest.reject(new Error('Synthetic response lost after delivery'));await pending;
equal(input.value,'new text after old request');equal(ui.state.drafts.A,'new text after old request');equal(Object.hasOwn(ui.state.pendingDrafts,oldConfirmedUuid),false);
confirmationRows=()=>[];

// DOM belonging to a previous conversation is not saved under the active one.
editor('B','B stays');ui.state.activeId='A';ui.state.drafts.A='A stays';ui.saveDraft();equal(ui.state.drafts.A,'A stays');

// Old authenticated requests cannot mutate the next session's draft.
editor('A','old session');pending=ui.submitMessage(button());const oldSession=requests.at(-1);
equal(Object.hasOwn(ui.state.pendingDrafts,oldSession.options.body.clientId),true);
const savedConversations=ui.state.allConversations;ui.resetAuth();ui.state.allConversations=savedConversations;ui.state.conversations=savedConversations;ui.state.user={id:'new-user',name:'New Synthetic User',role:'admin'};ui.state.channel={state:'ready'};editor('A','new session draft');oldSession.resolve({id:'old-session-send',status:'sent'});await pending;
equal(ui.state.drafts.A,'new session draft');equal(node('#composer-input').value,'new session draft');equal(Object.keys(ui.state.pendingDrafts).length,0);

// AI suggestion generation never sends or changes a different conversation.
const sendsBeforeAi=requests.filter(request=>request.path.endsWith('/messages')&&request.options?.method==='POST').length;
ui.state.ai={configured:true,enabled:false};editor('A','original A');pending=ui.requestAiSuggestion();const aiRequest=requests.at(-1);
equal(aiRequest.path,'/api/conversations/A/ai-suggest');editor('B','preserve B');
aiRequest.resolve({action:'reply',reply:'Synthetic AI suggestion',reason:'Synthetic knowledge'});await pending;
equal(ui.state.drafts.B,'preserve B');equal(node('#composer-input').value,'preserve B');equal(ui.state.aiSuggestions.A.decision.reply,'Synthetic AI suggestion');
equal(requests.filter(request=>request.path.endsWith('/messages')&&request.options?.method==='POST').length,sendsBeforeAi);

// Explicit insertion appends, retaining selected user text and real newlines.
input=editor('A','User text');input.setSelectionRange(0,input.value.length);
const click=listeners.get('click')[0];
const aiInsert={dataset:{action:'ai-insert-suggestion'},disabled:false};await click({target:{closest:()=>aiInsert}});
equal(input.value,'User text\n\nSynthetic AI suggestion');equal(ui.state.drafts.A,input.value);equal(ui.state.aiSuggestions.A,undefined);

// Provider output is escaped; a handoff suggestion does not itself change mode.
ui.state.aiSuggestions.A={decision:{action:'handoff',reply:'',reason:'<img src=x onerror=alert(1)>'}};ui.renderAiSuggestion();
includes(node('#ai-suggestion-slot').innerHTML,'&lt;img');excludes(node('#ai-suggestion-slot').innerHTML,'<img');equal(ui.state.allConversations[0].ai.mode,'auto');
equal(ui.localAiEndpoint('http://localhost:11434/v1'),true);equal(ui.localAiEndpoint('http://127.0.0.2:11434/v1'),true);equal(ui.localAiEndpoint('http://[::1]:11434/v1'),true);equal(ui.localAiEndpoint('https://api.openai.com/v1'),false);

// Local compatible models can enable without a key; saving clears no key by default.
const submit=listeners.get('submit')[0];
const values={provider:'compatible',baseUrl:'http://localhost:11434/v1',model:'synthetic-model',enabled:'on',businessName:'Synthetic brand',instructions:'Synthetic policy',knowledge:'Synthetic facts',cooldownSeconds:'30',maxRepliesPerConversation:'20',apiKey:''};
ui.state.aiSettings={hasApiKey:false};ui.state.page='ai';
const settingsForm={id:'ai-settings-form',values,matches:()=>true};
pending=submit({target:settingsForm,submitter:button(),preventDefault:()=>{}});const localConfigRequest=requests.at(-1);
equal(localConfigRequest.path,'/api/ai/settings');equal(localConfigRequest.options.body.enabled,true);equal(Object.hasOwn(localConfigRequest.options.body,'apiKey'),false);
localConfigRequest.resolve({...values,enabled:true,configured:true,hasApiKey:false});await pending;
includes(node('#content').innerHTML,'业务知识');includes(node('#content').innerHTML,'只测试回答，不会发送 WhatsApp 消息');

// The same cloud configuration is blocked without a new or previously saved key.
ui.state.aiSettings={hasApiKey:false};settingsForm.values={...values,provider:'openai',baseUrl:'https://api.openai.com/v1'};const countBefore=requests.length;
await submit({target:settingsForm,submitter:button(),preventDefault:()=>{}});equal(requests.length,countBefore);includes(context.toasts.at(-1),'云服务还需配置 API 密钥');
console.log(JSON.stringify({passed:true,assertions,networkRequests:0,realCustomerDataRead:false,coverage:['success clears exact sent draft','duplicate unchanged input and real retyping','failure and cross-conversation isolation','exact UUID GET confirmation after lost HTTP response','same body under unrelated UUID rejected','old confirmation preserves new edits','auth resets pending cache','explicit AI insertion','AI handoff and HTML escaping','local keyless configuration','cloud key validation']}));
