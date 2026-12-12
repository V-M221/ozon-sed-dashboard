const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'sidepanel.js'), 'utf8');
const groupCode = source.slice(source.indexOf('function deadlineGroup('), source.indexOf('function moscowDate('));
const renderCode = source.slice(source.indexOf('function renderDeadlineAggregate('), source.indexOf('function renderDeadlinePanel()'));
function setup() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', hidden: false, disabled: false,
      attrs: {}, setAttribute(k,v) { this.attrs[k] = v; }, querySelector(s) { return element(id + s); } });
    return elements.get(id);
  }
  const ctx = {
    document: { getElementById: element },
    NO_DEADLINE: '__NO_DEADLINE__', DEADLINE_DATE_PAGE_SIZE: 14,
    deadlineAggregateGrouping: 'type', deadlineAggregateSecondGrouping: 'queue', deadlineAggregateThirdGrouping: '',
    deadlineAggregateSelection: null, deadlineAggregateDatePage: 0, deadlineAggregateCollapsed: new Set(),
    deadlineDay(value) { return value || '__NO_DEADLINE__'; },
    getDocType(doc) { return doc.type || 'Не указан'; },
    getQueueName(doc) { return doc.queue || 'Без очереди'; },
    getOrigin(doc) { return doc.origin || ''; },
    formatOriginRu(value) { return ({EMAIL: 'Email', CHANNEL_INTERNAL_REQUEST: 'Внутренний запрос'})[value] || value || 'Не указано'; },
    formatYMDToRu(day) { return day.split('-').reverse().join('.'); },
    escapeHtml(value) { return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); }
  };
  vm.createContext(ctx);
  vm.runInContext(groupCode + '\n' + renderCode, ctx);
  return { ctx, element };
}
const documents = [
  { type:'Письмо', queue:'A', deadline:'2026-12-01' },
  { type:'Письмо', queue:'B', deadline:'2026-12-01' },
  { type:'Письмо', queue:'A', deadline:'2026-12-02' },
  { type:'Договор', queue:'A', deadline:'2026-12-02' },
  { type:'Договор', queue:'A', deadline:null }
].map(d => ({...d, documentTypeName:d.type, ticket:{queue:{name:d.queue}}}));
test('active aggregate path disambiguates origins with the same displayed name', () => {
  const {ctx, element} = setup();
  const docs = ['EMAIL', 'Email', '', 'Не указано'].map(origin => ({origin, deadline:'2026-12-01'}));
  ctx.deadlineAggregateGrouping='origin'; ctx.deadlineAggregateSecondGrouping='';
  for (const [value,label] of [['EMAIL','Email (EMAIL)'], ['Email','Email (значение CRM)'], ['', 'Не указано (нет значения)'], ['Не указано','Не указано (значение CRM)']]) {
    ctx.deadlineAggregateSelection={path:[{kind:'origin',value}],day:null};
    ctx.renderDeadlineAggregate(docs,true,'',false,1);
    assert.equal(element('deadlineAggregateSelection').textContent,label+' · За весь период (1)');
  }
});
test('nested grouping counts every document once and supports both ordering directions', () => {
  const {ctx} = setup();
  for (const [first,second] of [['type','queue'], ['queue','type']]) {
    const result = ctx.buildDeadlineAggregate(documents, first, second);
    assert.equal(result.total, 5);
    assert.equal([...result.dateTotals.values()].reduce((a,b)=>a+b,0), 5);
    assert.equal(result.rows.reduce((a,row)=>a+row.total,0), 5);
    for (const row of result.rows) assert.equal(row.children.reduce((a,child)=>a+child.total,0),row.total);
    assert.equal(result.dates.at(-1), '__NO_DEADLINE__');
  }
  const single = ctx.buildDeadlineAggregate(documents, 'queue', '');
  assert.equal(single.rows.find(row=>row.value==='A').total,4);
  assert.equal(single.rows.find(row=>row.value==='A').children.length,0);
});
test('row, cell and date-total selection match their exact path and day', () => {
  const {ctx} = setup();
  const path = [{kind:'type',value:'Письмо'},{kind:'queue',value:'A'}];
  assert.equal(documents.filter(d=>ctx.deadlineMatchesSelection(d,{path,day:null})).length,2);
  assert.equal(documents.filter(d=>ctx.deadlineMatchesSelection(d,{path,day:'2026-12-01'})).length,1);
  assert.equal(documents.filter(d=>ctx.deadlineMatchesSelection(d,{path:[],day:'2026-12-02'})).length,2);
  assert.equal(documents.filter(d=>ctx.deadlineMatchesSelection(d,{path:[],day:'__NO_DEADLINE__'})).length,1);
});
test('totals cover all dates on every date page; partial-data message survives', () => {
  const {ctx,element} = setup();
  const docs = Array.from({length:16}, (_,i)=>({documentTypeName:'A',ticket:{queue:{name:'X'}},deadline:`2026-12-${String(i+1).padStart(2,'0')}`}));
  ctx.renderDeadlineAggregate(docs,true,'',true);
  assert.match(element('deadlineAggregateStatus').textContent,/часть/);
  assert.equal(element('deadlineAggregatePagination').hidden,false);
  assert.match(element('deadlineAggregateTablethead').innerHTML,/14\.12\.2026/);
  assert.doesNotMatch(element('deadlineAggregateTablethead').innerHTML,/16\.12\.2026/);
  assert.match(element('deadlineAggregateTabletbody').innerHTML,/Все документы за период: 16/);
  assert.match(element('deadlineAggregateTabletbody').innerHTML,/A, всего за период: 16/);
  ctx.deadlineAggregateDatePage=1;
  ctx.renderDeadlineAggregate(docs,true,'',true);
  assert.match(element('deadlineAggregateTablethead').innerHTML,/16\.12\.2026/);
  assert.match(element('deadlineAggregateTabletbody').innerHTML,/Все документы за период: 16/);
  assert.match(element('deadlineAggregateTabletbody').innerHTML,/A, всего за период: 16/);
  assert.match(element('deadlineAggregateTabletbody').innerHTML,/Всего за 16\.12\.2026: 1/);
});

