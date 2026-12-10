const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const source=readFileSync(join(__dirname,'..','sidepanel.js'),'utf8');
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
function setup(){
 const options=new Map(), selections=new Map();
 const docs=[{id:'empty'}, {id:'literal',documentTypeName:' Не указан ',ticket:{queue:{name:' Без очереди '}}}, {id:'spaced',documentTypeName:' Письмо ',ticket:{queue:{name:' Отдел '}}}, {id:'plain',documentTypeName:'Письмо',ticket:{queue:{name:'Отдел'}}}];
 const c=vm.createContext({docs,STATE:{executors:{prefix:'ex',docs},registrars:{prefix:'rg',docs}},rawOverdueDocs:[],rawDatedDocs:[],rawAssignedDocs:[],rawHoldDocs:[],rawClosedInternalRequestDocs:[],rawInternalRequestsInWork:[],rawInternalRequestsOnHold:[],
 getMultiSelectValues:id=>selections.get(id)||new Set(),setMultiSelectOptions:(id,values,labels={})=>options.set(id,{values:Array.from(values),labels}),syncExecutorSharedFilter(){},
 getLegalEntity:()=>'',getMarksArray:()=>[],getGroupByMode:()=>'',getPersonByMode:()=>'',getOrigin:()=>'',getDocumentResult:()=>'',originFilterOptions:()=>({values:[],labels:{}}),getOperatorGroup:()=>'',getOperatorLabel:()=>''});
 vm.runInContext(slice('function deadlineGroup(', 'function deadlineMatchesSelection(')+slice('function filterAlertDocsByExecutorsUI(', 'function updateAssignToolbarState(')+slice('function populateDocumentTypeOptions(', 'async function requestOperatorsSearch(')+slice('function populateDropdowns(', 'function makeDrillCell('),c);
 return {c,docs,options,selections};
}
test('all three filter sets expose matching keys and unambiguous labels',()=>{
 const {c,options}=setup();
 vm.runInContext("populateDropdowns('executors');populateDropdowns('registrars');populateDeadlineFilterOptions()",c);
 for(const id of ['exWrapDocType','rgWrapDocType','alertDocTypeFilter']){
  const {values,labels}=options.get(id);
  assert.deepEqual(new Set(values),new Set(['','Не указан','Письмо']));
  assert.equal(labels[''],'Не указан'); assert.equal(labels['Не указан'],'Не указан (название)');
 }
 for(const id of ['exWrapQueue','rgWrapQueue','alertQueueFilter']){
  const {values,labels}=options.get(id);
  assert.deepEqual(new Set(values),new Set(['','Без очереди','Отдел']));
  assert.equal(labels[''],'Без очереди'); assert.equal(labels['Без очереди'],'Без очереди (название)');
 }
});
test('deadline and common filter matching preserve missing, literal, and trimmed values',()=>{
 const {c,docs,selections}=setup();
 for (const [kind,id,checks] of [
  ['type','exWrapDocType',[['',['empty']],['Не указан',['literal']],['Письмо',['spaced','plain']]]],
  ['queue','exWrapQueue',[['',['empty']],['Без очереди',['literal']],['Отдел',['spaced','plain']]]]
 ]) {
  for(const [value,expected] of checks){
   selections.set(id,new Set([value]));
   assert.deepEqual(Array.from(c.filterAlertDocsByExecutorsUI(docs),d=>d.id),expected);
   assert.deepEqual(docs.filter(d=>c.matchesDeadlineGroupFilter(d,kind,new Set([value]))).map(d=>d.id),expected);
  }
  selections.delete(id);
 }
});
test('both main sections and internal requests use the same group filter predicate',()=>{
 // The live renderer contains the shared predicate for both document fields and request queues.
 assert.match(source,/matchesDeadlineGroupFilter\(d, 'type', selDocTypes\)/g);
 assert.equal((source.match(/matchesDeadlineGroupFilter\(d, 'queue', selQueues\)/g)||[]).length,2);
 assert.match(source,/matchesDeadlineGroupFilter\(d, 'queue', internalRequestQueues\)/);
});
