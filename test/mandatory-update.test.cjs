const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setImmediate: settle } = require('node:timers/promises');
const test = require('node:test');
const vm = require('node:vm');

const injector = readFileSync(path.join(__dirname, '..', 'injector.js'), 'utf8');

function crmTab(fetch) {
  const window = { addEventListener() {}, removeEventListener() {}, postMessage() {}, fetch };
  const context = vm.createContext({ window, Headers, URLSearchParams, console, setTimeout });
  function inject() { vm.runInContext(injector, context); }
  function send(type, payload) {
    window.__OZON_MSG_HANDLER__({ data: { source: 'CRM_BRIDGE', type, payload } });
  }
  inject();
  return { inject, send };
}

const oldVersion = '3.1.19';
const newVersion = '3.1.20';
const lock = { blockedVersion: oldVersion };
const ok = data => ({ ok: true, json: async () => data });

test('a required update stops an assignment batch between tickets, even after reinjection and upgrade', async () => {
  const assigned = [];
  let finishFirst;
  const tab = crmTab(async (url, options) => {
    if (!url.endsWith('/assignTicket')) return ok({});
    assigned.push(JSON.parse(options.body).input.alertID);
    if (assigned.length === 1) await new Promise(resolve => { finishFirst = resolve; });
    return ok({});
  });
  function assign(ids, version) {
    tab.send('ASSIGN_TICKETS', { alertIds: ids, operator: { id: 8 }, section: 'Deadline', panelVersion: version });
  }
  assign([41, 42], oldVersion);
  await settle();
  assert.deepEqual(assigned, [41]);
  tab.send('WIDGET_UPDATE_REQUIRED', lock);
  tab.inject();
  assign([43], oldVersion);
  await settle();
  assert.deepEqual(assigned, [41]);
  tab.inject();
  assign([44], newVersion);
  finishFirst();
  await settle();
  assert.deepEqual(assigned, [41, 44]);
});

test('queued searches and later pages of the running search stop after the update is detected', async () => {
  const pages = [];
  let finishBody;
  const tab = crmTab(async (url, options) => {
    if (!url.endsWith('/searchDocuments')) return ok({ items: [] });
    const { pagination } = JSON.parse(options.body);
    pages.push(pagination.cursor);
    return { ok: true, json: () => new Promise(resolve => { finishBody = resolve; }) };
  });
  const due = { panelVersion: oldVersion, dueDateYMD: '2026-11-28' };
  tab.send('FETCH_DUE_DATE', { ...due, requestId: 'first' });
  tab.send('FETCH_DUE_DATE', { ...due, requestId: 'second' });
  await settle();
  assert.deepEqual(pages, [null]);
  tab.send('WIDGET_UPDATE_REQUIRED', lock);
  finishBody({ data: { searchSedDocuments: { documents: [{ id: 'doc' }], cursors: { next: 'next' } } } });
  await settle();
  assert.deepEqual(pages, [null]);
});