test('missing, literal placeholders and trimmed values have identical distinct aggregate and slice keys', () => {
  const {ctx} = setup();
  const docs = [
    {deadline:'2026-12-01'},
    {documentTypeName:' Не указан ',ticket:{queue:{name:' Без очереди '}},deadline:'2026-12-01'},
    {documentTypeName:'  Письмо ',ticket:{queue:{name:' Отдел '}},deadline:'2026-12-01'},
    {documentTypeName:'Письмо',ticket:{queue:{name:'Отдел'}},deadline:'2026-12-01'},
    {documentTypeName:'   ',ticket:{queue:{name:' '}},deadline:'2026-12-01'}
  ];
  for (const kind of ['type','queue']) {
    const result = ctx.buildDeadlineAggregate(docs,kind,'');
    assert.equal(result.rows.length,3);
    assert.deepEqual(Array.from(result.rows, row => row.total).sort(),[1,2,2]);
    for (const row of result.rows) assert.equal(docs.filter(d=>ctx.deadlineMatchesSelection(d,{path:[{kind,value:row.value}],day:null})).length,row.total);
    const labels = result.rows.map(row => ctx.deadlineAggregateGroupLabel(kind,row.value));
    assert.equal(new Set(labels).size,3);
  }
});

test('all grouping orders preserve every document and every three-level slice', () => {
  const {ctx} = setup();
  const docs = [
    {documentTypeName:'Письмо', ticket:{queue:{name:'А'}}, origin:'EMAIL', deadline:'2026-12-01'},
    {documentTypeName:'Письмо', ticket:{queue:{name:'А'}}, origin:'Email', deadline:'2026-12-02'},
    {documentTypeName:'Письмо', ticket:{queue:{name:'Б'}}, deadline:'2026-12-02'},
    {documentTypeName:'Письмо', ticket:{queue:{name:'Б'}}, origin:'Не указано', deadline:'2026-12-03'},
    {documentTypeName:'Договор', ticket:{queue:{name:'А'}}, origin:'EMAIL', deadline:null}
  ];
  for (const order of [['type','queue','origin'],['type','origin','queue'],['queue','type','origin'],['queue','origin','type'],['origin','type','queue'],['origin','queue','type']]) {
    const result = ctx.buildDeadlineAggregate(docs,...order);
    assert.equal(result.total,5);
    function check(rows, depth, path) {
      for (const row of rows) {
        const next = [...path,{kind:order[depth],value:row.value}];
        assert.equal(docs.filter(d=>ctx.deadlineMatchesSelection(d,{path:next,day:null})).length,row.total);
        if (depth < 2) { assert.equal(row.children.reduce((sum,c)=>sum+c.total,0),row.total); check(row.children,depth+1,next); }
        else assert.equal(row.children.length,0);
      }
    }
    check(result.rows,0,[]);
  }
  ctx.deadlineAggregateGrouping='origin'; ctx.deadlineAggregateSecondGrouping=''; ctx.deadlineAggregateThirdGrouping='';
  ctx.renderDeadlineAggregate(docs,true,'',false);
  const html=ctx.document.getElementById('deadlineAggregateTabletbody').innerHTML;
  assert.match(html,/Email \(EMAIL\)/); assert.match(html,/Email \(значение CRM\)/);
  assert.match(html,/Не указано \(нет значения\)/); assert.match(html,/Не указано \(значение CRM\)/);
  ctx.deadlineAggregateGrouping=''; ctx.renderDeadlineAggregate(docs,true,'',false);
  assert.match(ctx.document.getElementById('deadlineAggregateTabletbody').innerHTML,/Все документы за период: 5/);
});

test('inherited slice shows the selected date and size independently of summary totals',()=>{
 const {ctx,element}=setup();
 const docs=[{type:'A',queue:'B',deadline:'2026-12-01'},{type:'A',queue:'B',deadline:'2026-12-02'}];
 ctx.deadlineAggregateSelection={path:[{kind:'type',value:'A'},{kind:'queue',value:'B'}],day:'2026-12-01'};
 ctx.renderDeadlineAggregate(docs,true,'',false,1);
 assert.equal(element('deadlineAggregateSelection').textContent,'A → B · 01.12.2026 (1)');
 assert.equal(element('deadlineAggregateReset').hidden,false);
 ctx.deadlineAggregateSelection=null;
 ctx.renderDeadlineAggregate(docs,true,'',false);
 assert.equal(element('deadlineAggregateSelection').textContent,'Все документы (2)');
 assert.equal(element('deadlineAggregateReset').hidden,true);
});
