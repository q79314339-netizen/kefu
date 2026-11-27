'use strict';

// Every value coming from the server or an input is escaped before templating.
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const paths = {
  bridge:'<path d="M4 19V7m16 12V7M4 16c5-10 11-10 16 0M4 20h16M8 12v8m8-8v8"/>',
  inbox:'<path d="M4 4h16v16H4z"/><path d="M4 14h5l2 3h2l2-3h5M8 8h8"/>',
  chat:'<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.5-.7L3 21l1.7-6A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 11h.01M12 11h.01M16 11h.01" stroke-linecap="round" stroke-width="2.8"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M15 3a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  plug:'<path d="m7 3 4 4m2-4 4 4M5 11l6-6 8 8-6 6a4.2 4.2 0 0 1-6-6m2 4-6 6"/>',
  workflow:'<rect x="8" y="2" width="8" height="6" rx="1.5"/><rect x="2" y="16" width="7" height="6" rx="1.5"/><rect x="15" y="16" width="7" height="6" rx="1.5"/><path d="M12 8v4m-6.5 4v-4h13v4"/>',
  bolt:'<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
  library:'<path d="M4 3h5v18H4zM10 3h5v18h-5zM16 4l4-1 4 17-4 1z" transform="translate(-1 0)"/><path d="M4 7h5m1 9h5"/>',
  chart:'<path d="M3 3v18h18M7 16v-5m5 5V6m5 10v-8"/>',
  settings:'<path d="m9 3 1-1h4l1 3 3 1 3 1v4l-2 2-1 3-2 3h-4l-2-2-3-1-3-2v-4l2-2 1-3Z" transform="translate(0 1) scale(.95)"/><circle cx="12" cy="12" r="3"/>',
  logout:'<path d="M9 21H4V3h5m6 14 5-5-5-5m-8 5h13"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  back:'<path d="M20 12H4m6-6-6 6 6 6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  checkCircle:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  doubleCheck:'<path d="m2 12 4 4 10-10m-5 8 2 2L23 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  unassigned:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 8-8m3 7h7"/>',
  archive:'<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v13h14V8m-10 4h6"/>',
  whatsapp:'<path d="M20.5 11.5A8.5 8.5 0 0 1 8 19L3 21l1.7-5.2A8.5 8.5 0 1 1 20.5 11.5Z"/><path d="m8 7 1.5 2-1 1.5c1 2 2 3 4 4L14 13l2.5 1c-.2 2-1.4 3-3.5 2-3-1-5-3-6-6-.5-1.5 0-2.5 1-3Z"/>',
  mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a17 17 0 0 1 0 18 17 17 0 0 1 0-18Z"/>',
  instagram:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01" stroke-width="3"/>',
  messenger:'<path d="M21 11a9 9 0 0 1-9 9 10 10 0 0 1-3-.5L4 22v-5A9 9 0 1 1 21 11Z"/><path d="m6 14 5-6 3 3 4-3-5 6-3-3Z"/>',
  telegram:'<path d="m3 10 18-7-4 18-6-5-4 3 1-6 10-7-7 10M3 10l5 3"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  shield:'<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z"/><path d="m8 11 3 3 5-5"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .5-1.5 1-1.5 2m0 3h.01"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  warning:'<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3h.01"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  edit:'<path d="m16 3 5 5-12 12-6 1 1-6L16 3ZM13 6l5 5"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  send:'<path d="m22 2-7 20-4-9-9-4L22 2Zm0 0L11 13"/>',
  note:'<path d="M14 2H4v20h16V8l-6-6Zm0 0v6h6M8 12h8m-8 4h5"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  refresh:'<path d="M20 7v5h-5M4 17v-5h5M5 8a7 7 0 0 1 12-3l3 3M4 16l3 3a7 7 0 0 0 12-3"/>',
  qr:'<path d="M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12 0h3v3h3v3h-6zM12 3v6m0 3H3m9 0v9m3-9h6m-3 0v3"/>',
  spinner:'<path d="M21 12a9 9 0 1 1-9-9"/>',
  building:'<path d="M4 21V3h12v18M2 21h20m-6-10h4v10M8 7h4m-4 4h4m-4 4h4m-2 6v-3"/>',
  spark:'<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z"/>',
  filter:'<path d="M3 5h18l-7 8v7l-4-2v-5L3 5Z"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10ZM10 21h4"/>',
  tag:'<path d="M21 12 12 3H3v9l9 9 9-9Z"/><circle cx="7.5" cy="7.5" r="1"/>',
};
const icon = (name, cls='') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.chat}</svg>`;
const pageInfo = {
  inbox:['在线聊天','让每一次对话，都成为更好的客户关系。','chat'],
  contacts:['客户管理','在一个地方，了解每一位客户。','users'],
  channels:['渠道集成','连接沟通渠道，把客户带到同一个工作台。','plug'],
  automation:['自动化','让重复的工作自动完成，让沟通更有温度。','workflow'],
  ai:['AI 客服','让 AI 处理常见问题，复杂需求交给你的团队。','spark'],
  quickReplies:['话术库','把好回复留下来，让团队的每次表达更从容。','library'],
  reports:['数据报表','从真实的沟通数据，发现团队的成长。','chart'],
  team:['团队设置','好的客户体验，始于默契的团队。','settings'],
  settings:['工作空间','为你的团队，设置一个更顺手的工作台。','building'],
};
const filters = [['all','全部会话','inbox'],['unread','未读消息','mail'],['mine','我的会话','user'],['unassigned','待分配','unassigned'],['resolved','已解决','checkCircle']];
const state = {user:null,settings:{},team:[],quickReplies:[],automation:{},channel:{state:'disconnected'},page:'inbox',filter:'all',q:'',contactQ:'',conversationSearch:{query:'',ids:null,loading:false},contactSearch:{query:'',ids:null,loading:false},conversations:[],contacts:[],messages:[],stats:null,activeId:null,selectedContact:null,drafts:{},sendingIds:new Set(),noteMode:false,quickOpen:false,loading:false,setupRequired:false,modal:null,eventSource:null,refreshBusy:false};
Object.assign(state,{draftVersions:{},pendingDrafts:{},ai:{enabled:false,configured:false},aiSettings:null,aiSettingsLoading:false,aiSettingsError:'',aiConversation:{},aiModeBusy:new Set(),aiSuggestions:{},aiSuggestionVersions:{},aiTest:{message:'',decision:null,error:'',loading:false}});
Object.assign(state,{translationMessages:{},translationDrafts:{},translationAvailability:null,translationSequence:0});
Object.assign(state,{languageProfiles:{},autoTranslationDisplay:{},autoTranslationStatus:{},translatedReplyPending:{},translationSendConfirmations:{}});
Object.assign(state,{googleTranslation:emptyGoogleTranslationState()});
const translationLanguages=[['zh-CN','简体中文'],['en','英语'],['fr','法语'],['de','德语'],['es','西班牙语'],['pt','葡萄牙语'],['it','意大利语'],['nl','荷兰语'],['ar','阿拉伯语'],['ja','日语'],['ko','韩语'],['ru','俄语']];
const $ = (selector, root=document) => root.querySelector(selector);
const app = $('#app');
const isAdmin = () => state.user?.role === 'admin';
const active = () => (state.allConversations||state.conversations).find(c => String(c.id) === String(state.activeId));
const canSend = () => state.channel.state === 'ready' && !state.channel.accountMismatch;
const plural = n => Number(n || 0).toLocaleString('zh-CN');
function customerPhone(value){
  const original=String(value??'').trim();if(!original)return '';
  const compact=original.replace(/(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid)$/i,'').replace(/[+\s().-]/g,'');
  if(!/^[\d*]+$/.test(compact))return original;
  if(compact.includes('*'))return compact;
  if(compact.length<=4)return '****';
  if(compact.length<=7)return `${compact.slice(0,1)}****${compact.slice(-1)}`;
  if(compact.length<=9)return `${compact.slice(0,2)}****${compact.slice(-2)}`;
  return `${compact.slice(0,3)}****${compact.slice(-4)}`;
}
function customerName(customer){
  const name=String(customer?.name??'').trim();
  return name?customerPhone(name):(customerPhone(customer?.phone)||'未命名客户');
}
function initials(name){return Array.from(String(name || '?')).slice(0,2).join('').toUpperCase();}
function avatar(name, id='', extra=''){const n=Array.from(String(id||name)).reduce((sum,c)=>sum+c.charCodeAt(0),0)%5;return `<div class="avatar c${n} ${extra}">${esc(initials(name))}</div>`;}
function time(value, full=false){if(!value)return '—';const d=new Date(value);if(Number.isNaN(d.getTime()))return '—';if(full)return d.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});return d.toDateString() === new Date().toDateString()?d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):d.toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit'});}
function dateText(value){const d=new Date(value);if(Number.isNaN(d.getTime()))return '';return d.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short'});}
const btn = (text, action, cls='', ico='') => `<button type="button" class="btn ${cls}" data-action="${action}">${ico?icon(ico):''}${text}</button>`;
const statusText = channel => channel.accountMismatch ? '账号不匹配' : ({disconnected:'未连接',connecting:'正在连接',qr:'等待扫码',authenticated:'正在同步',ready:'已连接',error:'连接异常'}[channel.state] || '未连接');
function channelStatus(){const ready=canSend();return `<span class="connection-pill ${ready?'ready':''}" data-channel-pill><i class="dot ${ready?'green':(['connecting','qr','authenticated'].includes(state.channel.state)?'amber':'')}"></i>WhatsApp ${esc(ready&&state.channel.syncing?'已连接 · 同步中':statusText(state.channel))}</span>`;}
const syncBusy = () => !!(state.channel.syncing || state.syncRequestPending);
function syncButton(){return `<button type="button" class="btn inbox-sync-button" data-action="channel-sync" ${!isAdmin()||!canSend()||syncBusy()?'disabled':''} title="${!isAdmin()?'仅管理员可以同步全部客户会话':!canSend()?'WhatsApp 连接就绪后可同步全部客户会话':'同步全部客户会话，分批读取 WhatsApp 网页端可提供的历史'}" aria-label="${syncBusy()?'正在同步全部客户会话':'同步全部客户会话'}">${icon(syncBusy()?'spinner':'refresh',syncBusy()?'spin':'')}<span class="sync-label-long">${syncBusy()?'正在同步':'同步全部客户会话'}</span><span class="sync-label-short">${syncBusy()?'同步中':'同步'}</span></button>`;}
function syncResultSummary(result=state.channel.syncResult){
  if(!result)return '';
  const failed=Number(result.failedConversations)||0,incomplete=Number(result.incompleteConversations)||0,total=Number(result.totalConversations)||0;
  return `已处理 ${plural(result.conversations)}${total?` / ${plural(total)}`:''} 个客户会话，已同步 ${plural(result.messages)} 条消息${failed?`，${plural(failed)} 个会话失败`:''}${incomplete?`，${plural(incomplete)} 个会话的历史仍未完整读取`:''}`;
}
function syncStatusMarkup(){
  const c=state.channel,p=c.syncProgress||{},result=c.syncResult;
  if(c.syncing){
    const total=Number(p.totalConversations)||0,pending=Number(p.pendingConversations)||0;
    const phase=p.phase||'index',phaseText={index:'正在建立全部客户会话索引',cached:'正在读取客户会话的缓存消息',history:'正在分批读取网页端可用历史'}[phase]||'正在同步全部客户会话';
    const countText=phase==='index'?`已索引 ${plural(p.conversations)}${total?` / ${plural(total)}`:''} 个客户会话`:`已处理 ${plural(p.conversations)}${total?` / ${plural(total)}`:''} 个客户会话`;
    const stages=['index','cached','history'];
    return `<div class="sync-notice syncing" role="status">${icon('spinner','spin')}<div><strong>${phaseText}</strong><span>${countText} · 已同步 ${plural(p.messages)} 条消息${pending?` · ${plural(pending)} 个会话待继续读取历史`:''}${p.failedConversations?` · ${plural(p.failedConversations)} 个会话失败`:''}。同步在后台进行，可继续使用工作台。</span><div class="sync-phases" aria-label="同步阶段">${stages.map((step,i)=>`<span class="sync-phase ${step===phase?'current':stages.indexOf(phase)>i?'passed':''}">${['会话索引','缓存消息','历史补全'][i]}</span>`).join('')}</div></div></div>`;
  }
  if(c.syncError)return `<div class="sync-notice failed" role="alert">${icon('warning')}<div><strong>客户会话同步未完成</strong><span>${esc(c.syncError)}${result?` · ${esc(syncResultSummary(result))}`:''}。连接就绪后可再次点击同步。</span></div></div>`;
  if(state.syncRequestPending)return `<div class="sync-notice syncing" role="status">${icon('spinner','spin')}<div><strong>正在发起全部客户会话同步</strong><span>即将建立全部会话索引，分批读取 WhatsApp 网页端可提供的历史。可继续使用工作台。</span></div></div>`;
  if(result){
    const failed=Number(result.failedConversations)||0,incomplete=Number(result.incompleteConversations)||0,exhausted=Number(result.exhaustedConversations)||0,total=Number(result.totalConversations)||0,unprocessed=Math.max(0,total-(Number(result.conversations)||0)),partial=failed>0||incomplete>0||unprocessed>0;
    return `<div class="sync-notice ${partial?'failed':'complete'}" role="status">${icon(partial?'warning':'checkCircle')}<div><strong>${partial?'本轮同步已结束，部分会话仍需继续读取':'本轮全部客户会话同步完成'}${c.lastSyncAt?` · ${esc(time(c.lastSyncAt,true))}`:''}</strong><span>${esc(syncResultSummary(result))}。${unprocessed?`另有 ${plural(unprocessed)} 个会话待处理。`:''}${Number(result.messages)===0?'本次未导入消息。':''}${exhausted?`${plural(exhausted)} 个会话已读取到网页端当前可提供的最早位置。`:''}${partial?'可再次同步，继续尝试未完成的会话。':''}手机端更早的记录可能无法由网页端提供。</span></div></div>`;
  }
  return '';
}
function receiveChannelStatus(next){const previous=state.channel;state.channel=next;updateChannelUI();if(next.syncing||previous.syncing||next.lastSyncAt!==previous.lastSyncAt||next.state!==previous.state||next.syncError!==previous.syncError)scheduleRefresh();}
let authEpoch=0;
function resetAuth(){
  authEpoch++;
  releaseMessageViewport();
  clearUploads();
  state.eventSource?.close();state.eventSource=null;
  clearTimeout(refreshTimer);refreshTimer=null;state.refreshQueued=false;clearTimeout(searchTimer);clearInterval(channelTimer);
  state.user=null;state.activeId=null;state.modal=null;state.confirmAction=null;state.selectedContact=null;state.syncRequestPending=false;
  state.contacts=[];state.conversations=[];state.allConversations=[];state.messages=[];state.drafts={};state.quickReplies=[];state.team=[];state.stats=null;
  state.draftVersions={};state.pendingDrafts={};state.sendingIds.clear();state.ai={enabled:false,configured:false};state.aiSettings=null;state.aiSettingsLoading=false;state.aiSettingsError='';state.aiConversation={};state.aiModeBusy.clear();state.aiSuggestions={};state.aiSuggestionVersions={};state.aiTest={message:'',decision:null,error:'',loading:false};
  state.translationMessages={};state.translationDrafts={};state.translationAvailability=null;state.translationSequence=0;
  resetConversationTranslation();
  state.googleTranslation=emptyGoogleTranslationState();
  state.settings={};state.automation={};state.channel={state:'disconnected'};state.setupRequired=false;state.page='inbox';state.q='';state.contactQ='';state.noteMode=false;state.quickOpen=false;
  clearSearch('conversations');clearSearch('contacts');
  $('#modal-root').innerHTML='';renderAuth();
}
async function api(path, options={}){
  const requestEpoch=authEpoch;
  const init={credentials:'same-origin',...options,headers:{...options.headers}};
  if(options.body && typeof options.body !== 'string'){init.body=JSON.stringify(options.body);init.headers['Content-Type']='application/json';}
  let response;
  try{response=await fetch(path,init);}catch{throw new Error('无法连接到本地服务，请检查服务是否正在运行。');}
  const type=response.headers.get('content-type')||'';
  const data=type.includes('json')?await response.json():await response.text();
  if(requestEpoch!==authEpoch)throw new Error('登录状态已改变，请在当前工作空间重试。');
  if(!response.ok){if(response.status===401 && state.user)resetAuth();throw Object.assign(new Error(data?.error || `请求未完成（${response.status}），请重试。`), { status: response.status, messageData: data?.message, safeToRetry: data?.safeToRetry === true, confirmationRequired: data?.confirmationRequired === true });}
  return data;
}
function toast(message,error=false,uploadRequestId){if(uploadRequestId&&uploadConfirmations.has(uploadRequestId))return;let root=$('#toast-root');root.className='toasts';const el=document.createElement('div');el.className=`toast ${error?'error':''}`;if(uploadRequestId)el.dataset.uploadRequestId=uploadRequestId;el.setAttribute('role',error?'alert':'status');el.innerHTML=`${icon(error?'warning':'checkCircle')}<span>${esc(message)}</span>`;root.appendChild(el);while(root.children.length>3)root.firstElementChild.remove();setTimeout(()=>el.remove(),error?6500:3600);}
async function busy(element, task){if(element?.disabled)return;const original=element?.innerHTML;if(element){element.disabled=true;element.innerHTML=`${icon('spinner','spin')}处理中…`;}try{return await task();}catch(error){toast(error.message,true,error.uploadRequestId);}finally{if(element){delete element.dataset.busy;if(element.isConnected){element.disabled=false;element.innerHTML=original;}}}}
const loading = () => `<div class="loading-state">${icon('spinner','spin')}正在载入…</div>`;
function renderAuth(error=''){
  const setup=state.setupRequired;
  app.innerHTML=`<div class="auth"><section class="auth-story"><div class="auth-brand"><span class="brand-symbol">${icon('bridge')}</span><div><strong>海桥客服</strong><small>HAIQIAO CUSTOMER DESK</small></div></div><div><h1>连接客户，<br>让每一次沟通<br>更近一步。</h1><p>消息、客户与团队，在这里自然连接。<br>为每一段值得用心的关系，搭一座桥。</p><div class="auth-features"><span>${icon('chat')}统一会话</span><span>${icon('users')}客户管理</span><span>${icon('workflow')}高效协作</span></div><div class="auth-visual" aria-hidden="true"><div class="mini-message">${icon('whatsapp')}<div class="mini-lines"><i></i><i></i></div><span class="mini-check">${icon('check')}</span></div><div class="mini-message">${icon('chat')}<div class="mini-lines"><i></i><i></i></div><span class="mini-check">${icon('check')}</span></div></div></div><div class="auth-footer">BUILT FOR BETTER CONVERSATIONS.</div></section><section class="auth-main"><div class="auth-card"><div class="auth-eyebrow">YOUR CUSTOMER WORKSPACE</div><h2>${setup?'创建你的客户工作台':'欢迎回到海桥'}</h2><p>${setup?'从一次连接开始，为客户提供更好的服务。':'登录工作空间，继续与客户的每一次对话。'}</p><form id="auth-form" class="form-grid">${error?`<div class="form-error" role="alert">${esc(error)}</div>`:''}${setup?`<label>工作空间名称<input name="workspaceName" autocomplete="organization" placeholder="例如：海桥出海团队" maxlength="80" required></label><label>你的姓名<input name="name" autocomplete="name" placeholder="怎么称呼你？" maxlength="80" required></label>`:''}<label>邮箱地址<input name="email" type="email" autocomplete="username" placeholder="you@company.com" maxlength="200" required></label><label>密码<input name="password" type="password" autocomplete="${setup?'new-password':'current-password'}" placeholder="${setup?'至少 8 位，设置你的登录密码':'请输入登录密码'}" minlength="${setup?'8':'1'}" maxlength="200" required></label><button class="btn primary full" type="submit">${setup?'创建工作空间':'登录工作空间'}${icon('arrow')}</button></form><div class="auth-help">${icon('shield')}<span>${setup?'首个账号将成为管理员。数据保存在本地服务中，创建后即可扫码连接 WhatsApp。':'使用你创建的管理员账号，或团队管理员为你分配的账号登录。'}</span></div></div></section></div>`;
}
function renderShell(){
  const nav=Object.entries(pageInfo).filter(([key])=>key!=='settings').map(([key,[title,,ico]])=>`<button type="button" class="rail-item ${key===state.page?'active':''}" data-page="${key}" title="${title}" aria-label="${title}" ${key===state.page?'aria-current="page"':''}>${icon(ico)}<span>${title}</span></button>`).join('');
  app.innerHTML=`<div class="shell"><nav class="rail" aria-label="主导航"><button type="button" class="brand-symbol" data-page="inbox" title="海桥客服">${icon('bridge')}</button><div class="rail-nav">${nav}</div><div class="rail-bottom"><button type="button" class="icon-btn" data-page="settings" title="工作空间" aria-label="工作空间">${icon('building')}</button><div class="rail-user" title="${esc(state.user.name)}">${esc(initials(state.user.name))}</div><button type="button" class="icon-btn" data-action="logout" title="退出登录" aria-label="退出登录">${icon('logout')}</button></div></nav><aside class="side"><div class="workspace-title"><div><strong>海桥客服</strong><small>HAIQIAO</small></div>${icon('down')}</div><div id="side-content" class="side-content"></div><div class="side-bottom"><div class="workspace-user">${avatar(state.user.name,state.user.id)}<div><strong>${esc(state.user.name)}</strong><small>${isAdmin()?'工作空间管理员':'客服成员'}</small></div></div></div></aside><main class="main"><header class="topbar"><div class="breadcrumbs">${icon('building')}<span>${esc(state.settings.workspaceName || '我的工作空间')}</span>${icon('chevron')}<strong id="breadcrumb-current">${pageInfo[state.page][0]}</strong></div><div class="topbar-right"><span class="top-date">${dateText(Date.now())}</span><button type="button" class="connection-trigger" data-action="channel-modal" aria-label="查看 WhatsApp 连接状态">${channelStatus()}</button></div></header><div id="demo-slot"></div><div id="content" class="content"></div></main></div>`;
  renderSide();renderDemoBanner();renderView();
}
function renderSide(){
  const root=$('#side-content');if(!root)return;
  let items='';
  if(state.page==='inbox'){
    items=`<p class="side-label">收件箱</p>${filters.map(([key,title,ico])=>`<button type="button" class="side-item ${state.filter===key?'active':''}" data-filter="${key}">${icon(ico)}${title}<span class="side-count">${plural(filterCount(key))}</span></button>`).join('')}<div class="side-divider"></div><p class="side-label">已接入渠道</p><button type="button" class="side-channel" data-page="channels"><span class="wa-badge">${icon('whatsapp')}</span>WhatsApp<i class="dot ${canSend()?'green':''}"></i></button>`;
  }else{
    items=`<p class="side-label">工作空间</p>${[['contacts','客户资料','users'],['channels','渠道连接','plug'],['automation','自动回复','workflow'],['ai','AI 客服','spark'],['quickReplies','快捷话术','library'],['reports','服务数据','chart']].map(([key,title,ico])=>`<button type="button" class="side-item ${state.page===key?'active':''}" data-page="${key}">${icon(ico)}${title}</button>`).join('')}<div class="side-divider"></div><p class="side-label">管理</p><button type="button" class="side-item ${state.page==='team'?'active':''}" data-page="team">${icon('users')}团队成员<span class="side-count">${state.team.length}</span></button><button type="button" class="side-item ${state.page==='settings'?'active':''}" data-page="settings">${icon('building')}工作空间设置</button>`;
  }
  root.innerHTML=items+`<div class="side-help"><div class="side-help-card">${icon('bridge')}<strong>从一条好消息开始</strong><p>连接 WhatsApp，和客户的距离，再近一点。</p><button type="button" data-action="channel-modal">查看连接指南 &nbsp; →</button></div></div>`;
}
function filterCount(filter){const all=state.allConversations||state.conversations;return all.filter(c=>filter==='all'?true:filter==='unread'?c.unread>0:filter==='mine'?String(c.assigneeId)===String(state.user.id):filter==='unassigned'?!c.assigneeId:c.status==='resolved').length;}
function renderDemoBanner(){const root=$('#demo-slot');if(!root)return;const demo=(state.allConversations||state.conversations).some(c=>c.isDemo);root.innerHTML=demo?`<div class="demo-banner"><span>${icon('info')}演示模式 · 示例会话仅供体验，发送的回复不会发送到 WhatsApp。</span>${isAdmin()?'<button type="button" data-action="purge-demo">清除演示数据</button>':''}</div>`:'';}
function heading(actions=''){const [title,description]=pageInfo[state.page];return `<div class="page-heading"><div><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;}
function renderView(){const content=$('#content');if(!content)return;releaseMessageViewport();content.innerHTML='';({inbox:renderInbox,contacts:renderContacts,channels:renderChannels,automation:renderAutomation,ai:renderAi,quickReplies:renderQuickReplies,reports:renderReports,team:renderTeam,settings:renderSettings}[state.page]||renderInbox)();}
function renderInbox(){
  $('#content').innerHTML=`<section class="inbox-screen">${heading(`${syncButton()}${btn('新建会话','new-conversation','','plus')}${isAdmin()?btn(canSend()?'渠道管理':'连接 WhatsApp','channel-modal','primary secondary-action','plug'):''}`)}<div id="inbox-sync-status">${syncStatusMarkup()}</div><div class="inbox-grid ${state.activeId?'has-selection':''}" id="inbox-grid"><section class="conversation-list" aria-label="会话列表"><div class="list-tools"><div class="search-field">${icon('search')}<input id="conversation-search" type="search" autocomplete="off" placeholder="搜索客户、号码或消息" value="${esc(state.q)}" aria-label="搜索会话"></div><div class="list-meta"><strong>${filters.find(f=>f[0]===state.filter)?.[1]||'全部会话'} <span id="list-count"></span></strong><span>最近更新</span></div></div><div class="inbox-filters">${filters.map(([key,title])=>`<button type="button" class="filter-chip ${state.filter===key?'active':''}" data-filter="${key}">${title}</button>`).join('')}</div><div class="list-rows" id="conversation-rows"></div></section><section class="chat-panel" id="chat-host" aria-label="消息窗口"></section><aside class="contact-panel" id="contact-host" aria-label="客户信息"></aside></div></section>`;
  renderConversationList();renderChat();renderContactPanel();
}
function renderConversationList(){
  const root=$('#conversation-rows');if(!root)return;
  const count=$('#list-count');if(count)count.textContent=`· ${state.conversations.length}`;
  if(state.q.trim()&&state.conversationSearch.query===state.q.trim()&&!state.conversationSearch.ids){if(state.conversationSearch.loading){root.innerHTML=loading();if(count)count.textContent='· 搜索中';return;}if(state.conversationSearch.error){root.innerHTML=`<div class="view-error">${esc(state.conversationSearch.error)}<br>${btn('重试搜索','retry-conversation-search','','refresh')}</div>`;return;}}
  root.innerHTML=state.conversations.length?state.conversations.map(c=>`<button type="button" class="conversation-row ${String(c.id)===String(state.activeId)?'active':''}" data-conversation="${esc(c.id)}" aria-label="打开 ${esc(customerName(c))} 的会话">${avatar(customerName(c),c.contactId)}<div class="conv-preview"><div class="conv-line"><strong>${esc(customerName(c))}</strong><time>${time(c.updatedAt)}</time></div><div class="conv-excerpt">${esc(c.lastMessage||'还没有消息，打个招呼吧')}</div><div class="conv-bottom"><span>${c.isDemo?'<span class="tag demo">演示</span>':c.status==='resolved'?'<span class="tag green">已解决</span>':c.tags?.length?`<span class="tag ${['blue','green','purple','amber'][String(c.id).length%4]}">${esc(c.tags[0])}</span>`:'<span class="tag">WhatsApp</span>'}</span>${c.unread>0?`<span class="unread-count">${Math.min(c.unread,99)}</span>`:c.assigneeId?'':`<span class="tiny muted">待分配</span>`}</div></div></button>`).join(''):`<div class="empty-list">${icon(state.q?'search':'inbox')}<strong>${state.q?'没有匹配的会话':state.filter==='all'?'收件箱，准备就绪':'这里暂时没有会话'}</strong>${state.q?'试试其他姓名、号码或消息。':state.filter==='all'?(canSend()?(syncBusy()?'WhatsApp 已连接，<br>正在同步全部客户会话…':'WhatsApp 已连接。<br>点击上方「同步全部客户会话」读取网页端可用历史。'):'连接 WhatsApp 后，<br>客户的消息会出现在这里。'):'新的会话会在这里等你。'}</div>`;
}
function emptyChatMarkup(){
  const hasAny=(state.allConversations||state.conversations).length>0,ready=canSend(),c=state.channel;
  let title=hasAny?'每一段好关系，从对话开始':'你的下一次好对话，从这里开始';
  let description=hasAny?(state.conversations.length?'选择左侧的会话，查看消息、了解客户，<br>给每一次沟通一个及时的回应。':'当前筛选没有匹配的会话，试试调整筛选或搜索。'):'连接 WhatsApp，将分散的客户消息汇集于此。<br>和团队一起，把每一次服务做得更好。';
  if(ready&&!hasAny){title=syncBusy()?'已连接，正在同步全部客户会话':'WhatsApp 已连接';description=syncBusy()?'正在建立全部客户会话索引，并分批读取网页端可提供的历史。<br>会话将逐步出现在左侧，可继续使用工作台。':c.syncError?'客户会话同步未完成，请查看上方错误提示。<br>你可以点击「同步全部客户会话」重试。':c.syncResult?`${esc(syncResultSummary())}。<br>本次未显示客户会话，可重新同步或新建会话。`:'点击「同步全部客户会话」，分批读取 WhatsApp 网页端可提供的历史。<br>同步全部客户会话，不对会话和消息数量设置人为上限。';}
  const action=ready&&!hasAny?isAdmin()?syncButton():'<span class="empty-sync-help">请联系管理员同步全部客户会话。</span>':ready?btn('新建客户会话','new-conversation','primary','plus'):btn(isAdmin()?'扫码连接 WhatsApp':'查看 WhatsApp 状态','channel-modal','primary','qr');
  return `<div class="empty-chat"><div class="empty-illustration" aria-hidden="true"><div class="illustration-orb"></div><div class="illustration-bubble"><i></i><i></i><i></i></div><div class="illustration-wa">${icon('whatsapp')}</div><span class="illustration-spark">✧</span></div><h2>${title}</h2><p>${description}</p>${action}${isAdmin()&&!hasAny&&!ready?'<button type="button" class="sub-action" data-action="demo">先加载演示数据，体验工作台 →</button>':''}</div>`;
}
function renderChat(){const host=$('#chat-host');if(!host)return;const c=active(),previous=messageViewport;
  let readingPosition=null;
  if(c&&previous?.conversationId===c.id&&previous.root.isConnected){
    updateMessageScrollIntent(previous);
    if(!previous.following)readingPosition=captureMessagePosition(previous);
  }
  releaseMessageViewport();
  if(!c){host.innerHTML=emptyChatMarkup();return;}
  host.innerHTML=`<div class="chat-top" id="chat-title"></div><div id="chat-context"></div><div id="ai-status-host"></div><div id="conversation-language-slot"></div><div class="message-scroll" id="message-scroll" aria-live="polite"></div><form id="composer-form" data-conversation-id="${esc(c.id)}" class="composer ${state.noteMode?'note-mode':''}"><div class="composer-tabs"><button type="button" class="composer-tab ${!state.noteMode?'active':''}" data-action="reply-mode">回复客户</button><button type="button" class="composer-tab note-tab ${state.noteMode?'active':''}" data-action="note-mode">内部备注</button></div><div id="ai-suggestion-slot"></div><div id="draft-translation-slot"></div><div id="upload-drafts"></div><input id="attachment-picker" type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm" multiple hidden><textarea id="composer-input" data-conversation-id="${esc(c.id)}" aria-label="${state.noteMode?'内部备注':'回复内容'}" placeholder="${composerPlaceholder(c)}" maxlength="10000" rows="3">${esc(state.drafts[c.id]||'')}</textarea><div class="composer-foot"><button type="button" class="composer-tool" data-action="pick-attachment">${icon('plus')}图片 / 视频</button><button type="button" class="composer-tool" data-action="quick-picker">${icon('library')}快捷话术${icon('down')}</button><button type="button" class="composer-tool translation-compose-tool" data-action="translate-draft">${icon('globe')}翻译草稿</button><button type="button" class="composer-tool ai-compose-tool" data-action="ai-suggest">${icon('spark')}AI 建议</button><span class="send-hint">Enter 发送 · Shift + Enter 换行</span><button type="submit" id="send-button" class="btn primary" ${!state.noteMode&&!c.isDemo&&!canSend()?'disabled':''}>${state.noteMode?'添加备注':'发送'}${icon('send')}</button></div><div id="quick-picker-slot"></div></form>`;
  renderChatHead();renderMessages(!readingPosition,readingPosition);renderComposerAvailability();renderAiSuggestion();renderUploadDrafts();renderDraftTranslation();
}
function composerPlaceholder(c){return state.noteMode?'添加内部备注，仅团队成员可见…':c.isDemo?'体验发送回复（仅写入演示会话）…':canSend()?'输入回复，和客户聊一聊…':'WhatsApp 尚未就绪，可先添加内部备注';}
function renderChatHead(){const c=active(),root=$('#chat-title');if(!c||!root)return;renderAiConversationStatus();renderConversationLanguage();root.innerHTML=`<div class="chat-person"><button type="button" class="icon-btn mobile-back hidden" data-action="back-list" aria-label="返回会话列表">${icon('back')}</button>${avatar(customerName(c),c.contactId)}<div><strong>${esc(customerName(c))}</strong><small>${icon('whatsapp')}${esc(customerPhone(c.phone))}${c.isDemo?' · 演示会话':''}</small></div></div><div class="chat-actions"><button type="button" class="btn ${c.status==='resolved'?'soft':''}" data-action="toggle-resolved">${icon(c.status==='resolved'?'refresh':'checkCircle')}${c.status==='resolved'?'重新打开':'标记已解决'}</button><button type="button" class="icon-btn" data-action="edit-active-contact" title="编辑客户资料" aria-label="编辑客户资料">${icon('user')}</button></div>`;
  const context=$('#chat-context');if(context)context.innerHTML=c.isDemo?`<div class="chat-context-banner">${icon('info')}演示会话 · 此处的回复不会发送至真实客户</div>`:state.channel.accountMismatch?`<div class="chat-context-banner">${icon('warning')}连接账号与工作空间绑定的号码不一致，暂时无法发送。</div>`:!canSend()?`<div class="chat-context-banner">${icon('info')}WhatsApp ${esc(statusText(state.channel))}，连接就绪后即可发送消息。</div>`:'';
}
function renderComposerAvailability(){const input=$('#composer-input'),button=$('#send-button'),c=active();if(!input||!button||!c)return;input.placeholder=composerPlaceholder(c);input.setAttribute('aria-label',state.noteMode?'内部备注':'回复内容');input.disabled=false;button.disabled=state.sendingIds.has(c.id)||(!state.noteMode&&!c.isDemo&&!canSend());const aiButton=$('[data-action="ai-suggest"]');if(aiButton){aiButton.disabled=!state.ai.configured||state.noteMode||!!state.aiSuggestions[c.id]?.loading;aiButton.title=state.noteMode?'请切换到回复客户后生成建议':!state.ai.configured?'请先由管理员配置 AI 模型服务':'根据当前会话生成建议，确认插入后再发送';}updateDraftTranslationControls();updateReplyTranslationControl();}
let messageViewport=null;
function releaseMessageViewport(){
  if(!messageViewport)return;
  const {root,onScroll,observer}=messageViewport;
  root.removeEventListener('scroll',onScroll);
  observer?.disconnect();
  messageViewport=null;
}
function setMessageFollowing(viewport,following){
  viewport.following=following;
  viewport.root.toggleAttribute('data-follow-latest',following);
}
function updateMessageScrollIntent(viewport){
  const {root}=viewport,top=root.scrollTop;
  if(top===viewport.top)return;
  setMessageFollowing(viewport,root.scrollHeight-root.clientHeight-top<=32);
  viewport.top=top;
}
function showLatestMessage(viewport){
  const {root}=viewport;
  root.scrollTop=root.scrollHeight;
  viewport.top=root.scrollTop;
}
function getMessageViewport(root){
  if(messageViewport?.root===root&&messageViewport.history.parentNode===root)return messageViewport;
  releaseMessageViewport();
  const history=document.createElement('div');
  history.className='message-history';
  root.replaceChildren(history);
  const viewport={root,history,conversationId:state.activeId,top:root.scrollTop};
  messageViewport=viewport;
  setMessageFollowing(viewport,true);
  viewport.onScroll=()=>updateMessageScrollIntent(viewport);
  root.addEventListener('scroll',viewport.onScroll,{passive:true});
  if(typeof ResizeObserver==='function'){
    viewport.observer=new ResizeObserver(()=>{
      if(messageViewport!==viewport||!root.isConnected)return;
      // An upward scroll may have happened in the same frame as a resize.
      if(root.scrollTop<viewport.top)updateMessageScrollIntent(viewport);
      if(viewport.following)showLatestMessage(viewport);
    });
    viewport.observer.observe(history);
    viewport.observer.observe(root);
  }
  return viewport;
}
function captureMessagePosition({root,history}){
  const rows=history.querySelectorAll('[data-chat-message-id]'),edge=root.getBoundingClientRect().top;
  let low=0,high=rows.length;
  while(low<high){const mid=Math.floor((low+high)/2);if(rows[mid].getBoundingClientRect().bottom<=edge)low=mid+1;else high=mid;}
  const row=rows[low];
  return {top:root.scrollTop,id:row?.dataset.chatMessageId,offset:row?row.getBoundingClientRect().top-edge:0};
}
function restoreMessagePosition(viewport,position){
  const {root,history}=viewport;
  const row=position.id?history.querySelector(`[data-chat-message-id="${CSS.escape(position.id)}"]`):null;
  root.scrollTop=row?root.scrollTop+row.getBoundingClientRect().top-root.getBoundingClientRect().top-position.offset:position.top;
  viewport.top=root.scrollTop;
}
function renderMessages(forceBottom=false,readingPosition=null){
  const root=$('#message-scroll');if(!root)return;
  const viewport=getMessageViewport(root),{history}=viewport;
  updateMessageScrollIntent(viewport);
  const position=readingPosition||(!forceBottom&&!viewport.following?captureMessagePosition(viewport):null);
  setMessageFollowing(viewport,!position);
  if(!state.messages.length){history.innerHTML=`<div class="chat-empty-messages">${state.loading?'正在加载消息…':state.channel.syncing?'此会话的消息可能仍在后台读取中。<br>当前正在同步全部客户会话，消息会自动更新。':'还没有消息。<br>发送一句问候，开启这段对话。'}</div>`;return;}
  mediaObserver?.disconnect();
  const translationNodes=new Map(Array.from(root.querySelectorAll('[data-translation-message-id]'),node=>[`${node.dataset.translationConversationId}:${node.dataset.translationMessageId}`,node]));
  const mediaNodes=new Map(Array.from(root.querySelectorAll('[data-media-id]'),node=>[node.dataset.mediaId,{node,playing:!!node.querySelector('video:not([data-failed])')&&!node.querySelector('video').paused}]));
  let day='';
  history.innerHTML=state.messages.map(m=>{const d=new Date(m.createdAt).toLocaleDateString('zh-CN');const label=d!==day?`<div class="day-label"><span>${esc(dateText(m.createdAt))}</span></div>`:'';day=d;const note=m.direction==='note';const isOut=m.direction==='out';const author=note||isOut?(m.authorName||state.user.name||'团队成员'):customerName({name:m.authorName||active()?.name,phone:active()?.phone});const status={pending:'发送中',queued:'发送中',sent:'已发送',delivered:'已送达',read:'已读',failed:'发送失败',received:'已接收',saved:'已保存',demo:'演示 · 已保存'}[m.status]||'';return `${label}<div class="message ${note?'note':isOut?'out':''} ${m.status==='failed'?'failed':''}" data-chat-message-id="${esc(m.id)}">${!note?`<div class="message-avatar">${esc(initials(author))}</div>`:''}<div class="message-content"><div class="message-author">${note?icon('lock'):''}${esc(author)}${note?' · 内部备注':''}</div><div class="message-bubble">${messageBody(m)}${messageTranslationMarkup(m)}</div><div class="message-meta"><time>${time(m.createdAt)}</time>${isOut?`${m.status==='failed'?icon('warning'):icon(m.status==='pending'||m.status==='queued'?'clock':m.status==='read'||m.status==='delivered'?'doubleCheck':'check')}<span>${esc(status)}</span>`:''}</div></div></div>`;}).join('');
  root.querySelectorAll('[data-media-id]').forEach(node=>{const old=mediaNodes.get(node.dataset.mediaId),reuse=old&&!(node.dataset.directMedia==='true'&&old.node.dataset.directMedia!=='true');if(reuse){node.replaceWith(old.node);if(old.playing)old.node.querySelector('video')?.play().catch(()=>{});}const current=reuse?old.node:node;wireMediaEvents(current);if(current.dataset.kind!=='video'&&current.dataset.loaded!=='true'&&current.dataset.loading!=='true')mediaObserver?.observe(current);});
  root.querySelectorAll('[data-translation-message-id]').forEach(node=>{const old=translationNodes.get(`${node.dataset.translationConversationId}:${node.dataset.translationMessageId}`);if(old&&old.dataset.translationView===node.dataset.translationView)node.replaceWith(old);});
  if(position)restoreMessagePosition(viewport,position);else showLatestMessage(viewport);
  watchConversationLanguage(state.activeId);bindAutomaticTranslations();
}
function mediaType(type){return ({image:'图片',video:'视频',audio:'音频',ptt:'语音消息',document:'文档',sticker:'贴纸',location:'位置',vcard:'联系人',revoked:'消息已撤回',unsupported:'暂不支持的消息'}[type]||'媒体消息');}
function translationLanguageName(code){return translationLanguages.find(([value])=>value===code)?.[1]||code;}
function translationLocalOnly(){return !!state.translationAvailability?.localAvailable&&!state.translationAvailability?.googleConfigured;}
function translationLanguageOptions(selected){const local=state.translationAvailability?.localLanguages||['zh-CN','en'];const available=translationLocalOnly()?translationLanguages.filter(([code])=>local.includes(code)):translationLanguages;const missing=!available.some(([code])=>code===selected);return `${missing?`<option value="${esc(selected)}" selected disabled>${esc(translationLanguageName(selected))}（本机未支持）</option>`:''}${available.map(([code,name])=>`<option value="${code}" ${code===selected?'selected':''}>${name}</option>`).join('')}`;}
function translationProviderLabel(provider){return provider==='google'?'Google 翻译':provider==='local'?'本地翻译':provider==='ai'?'AI 翻译':'';}
function translatableMessage(message){return !!message&&['in','out'].includes(message.direction)&&(!message.type||['chat','text'].includes(message.type))&&typeof message.body==='string'&&!!message.body.trim();}
function looksChineseText(text){const value=String(text||'');if(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(value))return false;const han=(value.match(/\p{Script=Han}/gu)||[]).length,letters=(value.match(/\p{L}/gu)||[]).length;return han>0&&han>=letters*.6;}
function automaticTranslationEnabled(id){return state.autoTranslationDisplay[id]!==false;}
function automaticTranslationEligible(message){return translatableMessage(message)&&message.body.trim().length<=4000&&!looksChineseText(message.body)&&(message.body.match(/\p{L}/gu)||[]).length>=2;}
function exactOriginalTranslation(message,conversationId){
  if(message.direction!=='out'||typeof message.originalText!=='string'||!message.originalText.trim()||!looksChineseText(message.originalText))return;
  const key=messageTranslationKey(conversationId,message.id),existing=state.translationMessages[key];
  if(existing?.source===message.body&&(existing.origin!=='original'||existing.result?.translation===message.originalText))return;
  state.translationMessages[key]={view:++state.translationSequence,source:message.body,targetLanguage:'zh-CN',loading:false,collapsed:!automaticTranslationEnabled(conversationId),error:'',automatic:true,origin:'original',result:{translation:message.originalText,targetLanguage:'zh-CN',provider:'original'}};
}
function messageTranslationKey(conversationId,messageId){return `${conversationId}:${messageId}`;}
function messageTranslationMarkup(message,conversationId=state.activeId){
  if(!translatableMessage(message))return '';
  exactOriginalTranslation(message,conversationId);
  const key=messageTranslationKey(conversationId,message.id),cached=state.translationMessages[key],entry=cached?.source===message.body?cached:null;
  const attrs=`data-message-id="${esc(message.id)}" data-translation-conversation-id="${esc(conversationId)}"`,tooLong=message.body.trim().length>4000;
  let content;
  if(!entry||entry.collapsed){const action=entry?.result||entry?.loading?'toggle-message-translation':'translate-message';content=`<button type="button" class="message-translate-button" data-action="${action}" ${attrs} ${tooLong?'disabled title="此消息超过 4000 字，请选择较短的文本翻译"':''}>${icon('globe')}${entry?.result?'显示译文':entry?.loading?'显示翻译进度':entry?.error?'重试翻译':'翻译'}</button>`;}
  else content=`<div class="message-translation-head">${entry.origin==='original'?'<span class="exact-original-label">发送前原文</span>':`<label><span>译为</span><select data-message-translation-target="${esc(message.id)}" data-translation-conversation-id="${esc(conversationId)}" aria-label="消息翻译目标语言" ${entry.loading?'disabled':''}>${translationLanguageOptions(entry.targetLanguage)}</select></label>`}<button type="button" class="translation-collapse" data-action="toggle-message-translation" ${attrs}>收起</button></div>${entry.loading?`<div class="translation-loading" role="status">${icon('spinner','spin')}正在翻译…</div>`:entry.error?`<div class="translation-error" role="alert">${esc(entry.error)}</div><button type="button" class="message-translate-button" data-action="translate-message" ${attrs}>${icon('refresh')}重试</button>`:entry.result?`<div class="message-translation-text" dir="auto">${esc(entry.result.translation)}</div><div class="translation-result-meta">${entry.origin==='original'?'按发送时原文展示':`${esc(translationProviderLabel(entry.result.provider))} · 原文已保留`}</div>`:''}`;
  return `<div class="message-translation ${entry&&!entry.collapsed?'expanded':''}" data-translation-view="${entry?`${entry.view}:${entry.loading}:${entry.collapsed}`:`idle:${tooLong}`}" data-translation-message-id="${esc(message.id)}" data-translation-conversation-id="${esc(conversationId)}">${content}</div>`;
}
function renderMessageTranslation(messageId,conversationId){if(String(state.activeId)!==String(conversationId))return;const message=state.messages.find(item=>String(item.id)===String(messageId));if(!message)return;for(const host of document.querySelectorAll('[data-translation-message-id]'))if(String(host.dataset.translationMessageId)===String(messageId)&&String(host.dataset.translationConversationId)===String(conversationId)){host.outerHTML=messageTranslationMarkup(message,conversationId);break;}}
async function translateMessage(messageId,conversationId=state.activeId,targetLanguage,{automatic=false}={}){
  if(String(conversationId)!==String(state.activeId))return;
  const message=state.messages.find(item=>String(item.id)===String(messageId));if(!translatableMessage(message))return;
  if(message.body.trim().length>4000){toast('单次翻译最多 4000 字，原消息会保持不变。',true);return;}
  const key=messageTranslationKey(conversationId,messageId),previous=state.translationMessages[key],target=targetLanguage||previous?.targetLanguage||'zh-CN';
  if(previous?.loading&&previous.targetLanguage===target&&previous.source===message.body)return;
  const entry={view:++state.translationSequence,source:message.body,targetLanguage:target,loading:true,collapsed:false,error:'',result:null,automatic},epoch=authEpoch;
  state.translationMessages[key]=entry;const keys=Object.keys(state.translationMessages);if(keys.length>200)delete state.translationMessages[keys[0]];
  renderMessageTranslation(messageId,conversationId);
  try{const result=await api(`/api/conversations/${encodeURIComponent(conversationId)}/translate`,{method:'POST',body:{messageId,targetLanguage:target}});if(epoch!==authEpoch||state.translationMessages[key]!==entry)return;if(typeof result.translation!=='string'||!result.translation.trim())throw new Error('翻译服务没有返回译文，请重试。');entry.result=result;if(!automatic&&state.autoTranslationStatus[conversationId]?.paused)state.autoTranslationStatus[conversationId]={};}
  catch(error){if(epoch!==authEpoch||state.translationMessages[key]!==entry)return;entry.error=error.message||'暂时无法翻译，请重试。';if(automatic)state.autoTranslationStatus[conversationId]={paused:!error.status||error.status===429||error.status>=500,error:entry.error};}
  finally{if(epoch===authEpoch&&state.translationMessages[key]===entry){entry.loading=false;if(automatic&&!automaticTranslationEnabled(conversationId))entry.collapsed=true;renderMessageTranslation(messageId,conversationId);if(String(state.activeId)===String(conversationId))renderConversationLanguage();}}
}
let autoTranslationObserver=null,autoTranslationRoot=null,autoTranslationGeneration=0,autoTranslationActive=0;
const autoTranslationQueue=[],autoTranslationQueued=new Set(),autoTranslationVisible=new Map();
function resetConversationTranslation(){for(const entry of Object.values(state.languageProfiles||{}))clearTimeout(entry.timer);state.languageProfiles={};state.autoTranslationDisplay={};state.autoTranslationStatus={};state.translatedReplyPending={};state.translationSendConfirmations={};autoTranslationGeneration++;autoTranslationActive=0;autoTranslationQueue.length=0;autoTranslationQueued.clear();autoTranslationVisible.clear();autoTranslationObserver?.disconnect();autoTranslationObserver=null;autoTranslationRoot=null;}
function queueAutomaticTranslation(message,conversationId=state.activeId){
  if(!state.user||state.page!=='inbox'||String(state.activeId)!==String(conversationId)||!automaticTranslationEnabled(conversationId)||state.autoTranslationStatus[conversationId]?.paused||!automaticTranslationEligible(message))return;
  const key=messageTranslationKey(conversationId,message.id),cached=state.translationMessages[key];if(cached?.source===message.body||autoTranslationQueued.has(key)||autoTranslationQueue.length>=6)return;
  autoTranslationQueued.add(key);autoTranslationQueue.push({key,id:message.id,conversationId,source:message.body,epoch:authEpoch});
}
function fillVisibleAutoTranslations(){for(const value of autoTranslationVisible.values()){if(!value.host.isConnected)continue;const message=state.messages.find(item=>String(item.id)===String(value.id));if(message)queueAutomaticTranslation(message,value.conversationId);}}
function drainAutomaticTranslations(){
  if(autoTranslationActive>=1)return;let task;
  while(autoTranslationQueue.length){const candidate=autoTranslationQueue.shift();autoTranslationQueued.delete(candidate.key);const message=state.messages.find(item=>String(item.id)===String(candidate.id)),cached=state.translationMessages[candidate.key];if(candidate.epoch===authEpoch&&String(state.activeId)===String(candidate.conversationId)&&state.page==='inbox'&&automaticTranslationEnabled(candidate.conversationId)&&!state.autoTranslationStatus[candidate.conversationId]?.paused&&message?.body===candidate.source&&cached?.source!==candidate.source){task=candidate;break;}}
  if(!task)return;autoTranslationActive++;const generation=autoTranslationGeneration;
  Promise.resolve().then(()=>translateMessage(task.id,task.conversationId,'zh-CN',{automatic:true})).catch(()=>{}).finally(()=>{if(generation!==autoTranslationGeneration)return;autoTranslationActive--;fillVisibleAutoTranslations();drainAutomaticTranslations();});
}
function bindAutomaticTranslations(){
  const root=$('#message-scroll'),id=state.activeId;if(!root||!id)return;
  autoTranslationObserver?.disconnect();autoTranslationVisible.clear();
  if(!automaticTranslationEnabled(id)||state.autoTranslationStatus[id]?.paused)return;
  if(typeof IntersectionObserver==='function'){
    if(autoTranslationRoot!==root||!autoTranslationObserver){autoTranslationRoot=root;autoTranslationObserver=new IntersectionObserver(entries=>{for(const entry of entries){const host=entry.target,conversationId=host.dataset.translationConversationId,key=messageTranslationKey(conversationId,host.dataset.translationMessageId);if(!entry.isIntersecting){autoTranslationVisible.delete(key);continue;}if(!host.isConnected||String(conversationId)!==String(state.activeId))continue;autoTranslationVisible.set(key,{id:host.dataset.translationMessageId,conversationId,host});const message=state.messages.find(item=>String(item.id)===String(host.dataset.translationMessageId));if(message)queueAutomaticTranslation(message,conversationId);}drainAutomaticTranslations();},{root,rootMargin:'60px'});}
    for(const host of root.querySelectorAll('[data-translation-message-id]'))autoTranslationObserver.observe(host);
  }
  for(const message of state.messages.slice(-12).filter(automaticTranslationEligible).slice(-3))queueAutomaticTranslation(message,id);
  drainAutomaticTranslations();
}
function conversationLanguageEntry(id){return state.languageProfiles[id]||(state.languageProfiles[id]={data:null,loading:false,saving:false,error:'',sendError:'',sequence:0,lastInbound:null,timer:null,needsRefresh:false});}
function lastInboundLanguageSignature(){const message=state.messages.slice().reverse().find(item=>translatableMessage(item)&&item.direction==='in');if(!message)return 'empty';let hash=2166136261;for(let i=0;i<message.body.length;i++)hash=Math.imul(hash^message.body.charCodeAt(i),16777619);return `${message.id}:${hash>>>0}`;}
function watchConversationLanguage(id,{force=false}={}){if(!id||String(id)!==String(state.activeId)||!state.user)return;const entry=conversationLanguageEntry(id),signature=lastInboundLanguageSignature();if(!force&&entry.lastInbound===signature)return;entry.lastInbound=signature;clearTimeout(entry.timer);if(entry.loading||entry.saving){entry.needsRefresh=true;return;}if(force)void loadConversationLanguage(id);else entry.timer=setTimeout(()=>{entry.timer=null;void loadConversationLanguage(id);},350);}
async function loadConversationLanguage(id){
  const entry=conversationLanguageEntry(id);if(entry.loading||entry.saving){entry.needsRefresh=true;return;}const sequence=++entry.sequence,epoch=authEpoch;entry.loading=true;entry.error='';if(String(state.activeId)===String(id))renderConversationLanguage();
  try{const data=await api(`/api/conversations/${encodeURIComponent(id)}/language`);if(epoch!==authEpoch||state.languageProfiles[id]!==entry||sequence!==entry.sequence)return;entry.data=data;}
  catch(error){if(epoch!==authEpoch||state.languageProfiles[id]!==entry||sequence!==entry.sequence)return;entry.error=error.message;}
  finally{if(epoch===authEpoch&&state.languageProfiles[id]===entry&&sequence===entry.sequence){entry.loading=false;if(String(state.activeId)===String(id)){renderConversationLanguage();renderComposerAvailability();}if(entry.needsRefresh){entry.needsRefresh=false;clearTimeout(entry.timer);entry.timer=setTimeout(()=>{entry.timer=null;void loadConversationLanguage(id);},350);}}}
}
async function saveConversationLanguage(preference){
  const id=state.activeId;if(!id)return;const entry=conversationLanguageEntry(id);if(entry.saving)return;const sequence=++entry.sequence,epoch=authEpoch;clearTimeout(entry.timer);entry.timer=null;entry.loading=false;entry.saving=true;entry.error='';renderConversationLanguage();renderComposerAvailability();
  try{const data=await api(`/api/conversations/${encodeURIComponent(id)}/language`,{method:'PUT',body:{preference}});if(epoch!==authEpoch||state.languageProfiles[id]!==entry||sequence!==entry.sequence)return;entry.data=data;entry.sendError='';}
  catch(error){if(epoch!==authEpoch||state.languageProfiles[id]!==entry||sequence!==entry.sequence)return;entry.error=error.message;}
  finally{if(epoch===authEpoch&&state.languageProfiles[id]===entry&&sequence===entry.sequence){entry.saving=false;if(String(state.activeId)===String(id)){renderConversationLanguage();renderComposerAvailability();}if(entry.needsRefresh){entry.needsRefresh=false;watchConversationLanguage(id,{force:true});}}}
}
function replyTranslationEnabled(conversation=active()){return !!conversation&&!state.noteMode&&!conversation.isDemo&&(state.languageProfiles[conversation.id]?.data?.preference||'auto')!=='original';}
function renderConversationLanguage(){
  const host=$('#conversation-language-slot'),conversation=active();if(!host||!conversation)return;const id=conversation.id,entry=conversationLanguageEntry(id),data=entry.data||{},preference=data.preference||'auto',target=data.targetLanguage,detected=data.detectedLanguage,automatic=state.autoTranslationStatus[id];
  const hint=entry.sendError||entry.error||(state.noteMode?'内部备注不会翻译，也不会发给客户。':conversation.isDemo?'演示会话仅保存本地消息。':preference==='original'?'回复按草稿原文发送，不经过翻译。':target?`发送时翻译为${translationLanguageName(target)}，草稿会保留到发送确认。`:'尚未识别客户语言，请选择回复语言，或选择发送原文。');
  host.innerHTML=`<div class="conversation-language"><div class="conversation-language-main"><span class="detected-language">${icon('globe')}识别：${detected?esc(translationLanguageName(detected)):'待识别'}</span><label class="reply-language-label">回复<select id="conversation-reply-language" aria-label="客户回复语言" ${entry.saving||entry.loading?'disabled':''}><option value="auto" ${preference==='auto'?'selected':''}>自动${detected?`（${esc(translationLanguageName(detected))}）`:''}</option><option value="original" ${preference==='original'?'selected':''}>发送原文</option>${translationLanguages.map(([code,name])=>`<option value="${code}" ${preference===code?'selected':''}>${name}</option>`).join('')}</select></label><label class="auto-translation-check"><input id="auto-display-translation" type="checkbox" ${automaticTranslationEnabled(id)?'checked':''}>自动显示中文</label></div><div class="conversation-language-hint ${entry.sendError||entry.error?'error':''}" role="status">${entry.loading||entry.saving?`${icon('spinner','spin')}${entry.saving?'正在保存回复语言…':'正在识别客户语言…'}`:esc(hint)}${entry.error?'<button type="button" data-action="retry-conversation-language">重试</button>':''}${state.translatedReplyPending[id]?'<button type="button" data-action="review-translated-reply">核对发送结果</button>':''}</div>${automatic?.error?`<div class="auto-translation-error" role="status">${automatic.paused?'自动显示已暂停':'部分消息未能自动翻译'}：${esc(automatic.error)} <button type="button" data-action="retry-auto-translation">重试</button></div>`:''}</div>`;
}
function updateReplyTranslationControl(){const id=state.activeId,conversation=active(),button=$('#send-button');if(!id||!conversation||!button)return;const entry=state.languageProfiles[id],attachments=!!uploadDrafts.get(id)?.length,pending=state.translatedReplyPending[id]&&!state.noteMode&&!attachments;if(!state.sendingIds.has(id)){button.innerHTML=`${state.noteMode?'添加备注':attachments?'发送附件':pending?'等待设备确认':replyTranslationEnabled(conversation)?'翻译并发送':'发送'}${icon('send')}`;button.disabled=button.disabled||!!entry?.saving||!!pending;}}
function confirmedTranslatedReply(clientId){return state.translationSendConfirmations[clientId]||state.messages.find(message=>message.clientRequestId===clientId&&['sent','delivered','read','demo','saved'].includes(message.status));}
function holdTranslatedReply(id,clientId,message){const confirmed=confirmedTranslatedReply(clientId);if(confirmed)return confirmed;state.translatedReplyPending[id]={clientId,messageId:message?.id};const entry=conversationLanguageEntry(id);entry.sendError=message?'已提交，正在等待设备确认。':'连接中断，暂时无法确认发送结果。';if(String(state.activeId)===String(id))renderConversationLanguage();return null;}
function reviewTranslatedReply(){const id=state.activeId,pending=state.translatedReplyPending[id],epoch=authEpoch;if(!pending)return;confirmModal('核对这条消息的发送结果','请先检查手机 WhatsApp：如已发出，请等待状态同步，不要重发；只有确认客户尚未收到，才解除等待后再次点击发送。此操作本身不会发送消息。',async()=>{if(epoch!==authEpoch||state.translatedReplyPending[id]?.clientId!==pending.clientId)return;delete state.translatedReplyPending[id];conversationLanguageEntry(id).sendError='已解除等待；请确认客户尚未收到，再点击发送。';if(String(state.activeId)===String(id)){renderConversationLanguage();renderComposerAvailability();}},'已核对，解除等待');}
function translationDraftEntry(id){return state.translationDrafts[id]||(state.translationDrafts[id]={open:false,targetLanguage:'en',sequence:0,loading:false,source:null,result:null,error:''});}
function translationDraftText(id){const input=String(state.activeId)===String(id)?composerFor(id):null;return input?input.value:String(state.drafts[id]||'');}
function translationDraftIsCurrent(id,entry){return !!entry?.source&&entry.source.epoch===authEpoch&&entry.source.revision===(state.draftVersions[id]||0)&&entry.source.text===translationDraftText(id);}
function renderDraftTranslation(){
  const host=$('#draft-translation-slot'),id=state.activeId;if(!host)return;const entry=state.translationDrafts[id];
  if(!id||state.noteMode||!entry?.open){host.innerHTML='';return;}
  host.innerHTML=`<section class="draft-translation"><div class="draft-translation-head"><strong>${icon('globe')}翻译草稿</strong><button type="button" class="icon-btn" data-action="close-draft-translation" aria-label="关闭草稿翻译">${icon('close')}</button></div><div class="draft-translation-tools"><label>译为<select id="draft-translation-target" aria-label="草稿翻译目标语言" ${entry.loading?'disabled':''}>${translationLanguageOptions(entry.targetLanguage)}</select></label><button type="button" class="btn small" data-action="run-draft-translation">${icon(entry.loading?'spinner':'refresh',entry.loading?'spin':'')}${entry.loading?'翻译中':'翻译'}</button></div><p class="draft-translation-status" role="status"></p>${entry.error?`<div class="translation-error" role="alert">${esc(entry.error)}</div>`:''}${entry.result?`<div class="draft-translation-text" dir="auto">${esc(entry.result.translation)}</div><div class="translation-result-meta">${esc(translationProviderLabel(entry.result.provider))} · 原草稿尚未修改</div><div class="draft-translation-actions"><button type="button" class="btn small" data-action="apply-draft-translation" data-apply-mode="append">追加到草稿</button><button type="button" class="btn small soft" data-action="apply-draft-translation" data-apply-mode="replace">替换草稿</button></div>`:''}${translationGuidanceMarkup()}</section>`;
  updateDraftTranslationControls();
}
function updateDraftTranslationControls(){
  const tool=$('[data-action="translate-draft"]');if(tool){tool.disabled=state.noteMode;tool.title=state.noteMode?'内部备注不提供草稿翻译':'翻译当前草稿，确认后再手动发送';}
  const id=state.activeId,entry=state.translationDrafts[id],host=$('#draft-translation-slot');if(!host||!entry?.open||state.noteMode)return;
  const text=translationDraftText(id),valid=!!text.trim()&&text.trim().length<=4000,current=translationDraftIsCurrent(id,entry),longResult=(entry.result?.translation?.length||0)>10000;
  const generate=$('[data-action="run-draft-translation"]',host);if(generate)generate.disabled=entry.loading||!valid;
  const status=$('.draft-translation-status',host);if(status){status.textContent=!text.trim()?'先输入需要翻译的草稿，再点击翻译。':text.trim().length>4000?'草稿超过 4000 字，请缩短后再翻译；原文不会更改。':entry.loading?'正在翻译，期间可以继续编辑；译文不会自动写入或发送。':entry.result&&!current?'草稿已修改，此译文对应之前的内容。请重新翻译后再应用。':longResult?'译文超过 10000 字，无法直接应用。请缩短原文后重新翻译。':'译文仅供确认；点击追加或替换后，仍需你手动发送。';status.classList.toggle('stale',!!entry.result&&!current);}
  for(const button of host.querySelectorAll('[data-action="apply-draft-translation"]')){const extra=button.dataset.applyMode==='append'?text.length+(text&&!text.endsWith('\n')?2:0):0;button.disabled=entry.loading||!entry.result||!current||longResult||extra+entry.result.translation.length>10000;}
}
async function translateDraft(){
  const id=state.activeId,input=id?composerFor(id):null;if(!id||!input||state.noteMode)return;
  const entry=translationDraftEntry(id);entry.open=true;
  if(entry.loading){renderDraftTranslation();return;}
  const text=input.value.trim();if(!text||text.length>4000){renderDraftTranslation();return;}
  setDraftValue(id,input.value);entry.source={text:input.value,revision:state.draftVersions[id]||0,epoch:authEpoch};entry.loading=true;entry.error='';entry.result=null;
  const sequence=++entry.sequence,epoch=authEpoch,target=entry.targetLanguage;renderDraftTranslation();
  try{const result=await api(`/api/conversations/${encodeURIComponent(id)}/translate`,{method:'POST',body:{text,targetLanguage:target}});if(epoch!==authEpoch||state.translationDrafts[id]!==entry||entry.sequence!==sequence)return;if(typeof result.translation!=='string'||!result.translation.trim())throw new Error('翻译服务没有返回译文，请重试。');entry.result=result;}
  catch(error){if(epoch!==authEpoch||state.translationDrafts[id]!==entry||entry.sequence!==sequence)return;entry.error=error.message||'暂时无法翻译，请重试。';}
  finally{if(epoch===authEpoch&&state.translationDrafts[id]===entry&&entry.sequence===sequence){entry.loading=false;if(String(state.activeId)===String(id))renderDraftTranslation();}}
}
function applyDraftTranslation(mode){
  const id=state.activeId,input=id?composerFor(id):null,entry=state.translationDrafts[id];if(!input||state.noteMode||!entry?.result||entry.loading)return;
  if(!translationDraftIsCurrent(id,entry)){toast('草稿已修改，请重新翻译后再应用。',true);updateDraftTranslationControls();return;}
  const translation=entry.result.translation,addition=(input.value&&!input.value.endsWith('\n')?'\n\n':'')+translation;
  if(translation.length>10000||(mode==='append'&&input.value.length+addition.length>10000)){toast('应用后超过 10000 字，请缩短内容后重试。',true);return;}
  if(mode==='append'){input.setSelectionRange(input.value.length,input.value.length);if(!insertDraftText(addition))return;}else if(mode==='replace'){input.value=translation;setDraftValue(id,translation);input.focus();}else return;
  entry.open=false;renderDraftTranslation();toast(mode==='replace'?'译文已替换草稿，请确认后发送。':'译文已追加到草稿，请确认后发送。');
}
const mediaQueue=[];let mediaActive=0;
function queueMedia(task){return new Promise((resolve,reject)=>{mediaQueue.push({task,resolve,reject});drainMedia();});}
function drainMedia(){while(mediaActive<2&&mediaQueue.length){const job=mediaQueue.shift();mediaActive++;Promise.resolve().then(job.task).then(job.resolve,job.reject).finally(()=>{mediaActive--;drainMedia();});}}
const mediaObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){mediaObserver.unobserve(entry.target);void loadMessageMedia(entry.target);}},{rootMargin:'150px'}):null;
function messageBody(message){
  if(!['image','video','sticker'].includes(message.type)||message.direction==='note'||active()?.isDemo)return esc(message.body||(message.type==='chat'?'':`[${mediaType(message.type)}]`));
  const caption=message.body&&!['[图片]','[视频]','[贴纸]'].includes(message.body)?`<div class="media-caption">${esc(message.body)}</div>`:'';
  const retry=message.canRetryUpload?`<button type="button" class="btn soft" data-action="retry-upload-message" data-message-id="${esc(message.id)}">${icon('refresh')}${message.confirmationRequired?'核对后重发':'重试发送'}</button>`:'';
  if(message.status==='failed'&&!message.hasLocalMedia)return `<div class="media-error">附件未发送成功。请在下方选择确认重发；若原文件已关闭，请重新选择。</div>${caption}${retry}`;
  if(message.hasLocalMedia)return `<div class="message-media" data-media-id="${esc(message.id)}" data-kind="${esc(message.type)}" data-loaded="true" data-direct-media="true">${inlineMediaMarkup(message.type,`/api/messages/${encodeURIComponent(message.id)}/media`)}</div>${caption}${retry}`;
  return `<div class="message-media" data-media-id="${esc(message.id)}" data-kind="${esc(message.type)}"><button type="button" class="media-load" data-action="load-media">${icon(message.type==='video'?'chevron':'download')}<span>${message.type==='video'?'加载视频':'查看照片'}</span></button><span class="media-info">${message.type==='video'?'点击加载并播放':'照片将在滚动到此处时加载'}</span></div>${caption}${retry}`;
}
async function loadMessageMedia(host){
  if(!host||host.dataset.loading==='true'||host.dataset.loaded==='true')return;
  host.dataset.loading='true';const epoch=authEpoch,id=host.dataset.mediaId,kind=host.dataset.kind,url=`/api/messages/${encodeURIComponent(id)}/media`;
  host.innerHTML=`<div class="media-loading">${icon('spinner','spin')}正在加载${kind==='video'?'视频':'照片'}…</div>`;
  try{
    const info=await queueMedia(async()=>{if(!host.isConnected||epoch!==authEpoch)return null;return api(`${url}?info=1`);});
    if(!info||!host.isConnected||epoch!==authEpoch)return;
    host.dataset.loaded='true';
    host.innerHTML=inlineMediaMarkup(kind,url,info.size);
    wireMediaEvents(host);
  }catch(error){if(host.isConnected&&epoch===authEpoch)mediaFailure(host,error.message);}
  finally{delete host.dataset.loading;}
}
function inlineMediaMarkup(kind,url,size){
  if(kind==='video')return `<video class="chat-video" controls playsinline preload="metadata" src="${esc(url)}" aria-label="对话视频"></video><span class="media-info">${size?`${(size/1024/1024).toFixed(1)} MB · `:''}点击播放 · 可拖动进度条</span>`;
  return `<button type="button" class="media-image-button" data-action="preview-image" aria-label="放大照片"><img class="chat-image" src="${esc(url)}" alt="对话照片" decoding="async"></button><span class="media-info">点击照片放大</span>`;
}
function wireMediaEvents(host){
  const media=host.querySelector('video,img');if(!media||media.dataset.errorBound)return;media.dataset.errorBound='true';
  const failed=()=>mediaFailure(host,media.tagName==='VIDEO'?'视频暂时无法播放，可能是编码不兼容或读取中断，请重试':'照片未能加载，请重试');
  media.addEventListener('error',failed);
  if(media.tagName==='IMG'&&media.complete&&!media.naturalWidth)failed();
  else if(media.tagName==='VIDEO'&&media.error)failed();
}
function mediaFailure(host,message){delete host.dataset.loaded;host.innerHTML=`<div class="media-error">${esc(message)}</div><button type="button" class="media-load" data-action="load-media">${icon('refresh')}重新加载${host.dataset.kind==='video'?'视频':'照片'}</button>`;}
function getContact(){const c=active();return state.contacts.find(contact=>String(contact.id)===String(c?.contactId))||null;}
function visibleContacts(){return state.contacts.filter(c=>matchesSearch('contacts',c.id));}
function renderContactPanel(){const root=$('#contact-host');if(!root)return;if(!active()){root.innerHTML=`<div class="onboarding-panel"><span class="panel-kicker">A LITTLE CLOSER</span><h3>让好服务，<br>成为团队的日常。</h3><div class="onboard-step"><span class="onboard-num">01</span><div><strong>连接你的 WhatsApp</strong><p>打开手机扫码，使用现有号码<br>开始接待客户。</p></div></div><div class="onboard-step"><span class="onboard-num">02</span><div><strong>建立完整客户档案</strong><p>添加标签与备注，记住每个<br>值得关注的客户细节。</p></div></div><div class="onboard-step"><span class="onboard-num">03</span><div><strong>和团队一起做好服务</strong><p>分配对话、共享话术，让<br>每一次回复都及时到位。</p></div></div><div class="privacy-card">${icon('shield')}<strong>你的客户数据，由你掌握</strong><p>会话与客户资料保存在本地数据库。<br>在自己的工作空间，安心开展业务。</p></div></div>`;return;}
  const c=active(),contact=getContact();
  if(!contact){root.innerHTML='<div class="panel-title">客户详情</div>'+loading();return;}
  root.innerHTML=`<div class="panel-title">客户详情<button type="button" class="icon-btn" data-action="edit-active-contact" title="编辑客户资料" aria-label="编辑客户资料">${icon('edit')}</button></div><div class="contact-identity">${avatar(customerName(contact),contact.id)}<h3>${esc(customerName(contact))}</h3><p>${esc(customerPhone(contact.phone))}</p><div class="contact-tag-line">${contact.tags?.length?contact.tags.map((tag,i)=>`<span class="tag ${['blue','green','purple'][i%3]}">${esc(tag)}</span>`).join(''):'<span class="tag">未添加标签</span>'}</div></div><div class="detail-section"><h4>会话信息</h4><div class="detail-row"><span>所属渠道</span><span>WhatsApp</span></div><div class="detail-row"><span>会话状态</span><span class="tag ${c.status==='resolved'?'green':'blue'}">${c.status==='resolved'?'已解决':'进行中'}</span></div><div class="detail-row"><span>负责成员</span><select id="assignee-select" aria-label="分配负责成员"><option value="">待分配</option>${state.team.map(user=>`<option value="${esc(user.id)}" ${String(user.id)===String(c.assigneeId)?'selected':''}>${esc(user.name)}</option>`).join('')}</select></div><div class="detail-row"><span>创建时间</span><span>${time(c.createdAt,true)}</span></div></div><form id="detail-form" data-contact-id="${esc(contact.id)}" class="detail-section"><h4>客户资料</h4><label>邮箱<input class="detail-input" name="email" type="email" placeholder="添加邮箱" value="${esc(contact.email)}" maxlength="200"></label><label>标签（用逗号分隔）<input class="detail-input" name="tags" placeholder="例如：重点客户, 待跟进" value="${esc((contact.tags||[]).join(', '))}" maxlength="500"></label><label>客户备注<textarea class="detail-input" name="notes" rows="3" placeholder="记下客户偏好和跟进信息…" maxlength="5000">${esc(contact.notes)}</textarea></label><button type="submit" class="btn contact-save">保存资料</button></form><div class="detail-section"><h4>服务小贴士</h4><p class="contact-note-hint">客户备注属于客户档案；内部备注属于当前会话，两者均仅团队可见。</p></div>`;
}
function metric(title,value,ico,color='',foot='工作空间实时数据'){return `<div class="card metric-card"><div class="metric-top">${title}<span class="metric-icon ${color}">${icon(ico)}</span></div><div class="metric-value">${plural(value)}</div><div class="metric-foot">${foot}</div></div>`;}
function renderContacts(){
  const stats=state.stats||{};
  $('#content').innerHTML=`${heading(`${btn('导出客户','export-contacts','secondary-action','download')}${btn('新增客户','new-contact','primary','plus')}`)}<div class="section-wrap"><div class="metrics-grid">${metric('客户总数',stats.totalContacts,'users','','真实客户，不含演示数据')}${metric('进行中会话',stats.openConversations,'chat','green','正在等待下一次好沟通')}${metric('未读消息',stats.unreadMessages,'mail','orange','及时回应，让客户少一点等待')}${metric('已解决会话',stats.resolvedConversations,'checkCircle','purple','每一次用心，都有一个好结果')}</div><div class="card"><div class="table-tools"><div class="search-field">${icon('search')}<input id="contact-search" type="search" placeholder="搜索姓名、电话号码或邮箱" value="${esc(state.contactQ)}" aria-label="搜索客户"></div><span class="muted">共 ${visibleContacts().length} 位客户</span></div><div id="contacts-table">${contactsTable()}</div><div class="table-footer"><span>客户资料与团队成员共享</span><span>${plural(visibleContacts().length)} 条记录</span></div></div></div>`;
}
function contactsTable(){const query=state.contactQ.trim(),match=state.contactSearch;if(query&&match.query===query&&!match.ids){if(match.loading)return loading();if(match.error)return `<div class="view-error">${esc(match.error)}<br>${btn('重试搜索','retry-contact-search','','refresh')}</div>`;}const contacts=visibleContacts();return contacts.length?`<div class="data-table-wrap"><table class="data-table"><thead><tr><th>客户</th><th>电话号码</th><th>邮箱</th><th>客户标签</th><th>创建时间</th><th>操作</th></tr></thead><tbody>${contacts.map(c=>`<tr><td><div class="table-person">${avatar(customerName(c),c.id)}<div><strong>${esc(customerName(c))}</strong><small>${c.isDemo?'演示客户':'WhatsApp 客户'}</small></div></div></td><td>${esc(customerPhone(c.phone)||'—')}</td><td>${esc(c.email||'—')}</td><td><div class="table-tags">${c.tags?.length?c.tags.map((t,i)=>`<span class="tag ${['blue','green','purple'][i%3]}">${esc(t)}</span>`).join(''):'—'}</div></td><td>${time(c.createdAt,true)}</td><td><button type="button" class="btn small" data-edit-contact="${esc(c.id)}">${icon('edit')}编辑</button></td></tr>`).join('')}</tbody></table></div>`:`<div class="table-empty">${icon('users')}<h3>${state.contactQ?'没有找到匹配的客户':'给每一位客户，一份专属档案'}</h3><p>${state.contactQ?'试试其他姓名、号码或邮箱。':'连接 WhatsApp 后，联系人会随消息自动建立。<br>你也可以先添加第一位客户。'}</p>${state.contactQ?'':btn('新增客户','new-contact','','plus')}</div>`;}
function renderChannels(){const c=state.channel;const ready=canSend();
  $('#content').innerHTML=`${heading(btn('查看连接指南','channel-modal','','help'))}<div class="section-wrap"><div class="channel-intro">${icon('plug')}<div><h2>一个工作台，连接客户的每一种可能</h2><p>首个渠道从 WhatsApp 开始。用现有号码扫码登录，接收消息、回复客户，与团队协同服务。</p></div></div><div class="channel-grid"><div class="card channel-card"><div class="channel-card-top"><span class="channel-logo">${icon('whatsapp')}</span><span class="status-label ${ready?'ready':['qr','connecting','authenticated'].includes(c.state)?'connecting':''}"><i class="dot ${ready?'green':(['qr','connecting','authenticated'].includes(c.state)?'amber':'')}"></i>${esc(statusText(c))}</span></div><h3>WhatsApp</h3><p>通过手机端「已关联设备」扫码连接。<br>在工作台收发消息、管理客户与跟进进度。</p>${ready?`<div class="channel-account">${icon('checkCircle')}${esc(c.name||'已连接账号')} ${esc(c.phone||'')}</div>`:''}${btn(ready?'管理连接':'扫码连接','channel-modal',ready?'':'primary',ready?'settings':'qr')}</div>${[['Facebook Messenger','messenger','blue'],['Instagram','instagram','purple'],['Telegram','telegram','blue'],['网站在线客服','globe','gray'],['电子邮件','mail','gray']].map(([name,ico,color])=>`<div class="card channel-card disabled"><div class="channel-card-top"><span class="channel-logo ${color}">${icon(ico)}</span><span class="tag">未接入</span></div><h3>${name}</h3><p>此基础版尚未包含该渠道连接器。<br>当前可使用 WhatsApp 完成真实客户沟通。</p><button type="button" class="btn" disabled>暂未开放</button></div>`).join('')}</div>${c.error?`<div class="notice warning">${icon('warning')}<span>${esc(c.error)}</span></div>`:''}<div class="notice">${icon('info')}<span>扫码方式通过 WhatsApp Web 的关联设备接入。连接期间请保持本地服务运行；首次连接后可点击「同步全部客户会话」读取网页端可用历史。此版本支持文本收发，媒体内容以类型提示显示。</span></div></div>`;
}
function renderAutomation(){const a=state.automation||{};$('#content').innerHTML=`${heading(`<span class="tag ${a.enabled?'green':''}">${a.enabled?'自动回复已启用':'自动回复已关闭'}</span>`)}<div class="section-wrap wide-settings"><form id="automation-form" class="card settings-card"><div class="card-head"><div><h2>关键词自动回复</h2><p>当收到的消息匹配任意关键词，自动发送你准备好的回复。</p></div><span class="metric-icon">${icon('workflow')}</span></div><div class="switch-row"><div><strong>启用自动回复</strong><p>规则在 WhatsApp 连接就绪后生效，默认保持关闭。</p></div><label class="switch"><input type="checkbox" name="enabled" ${a.enabled?'checked':''} ${!isAdmin()?'disabled':''} aria-label="启用自动回复"><i></i></label></div><div class="settings-form"><div class="form-grid"><label>触发关键词<input type="text" name="keywords" value="${esc((a.keywords||[]).join(', '))}" placeholder="例如：价格, price, 报价" maxlength="1000" ${!isAdmin()?'disabled':''}><span class="form-caption">使用逗号分隔。收到的文本包含任意关键词时触发，不区分大小写。</span></label><label>自动回复内容<textarea name="reply" rows="5" placeholder="你好，感谢咨询！请告诉我们你感兴趣的产品，我们会尽快为你提供报价。" maxlength="10000" ${!isAdmin()?'disabled':''}>${esc(a.reply||'')}</textarea><span class="form-caption">这段内容会作为真实消息发送给客户，请在启用前仔细检查。</span></label><label>同一客户的回复间隔（秒）<input name="cooldownSeconds" type="number" min="30" max="86400" value="${esc(a.cooldownSeconds||300)}" required ${!isAdmin()?'disabled':''}><span class="form-caption">避免在短时间内重复自动回复同一位客户。</span></label></div><div class="automation-flow"><div class="flow-node">${icon('mail')}收到消息</div>${icon('arrow')}<div class="flow-node">${icon('filter')}匹配关键词</div>${icon('arrow')}<div class="flow-node">${icon('send')}发送回复</div></div></div>${isAdmin()?'<div class="form-actions"><button type="submit" class="btn primary">保存自动回复规则</button></div>':'<div class="admin-only-note">仅管理员可以修改自动回复规则。</div>'}</form><div class="notice">${icon('shield')}<span>仅对新收到的真实文本消息生效，不处理演示会话、同步的历史消息或团队内部备注。请先用自己的测试联系人验证规则。</span></div></div>`;}
function renderQuickReplies(){$('#content').innerHTML=`${heading(isAdmin()?btn('新增话术','new-quick-reply','primary','plus'):'')}<div class="section-wrap"><div class="quick-grid">${state.quickReplies.length?state.quickReplies.map(q=>`<article class="card quick-card"><div class="quick-card-top">${icon('library')}${isAdmin()?`<button type="button" class="icon-btn" data-edit-quick="${esc(q.id)}" title="编辑话术" aria-label="编辑 ${esc(q.title)}">${icon('edit')}</button>`:''}</div><h3>${esc(q.title)}</h3><p>${esc(q.body)}</p><div class="quick-card-footer"><span>团队共享话术</span><button type="button" data-copy-quick="${esc(q.id)}">${icon('copy')}<span>复制内容</span></button></div></article>`).join(''):`<div class="card empty-card">${icon('library')}<h3>把好回复留下来</h3><p>创建团队共享话术，在会话窗口一键插入。<br>问候、报价、售后，每一次表达都更从容。</p>${isAdmin()?btn('创建第一条话术','new-quick-reply','primary','plus'):'请联系管理员创建团队共享话术。'}</div>`}</div><div class="notice">${icon('info')}<span>在聊天窗口点击「快捷话术」即可插入回复，插入后仍可编辑，确认无误再发送。</span></div></div>`;}
function lineChart(){const daily=state.stats?.daily||[];const width=650,height=216,left=35,right=16,top=15,bottom=31;const usableW=width-left-right,usableH=height-top-bottom;const maximum=Math.max(4,...daily.flatMap(d=>[Number(d.inbound)||0,Number(d.outbound)||0]));const ceiling=Math.ceil(maximum/4)*4;const point=(d,i,key)=>[left+(daily.length<=1?usableW/2:i*usableW/(daily.length-1)),top+usableH-(Number(d[key])||0)*usableH/ceiling];const lines=Array.from({length:5},(_,i)=>{const y=top+usableH*i/4;return `<line x1="${left}" x2="${width-right}" y1="${y}" y2="${y}" class="chart-gridline"/><text x="${left-10}" y="${y+3}" text-anchor="end" class="chart-axis">${ceiling*(4-i)/4}</text>`;}).join('');const labels=daily.map((d,i)=>{const [x]=point(d,i,'inbound');return `<text x="${x}" y="${height-7}" text-anchor="middle" class="chart-axis">${esc(String(d.date).slice(5).replace('-','/'))}</text>`;}).join('');const inLine=daily.map((d,i)=>point(d,i,'inbound').join(',')).join(' '),outLine=daily.map((d,i)=>point(d,i,'outbound').join(',')).join(' ');return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="最近七天的收发消息趋势">${lines}${labels}<polyline points="${inLine}" class="chart-series-in"/><polyline points="${outLine}" class="chart-series-out"/>${daily.map((d,i)=>{const [x,y]=point(d,i,'inbound');return `<circle cx="${x}" cy="${y}" r="3" fill="#7096ef"><title>${esc(d.date)} 收到 ${plural(d.inbound)} 条，发送 ${plural(d.outbound)} 条</title></circle>`;}).join('')}</svg>`;}
function renderReports(){const s=state.stats;if(!s){$('#content').innerHTML=heading()+loading();return;}const channels=s.channels||[];const total=channels.reduce((sum,c)=>sum+(Number(c.count)||0),0);const teams=s.team||[];const maxTeam=Math.max(1,...teams.map(t=>(Number(t.open)||0)+(Number(t.resolved)||0)));$('#content').innerHTML=`${heading(btn('刷新数据','refresh-reports','','refresh'))}<div class="section-wrap"><div class="metrics-grid">${metric('今日消息',s.messagesToday,'chat','','今日收到与发送消息的总数')}${metric('今日收到',s.inboundToday,'inbox','green','客户发来的新消息')}${metric('今日发送',s.outboundToday,'send','purple','团队发送的文本回复')}${metric('已解决会话',s.resolvedConversations,'checkCircle','orange','累计已解决的客户会话')}</div><div class="report-grid"><article class="card"><div class="card-head"><div><h2>消息趋势</h2><p>最近 7 天 · 北京时间</p></div><div class="chart-legend"><span><i class="legend-dot"></i>收到</span><span><i class="legend-dot pale"></i>发送</span></div></div><div class="chart-wrap">${lineChart()}</div><div class="report-meta">来源：工作空间已保存的消息记录${(state.allConversations||[]).some(c=>c.isDemo)?' · 演示数据不计入报表':''}</div></article><article class="card"><div class="card-head"><div><h2>会话渠道分布</h2><p>当前已建立的客户会话</p></div></div><div class="channel-split"><div class="donut"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="48" fill="none" stroke="#f0f4fa" stroke-width="13"/>${total?'<circle cx="60" cy="60" r="48" fill="none" stroke="#82a2ef" stroke-width="13" stroke-dasharray="302 302"/>':''}</svg><div class="donut-text"><strong>${plural(total)}</strong><small>客户会话</small></div></div><div class="donut-labels">${channels.length?channels.map(c=>`<span><i class="dot green"></i>${esc(c.name)}</span><strong>${plural(c.count)} 个会话</strong>`).join(''):'<span>暂无渠道会话</span><strong>等待第一位客户</strong>'}</div></div></article><article class="card team-chart"><div class="card-head"><div><h2>团队服务概览</h2><p>按当前负责成员统计会话状态</p></div><div class="chart-legend"><span><i class="legend-dot"></i>进行中</span><span><i class="legend-dot pale"></i>已解决</span></div></div>${teams.length?teams.map(t=>`<div class="team-bar-row"><span>${esc(t.name)}</span><svg viewBox="0 0 600 9" role="img" aria-label="${esc(t.name)}：${plural(t.open)} 个进行中，${plural(t.resolved)} 个已解决"><rect width="600" height="9" rx="4" fill="#f2f5fb"/><rect width="${(Number(t.open)||0)/maxTeam*600}" height="9" rx="4" fill="#82a2ef"/><rect x="${(Number(t.open)||0)/maxTeam*600}" width="${(Number(t.resolved)||0)/maxTeam*600}" height="9" rx="4" fill="#c8d7f9"/></svg><small>${plural(t.open)} / ${plural(t.resolved)}</small></div>`).join(''):'<div class="table-empty">还没有分配给团队成员的会话</div>'}</article></div></div>`;}
function renderTeam(){$('#content').innerHTML=`${heading(isAdmin()?btn('邀请团队成员','new-team-member','primary','plus'):'')}<div class="section-wrap"><div class="card"><div class="card-head"><div><h2>团队成员</h2><p>与你一起，为每位客户提供更好的服务。</p></div><span class="tag blue">${state.team.length} 位成员</span></div><div class="data-table-wrap"><table class="data-table"><thead><tr><th>成员</th><th>登录邮箱</th><th>角色</th><th>状态</th></tr></thead><tbody>${state.team.map(u=>`<tr><td><div class="table-person">${avatar(u.name,u.id)}<div><strong>${esc(u.name)}${String(u.id)===String(state.user.id)?' <span class="tag">你</span>':''}</strong><small>${u.role==='admin'?'管理与协作':'专注客户服务'}</small></div></div></td><td>${esc(u.email)}</td><td><span class="tag ${u.role==='admin'?'blue':'purple'}">${u.role==='admin'?'管理员':'客服成员'}</span></td><td><span class="status-label ready"><i class="dot green"></i>已加入</span></td></tr>`).join('')}</tbody></table></div><div class="table-footer"><span>管理员可以管理渠道、话术、规则与成员；客服成员可以接待客户、管理客户档案。</span></div></div><div class="notice">${icon('lock')}<span>此版本由管理员直接创建成员登录账号，不会发送邀请邮件。请通过你信任的方式交付临时密码。</span></div></div>`;}
function renderSettings(){$('#content').innerHTML=`${heading()}<div class="section-wrap wide-settings"><form id="settings-form" class="card settings-card"><div class="card-head"><div><h2>工作空间信息</h2><p>一个团队，一个共同的客户工作台。</p></div><span class="metric-icon">${icon('building')}</span></div><div class="settings-form"><div class="form-grid"><label>工作空间名称<input name="workspaceName" value="${esc(state.settings.workspaceName)}" maxlength="80" placeholder="请输入工作空间名称" required ${!isAdmin()?'disabled':''}></label><label>当前账号<input value="${esc(state.user.email)}" disabled></label></div></div>${isAdmin()?'<div class="form-actions"><button type="submit" class="btn primary">保存更改</button></div>':'<div class="admin-only-note">仅管理员可以修改工作空间设置。</div>'}</form><div id="google-translation-settings"></div><div class="card settings-card"><div class="card-head"><div><h2>数据与运行环境</h2><p>了解你的工作空间数据与连接方式。</p></div></div><div class="card-body"><div class="info-key"><span>消息渠道</span><strong>WhatsApp Web 扫码连接</strong></div><div class="info-key"><span>数据存储</span><strong>本地 SQLite 数据库</strong></div><div class="info-key"><span>当前角色</span><strong>${isAdmin()?'管理员':'客服成员'}</strong></div><div class="info-key"><span>真实消息连接</span><strong>${esc(statusText(state.channel))}</strong></div></div></div>${isAdmin()?`<div class="card settings-card"><div class="card-head"><div><h2>演示数据</h2><p>载入示例客户与会话，快速体验工作台。演示消息不会发送到真实联系人。</p></div></div><div class="card-body"><div class="heading-actions">${btn('加载演示数据','demo','','spark')}${(state.allConversations||[]).some(c=>c.isDemo)?btn('清除演示数据','purge-demo','danger','trash'):''}</div></div></div>`:''}</div>`;renderGoogleTranslationCard();}

function aiProviderPreset(provider){return provider==='deepseek'?{baseUrl:'https://api.deepseek.com',model:'deepseek-flash'}:provider==='openai'?{baseUrl:'https://api.openai.com/v1',model:''}:{baseUrl:'',model:''};}
function normalizedAiEndpoint(value){try{return new URL(String(value||'').trim()).href.replace(/\/+$/,'');}catch{return '';}}
function savedAiKeyMatches(provider,baseUrl){const saved=state.aiSettings;return !!saved?.hasApiKey&&saved.provider===provider&&!!normalizedAiEndpoint(baseUrl)&&normalizedAiEndpoint(saved.baseUrl)===normalizedAiEndpoint(baseUrl);}
function aiKeyHelp(provider){return provider==='deepseek'?'密钥不会回显。请使用 DeepSeek 的 API Key，可前往 <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">DeepSeek 密钥管理</a> 创建。':provider==='openai'?'密钥不会回显。请使用 OpenAI 的 API Key，可前往 <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">OpenAI 密钥管理</a> 创建。':'密钥不会回显。请填写该供应商的 API Key；本机无需密钥的兼容服务可留空。';}
function aiModelOptions(provider){return provider==='deepseek'?'<option value="deepseek-flash">DeepSeek Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option>':'';}
function updateAiProviderFields(form,reset=false){
  const provider=$('[name="provider"]',form)?.value||'deepseek',preset=aiProviderPreset(provider),baseUrl=$('[name="baseUrl"]',form),model=$('[name="model"]',form),key=$('[name="apiKey"]',form);
  if(reset&&form.dataset.provider!==provider){if(baseUrl)baseUrl.value=preset.baseUrl;if(model&&(provider==='deepseek'||/^deepseek-/.test(model.value)))model.value=preset.model;if(key)key.value='';form.dataset.provider=provider;}
  if(baseUrl)baseUrl.placeholder=preset.baseUrl||'https://your-service.example/v1';
  if(model)model.placeholder=provider==='deepseek'?'deepseek-flash':'填写服务商提供的模型名称';
  const options=$('#ai-model-options',form);if(options)options.innerHTML=aiModelOptions(provider);
  const modelHint=$('#ai-model-help',form);if(modelHint)modelHint.textContent=provider==='deepseek'?'可选 deepseek-flash 或 deepseek-v4-pro，也可填写账号支持的模型。':'填写该服务实际提供的模型名称。';
  const usable=savedAiKeyMatches(provider,baseUrl?.value),status=$('.ai-key-status',form),help=$('#ai-key-help',form),clear=$('[name="clearApiKey"]',form);
  if(status)status.innerHTML=usable?'<span class="tag green">已保存密钥</span>':`<span class="tag">${state.aiSettings?.hasApiKey?'需填写此服务的密钥':'尚未设置'}</span>`;
  if(key)key.placeholder=usable?'留空以保留已保存的密钥':provider==='deepseek'?'输入 DeepSeek API Key':'输入模型服务的 API Key';
  if(help)help.innerHTML=aiKeyHelp(provider)+(state.aiSettings?.hasApiKey&&!usable?' 更换服务类型或地址后需填写新密钥，原密钥不会用于新服务。':'');
  if(clear){clear.disabled=!usable;clear.closest('label').hidden=!usable;if(!usable)clear.checked=false;}
}
function emptyGoogleTranslationState(){return {loaded:false,configured:false,loading:false,saving:false,testing:false,error:'',testResult:null,testError:''};}
function invalidateTranslationProviderCaches(){
  for(const key of Object.keys(state.translationMessages))if(state.translationMessages[key].origin!=='original')delete state.translationMessages[key];
  for(const entry of Object.values(state.translationDrafts)){entry.sequence++;entry.loading=false;entry.source=null;entry.result=null;entry.error='';}
  state.autoTranslationStatus={};autoTranslationGeneration++;autoTranslationActive=0;autoTranslationQueue.length=0;autoTranslationQueued.clear();autoTranslationVisible.clear();autoTranslationObserver?.disconnect();autoTranslationObserver=null;autoTranslationRoot=null;
  const epoch=authEpoch;setTimeout(()=>{if(epoch===authEpoch&&state.user&&state.page==='inbox'&&active()){renderMessages();renderDraftTranslation();renderConversationLanguage();}},0);
}
function applyTranslationAvailability(value){const previous=!!state.translationAvailability?.googleConfigured;state.translationAvailability=value||null;const configured=!!value?.googleConfigured;if(previous!==configured)invalidateTranslationProviderCaches();if(value&&Object.hasOwn(value,'googleConfigured')&&!state.googleTranslation.saving)state.googleTranslation.configured=configured;renderLocalTranslationStatus();}
function updateGoogleTranslationAvailability(configured){const previous=state.translationAvailability||{};applyTranslationAvailability({...previous,googleConfigured:configured,available:configured||!!previous.localAvailable});}
function googleTranslationError(error,secret=''){const message=String(error?.message||'Google 翻译操作未完成，请重试。');return secret&&message.includes(secret)?'Google 翻译验证未通过，请检查密钥、API 与计费设置。':message;}
function localTranslationLanguages(){
  const availability=state.translationAvailability;if(!availability?.localAvailable)return [];
  const values=Array.isArray(availability.localLanguages)?availability.localLanguages:['zh-CN','en'];
  return [...new Set(values.filter(code=>typeof code==='string'&&code))];
}
function translationGuidanceMarkup(){
  if(state.translationAvailability?.googleConfigured)return '';
  const languages=localTranslationLanguages(),available=!!state.translationAvailability?.localAvailable;
  const status=available?`本机可翻译${esc(languages.map(translationLanguageName).join('、')||'已安装的语言')}。`:'本机翻译尚未就绪，请联系管理员检查语言包。';
  return `<p class="translation-service-hint">${status}其他语言可用 <a href="https://translate.google.com/" target="_blank" rel="noopener noreferrer">Google 翻译网页版</a> 手动处理。</p>`;
}
function localTranslationStatusMarkup(){
  const availability=state.translationAvailability,known=!!availability&&Object.hasOwn(availability,'localAvailable'),available=!!availability?.localAvailable,languages=localTranslationLanguages();
  const title=available?'本机翻译已就绪':known?'本机翻译尚未就绪':'正在确认本机翻译状态';
  return `<div class="local-translation-state ${available?'ready':''}" data-local-available="${available}"><span class="local-translation-icon">${icon(available?'checkCircle':'info')}</span><div><strong>${title}</strong><p id="local-translation-languages">${available?`支持${esc(languages.map(translationLanguageName).join('、')||'已安装的语言')}`:known?'请联系管理员检查本机语言包。':''}</p></div></div>${availability?.googleConfigured?'<p class="translation-active-provider" id="translation-active-provider">聊天翻译当前由 Google Cloud 处理。管理员可移除密钥，切回本机翻译。</p>':''}`;
}
function renderLocalTranslationStatus(){const host=$('#local-translation-status');if(host)host.innerHTML=localTranslationStatusMarkup();}
function renderGoogleTranslationCard(){
  const host=$('#google-translation-settings');if(!host)return;const g=state.googleTranslation,busy=g.loading||g.saving||g.testing,ready=g.loaded&&!busy;
  const open=$('#google-translation-optional',host)?.open||g.configured||g.saving||g.testing||g.error||g.testError||g.testResult;
  const optional=isAdmin()?`<details id="google-translation-optional" class="google-translation-optional" ${open?'open':''}><summary><span>可选：Google Cloud 官方接口</span><span class="tag ${g.configured?'green':''}">${g.configured?'已配置':'本机翻译无需此项'}</span>${icon('down')}</summary><form id="google-translation-form" class="card settings-card google-translation-card" data-google-loaded="${g.loaded}"><div class="card-head"><div><h2>Google Cloud Translation</h2><p>仅在需要系统自动调用 Google 翻译时使用；本机翻译和手动网页版均无需填写。</p></div><span id="google-translation-status" class="tag ${g.configured?'green':''}">${g.loading?'读取中':g.configured?'已配置 Google':'未配置 Google'}</span></div><div class="settings-form"><div class="google-translation-help"><strong>官方接口配置（需要密钥与计费）</strong><p>在 <a href="https://console.cloud.google.com/apis/library/translate.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud Console</a> 选择或创建项目，启用 <b>Cloud Translation API</b> 并设置计费，然后创建 API 密钥。请在 Google 控制台限制该密钥仅可访问 Cloud Translation API。</p></div><div class="form-grid"><label>Google Cloud Translation API 密钥<input name="apiKey" type="password" autocomplete="off" spellcheck="false" maxlength="500" placeholder="${g.configured?'输入新密钥以替换；已存密钥不会回显':'仅需自动调用 Google 官方接口时填写'}" required ${ready?'':'disabled'}><span class="form-caption">密钥不会回显或保存在浏览器中。保存时先验证，验证成功后启用并清空输入框。</span></label></div><div class="notice google-translation-privacy">${icon('shield')}<span>启用此项后，需要翻译的客户消息和回复文本会发送至 Google Cloud Translation。测试只使用固定测试句，不会向 WhatsApp 发送消息。</span></div>${g.error?`<p class="google-translation-error" role="alert">${esc(g.error)}</p>`:''}${!g.loaded&&!g.loading?'<button type="button" class="btn small" data-action="load-google-translation">重新读取可选配置</button>':''}<div id="google-translation-test-result" aria-live="polite">${g.testResult?`<div class="google-translation-test"><span class="tag green">Google 翻译验证成功</span><p dir="auto">${esc(g.testResult.translation)}</p></div>`:g.testError?`<p class="google-translation-error" role="alert">${esc(g.testError)}</p>`:''}</div></div><div class="form-actions"><span class="google-translation-footnote">${g.saving?'正在验证并保存…':g.testing?'正在验证 Google 翻译…':g.configured?'已保存密钥不回显；聊天翻译将优先使用 Google。':'不配置此项也可使用已就绪的本机翻译。'}</span>${g.configured?`<button type="button" class="btn danger" data-action="remove-google-translation" ${ready?'':'disabled'}>移除密钥</button><button type="button" class="btn" data-action="test-google-translation" ${ready?'':'disabled'}>测试翻译</button>`:''}<button type="submit" class="btn primary" ${ready?'':'disabled'}>${g.saving?'验证中…':'验证并保存'}</button></div></form></details>`:'';
  host.innerHTML=`<section class="card settings-card translation-service-card" id="translation-service-card"><div class="card-head"><div><h2>${icon('globe')}翻译服务</h2><p>本机翻译，无需 API 密钥。</p></div></div><div class="settings-form translation-no-key-body"><div id="local-translation-status" aria-live="polite">${localTranslationStatusMarkup()}</div><p class="translation-local-usage">打开会话自动显示中文，发送时自动翻成客户的语言。遇到本机暂时无法翻译的文字，草稿会保留。</p><div class="translation-web-option"><div><strong>Google 翻译网页版</strong><p>打开网页后，手动输入或粘贴文本。</p></div><a id="google-translate-web-link" class="btn" href="https://translate.google.com/" target="_blank" rel="noopener noreferrer">打开 Google 翻译网页${icon('arrow')}</a></div></div>${optional}</section>`;
}
async function loadGoogleTranslationSettings(){if(!isAdmin()||state.googleTranslation.loading||state.googleTranslation.saving)return;const g=state.googleTranslation,epoch=authEpoch;g.loading=true;g.error='';renderGoogleTranslationCard();try{const result=await api('/api/translation/google');if(epoch!==authEpoch||state.googleTranslation!==g)return;g.configured=!!result.configured;g.loaded=true;updateGoogleTranslationAvailability(g.configured);}catch(error){if(epoch===authEpoch&&state.googleTranslation===g)g.error=googleTranslationError(error);}finally{if(epoch===authEpoch&&state.googleTranslation===g){g.loading=false;renderGoogleTranslationCard();}}}
async function saveGoogleTranslation(form){
  if(!isAdmin())return;const g=state.googleTranslation;if(g.loading||g.saving||g.testing)return;const field=$('[name="apiKey"]',form),secret=String(field?.value||'').trim();if(!secret){g.error='请填写 Google Cloud Translation API 密钥。';renderGoogleTranslationCard();return;}
  const epoch=authEpoch;g.saving=true;g.error='';g.testError='';g.testResult=null;for(const control of form.querySelectorAll('input,button'))control.disabled=true;
  try{const result=await api('/api/translation/google',{method:'PUT',body:{apiKey:secret}});if(epoch!==authEpoch||state.googleTranslation!==g)return;if(!result.configured)throw new Error('Google 翻译尚未通过验证，请检查 API 与计费配置。');if(field)field.value='';g.configured=true;g.loaded=true;updateGoogleTranslationAvailability(true);toast('Google 翻译已验证并启用。');void refresh({silent:true});}
  catch(error){if(epoch===authEpoch&&state.googleTranslation===g)g.error=googleTranslationError(error,secret);}
  finally{if(epoch===authEpoch&&state.googleTranslation===g){g.saving=false;renderGoogleTranslationCard();}}
}
async function testGoogleTranslation(){if(!isAdmin())return;const g=state.googleTranslation;if(!g.configured||g.loading||g.saving||g.testing)return;const epoch=authEpoch;g.testing=true;g.testError='';g.testResult=null;renderGoogleTranslationCard();try{const result=await api('/api/translation/google/test',{method:'POST',body:{}});if(epoch!==authEpoch||state.googleTranslation!==g)return;if(typeof result.translation!=='string'||!result.translation.trim())throw new Error('Google 翻译未返回测试译文，请重试。');g.testResult={translation:result.translation};}catch(error){if(epoch===authEpoch&&state.googleTranslation===g)g.testError=googleTranslationError(error);}finally{if(epoch===authEpoch&&state.googleTranslation===g){g.testing=false;renderGoogleTranslationCard();}}}
function removeGoogleTranslation(){if(!isAdmin()||state.googleTranslation.saving||state.googleTranslation.testing)return;confirmModal('移除 Google 翻译密钥？','移除后停止使用 Google Cloud 官方接口，改用已就绪的本机免密钥翻译。已发送消息和草稿不会修改。',async()=>{const g=state.googleTranslation,epoch=authEpoch;if(g.saving)return;g.saving=true;g.error='';renderGoogleTranslationCard();try{const result=await api('/api/translation/google',{method:'PUT',body:{clearApiKey:true}});if(epoch!==authEpoch||state.googleTranslation!==g)return;g.configured=!!result.configured;g.loaded=true;g.testResult=null;g.testError='';updateGoogleTranslationAvailability(g.configured);toast(g.configured?'Google 翻译配置已更新。':'Google 翻译密钥已移除。');void refresh({silent:true});}catch(error){if(epoch===authEpoch&&state.googleTranslation===g)g.error=googleTranslationError(error);}finally{if(epoch===authEpoch&&state.googleTranslation===g){g.saving=false;renderGoogleTranslationCard();}}},'移除密钥');}

