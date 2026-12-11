const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = readFileSync(join(__dirname,'..','sidepanel.js'),'utf8');
const stateCode = source.slice(source.indexOf("let deadlineAggregateGrouping ="), source.indexOf('const DEADLINE_DATE_PAGE_SIZE'));
const controlsCode = source.slice(source.indexOf('function bindDeadlineFilterControls()'), source.indexOf('function populateDocumentTypeOptions()'));
function makeWindow(storage) {
 const elements = new Map(), events = {}; let focused = '';
 function element(id) {
  if (!elements.has(id)) elements.set(id,{open:false,value:'',hidden:false,disabled:false,handlers:{},addEventListener(name,fn){this.handlers[name]=fn},focus(){if (!this.disabled) focused=id},querySelector(){return null},fire(name,event={}){if(this.handlers[name])this.handlers[name](event)}});
  return elements.get(id);
 }
 const context = vm.createContext({localStorage:storage, document:{getElementById:element,querySelectorAll:()=>[]},window:{addEventListener:(name,fn)=>events[name]=fn},renderDeadlinePanel(){},initMultiSelect(){},populateDeadlineFilterOptions(){}});
 vm.runInContext(stateCode+'\n'+controlsCode+'\nbindDeadlineFilterControls()',context);
 return {context,element,events,getFocus:()=>focused};
}
function shared() {
 let value = null;
 const storage = {getItem:()=>value,setItem:(key,v)=>{value=v},removeItem:()=>{value=null}};
 const a=makeWindow(storage), b=makeWindow(storage);
 return {a,b,storage,send(target,key='deadlineAggregateGroupingV1'){target.events.storage({key})}};
}
function setQueue(win) {
 const config=win.element('deadlineAggregateConfig'); config.open=true; config.fire('toggle');
 const list=win.element('deadlineAggregateLevels');
 for(const key of ['type','queue','origin']) { const remove={dataset:{aggregateRemove:key}}; list.fire('click',{target:{closest(sel){return sel==='[data-aggregate-remove]'?remove:null}}}); }
 const add=win.element('deadlineAggregateAdd'); add.value='queue'; add.fire('change'); win.element('deadlineAggregateApply').fire('click');
}
const state = win => vm.runInContext('({first:deadlineAggregateGrouping,second:deadlineAggregateSecondGrouping,selection:deadlineAggregateSelection,page:deadlineAggregateDatePage,collapsed:deadlineAggregateCollapsed.size})',win.context);
test('external grouping updates clear an active slice and prevent a stale draft from overwriting changes',()=>{
 const {a,b,send}=shared();
 a.element('deadlineAggregateConfig').open=true; a.element('deadlineAggregateConfig').fire('toggle');
 a.element('deadlineAggregateAdd').value='queue'; a.element('deadlineAggregateAdd').fire('change');
 vm.runInContext("deadlineAggregateSelection={path:[],day:'2026-12-01'}; deadlineAggregateDatePage=2; deadlineAggregateCollapsed.add('old')",a.context);
 setQueue(b); send(a);
 assert.equal(state(a).first,'queue'); assert.equal(state(a).selection,null); assert.equal(state(a).page,0); assert.equal(state(a).collapsed,0);
 assert.equal(a.element('deadlineAggregateApply').disabled,true); assert.equal(a.element('deadlineAggregateConflict').hidden,false);
 a.element('deadlineAggregateApply').fire('click'); assert.equal(state(a).first,'queue');
 a.element('deadlineAggregateReload').fire('click'); assert.equal(a.element('deadlineAggregateApply').disabled,false); assert.match(a.element('deadlineAggregateLevels').innerHTML,/Подразделение/);
 a.element('deadlineAggregateAdd').value='type'; a.element('deadlineAggregateAdd').fire('change'); a.element('deadlineAggregateApply').fire('click'); send(b);
 assert.equal(state(b).first,'queue'); assert.equal(state(b).second,'type');
});
test('apply checks storage even before its storage event arrives and clear restores defaults',()=>{
 const {a,b,storage,send}=shared();
 a.element('deadlineAggregateConfig').open=true; a.element('deadlineAggregateConfig').fire('toggle');
 setQueue(b);
 a.element('deadlineAggregateApply').fire('click');
 assert.equal(state(a).first,'queue'); assert.equal(a.element('deadlineAggregateApply').disabled,true);
 storage.removeItem(); send(a,null); send(b,null);
 assert.equal(state(a).first,'type'); assert.equal(state(b).first,'type');
});
test('legacy settings migrate and three levels can be added, moved, removed and saved empty',()=>{
 const {a,b,storage,send}=shared();
 storage.setItem('deadlineAggregateGroupingV1',JSON.stringify({first:'queue',second:'type'}));send(a);
 a.element('deadlineAggregateConfig').open=true;a.element('deadlineAggregateConfig').fire('toggle');
 assert.match(a.element('deadlineAggregateLevels').innerHTML,/Подразделение/);
 a.element('deadlineAggregateAdd').value='origin';a.element('deadlineAggregateAdd').fire('change');
 const list=a.element('deadlineAggregateLevels');
 const move={dataset:{aggregateMove:'origin',direction:'-1'}};
 list.fire('click',{target:{closest(sel){return sel==='[data-aggregate-move]' ? move : null}}});
 a.element('deadlineAggregateApply').fire('click');send(b);
 assert.equal(state(b).first,'queue');assert.equal(state(b).second,'origin');
 assert.equal(vm.runInContext('deadlineAggregateThirdGrouping',b.context),'type');
 a.element('deadlineAggregateConfig').open=true;a.element('deadlineAggregateConfig').fire('toggle');
 for(const key of ['queue','origin','type']) {
  const remove={dataset:{aggregateRemove:key}};
  list.fire('click',{target:{closest(sel){return sel==='[data-aggregate-remove]' ? remove : null}}});
 }
 a.element('deadlineAggregateApply').fire('click');send(b);
 assert.equal(state(b).first,'');assert.equal(state(b).second,'');
 assert.equal(vm.runInContext('deadlineAggregateThirdGrouping',b.context),'');
});
test('focus remains in aggregate settings when three levels disable adding more',()=>{
 const {a,b,storage,send}=shared();
 storage.setItem('deadlineAggregateGroupingV1',JSON.stringify({first:'type',second:'queue',third:'origin'}));send(a);
 a.element('deadlineAggregateConfig').open=true;a.element('deadlineAggregateConfig').fire('toggle');
 const move={dataset:{aggregateMove:'queue',direction:'-1'}};
 a.element('deadlineAggregateLevels').fire('click',{target:{closest(sel){return sel==='[data-aggregate-move]'?move:null}}});
 assert.equal(a.getFocus(),'deadlineAggregateApply');
 setQueue(b);send(a);
 storage.setItem('deadlineAggregateGroupingV1',JSON.stringify({first:'origin',second:'queue',third:'type'}));send(a);
 a.element('deadlineAggregateLevels').fire('click',{target:{closest(sel){return sel==='[data-aggregate-move]'?move:null}}});
 assert.equal(a.getFocus(),'deadlineAggregateClose');
 a.element('deadlineAggregateReload').fire('click');
 assert.equal(a.element('deadlineAggregateAdd').disabled,true);
 assert.equal(a.getFocus(),'deadlineAggregateApply');
});
