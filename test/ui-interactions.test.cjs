const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const base = require('node:path').join(__dirname, '..', 'ui') + require('node:path').sep;
const source = fs.readFileSync(base+'source.js','utf8');
test('operator pickers support arrows, Escape and delayed search without losing focus', () => {
  const code=source.slice(source.indexOf('const pendingOperatorNavigation ='),source.indexOf('function renderOperatorDropdownItems('));
  const doc={activeElement:null,getElementById:id=>({opInputDeadline:input,opDdDeadline:dropdown}[id])};
  const classes=new Set(['open']);let options=[],requests=0;
  const input={id:'opInputDeadline',dataset:{},value:'',focus(){doc.activeElement=this},closest:()=>wrap};
  const dropdown={classList:{contains:x=>classes.has(x),remove:x=>classes.delete(x)},querySelectorAll:()=>options,querySelector:()=>null};
  const wrap={querySelector:s=>s==='.op-picker-input'?input:dropdown};
  const makeOption=name=>({name,focus(){doc.activeElement=this},closest:()=>wrap});
  const a=makeOption('a'),b=makeOption('b');options=[a,b];doc.activeElement=input;
  const ctx=vm.createContext({document:doc,requestOperatorsSearch(){requests++}});vm.runInContext(code,ctx);
  function key(target,key){let prevented=false,stopped=false;ctx.handleOperatorPickerKeys({target,key,preventDefault(){prevented=true},stopPropagation(){stopped=true}});return {prevented,stopped};}
  assert(key(input,'ArrowDown').prevented);assert.equal(doc.activeElement,a);
  key(a,'ArrowDown');assert.equal(doc.activeElement,b);key(b,'ArrowUp');assert.equal(doc.activeElement,a);
  key(a,'End');assert.equal(doc.activeElement,b);key(b,'Home');assert.equal(doc.activeElement,a);
  const esc=key(a,'Escape');assert(esc.prevented&&esc.stopped);assert.equal(doc.activeElement,input);assert(!classes.has('open'));
  options=[];key(input,'ArrowDown');assert.equal(requests,1);classes.add('open');options=[a,b];ctx.focusPendingOperatorOption('Deadline');assert.equal(doc.activeElement,a);
});
test('operator choices are native buttons and escape imported labels', () => {
  const section=source.slice(source.indexOf('function renderOperatorDropdownItems('),source.indexOf('function openPushModalForAlertIds('));
  const dropdown={innerHTML:'',classList:{add(){}}};const state={selectedOperator:null};
  const ctx=vm.createContext({ASSIGN_STATE:{Deadline:state},document:{getElementById:()=>dropdown},focusPendingOperatorOption(){},pendingOperatorNavigation:new WeakMap(),escapeHtml:x=>String(x).replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')});
  vm.runInContext(section,ctx);ctx.renderOperatorDropdownItems('Deadline',[{id:1,fullName:'<script>x</script>',upn:'x'}]);
  assert.match(dropdown.innerHTML,/<button type="button" class="op-dd-option/);assert(!dropdown.innerHTML.includes('<script>'));assert(dropdown.innerHTML.includes('&lt;script&gt;'));
});
test('group names are escaped and layout keeps controls on one line', () => {
  const start=source.indexOf('    html += `<tr class="group-row">');const end=source.indexOf('</tr>`;',start)+7;const segment=source.slice(start,end);
  const name='<img src=x onerror=alert(1)>',ctx={html:'',isCol:true,isExec:false,g:{groupName:name,all:[],noMark:[],withMarks:[],byMark:{}},sortedUsers:[],dateRu:'x',isGroupTypesExpanded:false,groupRequestKey:'',isGroupRequestsExpanded:false,escapeHtml:x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),detailControls:()=>'',makeDrillCell:()=>'',renderBreakdownCells:()=>'',mode:'registrars'};
  vm.createContext(ctx);vm.runInContext(segment,ctx);assert(!ctx.html.includes(name));assert(ctx.html.includes('&lt;img'));assert(ctx.html.includes('class="group-line"'));
  const css=fs.readFileSync(base+'preview-compact-obi.css','utf8');assert.match(css,/\.group-line\s*\{[^}]*display:\s*flex;[^}]*white-space:\s*nowrap/s);assert.match(css,/\.group-name\s*\{[^}]*text-overflow:\s*ellipsis/s);
});
test('dark chevrons and all three export controls use the intended styles and header placement', () => {
  const html=fs.readFileSync(base+'source.html','utf8'),css=fs.readFileSync(base+'preview-compact-obi.css','utf8');
  assert(!html.includes('<span class="brand-logo"'));assert.match(css,/body\[data-theme="dark"\][^{]*o3-field-arrow[^}]*brightness\(0\) invert\(1\)/s);
  const top=html.slice(html.indexOf('<header class="header-row">'),html.indexOf('</header>'));
  assert.doesNotMatch(top,/Скачать CSV/);
  for(const [settings,button] of [['exConfigure','exBtnCsv'],['rgConfigure','rgBtnCsv'],['detailGroupingOpen','btnCsvDeadline'],['exDocSettings','exDocCsv'],['rgDocSettings','rgDocCsv']]){
    const pos=html.indexOf('id="'+settings+'"');
    assert.ok(pos>0);
    const heading=html.slice(pos,html.indexOf('</div>',pos));
    assert.ok(heading.includes('id="'+button+'"'));
    assert.match(heading,/table-export.*Скачать CSV<\/button>/);
  }
});