function renderAi(){
  const summary=state.ai||{};
  const badge=`<span class="tag ${summary.enabled&&summary.configured?'green':''}">${!summary.configured?'模型待配置':summary.enabled?'自动回复已启用':'自动回复已关闭'}</span>`;
  if(!isAdmin()){$('#content').innerHTML=heading(badge)+`<div class="section-wrap"><div class="card ai-access-card"><span class="ai-large-icon">${icon('spark')}</span><h2>让 AI 与团队一起接待客户</h2><p>管理员可配置模型服务、业务知识与自动回复规则。<br>你可以在会话中生成回复建议、人工接管，或恢复已启用的 AI 接待。</p><div class="notice">${icon('info')}<span>AI 答不了的问题会转人工；你发送真实回复时，该会话也会自动转为人工接管。</span></div>${btn('返回在线聊天','ai-back-inbox','primary','chat')}</div></div>`;return;}
  if(!state.aiSettings){$('#content').innerHTML=heading(badge)+`<div class="section-wrap">${state.aiSettingsError?`<div class="card view-error">${esc(state.aiSettingsError)}<br>${btn('重新加载配置','load-ai-settings','','refresh')}</div>`:loading()}</div>`;return;}
  const a=state.aiSettings,provider=a.provider||'deepseek',preset=aiProviderPreset(provider);
  $('#content').innerHTML=`${heading(badge)}<div class="section-wrap"><div class="ai-intro"><span class="ai-large-icon">${icon('spark')}</span><div><h2>常见问题交给 AI，重要时刻由你接手</h2><p>基于你的业务知识自动回复。不确定、服务异常或客户要求人工时，停止自动接待并转给团队。</p></div></div><div class="ai-layout"><form id="ai-settings-form" class="card ai-settings-card" data-provider="${esc(provider)}"><div class="card-head"><div><h2>AI 自动接待</h2><p>先连接模型服务、填写业务知识，再开启自动回复。</p></div></div><div class="switch-row"><div><strong>启用 AI 自动回复</strong><p>仅处理启用后收到的新客户消息；人工接管的会话保持由团队回复。</p></div><label class="switch"><input type="checkbox" name="enabled" ${a.enabled?'checked':''} aria-label="启用 AI 自动回复"><i></i></label></div><div class="ai-config-body"><div class="notice ai-data-notice">${icon('shield')}<span>启用后，新消息、最近会话上下文和业务知识将发送至你配置的 AI 服务。请先在右侧测试，确认回答符合你的业务要求。</span></div><div class="ai-form-section"><h3>01 &nbsp; 连接模型服务</h3><div class="form-grid"><div class="form-row"><label>服务类型<select name="provider"><option value="deepseek" ${provider==='deepseek'?'selected':''}>DeepSeek（深度求索）</option><option value="openai" ${provider==='openai'?'selected':''}>OpenAI</option><option value="compatible" ${provider==='compatible'?'selected':''}>OpenAI 兼容服务 / 本地模型</option></select></label><label>模型名称<input name="model" value="${esc(a.model||preset.model)}" placeholder="${provider==='deepseek'?'deepseek-flash':'填写服务商提供的模型名称'}" list="ai-model-options" maxlength="120"><datalist id="ai-model-options">${aiModelOptions(provider)}</datalist><span id="ai-model-help" class="form-caption">${provider==='deepseek'?'可选 deepseek-flash 或 deepseek-v4-pro，也可填写账号支持的模型。':'填写该服务实际提供的模型名称。'}</span></label></div><label>API 地址<input name="baseUrl" type="url" value="${esc(a.baseUrl||preset.baseUrl)}" placeholder="${esc(preset.baseUrl||'https://your-service.example/v1')}" maxlength="500" required><span class="form-caption">云服务使用 HTTPS；本机兼容服务可使用 localhost 或 127.0.0.1 的 HTTP 地址。</span></label><label>API 密钥 <span class="ai-key-status">${a.hasApiKey?'<span class="tag green">已保存密钥</span>':'<span class="tag">尚未设置</span>'}</span><input name="apiKey" type="password" autocomplete="off" placeholder="${a.hasApiKey?'留空以保留已保存的密钥':provider==='deepseek'?'输入 DeepSeek API Key':'输入模型服务的 API Key'}" maxlength="500"><span id="ai-key-help" class="form-caption">${aiKeyHelp(provider)}</span></label>${a.hasApiKey?'<label class="ai-check-row"><input name="clearApiKey" type="checkbox">保存时清除现有 API 密钥</label>':''}</div></div><div class="ai-form-section"><h3>02 &nbsp; 让 AI 了解你的业务</h3><div class="form-grid"><label>业务 / 品牌名称<input name="businessName" value="${esc(a.businessName||'')}" placeholder="例如：海桥全球客户中心" maxlength="80"></label><label>客服要求<textarea name="instructions" rows="4" maxlength="4000" placeholder="例如：用客户的语言简洁回答；不承诺未经确认的折扣或发货时间。">${esc(a.instructions||'')}</textarea><span class="form-caption">最多 4000 字。说明语气、服务范围和需要交给人工处理的情况。</span></label><label>业务知识<textarea name="knowledge" class="ai-knowledge" rows="9" maxlength="20000" placeholder="填写产品信息、价格规则、物流时效、售后政策、常见问题等可信资料。AI 无法依据这些资料回答时会转人工。">${esc(a.knowledge||'')}</textarea><span class="form-caption">最多 20000 字纯文本。启用自动回复前必须填写；请持续更新业务信息。</span></label></div></div><div class="ai-form-section"><h3>03 &nbsp; 接待节奏</h3><div class="form-grid form-row"><label>同一客户回复间隔（秒）<input name="cooldownSeconds" type="number" min="10" max="86400" value="${esc(a.cooldownSeconds??30)}" required></label><label>每个会话最多自动回复<input name="maxRepliesPerConversation" type="number" min="1" max="1000" value="${esc(a.maxRepliesPerConversation??20)}" required></label></div><p class="form-caption">AI 无法回答、服务异常或客户要求人工时会交给团队。你手动发送回复，也会暂停该会话的 AI 接待。</p></div></div><div class="form-actions"><span class="ai-save-hint">先保存配置，再测试回答。</span><button type="submit" class="btn primary">保存 AI 配置</button></div></form><aside class="card ai-test-card"><div class="card-head"><div><h2>${icon('chat')}接待效果测试</h2><p>使用已保存的配置，模拟客户提问。</p></div></div><div class="ai-test-body"><div class="ai-test-label">只测试回答，不会发送 WhatsApp 消息</div><form id="ai-test-form" class="form-grid"><label>客户问题<textarea name="message" rows="4" maxlength="5000" placeholder="例如：你们的退换货政策是什么？" required>${esc(state.aiTest.message)}</textarea></label><button type="submit" class="btn primary full" ${state.aiTest.loading||!a.configured?'disabled':''}>${icon(state.aiTest.loading?'spinner':'spark',state.aiTest.loading?'spin':'')}${state.aiTest.loading?'正在生成回答':'测试 AI 回答'}</button></form><div id="ai-test-result">${aiTestMarkup()}</div><div class="ai-test-tip">${icon('info')}<p>测试出现「转人工」说明 AI 不确定答案或需要团队处理。补充准确的业务知识后，可以再次测试。</p></div></div></aside></div></div>`;
}
function aiTestMarkup(){const t=state.aiTest;if(t.loading)return `<div class="ai-test-result loading-state">${icon('spinner','spin')}正在使用已保存配置测试…</div>`;if(t.error)return `<div class="ai-test-result ai-test-error">${icon('warning')}<p>${esc(t.error)}</p></div>`;if(!t.decision)return `<div class="ai-test-empty">${icon('spark')}<strong>先试一问，再开始接待</strong><p>保存模型与知识后，模拟一位客户的问题。<br>这里会显示 AI 的回答或转人工原因。</p></div>`;const d=t.decision;return `<div class="ai-test-result"><div class="ai-test-question">${icon('user')}<span>${esc(t.lastMessage||'')}</span></div><div class="ai-result-heading"><span class="tag ${d.action==='reply'?'green':'amber'}">${d.action==='reply'?'建议回复':'转人工处理'}</span></div>${d.reply?`<div class="ai-result-text">${esc(d.reply)}</div>`:''}${d.reason?`<p class="ai-result-reason">${esc(d.reason)}</p>`:''}</div>`;}
function localAiEndpoint(value){try{const host=new URL(value).hostname.toLowerCase();return host==='localhost'||host==='[::1]'||host==='::1'||/^127(?:\.\d{1,3}){3}$/.test(host);}catch{return false;}}
async function loadAiSettings(){if(!isAdmin()||state.aiSettingsLoading)return;state.aiSettingsLoading=true;state.aiSettingsError='';const epoch=authEpoch;try{const config=await api('/api/ai/settings');if(epoch!==authEpoch)return;state.aiSettings=config;state.ai={enabled:!!config.enabled,configured:!!config.configured};}catch(error){if(epoch===authEpoch)state.aiSettingsError=error.message;}finally{if(epoch===authEpoch){state.aiSettingsLoading=false;if(state.page==='ai')renderAi();}}}
function conversationAi(c=active()){return c?.ai||state.aiConversation[c?.id]||null;}
function renderAiConversationStatus(){const root=$('#ai-status-host'),c=active();if(!root||!c)return;const a=conversationAi(c),enabled=!!state.ai.enabled,configured=!!state.ai.configured,human=a?.mode==='human';let label=!configured?'AI 服务待配置':!enabled?'AI 自动回复已关闭':human?'人工接管中':a?.processing?'AI 正在生成回复…':'AI 自动回复已开启';if(c.isDemo)label='演示会话 · 不自动回复';let detail=human?(a.reason||'此会话由团队继续接待。'):a?.lastError||'';if(!detail&&a?.replyCount)detail=`已自动回复 ${plural(a.replyCount)} 条`;const busy=state.aiModeBusy.has(c.id);root.innerHTML=`<div class="ai-conversation-status ${human?'human':enabled&&configured&&!c.isDemo?'active':''}"><div class="ai-status-label">${icon(a?.processing&&!human?'spinner':'spark',a?.processing&&!human?'spin':'')}<div><strong>${label}</strong>${detail?`<span>${esc(detail)}</span>`:''}</div></div><div class="ai-status-actions">${a?human?`<button type="button" class="btn small" data-action="ai-resume" ${!enabled||!configured||busy?'disabled':''} title="${!enabled?'管理员启用全局 AI 自动回复后可恢复':'恢复此会话的 AI 自动接待'}">恢复 AI</button>`:`<button type="button" class="btn small" data-action="ai-takeover" ${busy?'disabled':''}>人工接管</button>`:isAdmin()?'<button type="button" class="btn small" data-page="ai">配置 AI</button>':''}</div></div>`;}
function renderAiSuggestion(){const root=$('#ai-suggestion-slot'),c=active();if(!root||!c)return;const s=state.aiSuggestions[c.id];if(!s){root.innerHTML='';return;}const d=s.decision;root.innerHTML=`<section class="ai-suggestion"><div class="ai-suggestion-head"><strong>${icon('spark')}${s.loading?'AI 正在生成建议…':d?.action==='handoff'?'建议转人工':'AI 回复建议'}</strong><button type="button" class="icon-btn" data-action="ai-close-suggestion" aria-label="关闭 AI 建议">${icon('close')}</button></div>${s.loading?'<p class="ai-suggestion-hint">可以继续编辑草稿，建议生成后由你决定是否插入。</p>':s.error?`<p class="ai-suggestion-error">${esc(s.error)}</p>`:`${d?.reply?`<div class="ai-suggestion-text">${esc(d.reply)}</div>`:''}${d?.reason?`<p class="ai-suggestion-hint">${esc(d.reason)}</p>`:''}<div class="ai-suggestion-foot"><span>插入后请确认内容，再发送给客户。</span>${d?.action==='reply'&&d.reply?'<button type="button" class="btn small soft" data-action="ai-insert-suggestion">插入草稿</button>':d?.action==='handoff'?'<button type="button" class="btn small" data-action="ai-takeover">人工接管</button>':''}</div>`}</section>`;}
async function requestAiSuggestion(){const c=active();if(!c||!state.ai.configured||state.noteMode||state.aiSuggestions[c.id]?.loading)return;const id=c.id,epoch=authEpoch,version=(state.aiSuggestionVersions[id]||0)+1;state.aiSuggestionVersions[id]=version;state.aiSuggestions[id]={loading:true};renderAiSuggestion();renderComposerAvailability();try{const decision=await api(`/api/conversations/${encodeURIComponent(id)}/ai-suggest`,{method:'POST',body:{}});if(epoch!==authEpoch||state.aiSuggestionVersions[id]!==version)return;state.aiSuggestions[id]={loading:false,decision};}catch(error){if(epoch!==authEpoch||state.aiSuggestionVersions[id]!==version)return;state.aiSuggestions[id]={loading:false,error:error.message};}finally{if(epoch===authEpoch&&String(state.activeId)===String(id)){renderAiSuggestion();renderComposerAvailability();}}}
async function changeAiMode(mode,button){const c=active();if(!c||state.aiModeBusy.has(c.id))return;const id=c.id,epoch=authEpoch;state.aiModeBusy.add(id);await busy(button,async()=>{try{const value=await api(`/api/conversations/${encodeURIComponent(id)}/ai`,{method:'PUT',body:{mode}});if(epoch!==authEpoch)return;state.aiConversation[id]=value;for(const item of state.allConversations||[])if(String(item.id)===String(id))item.ai=value;for(const item of state.conversations)if(String(item.id)===String(id))item.ai=value;toast(mode==='human'?'已人工接管，AI 将停止自动回复':'已恢复此会话的 AI 自动接待');if(String(state.activeId)===String(id))renderAiConversationStatus();}finally{if(epoch===authEpoch){state.aiModeBusy.delete(id);if(String(state.activeId)===String(id))renderAiConversationStatus();}}});}

