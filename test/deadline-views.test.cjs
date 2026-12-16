const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = readFileSync(join(__dirname, '..', 'sidepanel.js'), 'utf8');
const section = source.slice(source.indexOf('// Настройки представлений живут'), source.indexOf('function renderDeadlineAggregate('));
function context() {
  const ctx = vm.createContext({localStorage:{getItem:()=>null,setItem(){}}, console, Intl,
    deadlineDay: x => new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Moscow'}).format(new Date(x)),
    formatDeadlineDateTime: x => x || '—', formatDateTimeRu: x => x || '—', formatHeadingRu: x => x || '—',
    getLegalEntity: d => d.documentName || '', formatTicketStatusRu:x => x || '—', getDocType:d => d.documentTypeName || 'Не указан',
    getQueueName:d => d.ticket?.queue?.name || 'Без очереди', getOperatorUpn:d => d.ticket?.operator?.upn || '', getCreatorUpn:d => d.ticket?.creator || '',
    getOperatorLabel:d=>d.ticket?.operator?.upn || 'Не назначен',getCreatorLabel:d=>d.ticket?.creator || 'Не указан',getMarksArray:()=>[],
    getOrigin:d=>d.origin || 'Не указано', formatOriginRu:x=>({EMAIL:'Email',CHANNEL_INTERNAL_REQUEST:'Внутренний запрос'}[x]||x),
    getDocumentId:d=>String(d.id || d.ID || ''), getCrmRecordUrl:d=>d.id || d.ID ? 'https://crm.bank.ozon.ru/sed/document/'+(d.id || d.ID) : '',
    escapeHtml:x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    buildPersonActionButtonsHtml:()=>'', ASSIGN_STATE:{Deadline:{selectedAlertIds:new Set()}},DOC_ICON_SVG:'',ASSIGN_ICON_SVG:'A',BELL_ICON_SVG:'B'});
  const helpers=source.slice(source.indexOf('function deadlineGroup('), source.indexOf('function deadlineMatchesSelection('));
  vm.runInContext(helpers+'\n'+section,ctx); return ctx;
}
test('detail level shortcuts fold every branch, then restore documents',()=>{
 const c=context();
 const docs=[{documentTypeName:'A',ticket:{queue:{name:'Q'}}},{documentTypeName:'B',ticket:{queue:{name:'Q'}}}];
 const keys=['type','queue'];
 const render=()=>c.deadlineGroupRows(docs,keys,()=>'<doc>');
 c.setDetailDepth(docs,keys,1);
 assert.equal((render().match(/aria-expanded="false"/g)||[]).length,2);
 assert.doesNotMatch(render(),/data-depth="1"|<doc>/);
 c.token=render().match(/data-deadline-collapse="([^"]+)"/)[1];
 vm.runInContext('deadlineCollapsedGroups.delete(token)',c);
 assert.match(render(),/data-depth="1"/);
 assert.doesNotMatch(render(),/<doc>/);
 c.setDetailDepth(docs,keys,2);
 assert.equal((render().match(/data-depth="1"/g)||[]).length,2);
 assert.doesNotMatch(render(),/<doc>/);
 c.setDetailDepth(docs,keys,3);
 assert.equal((render().match(/<doc>/g)||[]).length,2);
 assert.equal(c.detailDepthLinks([],true),'Без группировки');
 assert.equal((c.detailDepthLinks(['type'],false).match(/disabled/g)||[]).length,2);
});
test('sort order is independent, stable, and missing dates stay last in either direction',()=>{
 const c=context(); c.docs=[{id:'empty'},{id:'first',deadline:'2026-01-02T00:00:00Z'},{id:'tie',deadline:'2026-01-02T00:00:00Z'},{id:'older',deadline:'2026-01-01T00:00:00Z'}];
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id).join(',')",c),'older,first,tie,empty');
 vm.runInContext("deadlineViewSettings.cards.direction='desc'",c);
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'cards').map(d=>d.id).join(',')",c),'first,tie,older,empty');
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id).join(',')",c),'older,first,tie,empty');
});
test('deadline sort uses Moscow calendar days and stable IDs, not hidden times',()=>{
 const c=context();c.docs=[
  {id:'z',deadline:'2026-12-10T21:00:00Z'},
  {id:'a',deadline:'2026-12-11T19:00:00Z'},
  {id:'p',deadline:'2026-12-10T20:59:00Z'},
  {id:'bad',deadline:'invalid'}
 ];
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id).join(',')",c),'p,a,z,bad');
 vm.runInContext("deadlineViewSettings.table.direction='desc'",c);
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id).join(',')",c),'a,z,p,bad');
});
test('invalid ticket numbers sort after valid numbers in both directions',()=>{
 const c=context(); c.docs=[{id:'one',ticket:{id:100}},{id:'two',ticket:{id:'abc'}},{id:'three',ticket:{id:2}}];
 vm.runInContext("deadlineViewSettings.table.sort='ticket'",c);
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id).join(',')",c),'three,one,two');
 vm.runInContext("deadlineViewSettings.table.direction='desc'",c);
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id).join(',')",c),'one,three,two');
});
test('deadline table exposes four sorting buttons and announces the active direction',()=>{
 const c=context();c.docs=[{id:'one',ticket:{id:5}}];
 vm.runInContext("deadlineViewSettings.table.sort='origin'; deadlineViewSettings.table.direction='desc'",c);
 const html=vm.runInContext("renderDeadlineDetailsTable(docs,'Deadline')",c);
 for(const field of ['deadline','type','queue','origin']) assert.match(html,new RegExp(`data-deadline-sort="${field}"`));
 assert.match(html,/<th[^>]*deadline-column-origin[^>]*aria-sort="descending"/);
 assert.equal((html.match(/aria-sort=/g)||[]).length,1);
});
test('group identity uses source origin and source upn, independent of display names',()=>{
 const c=context();c.docs=[
 {id:'one',origin:'CHANNEL_INTERNAL_REQUEST',ticket:{id:5,operator:{upn:' A@ozon.ru '}}},
 {id:'two',origin:'Внутренний запрос',ticket:{id:5,operator:{upn:'a@ozon.ru'}}},
 {id:'three',origin:'Не указано',ticket:{id:6,operator:{upn:'b@ozon.ru'}}},
 {id:'four',ticket:{id:7}}
 ];
 assert.equal(vm.runInContext("deadlineGroupIdentity('operator',docs[0])",c),'a@ozon.ru');
 assert.equal(vm.runInContext("deadlineGroupIdentity('operator',docs[1])",c),'a@ozon.ru');
 assert.notEqual(vm.runInContext("deadlineGroupIdentity('operator',docs[1])",c),vm.runInContext("deadlineGroupIdentity('operator',docs[2])",c));
 assert.notEqual(vm.runInContext("deadlineGroupIdentity('origin',docs[2])",c),vm.runInContext("deadlineGroupIdentity('origin',docs[3])",c));
 assert.equal(vm.runInContext("deadlineGroupLabel('origin',docs[0])",c),'Внутренний запрос');
 vm.runInContext("deadlineViewSettings.table.groups=['origin','operator']",c);
 const html=vm.runInContext("renderDeadlineDetailsTable(docs,'Deadline')",c);
 assert.equal((html.match(/data-card-alert-id=/g)||[]).length,4);
 assert.match(html,/Внутренний запрос \(CHANNEL_INTERNAL_REQUEST\)/);
 assert.match(html,/Внутренний запрос \(значение CRM\)/);
 assert.match(html,/Не указано \(нет значения\)/);
 assert.match(html,/Не указано \(значение CRM\)/);
 const one=vm.runInContext("renderDeadlineDetailsTable([docs[0]],'Deadline')",c);
 assert.doesNotMatch(one,/Внутренний запрос \(CHANNEL_INTERNAL_REQUEST\)/);
});
test('missing or unsafe ticket IDs are not selectable, and field values are escaped',()=>{
 const c=context();c.docs=[{id:'one',documentName:'<script>x</script>',origin:'<img>',ticket:{id:0}},{id:'two',ticket:{id:-3}},{id:'three',ticket:{id:12}}];
 const table=vm.runInContext("renderDeadlineDetailsTable(docs,'Deadline')",c);
 assert.equal((table.match(/data-doc-check=/g)||[]).length,1);
 assert.equal((table.match(/data-single-assign=/g)||[]).length,1);
 assert.ok(!table.includes('<script>')); assert.ok(!table.includes('<img>'));
 assert.match(table,/&lt;script&gt;/);
 const cards=vm.runInContext("renderDeadlineCardsList(docs,'Deadline')",c);
 assert.equal((cards.match(/data-doc-check=/g)||[]).length,1);
});
test('settings normalize invalid fields and preserve independent view preferences',()=>{
 const c=context();
 const result=vm.runInContext("normalizeDeadlineSettings({view:'cards',table:{fields:['type','type','bad'],groups:['queue','bad','queue'],sort:'bad'},cards:{fields:['origin'],sort:'created',direction:'desc'}})",c);
 assert.equal(JSON.stringify(result.table.fields),'["document","actions","type"]');
 assert.equal(JSON.stringify(result.table.groups),'["queue"]');
 assert.equal(result.table.sort,'deadline'); assert.equal(result.cards.sort,'created');assert.equal(result.cards.direction,'desc');
});

