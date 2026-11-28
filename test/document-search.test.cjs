const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setImmediate: settle } = require('node:timers/promises');
const test = require('node:test');
const vm = require('node:vm');

const injector = readFileSync(path.join(__dirname, '..', 'injector.js'), 'utf8');
const emptyPage = { data: { searchSedDocuments: { documents: [], cursors: {} } } };

// Delay the response body independently of the HTTP headers.
function crmTab() {
  const searches = [];
  const messages = [];
  const window = {
    addEventListener() {},
    removeEventListener() {},
    postMessage(message) { messages.push(message); },
    async fetch(url, options) {
      if (!url.endsWith('/searchDocuments')) {
        return { ok: true, json: async () => ({ items: [] }) };
      }
      const body = JSON.parse(options.body);
      assert.equal(body.pagination.perPage, 20);
      const page = new Promise((finish, fail) => {
        searches.push({ ...body, finish, fail });
      });
      return { ok: true, status: 200, json: () => page };
    }
  };
  const context = vm.createContext({ window, Headers, URLSearchParams, console, setTimeout });
  function inject() { vm.runInContext(injector, context); }
  function send(type, payload) {
    window.__OZON_MSG_HANDLER__({ data: { source: 'CRM_BRIDGE', type, payload } });
  }
  function results(type) {
    return messages.filter(event => event.type === type).map(event => event.payload);
  }
  inject();
  return { inject, send, searches, results };
}

const friday = '2026-11-20';
const saturday = '2026-11-21';
const sunday = '2026-11-22';

test('searches share a slot through reinjection, body decoding and a failed read', async () => {
  const tab = crmTab();
  tab.send('FETCH_DUE_DATE', { requestId: 'deadlines', dueDateYMD: friday });
  await settle();
  tab.inject();
  tab.send('FETCH_DATE', { requestId: 'registrars', mode: 'registrars', dateYMD: saturday });
  await settle();
  assert.equal(tab.searches.length, 1);
  tab.searches[0].fail(new Error('Response body interrupted'));
  await settle();
  assert.equal(tab.searches.length, 2);
  assert.equal(tab.searches[1].filter.documentCreatedFrom.slice(0, 10), saturday);
  tab.searches[1].finish(emptyPage);
  await settle();
  assert.match(tab.results('DUE_DATE_RESULT')[0].error, /interrupted/);
  assert.equal(tab.results('LIVE_RESULT')[0].targetDate, saturday);
});

test('superseding two days skips their remaining searches while preserving the original queue snapshot', async () => {
  const tab = crmTab();
  const fetchDay = (dateYMD, includeQueues) => tab.send('FETCH_DATE', {
    requestId: dateYMD, mode: 'executors', dateYMD, includeQueues
  });
  fetchDay(friday, true);
  await settle();
  assert.equal(tab.searches.length, 1);
  tab.send('STOP_DATE', { requestId: friday });
  fetchDay(saturday, false);
  await settle();
  tab.send('STOP_DATE', { requestId: saturday });
  fetchDay(sunday, false);
  await settle();
  assert.equal(tab.searches.length, 1);
  tab.searches[0].finish({ data: { searchSedDocuments: { documents: [{ id: 'old' }], cursors: { next: 'old-page-2' } } } });
  // Three remaining searches: newest day, assigned documents and documents on hold.
  for (let index = 1; index <= 3; index++) {
    await settle();
    assert.equal(tab.searches.length, index + 1);
    tab.searches[index].finish(emptyPage);
  }
  await settle();
  assert.equal(tab.searches.length, 4);
  assert.deepEqual(tab.searches.map(q => q.filter.statusIn[0]).sort(), ['ASSIGNED', 'CLOSED', 'CLOSED', 'ON_HOLD']);
  assert.deepEqual(tab.searches.filter(q => q.filter.ticketUpdatedFrom).map(q => q.filter.ticketUpdatedFrom.slice(0, 10)), [friday, sunday]);
  assert.ok(tab.searches.every(q => !q.pagination.cursor));
  assert.deepEqual(tab.results('LIVE_RESULT').map(p => p.targetDate), [sunday]);
  assert.deepEqual(tab.results('CLOSED_INTERNAL_REQUESTS_RESULT').map(p => p.requestId), [sunday]);
  assert.deepEqual(tab.results('EXECUTOR_WORKLOAD_RESULT').map(p => p.requestId), [friday]);
});