// Background refreshes update messages and lists without replacing active forms.
let refreshTimer, searchTimer, channelTimer, modalReturnFocus;
const searchVersions={contacts:0,conversations:0};
const searchInfo=kind=>kind==='contacts'?{queryKey:'contactQ',matchKey:'contactSearch',endpoint:'/api/contacts'}:{queryKey:'q',matchKey:'conversationSearch',endpoint:'/api/conversations'};
function clearSearch(kind){const {queryKey,matchKey}=searchInfo(kind);searchVersions[kind]++;state[queryKey]='';state[matchKey]={query:'',ids:null,loading:false};}
function matchesSearch(kind,id){const {queryKey,matchKey}=searchInfo(kind),query=state[queryKey].trim(),match=state[matchKey];return !query||(match.query===query&&!!match.ids?.has(String(id)));}
function renderSearchResults(kind){
  if(kind==='conversations'){state.conversations=filterConversations(state.allConversations||[]);if(state.page==='inbox')renderConversationList();return;}
  if(state.page!=='contacts')return;
  const table=$('#contacts-table');if(table)table.innerHTML=contactsTable();
  const count=$('.table-tools .muted');if(count)count.textContent=state.contactSearch.loading&&!state.contactSearch.ids?'正在搜索…':`共 ${visibleContacts().length} 位客户`;
  const footer=$('.table-footer>span:last-child');if(footer)footer.textContent=`${visibleContacts().length} 条记录`;
}
async function searchOnServer(kind,query=state[searchInfo(kind).queryKey].trim(),{silent=false,render=true}={}){
  const {queryKey,matchKey,endpoint}=searchInfo(kind),epoch=authEpoch;
  query=query.trim();if(!state.user||!query||state[queryKey].trim()!==query)return;
  const version=++searchVersions[kind],previous=state[matchKey];
  state[matchKey]={query,ids:previous.query===query?previous.ids:null,loading:true};
  const current=()=>epoch===authEpoch&&!!state.user&&version===searchVersions[kind]&&state[queryKey].trim()===query;
  try{
    const rows=await api(`${endpoint}?q=${encodeURIComponent(query)}`);
    if(!current())return;
    state[matchKey]={query,ids:new Set(rows.map(row=>String(row.id))),loading:false};
  }catch(error){if(!current())return;state[matchKey]={query,ids:null,loading:false,error:error.message};if(!silent)toast(error.message,true);}
  if(render&&current())renderSearchResults(kind);
}
function queueSearch(kind,value){
  const {queryKey,matchKey}=searchInfo(kind);state[queryKey]=value;searchVersions[kind]++;
  const query=value.trim();state[matchKey]={query,ids:null,loading:!!query};
  clearTimeout(searchTimer);renderSearchResults(kind);
  if(query)searchTimer=setTimeout(()=>{searchTimer=null;void searchOnServer(kind,query);},180);
}
function setDraftValue(id,value,forceRevision=false){if(!id)return;value=String(value??'');if(forceRevision||state.drafts[id]!==value)state.draftVersions[id]=(state.draftVersions[id]||0)+1;state.drafts[id]=value;}
function composerFor(id){const input=$('#composer-input');return input&&String(input.dataset.conversationId)===String(id)?input:null;}
function clearSubmittedDraft(snapshot){
  if(snapshot.epoch!==authEpoch)return;
  const input=String(state.activeId)===String(snapshot.id)?composerFor(snapshot.id):null;
  if(input)setDraftValue(snapshot.id,input.value);
  if((state.draftVersions[snapshot.id]||0)===snapshot.revision&&state.drafts[snapshot.id]===snapshot.text){setDraftValue(snapshot.id,'');if(input)input.value='';}
}
function reconcileDraftMessages(messages,conversationId){
  for(const message of messages||[]){
    const snapshot=state.pendingDrafts[message.clientRequestId];
    if(snapshot&&['sent','delivered','read','demo','saved'].includes(message.status)){if(snapshot.translatedReply){state.translationSendConfirmations[message.clientRequestId]=message;const keys=Object.keys(state.translationSendConfirmations);if(keys.length>200)delete state.translationSendConfirmations[keys[0]];if(state.translatedReplyPending[snapshot.id]?.clientId===message.clientRequestId){delete state.translatedReplyPending[snapshot.id];conversationLanguageEntry(snapshot.id).sendError='';}}clearSubmittedDraft(snapshot);delete state.pendingDrafts[message.clientRequestId];}
  }
  reconcileUploadMessages(messages,conversationId);
}
function saveDraft(){const input=state.activeId?composerFor(state.activeId):null;if(input)setDraftValue(state.activeId,input.value);}
function insertDraftText(text){const id=state.activeId,input=composerFor(id);if(!input)return false;const start=input.selectionStart??input.value.length,end=input.selectionEnd??input.value.length;if(input.value.length-(end-start)+text.length>10000){toast('插入后超过 10000 字，请先缩短草稿。',true);return false;}input.setRangeText(text,start,end,'end');setDraftValue(id,input.value,true);updateDraftTranslationControls();input.focus();return true;}
function applyBootstrap(data){state.user=data.user;state.settings=data.settings||{};state.team=data.team||[];state.quickReplies=data.quickReplies||[];state.automation=data.automation||{};state.channel=data.channel||{state:'disconnected'};state.ai=data.ai||{enabled:false,configured:false};applyTranslationAvailability(data.translation||null);}
function filterConversations(items){return items.filter(c=>(state.filter!=='unread'||c.unread>0)&&(state.filter!=='mine'||String(c.assigneeId)===String(state.user.id))&&(state.filter!=='unassigned'||!c.assigneeId)&&(state.filter!=='resolved'||c.status==='resolved')&&matchesSearch('conversations',c.id));}
async function loadWorkspace(){
  const [bootstrap,conversations,contacts,stats]=await Promise.all([api('/api/bootstrap'),api('/api/conversations'),api('/api/contacts'),api('/api/stats')]);
  applyBootstrap(bootstrap);clearSearch('conversations');clearSearch('contacts');state.filter='all';state.allConversations=conversations;state.conversations=filterConversations(conversations);state.contacts=contacts;state.stats=stats;state.activeId=null;state.messages=[];state.drafts={};state.draftVersions={};state.pendingDrafts={};renderShell();startEvents();
}
async function refresh({redraw=false,silent=false}={}){
  if(!state.user)return;
  const epoch=authEpoch;
  if(state.refreshBusy){
    if(redraw||!silent){await state.refreshWait;if(epoch===authEpoch)return refresh({redraw,silent});}
    else state.refreshQueued=true;
    return;
  }
  state.refreshBusy=true;state.refreshWait=new Promise(resolve=>{state.finishRefresh=resolve;});const selected=state.activeId;
  try{
    const query=state.q.trim(),contactQuery=state.contactQ.trim();
    const [bootstrap,conversations,contacts,stats,messages]=await Promise.all([api('/api/bootstrap'),api('/api/conversations'),api('/api/contacts'),api('/api/stats'),selected?api(`/api/conversations/${encodeURIComponent(selected)}/messages`).catch(()=>null):Promise.resolve(null),query?searchOnServer('conversations',query,{silent:true,render:false}):Promise.resolve(),contactQuery?searchOnServer('contacts',contactQuery,{silent:true,render:false}):Promise.resolve()]);
    if(!state.user||epoch!==authEpoch)return;
    applyBootstrap(bootstrap);state.allConversations=conversations;state.conversations=filterConversations(conversations);state.contacts=contacts;state.stats=stats;
    if(messages)reconcileDraftMessages(messages,selected);
    if(selected===state.activeId&&messages)state.messages=messages;
    const selectedExists=conversations.some(c=>String(c.id)===String(state.activeId));
    if(state.activeId&&!selectedExists){saveDraft();state.activeId=null;state.messages=[];redraw=true;}
    updateChannelUI();renderDemoBanner();renderSide();
    if(redraw){saveDraft();renderView();}
    else if(state.page==='inbox'){
      renderConversationList();renderChatHead();renderMessages();renderComposerAvailability();
      const detail=$('#detail-form');if(!detail?.contains(document.activeElement)&&!detail?.dataset.dirty)renderContactPanel();
      if(!active()&&$('#composer-form'))renderChat();
    }else if(state.page==='contacts')renderSearchResults('contacts');
    else if(!['automation','settings','ai'].includes(state.page)&&!$('#content')?.contains(document.activeElement))renderView();
    const current=active();if(current?.unread>0&&state.page==='inbox'&&document.visibilityState==='visible'){await api(`/api/conversations/${encodeURIComponent(current.id)}`,{method:'PATCH',body:{read:true}});current.unread=0;renderConversationList();}
  }catch(error){if(!silent&&epoch===authEpoch)toast(error.message,true);}finally{
    state.refreshBusy=false;
    state.finishRefresh?.();
    if(state.refreshQueued){state.refreshQueued=false;if(state.user)scheduleRefresh();}
  }
}
function scheduleRefresh(){if(refreshTimer)return;refreshTimer=setTimeout(()=>{refreshTimer=null;refresh({silent:true});},state.channel.syncing?1000:300);}
function startEvents(){
  state.eventSource?.close();if(typeof EventSource==='function'){
    const source=new EventSource('/api/events');state.eventSource=source;
    source.onmessage=event=>{try{const payload=JSON.parse(event.data);if(payload.type==='channel'&&payload.data)receiveChannelStatus(payload.data);else scheduleRefresh();}catch{/* Ignore incomplete event frames; next poll recovers. */}};
  }
}
function updateChannelUI(){
  const pill=$('[data-channel-pill]');if(pill)pill.outerHTML=channelStatus();
  const sideDot=$('.side-channel .dot');if(sideDot)sideDot.className=`dot ${canSend()?'green':''}`;
  if(state.page==='inbox'){
    const syncSlot=$('#inbox-sync-status');if(syncSlot){const markup=syncStatusMarkup();if(syncSlot.innerHTML!==markup)syncSlot.innerHTML=markup;}
    const headingSync=$('.page-heading .inbox-sync-button');if(headingSync&&!headingSync.dataset.busy){const markup=syncButton();if(headingSync.outerHTML!==markup)headingSync.outerHTML=markup;}
    renderChatHead();renderComposerAvailability();if(!active())renderChat();
  }
  if(state.modal==='channel')renderChannelBody();
  if(state.page==='channels'&&!$('#content')?.contains(document.activeElement))renderChannels();
}
async function navigate(page){if(!pageInfo[page])return;saveDraft();state.page=page;state.quickOpen=false;document.title=`${pageInfo[page][0]} · 海桥客服`;if(page==='inbox'){clearSearch('contacts');state.contacts=await api('/api/contacts').catch(()=>state.contacts);}renderShell();if(page==='ai'&&isAdmin()&&!state.aiSettings)await loadAiSettings();if(page==='settings'&&isAdmin()&&!state.googleTranslation.loaded)await loadGoogleTranslationSettings();await refresh({silent:true});}
async function selectConversation(id){
  if(String(state.activeId)===String(id)){
    if(messageViewport?.root.isConnected){setMessageFollowing(messageViewport,true);showLatestMessage(messageViewport);}
    return;
  }
  saveDraft();state.activeId=id;state.messages=[];state.noteMode=false;state.quickOpen=false;state.loading=true;$('#inbox-grid')?.classList.add('has-selection');renderConversationList();renderChat();renderContactPanel();
  try{
    const messages=await api(`/api/conversations/${encodeURIComponent(id)}/messages`);reconcileDraftMessages(messages,id);if(String(state.activeId)!==String(id))return;state.messages=messages;state.loading=false;watchConversationLanguage(id,{force:true});renderMessages(true);
    const updated=await api(`/api/conversations/${encodeURIComponent(id)}`,{method:'PATCH',body:{read:true}});replaceConversation(updated);renderConversationList();renderSide();
  }catch(error){if(String(state.activeId)===String(id)){state.loading=false;const root=$('#message-scroll');if(root)root.innerHTML=`<div class="view-error">${icon('warning')}${esc(error.message)}<br>${btn('重新加载','reload-messages','','refresh')}</div>`;toast(error.message,true);}}
}
function replaceConversation(updated){if(!updated)return;state.allConversations=(state.allConversations||[]).map(c=>String(c.id)===String(updated.id)?updated:c);state.conversations=filterConversations(state.allConversations);}
function splitTags(value){return [...new Set(String(value||'').split(/[,，\n]/).map(s=>s.trim()).filter(Boolean))];}
function openModal(title,description,body,footer='',wide=false){
  state.uploadConfirmationId=null;
  modalReturnFocus=document.activeElement;
  $('#modal-root').innerHTML=`<div class="modal-overlay" data-overlay><section class="modal ${wide?'wide':''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">${title}</h2><p>${description}</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭对话框">${icon('close')}</button></div><div class="modal-body" id="modal-body">${body}</div>${footer?`<div class="modal-foot">${footer}</div>`:''}</section></div>`;
  setTimeout(()=>{const first=$('.modal input:not([type="hidden"]),.modal textarea,.modal button');first?.focus();},40);
}
function closeModal(){state.modal=null;delete state.uploadConfirmationId;state.uploadConfirmationId=null;clearInterval(channelTimer);$('#modal-root').innerHTML='';if(modalReturnFocus?.isConnected)modalReturnFocus.focus();}
function newConversationModal(){state.modal='conversation';openModal('新建客户会话','从一句问候开始，让沟通自然发生。',`<form id="conversation-form" class="form-grid"><label>客户姓名<input name="name" placeholder="例如：林女士" maxlength="80" required autocomplete="off"></label><label>WhatsApp 号码<input name="phone" type="tel" placeholder="例如：8613812345678" maxlength="30" required autocomplete="off"><span class="form-caption">请输入包含国家区号的完整号码。创建会话不会立即发送消息。</span></label>${!canSend()?`<div class="notice warning">${icon('info')}<span>WhatsApp 尚未就绪。你可以先建立会话并添加内部备注，连接后再发送回复。</span></div>`:''}</form>`,`<button type="button" class="btn" data-action="close-modal">取消</button><button type="submit" form="conversation-form" class="btn primary">创建会话</button>`);}
function contactModal(contact=null){
  state.modal='contact';state.selectedContact=contact;
  const c=contact||{};
  openModal(contact?'编辑客户资料':'新增客户','每个细节，都是更好服务客户的起点。',`<form id="contact-form" class="form-grid"><div class="form-row"><label>客户姓名<input name="name" value="${esc(contact?customerName(c):'')}" placeholder="输入客户姓名" maxlength="80" required></label><label>WhatsApp 号码<input name="phone" type="tel" value="${esc(contact?customerPhone(c.phone):'')}" placeholder="包含国家区号" maxlength="30" ${contact?'disabled':'required'}></label></div><label>邮箱地址<input name="email" type="email" value="${esc(c.email)}" placeholder="customer@company.com" maxlength="200"></label><label>客户标签<input name="tags" value="${esc((c.tags||[]).join(', '))}" placeholder="重点客户, 待跟进" maxlength="500"><span class="form-caption">用逗号分隔，最多 20 个标签，每个标签不超过 32 字。</span></label><label>客户备注<textarea name="notes" rows="3" placeholder="记录客户偏好、需求与跟进信息…" maxlength="5000">${esc(c.notes)}</textarea></label>${contact?'<p class="form-caption">客户号码中间已隐藏，仅供识别。已有客户的号码不在此修改，新号码请新建客户或会话。</p>':''}</form>`,`<button type="button" class="btn" data-action="close-modal">取消</button><button type="submit" form="contact-form" class="btn primary">保存客户</button>`,true);
}
function quickReplyModal(id=null){const q=state.quickReplies.find(q=>String(q.id)===String(id));state.modal='quick';state.editingQuickId=q?.id||null;openModal(q?'编辑快捷话术':'新增快捷话术','留下一次好表达，让团队每次回复都更从容。',`<form id="quick-reply-form" class="form-grid"><label>话术标题<input name="title" value="${esc(q?.title)}" placeholder="例如：首次问候" maxlength="80" required></label><label>回复内容<textarea name="body" rows="6" placeholder="输入完整的回复内容…" maxlength="10000" required>${esc(q?.body)}</textarea><span class="form-caption">保存后，全体成员都可以在聊天窗口插入这条话术。</span></label></form>`,`${q?'<button type="button" class="btn danger" data-action="delete-quick-reply">删除话术</button>':''}<button type="button" class="btn" data-action="close-modal">取消</button><button type="submit" form="quick-reply-form" class="btn primary">保存话术</button>`);}
function teamMemberModal(){state.modal='team';openModal('添加团队成员','一起把每一次客户服务，做得更好。',`<form id="team-form" class="form-grid"><label>成员姓名<input name="name" placeholder="输入成员姓名" maxlength="80" required></label><label>登录邮箱<input name="email" type="email" placeholder="colleague@company.com" autocomplete="off" maxlength="200" required></label><label>初始登录密码<input name="password" type="password" minlength="8" maxlength="200" placeholder="至少 8 位" autocomplete="new-password" required></label><label>成员角色<select name="role"><option value="agent">客服成员 · 接待与管理客户</option><option value="admin">管理员 · 管理工作空间全部功能</option></select></label><span class="form-caption">直接创建账号，不会发送邮件。请通过你信任的方式将登录信息交给成员。</span></form>`,`<button type="button" class="btn" data-action="close-modal">取消</button><button type="submit" form="team-form" class="btn primary">创建成员账号</button>`);}
function channelModal(){state.modal='channel';openModal('连接 WhatsApp','用现有号码扫码，让客户消息汇集到工作台。','',channelFooter());renderChannelBody();clearInterval(channelTimer);channelTimer=setInterval(async()=>{if(state.modal!=='channel'||!state.user)return;try{receiveChannelStatus(await api('/api/channel'));}catch{/* Poll again while connection dialog is open. */}},2200);}
function channelFooter(){const c=state.channel;const connected=['ready','authenticated'].includes(c.state);const starting=['connecting','qr','authenticated'].includes(c.state);return `${isAdmin()&&connected?`<button type="button" class="btn danger" data-action="channel-unlink">解除手机关联</button><button type="button" class="btn" data-action="channel-disconnect">断开连接</button>`:''}<button type="button" class="btn" data-action="close-modal">${connected?'完成':'稍后再说'}</button>${isAdmin()?connected?`<button type="button" class="btn primary" data-action="channel-sync" ${!canSend()||syncBusy()?'disabled':''}>${icon(syncBusy()?'spinner':'refresh',syncBusy()?'spin':'')}${syncBusy()?'正在同步':'同步全部客户会话'}</button>`:`<button type="button" class="btn primary" data-action="channel-connect" ${starting?'disabled':''}>${icon(starting?'spinner':'qr',starting?'spin':'')}${starting?'等待连接':c.state==='error'?'重新连接':'开始连接'}</button>`:''}`;}
function renderChannelBody(){if(state.modal!=='channel')return;const root=$('#modal-body');if(!root)return;const c=state.channel;let contents='';
  if(canSend()){contents=`<div class="qr-box ready">${icon('checkCircle')}</div><h3 class="qr-heading">WhatsApp 已连接</h3><p class="qr-state-message">${esc(c.name||'你的 WhatsApp')} ${esc(c.phone||'')}<br>现在可以在工作台接收和回复客户消息。</p>`;}
  else if(c.accountMismatch){contents=`<div class="qr-box"><div class="qr-placeholder">${icon('warning')}当前连接账号与工作空间<br>原绑定的号码不一致</div></div><p class="qr-state-message">已暂停消息导入与发送，避免账号混用。<br>请解除当前关联，再扫码连接原号码。</p>`;}
  else if(c.state==='qr'&&/^data:image\/(png|svg\+xml);base64,/.test(c.qrDataUrl||'')){contents=`<div class="qr-heading">${icon('whatsapp')}使用手机 WhatsApp 扫描二维码</div><div class="qr-box"><img src="${esc(c.qrDataUrl)}" alt="WhatsApp 登录二维码"></div><p class="qr-state-message">二维码会自动更新，请以当前显示的二维码为准。</p>`;}
  else if(['connecting','authenticated','qr'].includes(c.state)){contents=`<div class="qr-box"><div class="qr-placeholder">${icon('spinner','spin')}${c.state==='authenticated'?'扫码成功，正在准备消息连接…':'正在启动 WhatsApp 连接…'}<span class="tiny">首次启动可能需要稍等片刻</span></div></div><p class="qr-state-message">请保持本地服务运行，连接状态会自动更新。</p>`;}
  else{contents=`<div class="qr-box"><div class="qr-placeholder">${icon('qr')}把手机里的客户对话<br>带到团队的工作台</div></div><p class="qr-state-message">${isAdmin()?'点击下方「开始连接」，生成登录二维码。':'请联系工作空间管理员启动 WhatsApp 连接。'}</p>`;}
  const html=`<div class="qr-layout">${contents}${c.error?`<div class="qr-error" role="alert">${esc(c.error)}</div>`:''}${syncStatusMarkup()}${!canSend()?`<ol class="qr-instructions"><li>打开手机上的 WhatsApp。</li><li>进入「设置」或右上角菜单 →「已关联的设备」。</li><li>点击「关联设备」，扫描上方二维码。</li></ol>`:`<div class="notice">${icon('info')}<span>首次连接会自动同步全部客户会话，也可手动点击「同步全部客户会话」。历史消息分批读取，不设置人为条数上限；手机端更早的记录可能无法由网页端提供。断开连接保留登录；解除手机关联会退出设备登录。</span></div>`}<p class="qr-footer">连接期间保持电脑与本地服务运行。<br>也可在手机 WhatsApp → 已关联的设备中随时解除此设备。</p></div>`;
  if(root.innerHTML!==html)root.innerHTML=html;
  const foot=$('.modal-foot');if(foot&&!foot.querySelector('[data-busy="true"]')){const next=channelFooter();if(foot.innerHTML!==next)foot.innerHTML=next;}
}
function confirmModal(title,message,action,buttonText='确认'){delete state.uploadConfirmationId;state.modal='confirm';state.confirmAction=action;openModal(title,'',`<p class="confirm-copy">${esc(message)}</p>`,`<button type="button" class="btn" data-action="close-modal">取消</button><button type="button" class="btn danger" data-action="confirm">${buttonText}</button>`);}
function renderQuickPicker(){const root=$('#quick-picker-slot');if(!root)return;root.innerHTML=state.quickOpen?`<div class="quick-picker"><strong>快捷话术</strong>${state.quickReplies.length?state.quickReplies.map(q=>`<button type="button" class="quick-option" data-insert-quick="${esc(q.id)}"><strong>${esc(q.title)}</strong><span>${esc(q.body)}</span></button>`).join(''):`<div class="quick-option"><span>还没有共享话术。${isAdmin()?'前往「话术库」创建第一条话术。':'请联系管理员创建。'}</span></div>`}</div>`:'';}
async function syncAllConversations(element){
  if(!isAdmin()||!canSend()||syncBusy())return;
  const requestEpoch=authEpoch;
  await busy(element,async()=>{
    state.syncRequestPending=true;state.channel={...state.channel,syncError:null,syncResult:null};element.dataset.busy='true';updateChannelUI();
    try{
      const next=await api('/api/channel/sync',{method:'POST',body:{}});state.syncRequestPending=false;receiveChannelStatus(next);
      if(next.syncError)toast(next.syncError,true);
      else if(next.syncResult)toast(syncResultSummary(next.syncResult),(Number(next.syncResult.failedConversations)||0)>0||(Number(next.syncResult.incompleteConversations)||0)>0||(Number(next.syncResult.totalConversations)||0)>(Number(next.syncResult.conversations)||0));
      else toast(next.syncing?'正在同步全部客户会话，可继续使用工作台':'同步请求已提交，请查看同步进度');
      await refresh({silent:true});
    }catch(error){if(requestEpoch===authEpoch){state.channel={...state.channel,syncing:false,syncError:error.message};toast(error.message,true);}}
    finally{if(requestEpoch===authEpoch){state.syncRequestPending=false;delete element.dataset.busy;updateChannelUI();}}
  });
}
async function saveContactForm(form,button,detail=false){const values=Object.fromEntries(new FormData(form));values.tags=splitTags(values.tags);if(detail)delete values.name;const id=detail?form.dataset.contactId:state.selectedContact?.id;
  if(id){delete values.phone;if(!detail&&values.name===customerName(state.selectedContact))delete values.name;}
  await busy(button,async()=>{const c=await api(id?`/api/contacts/${encodeURIComponent(id)}`:'/api/contacts',{method:id?'PATCH':'POST',body:values});state.contacts=state.contacts.filter(x=>String(x.id)!==String(c.id));state.contacts.unshift(c);if(!detail)closeModal();else delete form.dataset.dirty;toast('客户资料已保存');await refresh({redraw:!detail,silent:true});if(detail)renderContactPanel();});}
