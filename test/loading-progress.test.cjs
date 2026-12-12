const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','sidepanel.js'),'utf8');
const section = (start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
test('ready documents replace just their own skeleton, even for zero results',()=>{
  const c={executorQueues:{ready:new Map(),requestId:'a'},queueSteps:['active','active','waiting'],
    cellSeq:0,drillStore:new Map(),assignedTooltipStore:new Map()};
  vm.runInNewContext(section('function makePairedMetricValue','function makePairedClosedCell'),c);
  const cell=(key,items=[])=>c.makePairedStatusCell(key,items,[],'','','');
  const pending=html=>(html.match(/sk-inline/g)||[]).length;
  assert.equal(pending(cell('ASSIGNED')),2);
  c.executorQueues.ready.set('ASSIGNED','time');
  assert.match(cell('ASSIGNED',[{}]),/>1 док\./);
  assert.match(cell('ASSIGNED'),/>0 док\./);
  assert.equal(pending(cell('ASSIGNED')),1);
  assert.equal(pending(cell('ON_HOLD')),2);
  c.executorQueues.requestId=null;
  assert.equal(pending(cell('ASSIGNED')),0);
  assert.match(cell('ASSIGNED',[{}]),/>1 док\./);
});
test('hidden statuses never send a command, including a change during bridge connection',async()=>{
  for(const mode of ['executors','registrars']){
    const data={statusVisible:'false'},info={statusLoading:true,operatorId:7};
    const sent=[];
    const c={panelAccess:'ready',document:{getElementById:()=>({dataset:data})},
      STATE:{[mode]:{prefix:'test',docs:[{creatorInfo:info,operatorInfo:info}]}},
      rawAssignedDocs:[],rawHoldDocs:[],rawClosedInternalRequestDocs:[],rawInternalRequestsInWork:[],rawInternalRequestsOnHold:[],
      activeOperatorStatusRequestIds:{},operatorStatusRequestSequence:0,findSedTab:async()=>({id:1}),
      connectSedBridge:async()=>{},sendWidgetCommand:async(id,msg)=>sent.push(msg)};
    vm.runInNewContext(section('async function ensureConnectionAndSend','// Each panel')+section('function operatorStatusesEnabled','const moscowDayFormatter'),c);
    await c.requestOperatorStatuses(mode);
    assert.equal(c.operatorStatusRequestSequence,0);
    data.statusVisible='true';
    await c.requestOperatorStatuses(mode);
    assert.equal(sent.length,1);
    c.connectSedBridge=async()=>{data.statusVisible='false'};
    await c.requestOperatorStatuses(mode);
    assert.equal(sent.length,1);
  }
});
test('each report counts marks and people independently and ignores stale pages',()=>{
  const hosts={};
  const c={STATE:{registrars:{loading:true,requestId:'r'}},activeDueRequest:'d',
    document:{getElementById:id=>hosts[id]??={}}};
  vm.runInNewContext(section('const documentProgress =','let queueSteps ='),c);
  for(const [mode,requestId,id] of [['registrars','r','rgSteps'],['deadlines','d','dlSteps']]){
    const event={mode,requestId,stage:'page',page:2,count:0,total:5};
    c.receiveDocumentProgress(event);
    c.receiveDocumentProgress({...event,stage:'marks',count:5});
    c.receiveDocumentProgress({...event,stage:'people',page:1,count:5});
    c.receiveDocumentProgress({...event,stage:'people',requestId:'old',count:5});
    assert.match(hosts[id].innerHTML,/Метки 5\/5, готово/);
    assert.match(hosts[id].innerHTML,/Сотрудники 0\/5, загрузка/);
    assert.equal(hosts[id].innerHTML.includes('Результаты регистрации'),mode==='registrars');
  }
});