test('unverified fallback profiles cannot misidentify the executor or registrar',()=>{
 const c=context(); c.doc={ticket:{operator:{upn:'first@ozon.ru'},creator:'second@ozon.ru'},operatorInfo:{fullName:'Wrong person'},creatorInfo:{upn:'another@ozon.ru',fullName:'Another wrong person'}};
 assert.equal(vm.runInContext("deadlineFieldText('operator',doc)",c),'first@ozon.ru');
 assert.equal(vm.runInContext("deadlineFieldText('creator',doc)",c),'second@ozon.ru');
 c.doc.operatorInfo.upn='FIRST@ozon.ru'; c.doc.operatorInfo.fullName='Confirmed'; c.doc.operatorInfo.groupName='Operations';
 assert.equal(vm.runInContext("deadlineFieldText('operator',doc)",c),'Confirmed (first@ozon.ru) · Operations');
});

test('equal sort values use document IDs regardless of input order',()=>{
 const c=context();c.docs=[{id:'doc-20',deadline:'2026-01-02T00:00:00Z'},{id:'doc-3',deadline:'2026-01-02T00:00:00Z'},{deadline:'2026-01-02T00:00:00Z',heading:'first-empty'},{deadline:'2026-01-02T00:00:00Z',heading:'second-empty'}];
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id||d.heading).join(',')",c),'doc-3,doc-20,first-empty,second-empty');
 vm.runInContext('docs = [docs[1],docs[0],docs[2],docs[3]]',c);
 assert.equal(vm.runInContext("deadlineSortedDocs(docs,'table').map(d=>d.id||d.heading).join(',')",c),'doc-3,doc-20,first-empty,second-empty');
});
test('operator enrichment accepts only the exact matching UPN',async()=>{
 const injector=readFileSync(join(__dirname,'..','injector.js'),'utf8');
 const part=injector.slice(injector.indexOf('  function getOperatorDetails('),injector.indexOf('  function getTicketDetails('));
 let items=[{upn:'someone@ozon.ru',fullName:'Someone',groupId:'g'}];
 const c=vm.createContext({operatorPromiseCache:new Map(),OPERATOR_API_URL:'https://test',logRequestFilter(){},encodeURIComponent,buildCleanHeaders:()=>({}),getGroupName:async()=> 'Operations',safeFetch:async()=>({ok:true,json:async()=>({items})})});
 vm.runInContext(part,c);
 const fallback=await vm.runInContext("getOperatorDetails('expected@ozon.ru')",c);
 assert.equal(fallback.upn,undefined); assert.equal(fallback.fullName,''); assert.equal(fallback.operatorId,null);
 items=[{upn:'EXPECTED2@ozon.ru',fullName:'Correct',groupId:'g'}];
 const exact=await vm.runInContext("getOperatorDetails('expected2@ozon.ru')",c);
 assert.equal(exact.upn,'EXPECTED2@ozon.ru'); assert.equal(exact.groupName,'Operations');
});