async function submitMessage(button){
  if(!state.noteMode&&uploadDrafts.get(state.activeId)?.length){await submitUploads(button);return;}
  const c=active(),input=c?composerFor(c.id):null;if(!c||!input||!input.value.trim()||state.sendingIds.has(c.id))return;
  if(!state.noteMode&&!c.isDemo&&!canSend()){toast('请等待 WhatsApp 连接就绪后发送。',true);return;}
  if(!state.noteMode&&state.translatedReplyPending[c.id]){renderConversationLanguage();toast('上一条翻译回复仍待设备确认，请先核对发送结果。',true);return;}
  if(!state.noteMode&&state.languageProfiles[c.id]?.saving){toast('正在保存回复语言，请稍候。',true);return;}
  const translateReply=replyTranslationEnabled(c);
  const body=input.value.trim(),id=c.id,note=state.noteMode,epoch=authEpoch;setDraftValue(id,input.value);const snapshot={id,epoch,text:input.value,revision:state.draftVersions[id]||0,translatedReply:translateReply};const clientId=crypto.randomUUID();state.pendingDrafts[clientId]=snapshot;const pendingKeys=Object.keys(state.pendingDrafts);if(pendingKeys.length>200)delete state.pendingDrafts[pendingKeys[0]];state.sendingIds.add(id);
  try{await busy(button,async()=>{
    let message,pendingMessage;
    try{message=await api(`/api/conversations/${encodeURIComponent(id)}/messages`,{method:'POST',body:{body,note,clientId,...(translateReply?{translateReply:true}:{})}});}
    catch(error){
      if(epoch!==authEpoch)throw error;
      // A lost HTTP response is not evidence that WhatsApp failed. Resolve
      // only this exact request UUID; matching text alone never clears a draft.
      try{const rows=await api(`/api/conversations/${encodeURIComponent(id)}/messages`);reconcileDraftMessages(rows,id);message=rows.find(m=>m.clientRequestId===clientId&&['sent','delivered','read','demo','saved'].includes(m.status));pendingMessage=rows.find(m=>m.clientRequestId===clientId&&m.status==='pending');}catch{/* Keep the original send error and draft if confirmation is unavailable. */}
      if(!message&&translateReply&&(pendingMessage||error.messageData?.status==='pending'||!error.status)){const confirmed=holdTranslatedReply(id,clientId,pendingMessage||error.messageData);if(confirmed)message=confirmed;else return;}
      if(!message){if(translateReply){conversationLanguageEntry(id).sendError=error.message;if(String(state.activeId)===String(id))renderConversationLanguage();}throw error;}
    }
    if(epoch!==authEpoch)return;
    if(translateReply&&message.status==='pending'){const confirmed=holdTranslatedReply(id,clientId,message);if(confirmed)message=confirmed;else{if(String(state.activeId)===String(id)&&!state.messages.some(item=>item.id===message.id)){state.messages.push(message);renderMessages(true);}return;}}
    if(message.status==='failed')throw new Error('消息发送失败，草稿已保留，请检查连接后重试。');
    if(translateReply){delete state.translatedReplyPending[id];conversationLanguageEntry(id).sendError='';if(String(state.activeId)===String(id))renderConversationLanguage();}
    clearSubmittedDraft(snapshot);delete state.pendingDrafts[clientId];
    if(String(state.activeId)===String(id)){if(!state.messages.some(m=>m.id===message.id))state.messages.push(message);renderMessages(true);}
    await refresh({silent:true});
  });}finally{if(epoch===authEpoch){state.sendingIds.delete(id);renderComposerAvailability();const currentInput=composerFor(id);if(String(state.activeId)===String(id)&&currentInput&&document.activeElement===button)currentInput.focus();}}
}
// A single delegated listener keeps dynamically rendered controls functional.
document.addEventListener('click',async event=>{
  const element=event.target.closest('button,[data-page],[data-filter],[data-conversation],[data-edit-contact],[data-edit-quick],[data-copy-quick],[data-insert-quick]');
  if(!element){if(event.target.matches('[data-overlay]'))closeModal();return;}
  if(element.disabled)return;
  try{
    if(element.dataset.page){await navigate(element.dataset.page);return;}
    if(element.dataset.filter){saveDraft();state.filter=element.dataset.filter;state.conversations=filterConversations(state.allConversations||[]);if(state.page!=='inbox')state.page='inbox';renderShell();return;}
    if(element.dataset.conversation){await selectConversation(element.dataset.conversation);return;}
    if(element.dataset.editContact){const c=state.contacts.find(c=>String(c.id)===element.dataset.editContact);if(c)contactModal(c);return;}
    if(element.dataset.editQuick){quickReplyModal(element.dataset.editQuick);return;}
    if(element.dataset.copyQuick){const q=state.quickReplies.find(q=>String(q.id)===element.dataset.copyQuick);if(q){try{await navigator.clipboard.writeText(q.body);toast('话术已复制');}catch{toast('浏览器未允许剪贴板访问，请在编辑窗口复制内容。',true);}}return;}
    if(element.dataset.insertQuick){const q=state.quickReplies.find(q=>String(q.id)===element.dataset.insertQuick),input=$('#composer-input');if(q&&input){if(insertDraftText(q.body)){state.quickOpen=false;renderQuickPicker();}}return;}
    switch(element.dataset.action){
      case 'retry-upload-message':{const message=state.messages.find(m=>m.id===element.dataset.messageId);if(message)await retryStoredUpload(message,element);break;}
      case 'confirm-upload':{const item=(uploadDrafts.get(state.activeId)||[]).find(i=>i.id===element.dataset.uploadId);if(item)confirmUploadDraft(item);break;}
      case 'pick-attachment':if(state.noteMode)toast('请切换到回复客户后添加附件。',true);else $('#attachment-picker')?.click();break;
      case 'remove-upload':removeUpload(element.dataset.uploadId);break;
      case 'close-modal':closeModal();break;
      case 'load-media':await loadMessageMedia(element.closest('[data-media-id]'));break;
      case 'preview-image':{const host=element.closest('[data-media-id]'),url=host?.querySelector('img')?.getAttribute('src');if(url&&url.startsWith('/api/messages/')){state.modal='media';openModal('查看照片','',`<img class="media-full-image" src="${esc(url)}" alt="客户对话照片">`,'',true);}break;}
      case 'retry-contact-search':await searchOnServer('contacts');break;
      case 'retry-conversation-search':await searchOnServer('conversations');break;
      case 'new-conversation':newConversationModal();break;
      case 'new-contact':contactModal();break;
      case 'edit-active-contact':if(active()){const contact=getContact();if(contact)contactModal(contact);else toast('客户资料正在加载，请稍后重试。');}break;
      case 'new-quick-reply':if(isAdmin())quickReplyModal();break;
      case 'new-team-member':if(isAdmin())teamMemberModal();break;
      case 'channel-modal':channelModal();break;
      case 'quick-picker':state.quickOpen=!state.quickOpen;renderQuickPicker();break;
      case 'translate-message':await translateMessage(element.dataset.messageId,element.dataset.translationConversationId);break;
      case 'retry-conversation-language':watchConversationLanguage(state.activeId,{force:true});break;
      case 'review-translated-reply':reviewTranslatedReply();break;
      case 'retry-auto-translation':{const id=state.activeId;state.autoTranslationStatus[id]={};for(const key of Object.keys(state.translationMessages)){const entry=state.translationMessages[key];if(key.startsWith(id+':')&&entry.automatic&&entry.error)delete state.translationMessages[key];}renderConversationLanguage();renderMessages();break;}
      case 'toggle-message-translation':{const conversationId=element.dataset.translationConversationId;if(String(state.activeId)!==String(conversationId))break;const entry=state.translationMessages[messageTranslationKey(conversationId,element.dataset.messageId)];if(entry){entry.collapsed=!entry.collapsed;renderMessageTranslation(element.dataset.messageId,conversationId);}break;}
      case 'translate-draft':{const id=state.activeId;if(!id||state.noteMode)break;const entry=translationDraftEntry(id);entry.open=true;renderDraftTranslation();if(!entry.result||!translationDraftIsCurrent(id,entry))await translateDraft();break;}
      case 'close-draft-translation':{const entry=state.translationDrafts[state.activeId];if(entry)entry.open=false;renderDraftTranslation();break;}
      case 'run-draft-translation':await translateDraft();break;
      case 'apply-draft-translation':applyDraftTranslation(element.dataset.applyMode);break;
      case 'ai-back-inbox':await navigate('inbox');break;
      case 'load-ai-settings':await loadAiSettings();break;
      case 'load-google-translation':await loadGoogleTranslationSettings();break;
      case 'test-google-translation':await testGoogleTranslation();break;
      case 'remove-google-translation':removeGoogleTranslation();break;
      case 'ai-suggest':await requestAiSuggestion();break;
      case 'ai-takeover':await changeAiMode('human',element);break;
      case 'ai-resume':await changeAiMode('auto',element);break;
      case 'ai-close-suggestion':{const id=state.activeId;state.aiSuggestionVersions[id]=(state.aiSuggestionVersions[id]||0)+1;delete state.aiSuggestions[id];renderAiSuggestion();renderComposerAvailability();break;}
      case 'ai-insert-suggestion':{const id=state.activeId,decision=state.aiSuggestions[id]?.decision,input=composerFor(id);if(state.noteMode){toast('请先切换到回复客户，再插入 AI 建议。',true);break;}if(input&&decision?.action==='reply'&&decision.reply){input.setSelectionRange(input.value.length,input.value.length);if(insertDraftText((input.value&&!input.value.endsWith('\n')?'\n\n':'')+decision.reply)){delete state.aiSuggestions[id];renderAiSuggestion();toast('AI 建议已加入草稿，请确认后发送。');}}break;}
      case 'reply-mode':case 'note-mode':{saveDraft();state.noteMode=element.dataset.action==='note-mode';state.quickOpen=false;renderChat();$('#composer-input')?.focus();break;}
      case 'back-list':saveDraft();state.activeId=null;state.messages=[];$('#inbox-grid')?.classList.remove('has-selection');renderChat();renderContactPanel();renderConversationList();break;
      case 'reload-messages':{const id=state.activeId;state.activeId=null;await selectConversation(id);break;}
      case 'toggle-resolved':{const c=active();if(!c)return;await busy(element,async()=>{const updated=await api(`/api/conversations/${encodeURIComponent(c.id)}`,{method:'PATCH',body:{status:c.status==='resolved'?'open':'resolved'}});replaceConversation(updated);renderChatHead();renderContactPanel();renderConversationList();renderSide();toast(updated.status==='resolved'?'会话已标记为已解决':'会话已重新打开');});break;}
      case 'export-contacts':{await busy(element,async()=>{const response=await fetch('/api/contacts/export',{credentials:'same-origin'});if(!response.ok){const data=await response.json();throw new Error(data.error||'导出失败');}const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=`海桥客户-${new Date().toISOString().slice(0,10)}.csv`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);toast('客户资料已导出');});break;}
      case 'refresh-reports':await busy(element,async()=>{state.stats=await api('/api/stats');renderReports();toast('数据已更新');});break;
      case 'demo':await busy(element,async()=>{await api('/api/demo',{method:'POST',body:{}});await refresh({redraw:true});toast('演示数据已加载，可在在线聊天中体验');});break;
      case 'purge-demo':confirmModal('清除演示数据','这会删除所有演示客户、演示会话及其消息。真实客户和真实会话会保留。',async()=>{await api('/api/demo',{method:'DELETE',body:{}});state.activeId=null;state.messages=[];await refresh({redraw:true});toast('演示数据已清除');},'清除演示数据');break;
      case 'delete-quick-reply':{const id=state.editingQuickId;confirmModal('删除这条话术？','删除后，团队成员将无法再从话术库中使用它。已发送的消息不受影响。',async()=>{state.quickReplies=await api('/api/quick-replies',{method:'PUT',body:{items:state.quickReplies.filter(q=>String(q.id)!==String(id))}});renderQuickReplies();toast('话术已删除');},'删除话术');break;}
      case 'channel-connect':await busy(element,async()=>{element.dataset.busy='true';state.channel=await api('/api/channel/connect',{method:'POST',body:{}});delete element.dataset.busy;updateChannelUI();toast('已启动连接，请使用手机扫描二维码');});break;
      case 'channel-disconnect':await busy(element,async()=>{element.dataset.busy='true';state.channel=await api('/api/channel/disconnect',{method:'POST',body:{}});delete element.dataset.busy;updateChannelUI();toast('已断开连接，登录会话已保留');});break;
      case 'channel-unlink':confirmModal('解除 WhatsApp 手机关联？','此操作将退出当前 WhatsApp 设备登录。下次使用需要重新扫码，已保存的客户资料和消息仍保留。',async()=>{state.channel=await api('/api/channel/logout',{method:'POST',body:{}});updateChannelUI();toast('已解除设备关联');},'解除手机关联');break;
      case 'channel-sync':await syncAllConversations(element);break;
      case 'confirm':{const action=state.confirmAction;await busy(element,async()=>{await action?.();closeModal();});break;}
      case 'logout':await busy(element,async()=>{await api('/api/logout',{method:'POST',body:{}});resetAuth();toast('已退出登录');});break;
    }
  }catch(error){toast(error.message,true);}
});
document.addEventListener('submit',async event=>{
  const form=event.target;if(!form.matches('form'))return;event.preventDefault();const button=event.submitter||$(`button[type="submit"][form="${form.id}"]`)||$('button[type="submit"]',form);if(button?.disabled)return;
  if(form.id==='auth-form'){
    const payload=Object.fromEntries(new FormData(form));await busy(button,async()=>{try{const result=await api(state.setupRequired?'/api/setup':'/api/login',{method:'POST',body:payload});state.user=result.user;await loadWorkspace();toast(state.setupRequired?'你的工作空间已准备就绪':'欢迎回到海桥客服');state.setupRequired=false;}catch(error){let box=$('.form-error',form);if(!box){box=document.createElement('div');box.className='form-error';box.setAttribute('role','alert');form.prepend(box);}box.textContent=error.message;}});return;
  }
  if(form.id==='composer-form'){await submitMessage(button);return;}
  if(form.id==='google-translation-form'){await saveGoogleTranslation(form);return;}
  if(form.id==='contact-form'||form.id==='detail-form'){await saveContactForm(form,button,form.id==='detail-form');return;}
  await busy(button,async()=>{
    const input=Object.fromEntries(new FormData(form));
    if(form.id==='ai-settings-form'){
      const enabled=new FormData(form).has('enabled'),clearApiKey=new FormData(form).has('clearApiKey'),apiKey=String(input.apiKey||'').trim();
      if(clearApiKey&&apiKey)throw new Error('请在填写新密钥和清除旧密钥中选择一种操作。');
      if(enabled&&(!input.provider||!String(input.knowledge||'').trim()||!String(input.model||'').trim()||(!localAiEndpoint(input.baseUrl)&&!(apiKey||(savedAiKeyMatches(input.provider,input.baseUrl)&&!clearApiKey)))))throw new Error('启用自动回复前，请填写服务类型、模型和业务知识；云服务还需配置 API 密钥。');
      const body={provider:input.provider,baseUrl:input.baseUrl,model:input.model,businessName:input.businessName,instructions:input.instructions,knowledge:input.knowledge,cooldownSeconds:Number(input.cooldownSeconds),maxRepliesPerConversation:Number(input.maxRepliesPerConversation),enabled,...(apiKey?{apiKey}:{}),...(clearApiKey?{clearApiKey:true}:{})};
      const config=await api('/api/ai/settings',{method:'PUT',body});state.aiSettings=config;state.ai={enabled:!!config.enabled,configured:!!config.configured};renderAi();toast(config.enabled?'AI 配置已保存，自动回复已启用':'AI 配置已保存，自动回复当前关闭');
    }
    else if(form.id==='ai-test-form'){
      const epoch=authEpoch,message=String(input.message||'').trim();if(!message)return;state.aiTest={...state.aiTest,message,lastMessage:message,loading:true,error:'',decision:null};const slot=$('#ai-test-result');if(slot)slot.innerHTML=aiTestMarkup();
      try{const decision=await api('/api/ai/test',{method:'POST',body:{message}});if(epoch===authEpoch)state.aiTest={...state.aiTest,loading:false,decision};}catch(error){if(epoch===authEpoch)state.aiTest={...state.aiTest,loading:false,error:error.message};}finally{if(epoch===authEpoch){const result=$('#ai-test-result');if(result)result.innerHTML=aiTestMarkup();}}
    }
    else if(form.id==='conversation-form'){const c=await api('/api/conversations',{method:'POST',body:input});closeModal();clearSearch('conversations');state.filter='all';if(state.page!=='inbox')state.page='inbox';await refresh({redraw:true});await selectConversation(c.id);toast('客户会话已创建');}
    else if(form.id==='quick-reply-form'){const items=state.quickReplies.map(q=>({...q}));if(state.editingQuickId){const index=items.findIndex(q=>String(q.id)===String(state.editingQuickId));items[index]={id:state.editingQuickId,...input};}else items.push(input);state.quickReplies=await api('/api/quick-replies',{method:'PUT',body:{items}});closeModal();renderQuickReplies();toast('话术已保存，团队成员现在即可使用');}
    else if(form.id==='team-form'){await api('/api/team',{method:'POST',body:input});closeModal();state.team=await api('/api/team');renderTeam();renderSide();toast('成员账号已创建');}
    else if(form.id==='automation-form'){const body={enabled:new FormData(form).has('enabled'),keywords:splitTags(input.keywords),reply:input.reply,cooldownSeconds:Number(input.cooldownSeconds)};if(body.enabled&&(!body.keywords.length||!body.reply.trim()))throw new Error('启用前请填写至少一个关键词和自动回复内容。');state.automation=await api('/api/automation',{method:'PUT',body});renderAutomation();toast(body.enabled?'自动回复规则已保存并启用':'自动回复规则已保存，当前关闭');}
    else if(form.id==='settings-form'){state.settings=await api('/api/settings',{method:'PATCH',body:input});saveDraft();renderShell();toast('工作空间设置已保存');}
  });
});
document.addEventListener('input',event=>{
  if(event.target.id==='composer-input'&&state.activeId&&event.target===composerFor(state.activeId)){setDraftValue(state.activeId,event.target.value);updateDraftTranslationControls();}
  if(event.target.closest('#ai-test-form')&&event.target.name==='message')state.aiTest.message=event.target.value;
  if(event.target.closest('#detail-form'))event.target.closest('form').dataset.dirty='true';
  if(event.target.id==='conversation-search')queueSearch('conversations',event.target.value);
  if(event.target.id==='contact-search')queueSearch('contacts',event.target.value);
});
document.addEventListener('input',event=>{if(event.target.closest('#ai-settings-form')&&event.target.name==='baseUrl')updateAiProviderFields(event.target.closest('#ai-settings-form'));});
document.addEventListener('change',async event=>{if(event.target.closest('#ai-settings-form')&&['provider','baseUrl'].includes(event.target.name)){updateAiProviderFields(event.target.closest('#ai-settings-form'),event.target.name==='provider');}if(event.target.id==='assignee-select'){const select=event.target,c=active();if(!c)return;const previous=c.assigneeId;select.disabled=true;try{const updated=await api(`/api/conversations/${encodeURIComponent(c.id)}`,{method:'PATCH',body:{assigneeId:select.value||null}});replaceConversation(updated);renderConversationList();renderSide();toast(select.value?'负责成员已更新':'会话已设为待分配');}catch(error){select.value=previous||'';toast(error.message,true);}finally{select.disabled=false;}}});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){if(state.modal)closeModal();else if(state.quickOpen){state.quickOpen=false;renderQuickPicker();}return;}
  if(event.target.id==='composer-input'&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();const button=$('#send-button');if(button&&!button.disabled)submitMessage(button);return;}
  if(event.key==='Tab'&&state.modal){const modal=$('.modal'),items=Array.from(modal?.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]')||[]).filter(el=>el.offsetParent!==null);if(!items.length)return;const first=items[0],last=items[items.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}
});
document.addEventListener('click',event=>{if(state.quickOpen&&!event.target.closest('#quick-picker-slot')&&!event.target.closest('[data-action="quick-picker"]')){state.quickOpen=false;renderQuickPicker();}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&state.user)refresh({silent:true});});
setInterval(()=>{if(state.user&&document.visibilityState==='visible'&&state.eventSource?.readyState!==1)refresh({silent:true});},10000);
setInterval(async()=>{if(state.user&&state.modal!=='channel'&&(['connecting','qr','authenticated'].includes(state.channel.state)||state.channel.syncing)){try{receiveChannelStatus(await api('/api/channel'));}catch{/* SSE or fallback polling will recover. */}}},2500);
window.addEventListener('beforeunload',()=>state.eventSource?.close());
const uploadDrafts=new Map(),uploadConfirmations=new Map();
function clearUploadToast(requestId){for(const element of $('#toast-root')?.querySelectorAll?.('[data-upload-request-id]')||[])if(element.dataset.uploadRequestId===requestId)element.remove();}
function reconcileUploadMessages(messages,conversationId){
  for(const message of messages||[]){
    const requestId=message.clientRequestId;
    if(!requestId||message.direction!=='out'||!['image','video'].includes(message.type)||!['sent','delivered','read'].includes(message.status))continue;
    uploadConfirmations.set(requestId,message);if(uploadConfirmations.size>200)uploadConfirmations.delete(uploadConfirmations.keys().next().value);
    clearUploadToast(requestId);
    if(state.uploadConfirmationId===requestId&&state.modal==='confirm')closeModal();
  }
  let changed=false;
  for(const [id,list] of uploadDrafts){
    if(conversationId!==undefined&&String(id)!==String(conversationId))continue;
    const remaining=list.filter(item=>{
      if(!uploadConfirmations.has(item.id))return true;
      URL.revokeObjectURL(item.url);if(item.draftSnapshot)clearSubmittedDraft(item.draftSnapshot);changed=true;return false;
    });
    if(remaining.length!==list.length)uploadDrafts.set(id,remaining);
  }
  if(changed)renderUploadDrafts();
}
function clearUploads(){for(const list of uploadDrafts.values())for(const item of list)URL.revokeObjectURL(item.url);uploadDrafts.clear();uploadConfirmations.clear();}
function renderUploadDrafts(){const host=$('#upload-drafts');if(!host)return;const list=uploadDrafts.get(state.activeId)||[];host.innerHTML=list.map(item=>`<div class="upload-draft">${item.file.type.startsWith('image/')?`<img src="${esc(item.url)}" alt="待发送图片">`:`<video src="${esc(item.url)}" muted preload="metadata" aria-label="待发送视频"></video>`}<div><strong>${esc(item.file.name)}</strong><small>${(item.file.size/1024/1024).toFixed(1)} MB · ${esc(item.error||'待发送')}</small>${item.confirmationRequired?`<button type="button" class="btn soft" data-action="confirm-upload" data-upload-id="${esc(item.id)}" ${state.sendingIds.has(state.activeId)?'disabled':''}>确认重发</button>`:''}</div><button type="button" class="icon-btn" data-action="remove-upload" data-upload-id="${esc(item.id)}" aria-label="移除附件" ${state.sendingIds.has(state.activeId)?'disabled':''}>${icon('close')}</button></div>`).join('');}
function removeUpload(id){if(state.sendingIds.has(state.activeId))return;const list=uploadDrafts.get(state.activeId)||[],item=list.find(i=>i.id===id);if(item)URL.revokeObjectURL(item.url);uploadDrafts.set(state.activeId,list.filter(i=>i.id!==id));renderUploadDrafts();}
function stageUploads(files){const id=state.activeId;if(!id||state.noteMode){toast('请先选择客户会话并切换到回复客户。',true);return;}if(active()?.isDemo){toast('请在真实客户会话中添加附件。',true);return;}const list=uploadDrafts.get(id)||[];for(const file of files){if(list.length>=6){toast('每次最多添加 6 个附件。',true);break;}if(!['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/webm'].includes(file.type)||!file.size||file.size>16*1024*1024){toast('支持常见图片及 MP4、WebM 视频，单个不超过 16 MB。',true);continue;}list.push({id:crypto.randomUUID(),file,url:URL.createObjectURL(file)});}uploadDrafts.set(id,list);renderUploadDrafts();}
function fileBase64(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('文件读取失败，请重新选择'));reader.readAsDataURL(file);});}
function showUploadRetryConfirmation(action,requestId){confirmModal('确认重新发送这个附件？','请先核对手机 WhatsApp 中这条附件的记录。只有确认客户尚未收到，才点击重新发送，避免重复投递。',action,'确认重新发送');state.uploadConfirmationId=requestId;}
function confirmUploadDraft(item){const id=state.activeId;showUploadRetryConfirmation(async()=>{if(state.activeId!==id||!(uploadDrafts.get(id)||[]).includes(item))return;await submitUploads($('#send-button'),{confirmedItemId:item.id});},item.id);}
function rememberUploadError(error,conversationId){const message=error.messageData;if(uploadConfirmations.has(error.uploadRequestId||message?.clientRequestId))return;if(message&&String(state.activeId)===String(conversationId)){const index=state.messages.findIndex(m=>m.id===message.id);if(index<0)state.messages.push(message);else state.messages[index]=message;renderMessages();}}
async function retryStoredUpload(message,button,confirmed=false,conversationId=state.activeId){
  if(String(state.activeId)!==String(conversationId))return;
  if(!canSend()){toast('请先连接 WhatsApp 再重试附件。',true);return;}
  if(message.confirmationRequired&&!confirmed){showUploadRetryConfirmation(()=>retryStoredUpload(message,button,true,conversationId),message.clientRequestId);return;}
  const id=state.activeId,epoch=authEpoch;if(state.sendingIds.has(id))return;state.sendingIds.add(id);
  try{await busy(button,async()=>{try{const sent=await api(`/api/messages/${encodeURIComponent(message.id)}/retry`,{method:'POST',body:{confirmRetry:confirmed}});if(epoch!==authEpoch)return;reconcileUploadMessages([sent],id);await refresh({silent:true});}catch(error){if(epoch===authEpoch){const confirmed=uploadConfirmations.get(message.clientRequestId);if(confirmed){reconcileUploadMessages([confirmed],id);return;}error.uploadRequestId=message.clientRequestId;rememberUploadError(error,id);}throw error;}});}finally{if(epoch===authEpoch){state.sendingIds.delete(id);renderUploadDrafts();renderComposerAvailability();}}
}
async function submitUploads(button,{confirmedItemId}={}){
  const id=state.activeId;if(!id||state.sendingIds.has(id))return;if(!canSend()){toast('请先连接 WhatsApp 再发送附件。',true);return;}
  const list=[...(uploadDrafts.get(id)||[])].filter(item=>!confirmedItemId||item.id===confirmedItemId),epoch=authEpoch,input=composerFor(id);if(!input)return;
  setDraftValue(id,input.value);const snapshot={id,epoch,text:input.value,revision:state.draftVersions[id]||0};state.sendingIds.add(id);renderUploadDrafts();
  try{await busy(button,async()=>{for(const [index,item] of list.entries()){
    if(uploadConfirmations.has(item.id)){reconcileUploadMessages([uploadConfirmations.get(item.id)],id);continue;}
    if(item.confirmationRequired&&item.id!==confirmedItemId)throw Object.assign(new Error('请先核对手机记录，再点击该附件的确认重发。'),{uploadRequestId:item.id});
    if(item.caption===undefined){item.caption=index===0?snapshot.text.trim():'';item.draftSnapshot=index===0?snapshot:null;}
    const data=await fileBase64(item.file);if(epoch!==authEpoch)return;let message;
    try{message=await api(`/api/conversations/${encodeURIComponent(id)}/attachments`,{method:'POST',body:{data,caption:item.caption,clientId:item.id,confirmRetry:item.id===confirmedItemId}});}
    catch(error){
      if(epoch!==authEpoch)return;message=uploadConfirmations.get(item.id);
      try{if(!message){const rows=await api(`/api/conversations/${encodeURIComponent(id)}/messages`);reconcileDraftMessages(rows,id);message=uploadConfirmations.get(item.id)||rows.find(m=>m.clientRequestId===item.id&&['sent','delivered','read'].includes(m.status));}}catch{}
      if(!message){if(epoch!==authEpoch)return;item.error=error.message;item.confirmationRequired=error.confirmationRequired===true;error.uploadRequestId=item.id;rememberUploadError(error,id);throw error;}
    }
    if(epoch!==authEpoch)return;
    if(!['sent','delivered','read'].includes(message.status)){item.error='等待设备确认，请稍后再检查';throw Object.assign(new Error('附件仍在等待设备确认，已保留，请勿重复添加同一文件。'),{uploadRequestId:item.id});}
    reconcileUploadMessages([message],id);
    if(state.activeId===id){const existing=state.messages.findIndex(m=>m.id===message.id);if(existing<0)state.messages.push(message);else state.messages[existing]=message;renderMessages(true);renderUploadDrafts();}
  }await refresh({silent:true});});}
  finally{if(epoch===authEpoch){state.sendingIds.delete(id);renderUploadDrafts();renderComposerAvailability();}}
}
document.addEventListener('change',event=>{
  if(event.target.dataset.messageTranslationTarget){void translateMessage(event.target.dataset.messageTranslationTarget,event.target.dataset.translationConversationId,event.target.value);return;}
  if(event.target.id==='conversation-reply-language'){void saveConversationLanguage(event.target.value);return;}
  if(event.target.id==='auto-display-translation'&&state.activeId){const id=state.activeId;state.autoTranslationDisplay[id]=event.target.checked;for(const key of Object.keys(state.translationMessages)){const entry=state.translationMessages[key];if(key.startsWith(id+':')&&entry.automatic)entry.collapsed=!event.target.checked;}renderMessages();renderConversationLanguage();return;}
  if(event.target.id==='draft-translation-target'&&state.activeId){const entry=translationDraftEntry(state.activeId);entry.sequence++;entry.targetLanguage=event.target.value;entry.loading=false;entry.source=null;entry.result=null;entry.error='';renderDraftTranslation();return;}
  if(event.target.id==='attachment-picker'){stageUploads(event.target.files);event.target.value='';}
});
document.addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();const composer=event.target.closest('#composer-form');if(composer){event.dataTransfer.dropEffect='copy';composer.classList.add('file-drag-over');}}});
document.addEventListener('dragleave',event=>{const composer=event.target.closest('#composer-form');if(composer&&!composer.contains(event.relatedTarget))composer.classList.remove('file-drag-over');});
document.addEventListener('drop',event=>{if(event.dataTransfer?.files.length){event.preventDefault();$('#composer-form')?.classList.remove('file-drag-over');if(event.target.closest('#composer-form'))stageUploads(event.dataTransfer.files);else toast('请将文件拖入下方回复输入区。',true);}});
document.addEventListener('paste',event=>{if(event.target.closest('#composer-form')&&event.clipboardData?.files.length){event.preventDefault();stageUploads(event.clipboardData.files);}});

(async()=>{try{const me=await api('/api/me');state.setupRequired=me.setupRequired;if(me.user){state.user=me.user;await loadWorkspace();}else renderAuth();}catch(error){app.innerHTML=`<div class="boot-screen">${icon('warning')}<p>${esc(error.message)}</p><button class="btn primary" type="button" data-action="retry-app">重新连接</button></div>`;document.querySelector('[data-action="retry-app"]')?.addEventListener('click',()=>location.reload());}})();

