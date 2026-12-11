const fs=require('node:fs');const vm=require('node:vm');const test=require('node:test');const assert=require('node:assert/strict');
const code=fs.readFileSync(require('node:path').join(__dirname, '..', 'ui', 'preview-widget-ui.js'),'utf8');
test('settings select supports keyboard, dispatches change and returns focus',()=>{
 let active, wrapper;const changes=[];const document={activeElement:null,addEventListener(){},getElementById(){return null},querySelectorAll(sel){return sel==='.obi-compact-select.open'&&wrapper?.classList.contains('open')?[wrapper]:[]}};
 class Element {
  constructor(tag='span'){this.tagName=tag;this.nodeType=1;this.children=[];this.handlers={};this.attrs={};this.disabled=false;this.hidden=false;this.isConnected=true;this.parent=null;this.className='';const values=new Set();this.classList={add:k=>values.add(k),remove:k=>values.delete(k),contains:k=>values.has(k)};}
  append(...items){items.forEach(item=>{item.parent=this;this.children.push(item)})} replaceChildren(){this.children=[]} setAttribute(k,v){this.attrs[k]=String(v)} getAttribute(k){return this.attrs[k]??null}
  addEventListener(k,f){(this.handlers[k]??=[]).push(f)} emit(k,e={}){for(const f of this.handlers[k]||[])f({target:this,preventDefault(){},stopPropagation(){},...e})}
  focus(){document.activeElement=this;this.emit('focus')} click(){this.emit('click')}
  contains(n){for(let x=n;x;x=x.parent)if(x===this)return true;return false}
  querySelector(sel){return this.querySelectorAll(sel)[0]||null}
  querySelectorAll(sel){let all=[];function visit(n){for(const x of n.children){all.push(x);visit(x)}}visit(this);if(sel==='button:not(:disabled)')return all.filter(x=>x.tagName==='button'&&!x.disabled);if(sel==='[aria-selected="true"]:not(:disabled)')return all.filter(x=>x.attrs['aria-selected']==='true'&&!x.disabled);if(sel==='.obi-compact-select-trigger')return all.filter(x=>x.className==='obi-compact-select-trigger');return []}
  matches(){return false}
 }
 document.createElement=tag=>{const el=new Element(tag);if(tag==='span'&&!wrapper)wrapper=el;return el};
 const select=new Element('select');select.attrs['aria-label']='Сортировка';select.options=[{value:'a',textContent:'Первый',selected:true,disabled:false},{value:'b',textContent:'Второй',selected:false,disabled:false}];
 Object.defineProperty(select,'selectedIndex',{get(){return this.options.findIndex(x=>x.selected)}});Object.defineProperty(select,'value',{get(){return this.options[this.selectedIndex]?.value},set(v){this.options.forEach(o=>o.selected=o.value===v)}});
 select.closest=()=>null;select.insertAdjacentElement=(where,node)=>{node.parent=document.body};select.dispatchEvent=e=>{changes.push(e.type);select.emit(e.type)};
 document.body=new Element('body');document.body.querySelectorAll=()=>[select];document.activeElement=document.body;
 const context={document,window:{addEventListener(){}},localStorage:{getItem(){return null}},MutationObserver:class{observe(){}},Event:class{constructor(type){this.type=type}},console};
 vm.runInNewContext(code,context);const trigger=wrapper.children[0],list=wrapper.children[1];
 assert.equal(select.attrs['aria-hidden'],'true');assert.equal(trigger.children[0].textContent,'Первый');
 let stopped=false;trigger.emit('keydown',{key:'ArrowDown',stopPropagation(){stopped=true}});assert(stopped);assert.equal(trigger.attrs['aria-expanded'],'true');assert.equal(document.activeElement,list.children[0]);
 wrapper.emit('keydown',{key:'ArrowDown'});assert.equal(document.activeElement,list.children[1]);list.children[1].click();
 assert.equal(select.value,'b');assert.deepEqual(changes,['change']);assert.equal(trigger.children[0].textContent,'Второй');assert.equal(document.activeElement,trigger);
 trigger.click();wrapper.emit('keydown',{key:'Escape'});assert.equal(trigger.attrs['aria-expanded'],'false');assert.equal(document.activeElement,trigger);
 let prevented=false,stoppedNative=false;select.emit('click',{preventDefault(){prevented=true},stopPropagation(){stoppedNative=true}});
 assert(prevented&&stoppedNative);assert(wrapper.classList.contains('open'));assert.equal(trigger.attrs['aria-expanded'],'true');
});
