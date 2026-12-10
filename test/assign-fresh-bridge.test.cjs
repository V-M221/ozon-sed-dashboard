const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const source=readFileSync(join(__dirname,'..','sidepanel.js'),'utf8');
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
function context(failure) {
 const calls=[],sent=[],statuses=[],logs=[];
 const c=vm.createContext({panelAccess:'ready',localVersion:'3.1.22',crypto:{randomUUID:()=> 'req'},alert(){},
  filteredDeadlineDocs:[{ticket:{id:7}}],ASSIGN_STATE:{Deadline:{isAssigning:false,selectedAlertIds:new Set([7]),selectedOperator:{id:5,fullName:'A',upn:'a'}}},
  document:{getElementById:()=>null},updateAssignToolbarState(){},setAssignStatusLine:(_,text)=>statuses.push(text),findSedTab:async()=>({id:9}),
  addLog:(...args)=>logs.push(args),setTimeout:fn=>fn(),chrome:{scripting:{executeScript:async(options)=>{
   const file=options.files[0];calls.push(file);if(file===failure)throw new Error('injection refused');
  }},tabs:{sendMessage:async(id,msg)=>{sent.push(msg);return {ok:true}}}}});
 vm.runInContext(slice('function validTicketId(', 'const deadlineDocumentTokens')+
   slice('async function connectSedBridge(', '// Each panel cancels')+
   slice('async function triggerAssignTickets(', 'function applyLocalTicketAssignment('),c);
 return {c,calls,sent,statuses,logs};
}
for(const file of ['bridge.js','injector.js']) test(`assignment fails closed and unlocks when ${file} injection fails`,async()=>{
 const p=context(file);await p.c.triggerAssignTickets('Deadline');
 assert.equal(p.sent.length,0,'command must never reach old injector');
 assert.equal(p.c.ASSIGN_STATE.Deadline.isAssigning,false);
 assert.equal(p.c.ASSIGN_STATE.Deadline.assignmentRequestId,null);
 assert.match(p.statuses.at(-1),/Не удалось обновить подключение к СЭД/);
 assert.match(p.statuses.at(-1),/Обновите вкладку СЭД/);
});
test('assignment injects both scripts before sending its correlated command',async()=>{
 const p=context(null);await p.c.triggerAssignTickets('Deadline');
 assert.deepEqual(p.calls,['bridge.js','injector.js']);
 assert.equal(p.sent.length,1);assert.equal(p.sent[0].payload.requestId,'req');
 assert.equal(p.c.ASSIGN_STATE.Deadline.isAssigning,true);
});
test('other request types retain the previous non-strict injection behavior',async()=>{
 const p=context('injector.js');await p.c.ensureConnectionAndSend(9,{type:'SEARCH_OPERATORS',payload:{}});
 assert.equal(p.sent.length,1);assert.equal(p.sent[0].type,'SEARCH_OPERATORS');assert.equal(p.logs.length,1);
});
