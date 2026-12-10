const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const sidepanel=readFileSync(join(__dirname,'..','sidepanel.js'),'utf8');
const injector=readFileSync(join(__dirname,'..','injector.js'),'utf8');
const slice=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b));
const helper=slice(sidepanel,'function validTicketId(', 'const deadlineDocumentTokens');
const submit=slice(sidepanel,'async function triggerAssignTickets(', 'function applyLocalTicketAssignment(');
const handlers=slice(sidepanel,"  if (msg.type === 'ASSIGN_TICKETS_PROGRESS'", "  if (msg.type === 'LIVE_ERROR'");
function panel(name,id) {
 const sent=[],statuses=[],applied=[],timers=[];let serial=0;
 const c=vm.createContext({panelAccess:'ready',crypto:{randomUUID:()=>name+'-'+(++serial)},alert(){},
  filteredDeadlineDocs:[{ticket:{id}}],ASSIGN_STATE:{Deadline:{isAssigning:false,selectedAlertIds:new Set([id]),selectedOperator:{id:5,fullName:name,upn:name}}},
  document:{getElementById:()=>null},updateAssignToolbarState(){},setAssignStatusLine:(...args)=>statuses.push(args[1]),
  findSedTab:async()=>({id:9}),ensureConnectionAndSend:async(tab,msg)=>sent.push(msg),applyLocalTicketAssignment:(ids)=>applied.push(ids),
  populateDropdowns(){},renderWidgetTable(){},setTimeout:fn=>timers.push(fn)});
 vm.runInContext(helper+submit+'\nfunction onAssignMessage(msg) {\n'+handlers+'\n}',c);
 return {c,sent,statuses,applied,timers};
}
function result(id,req) { return {type:'ASSIGN_TICKETS_RESULT',payload:{section:'Deadline',requestId:req,operator:{fullName:'X',upn:'x'},succeededAlertIds:[id],failedItems:[]}}; }
function progress(id,req) {return {type:'ASSIGN_TICKETS_PROGRESS',payload:{section:'Deadline',requestId:req,current:1,total:1,alertID:id}};}
test('two panels ignore foreign, missing, stale and duplicate progress/results even in reverse completion order',async()=>{
 const a=panel('A',7),b=panel('B',11);
 await Promise.all([a.c.triggerAssignTickets('Deadline'),b.c.triggerAssignTickets('Deadline')]);
 const ar=a.sent[0].payload.requestId,br=b.sent[0].payload.requestId;
 assert.notEqual(ar,br);
 for(const p of [a,b])p.c.onAssignMessage(progress(11,br));
 assert.match(b.statuses.at(-1),/11/); assert.doesNotMatch(a.statuses.at(-1),/11/);
 for(const p of [a,b])p.c.onAssignMessage(result(11,br));
 assert.equal(a.c.ASSIGN_STATE.Deadline.isAssigning,true);assert.equal(a.c.ASSIGN_STATE.Deadline.assignmentRequestId,ar);
 assert.equal(b.c.ASSIGN_STATE.Deadline.isAssigning,false);assert.equal(a.applied.length,0);assert.equal(b.applied.length,1);
 await a.c.triggerAssignTickets('Deadline');assert.equal(a.sent.length,1,'foreign result must not unlock panel A');
 a.c.onAssignMessage(result(7,undefined));assert.equal(a.c.ASSIGN_STATE.Deadline.isAssigning,true,'legacy uncorrelated result must not unlock');
 for(const p of [a,b])p.c.onAssignMessage(result(7,ar));
 assert.equal(a.c.ASSIGN_STATE.Deadline.isAssigning,false);assert.equal(a.applied.length,1);assert.equal(b.applied.length,1);
 a.c.onAssignMessage(result(7,ar));assert.equal(a.applied.length,1,'duplicate completion is ignored');
 a.c.ASSIGN_STATE.Deadline.selectedAlertIds.add(7);await a.c.triggerAssignTickets('Deadline');
 const next=a.sent[1].payload.requestId;a.c.onAssignMessage(result(7,next));
 const before=a.statuses.length;a.timers[0]();assert.equal(a.statuses.length,before,'older timer must not erase a newer status');
});
test('injector returns the request ID for both progress and completion and still accepts legacy requests',async()=>{
 const messages=[],c=vm.createContext({window:{postMessage:m=>messages.push(m)},sendLog(){},updateRequired:()=>false,
  ASSIGN_TICKET_URL:'x',buildCleanHeaders:()=>({}),getOperatorDetails:async()=>null,
  safeFetch:async()=>({ok:true,json:async()=>({})})});
 vm.runInContext(slice(injector,'  async function assignSedTickets(', '  // === ОТДЕЛЬНЫЙ ПЕРЕЗАПРОС'),c);
 await c.assignSedTickets([7],{id:5,fullName:'A',upn:'a'},'Deadline','A-42');
 assert.equal(messages.find(x=>x.type==='ASSIGN_TICKETS_PROGRESS').payload.requestId,'A-42');
 assert.equal(messages.find(x=>x.type==='ASSIGN_TICKETS_RESULT').payload.requestId,'A-42');
 messages.length=0;await c.assignSedTickets([7],{id:5,fullName:'A',upn:'a'},'Deadline');
 assert.ok(messages.some(x=>x.type==='ASSIGN_TICKETS_RESULT'),'old sender without requestId still gets a response');
});
