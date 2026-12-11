const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const code=readFileSync(join(__dirname,'..','sidepanel.js'),'utf8');
const injector=readFileSync(join(__dirname,'..','injector.js'),'utf8');
const part=(start,end)=>code.slice(code.indexOf(start),code.indexOf(end));
const helper=part('function validTicketId(', 'const deadlineDocumentTokens');
const escapeHtml=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
test('ticket IDs require positive decimal safe integers and never coerce objects or booleans',()=>{
 const c=vm.createContext({});vm.runInContext(helper,c);
 for(const val of [null,undefined,true,false,{},[],0,-1,'', ' 12 ','0x10','1e2','1.2','Infinity','9007199254740992',Number.MAX_SAFE_INTEGER+1]) assert.equal(c.validTicketId(val),null,`reject ${String(val)}`);
 for(const [val,id] of [[1,1],['12',12],['0012',12],[Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER]]) assert.equal(c.validTicketId(val),id);
});
test('assignment locks and snapshots recipient and ticket IDs before first await',async()=>{
 let release; const gate=new Promise(resolve=>release=resolve),sent=[];
 const c=vm.createContext({console,crypto:{randomUUID:()=> 'request-1'},alert:()=>{}, panelAccess:'ready', filteredDeadlineDocs:[{ticket:{id:11}},{ticket:{id:'12'}},{ticket:{id:true}}],
  ASSIGN_STATE:{Deadline:{isAssigning:false,selectedOperator:{id:1,fullName:'First',upn:'first'},selectedAlertIds:new Set([11])}},
  document:{getElementById:()=>null}, updateAssignToolbarState:()=>{},setAssignStatusLine:()=>{},findSedTab:()=>gate,
  ensureConnectionAndSend:async(id,msg)=>sent.push(msg)});
 vm.runInContext(helper+part('async function triggerAssignTickets(', 'function applyLocalTicketAssignment('),c);
 const first=c.triggerAssignTickets('Deadline');
 assert.equal(c.ASSIGN_STATE.Deadline.isAssigning,true);
 c.ASSIGN_STATE.Deadline.selectedOperator={id:2,fullName:'Second',upn:'second'};
 c.ASSIGN_STATE.Deadline.selectedAlertIds=new Set([12]);
 await c.triggerAssignTickets('Deadline');
 release({id:42});await first;
 assert.equal(sent.length,1); assert.equal(sent[0].payload.operator.id,1);assert.equal(sent[0].payload.operator.fullName,'First');assert.deepEqual([...sent[0].payload.alertIds],[11]);
});
test('single notification uses only the clicked document even if the ticket ID is shared',()=>{
 const nodes={pushModalStatus:{},btnConfirmPushSend:{},pushModal:{classList:{add(){}}},pushStepOperators:{},pushStepReview:{},btnBackPushStep:{},btnNextPushStep:{},pushOperatorsHeading:{focus(){}},pushReviewHeading:{focus(){}}};
 const a={id:'a',ticket:{id:7}},b={id:'b',ticket:{id:7}},bad={id:'bad',ticket:{id:true}};
 const c=vm.createContext({filteredDeadlineDocs:[a,b,bad],PUSH_MODAL_STATE:{extraOperatorsByQueue:new Map()},
  document:{getElementById:id=>nodes[id],querySelectorAll:()=>[]},getQueueName:()=> 'A',renderPushModalTable(){},updatePushModalPreview(){},alert(){}});
 vm.runInContext(helper+part('function openPushModalForAlertIds(', 'function renderPushModalTable('),c);
 c.openPushModalForAlertIds([7],a); assert.deepEqual([...c.PUSH_MODAL_STATE.docs],[a]);
 c.openPushModalForAlertIds([7]); assert.deepEqual([...c.PUSH_MODAL_STATE.docs],[a,b]);
});
test('CRM labels are escaped in modal table and both operator dropdowns',()=>{
 const evil='<img src=x onerror=alert(1)>',els=new Map();
 const el=id=>{if(!els.has(id))els.set(id,{innerHTML:'',classList:{add(){}}});return els.get(id)};
 const c=vm.createContext({escapeHtml,document:{getElementById:el}, focusPendingOperatorOption(){}, pendingOperatorNavigation:new WeakMap(), ASSIGN_STATE:{Deadline:{selectedOperator:null}},
  PUSH_MODAL_STATE:{queuesList:[{queueKey:'PushQ_1',queueName:evil,docs:[{type:evil}]}],extraOperatorsByQueue:new Map([['PushQ_1',new Map()]])},
  getDocType:d=>d.type,upnToTag:x=>'@'+x});
 vm.runInContext(part('function renderOperatorDropdownItems(', 'function openPushModalForAlertIds(')+part('function renderPushModalTable(', 'function buildQueueMessagesList('),c);
 c.renderPushModalTable();c.renderOperatorDropdownItems('Deadline',[{id:evil,fullName:evil,upn:evil}]);c.renderPushModalOperatorDropdown('PushQ_1',[{id:evil,fullName:evil,upn:evil}]);
 c.PUSH_MODAL_STATE.extraOperatorsByQueue.get('PushQ_1').set(evil,{fullName:evil,upn:evil,tag:evil});c.renderQueueChips('PushQ_1');
 for(const id of ['pushModalTableBody','opDdDeadline','opDdPushQ_1','chips_PushQ_1']) {assert.ok(el(id).innerHTML.includes('&lt;img'),id);assert.ok(!el(id).innerHTML.includes(evil),id)}
});
test('injector independently rejects malformed ticket IDs and deduplicates valid ones',async()=>{
 const calls=[];const c=vm.createContext({window:{postMessage(){}},sendLog(){},updateRequired:()=>false,ASSIGN_TICKET_URL:'x',buildCleanHeaders:()=>({}),getOperatorDetails:async()=>null,
  safeFetch:async(url,opt)=>{calls.push(JSON.parse(opt.body).input);return {ok:true,json:async()=>({})}}});
 vm.runInContext(injector.slice(injector.indexOf('  async function assignSedTickets('),injector.indexOf('  // === ОТДЕЛЬНЫЙ ПЕРЕЗАПРОС')),c);
 await c.assignSedTickets([true,'0x10','1e2',{},'12',12],{id:'2',fullName:'a',upn:'b'},'Deadline');
 assert.equal(calls.length,1);assert.equal(calls[0].alertID,12);assert.equal(calls[0].operatorID,2);
});
