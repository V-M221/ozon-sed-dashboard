const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = readFileSync(join(__dirname,'..','sidepanel.js'),'utf8');
const stateCode = source.slice(source.indexOf("let deadlineAggregateGrouping ="), source.indexOf('const DEADLINE_DATE_PAGE_SIZE'));
const controlsCode = source.slice(source.indexOf('function bindDeadlineFilterControls()'), source.indexOf('function populateDocumentTypeOptions()'));
function makeWindow(storage) {
 const elements = new Map(), events = {};
 function element(id) {
  if (!elements.has(id)) elements.set(id,{open:false,value:'',hidden:false,disabled:false,handlers:{},addEventListener(name,fn){this.handlers[name]=fn},focus(){}, fire(name){if(this.handlers[name])this.handlers[name]({})}});
  return elements.get(id);
 }
 const context = vm.createContext({localStorage:storage, document:{getElementById:element,querySelectorAll:()=>[]},window:{addEventListener:(name,fn)=>events[name]=fn},renderDeadlinePanel(){},initMultiSelect(){},populateDeadlineFilterOptions(){}});
 vm.runInContext(stateCode+'\n'+controlsCode+'\nbindDeadlineFilterControls()',context);
 return {context,element,events};
}
function shared() {
 let value = null;
 const storage = {getItem:()=>value,setItem:(key,v)=>{value=v},removeItem:()=>{value=null}};
 const a=makeWindow(storage), b=makeWindow(storage);
 return {a,b,storage,send(target,key='deadlineAggregateGroupingV1'){target.events.storage({key})}};
}
const state = win => vm.runInContext('({first:deadlineAggregateGrouping,second:deadlineAggregateSecondGrouping,selection:deadlineAggregateSelection,page:deadlineAggregateDatePage,collapsed:deadlineAggregateCollapsed.size})',win.context);
test('external grouping updates clear an active slice and prevent a stale draft from overwriting changes',()=>{
 const {a,b,send}=shared();
 a.element('deadlineAggregateConfig').open=true; a.element('deadlineAggregateConfig').fire('toggle');
 a.element('deadlineAggregateSecond').value='queue';
 vm.runInContext("deadlineAggregateSelection={path:[],day:'2026-12-01'}; deadlineAggregateDatePage=2; deadlineAggregateCollapsed.add('old')",a.context);
 b.element('deadlineGroupByQueue').fire('click'); send(a);
 assert.equal(state(a).first,'queue'); assert.equal(state(a).selection,null); assert.equal(state(a).page,0); assert.equal(state(a).collapsed,0);
 assert.equal(a.element('deadlineAggregateApply').disabled,true); assert.equal(a.element('deadlineAggregateConflict').hidden,false);
 a.element('deadlineAggregateApply').fire('click'); assert.equal(state(a).first,'queue');
 a.element('deadlineAggregateReload').fire('click'); assert.equal(a.element('deadlineAggregateApply').disabled,false); assert.equal(a.element('deadlineAggregateFirst').value,'queue');
 a.element('deadlineAggregateSecond').value='type'; a.element('deadlineAggregateApply').fire('click'); send(b);
 assert.equal(state(b).first,'queue'); assert.equal(state(b).second,'type');
});
test('apply checks storage even before its storage event arrives and clear restores defaults',()=>{
 const {a,b,storage,send}=shared();
 a.element('deadlineAggregateConfig').open=true; a.element('deadlineAggregateConfig').fire('toggle');
 b.element('deadlineGroupByQueue').fire('click');
 a.element('deadlineAggregateApply').fire('click');
 assert.equal(state(a).first,'queue'); assert.equal(a.element('deadlineAggregateApply').disabled,true);
 storage.removeItem(); send(a,null); send(b,null);
 assert.equal(state(a).first,'type'); assert.equal(state(b).first,'type');
});