test('document and action columns can be reordered without losing their mandatory controls',()=>{
 const c=context();c.docs=[{id:'one',documentName:'One',ticket:{id:5}}];
 vm.runInContext("deadlineViewSettings.table.fields=['heading','actions','document']",c);
 const html=vm.runInContext("renderDeadlineDetailsTable(docs,'Deadline')",c);
 assert.ok(html.indexOf('deadline-column-heading') < html.indexOf('deadline-column-actions'));
 assert.ok(html.indexOf('deadline-column-actions') < html.indexOf('deadline-column-document'));
 assert.match(html,/data-single-assign=/);assert.match(html,/href="https:\/\/crm/);
 vm.runInContext("deadlineViewSettings.cards.fields=['actions','heading','document']",c);
 const card=vm.runInContext("renderDeadlineCardsList(docs,'Deadline')",c);
 assert.ok(card.indexOf('data-single-assign=') < card.indexOf('Направление'));
 assert.ok(card.indexOf('Направление') < card.indexOf('href="https://crm'));
});

test('detail groups share trimmed raw identities and disambiguate missing and literal placeholders',()=>{
 const c=context(); c.docs=[{id:'one'}, {id:'two',documentTypeName:' Не указан ',ticket:{queue:{name:' Без очереди '}}}, {id:'three',documentTypeName:' ',ticket:{queue:{name:' '}}}, {id:'four',documentTypeName:' Письмо ',ticket:{queue:{name:' Отдел '}}}, {id:'five',documentTypeName:'Письмо',ticket:{queue:{name:'Отдел'}}}];
 for (const key of ['type','queue']) {
  c.key=key;
  assert.equal(vm.runInContext('deadlineGroupIdentity(key,docs[0])',c),'');
  assert.equal(vm.runInContext('deadlineGroupIdentity(key,docs[0])',c),vm.runInContext('deadlineGroupIdentity(key,docs[2])',c));
  assert.notEqual(vm.runInContext('deadlineGroupIdentity(key,docs[0])',c),vm.runInContext('deadlineGroupIdentity(key,docs[1])',c));
  assert.equal(vm.runInContext('deadlineGroupIdentity(key,docs[3])',c),vm.runInContext('deadlineGroupIdentity(key,docs[4])',c));
  assert.notEqual(vm.runInContext('deadlineGroupLabel(key,docs[0])',c),vm.runInContext('deadlineGroupLabel(key,docs[1])',c));
 }
});

test('registrar documents use independent fields, sort and collapse without assignment controls',()=>{
  const c=context();
  c.docs=[{id:'one',createdAt:'2026-12-11',ticket:{creator:'a'}},{id:'two',createdAt:'2026-12-12',ticket:{creator:'a'}}];
  vm.runInContext("const cfg={table:{fields:['document','created'],sort:'created',direction:'desc',groups:['creator']}}; const closed=new Set()",c);
  const html=vm.runInContext("renderDeadlineDetailsTable(docs,'Registrars',cfg,closed)",c);
  assert.match(html,/colspan="2"/);
  assert.match(html,/aria-sort="descending"/);
  assert.ok(html.indexOf('/two')<html.indexOf('/one'));
  assert.doesNotMatch(html,/data-doc-check|data-single-assign|data-column="selection"/);
  vm.runInContext('setDetailDepth(docs,cfg.table.groups,1,closed)',c);
  assert.doesNotMatch(vm.runInContext("renderDeadlineDetailsTable(docs,'Registrars',cfg,closed)",c),/class="doc-card/);
  assert.equal(vm.runInContext('deadlineCollapsedGroups.size',c),0);
});
test('registrar shortcuts close all descendants and preserve other groups',()=>{
  const c=context();
  c.getCreatorGroup=d=>d.group;
  c.STATE={registrars:{docs:[{group:'A',ticket:{creator:'a'}},{group:'B',ticket:{creator:'b'}}]}};
  vm.runInContext(source.slice(source.indexOf('const rgNames ='),source.indexOf('function rgUpdate()')),c);
  vm.runInContext("rgExpand(2);rgCloseBranch('/A')",c);
  assert.equal(vm.runInContext("Array.from(rgOpen).join(',')",c),'/B,/B/b');
  vm.runInContext("rgExpand(0)",c);
  assert.equal(vm.runInContext('rgOpen.size',c),0);
});

test('executor detail rows show request identity, category and theme independently of documents',()=>{
 const c=context();
 c.getInternalRequestId=d=>d.internalRequestId;
 c.getInternalRequestTheme=d=>d.theme;
 c.docs=[{isInternalRequest:true,internalRequestId:95101,categoryName:'Обращения',theme:'Регистрация',ticket:{status:'ASSIGNED'}}];
 const html=vm.runInContext("renderDeadlineDetailsTable(docs,'Executors',{table:{fields:['document','type','status'],sort:'type',direction:'asc',groups:['type']}},new Set())",c);
 assert.match(html,/Запрос №95101/);
 assert.match(html,/Обращения · Регистрация/);
 assert.doesNotMatch(html,/data-doc-check|data-single-assign/);
});

test('report CSV serializes only the selected records and distinguishes requests from registrations',()=>{
 const c=context();
 let result;
 Object.assign(c,{Blob,URL:{createObjectURL:blob=>{result={blob};return 'blob:test'}},
   document:{createElement:()=>({click(){result.name=this.download;}})},
   getInternalRequestId:d=>d.internalRequestId,getInternalRequestTheme:d=>d.theme,
   getOperatorGroup:()=>'',getCreatorGroup:()=>'',getDocumentResult:d=>d.resultName});
 vm.runInContext(source.slice(source.indexOf('function downloadCsv('),source.indexOf('function exportAlertDocsCsv('))+
   source.slice(source.indexOf('function exportReportList('),source.indexOf("document.getElementById('btnDrCsv').onclick")),c);
 c.exportReportList([{isInternalRequest:true,internalRequestId:95101,categoryName:'Обращения',theme:'Регистрация'}],'executors');
 assert.equal(result.name,'sed_executors_requests.csv');
 const requests=result.blob;
 c.exportReportList([{id:'doc-1',documentName:'ОБ-10421',resultName:'Проверено'}],'registrars');
 assert.equal(result.name,'sed_registrars_documents.csv');
 return Promise.all([requests.text(),result.blob.text()]).then(([req,docs])=>{
   assert.match(req,/95101.*Обращения.*Регистрация/);
   assert.match(docs,/ОБ-10421.*Проверено/);
   assert.doesNotMatch(docs,/95101/);
   assert.equal(docs.split('\r\n').length,2);
 });
});

test('fresh deadline data closes both trees through every depth, preserving flat rows',()=>{
  const c=context();
  Object.assign(c,{deadlineAggregateGrouping:'type',deadlineAggregateSecondGrouping:'queue',
    deadlineAggregateThirdGrouping:'origin',deadlineAggregateCollapsed:new Set(['old']),
    deadlinePathKey:JSON.stringify});
  const docs=[{documentTypeName:'A',ticket:{queue:{name:'Q'}},origin:'EMAIL'}];
  vm.runInContext("deadlineViewSettings.table.groups=['type','queue']",c);
  const rows=()=>c.deadlineGroupRows(docs,['type','queue'],()=>'<doc>');
  for(let i=0;i<2;i++){
    c.collapseDeadlineTables(docs);
    assert.deepEqual([...c.deadlineAggregateCollapsed].map(k=>JSON.parse(k).length),[1,2]);
    assert.doesNotMatch(rows(),/data-depth="1"|<doc>/);
    c.token=rows().match(/data-deadline-collapse="([^"]+)"/)[1];
    vm.runInContext('deadlineCollapsedGroups.delete(token)',c);
    assert.match(rows(),/data-depth="1"/);
    assert.doesNotMatch(rows(),/<doc>/);
    c.deadlineAggregateCollapsed.clear();
    c.setDetailDepth(docs,['type','queue'],3);
  }
  assert.equal(c.deadlineGroupRows(docs,[],()=>'<doc>'),'<doc>');
});

test('each report clears its own summary, totals and grouped detail on reload',()=>{
  const c=context();
  const ex={docs:[{documentTypeName:'A'}],groupsExpandedByDefault:true,totalDocTypesExpanded:true,
    totalRequestThemesExpanded:true,allUsersExpanded:true,groupExpansion:new Map([['A',true]])};
  for(const key of ['expandedUsers','expandedGroupDocTypes','expandedGroupRequestThemes','expandedUserRequestThemes'])ex[key]=new Set(['old']);
  const rg={docs:[{documentTypeName:'B'}]};
  const detail=()=>({closed:new Set(),collapse(docs){c.setDetailDepth(docs,['type'],1,this.closed)}});
  Object.assign(c,{STATE:{executors:ex,registrars:rg},rgOpen:new Set(['A']),rgTypes:new Set(['total']),
    rgView:{levels:['group']},executorDetails:detail(),registrarDetails:detail(),rawAssignedDocs:[{documentTypeName:'C'}],
    rawHoldDocs:[],rawClosedInternalRequestDocs:[],rawInternalRequestsInWork:[],rawInternalRequestsOnHold:[]});
  vm.runInContext(source.slice(source.indexOf('function setAllGroupsExpanded('),source.indexOf('const rgNames ='))+
    source.slice(source.indexOf('function rgExpand('),source.indexOf('function rgUpdate(')),c);
  c.collapseReportTables('registrars');
  assert.equal(c.rgOpen.size+c.rgTypes.size,0);
  assert.equal(c.registrarDetails.closed.size,1);
  assert.equal(ex.groupsExpandedByDefault,true);
  c.collapseReportTables('executors');
  assert.equal(c.executorDetails.closed.size,2);
  for(const [key,value] of Object.entries(ex))if(key!=='docs')assert.equal(typeof value==='boolean'?value:value.size,typeof value==='boolean'?false:0,key);
});

test('executor detail dates are independent, sortable and absent from other reports',()=>{
 const c=context();
 const part=source.slice(source.indexOf('function rgDetailDefaults()'),source.indexOf('let rgDetails=readRgDetails()'));
 c.prefix='ex';c.rgDetailKey='settings';
 vm.runInContext(part,c);
 const cfg=c.readRgDetails();
 assert.deepEqual(Array.from(cfg.table.fields.slice(5,8)),['created','closed','updated']);
 const a={id:1,ticket:{closedAt:'2026-12-10T09:00:00Z'},updatedAt:'2026-12-11T10:00:00Z'};
 const b={id:2,updatedAt:'2026-12-09T08:00:00Z'};
 assert.equal(c.deadlineFieldText('closed',a),a.ticket.closedAt);
 assert.equal(c.deadlineFieldText('closed',b),'—');
 assert.equal(c.deadlineFieldText('updated',a),a.updatedAt);
 assert.equal(c.deadlineFieldText('closed',{internalRequestClosedAt:a.ticket.closedAt}),a.ticket.closedAt);
 cfg.table.direction='asc';
 cfg.table.sort='closed';assert.equal(c.deadlineSortedDocs([b,a],'table',cfg)[0].id,1);
 cfg.table.sort='updated';assert.equal(c.deadlineSortedDocs([a,b],'table',cfg)[0].id,2);
 const old={table:{fields:['document','queue'],groups:['type']}};
 c.localStorage.getItem=()=>JSON.stringify(old);
 assert.deepEqual(Array.from(c.readRgDetails().table.fields),['document','closed','updated','queue']);
 old.dateColumnsVersion=1;
 assert.deepEqual(Array.from(c.readRgDetails().table.fields),['document','queue']);
 c.prefix='rg';
 assert.ok(!c.rgDetailDefaults().table.fields.includes('closed'));
 for(const tab of ['fields','sort']){
   assert.doesNotMatch(c.deadlineSettingsMarkup(c.rgDetailDefaults(),tab,'',false,true,{prefix:'rg'}),/Дата изменения|Дата закрытия/);
   assert.match(c.deadlineSettingsMarkup(cfg,tab,'',false,true,{prefix:'ex'}),/Дата изменения/);
 }
});
