const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const injector = readFileSync(join(__dirname, '..', 'injector.js'), 'utf8');
const maxPages = 200;

async function scenario(kind) {
  const calls = [];
  let finish;
  const complete = new Promise(resolve => { finish = resolve; });
  const window = {
    addEventListener() {},
    postMessage(event) {
      if (event.type === 'DUE_DATE_RESULT') finish(event.payload);
    },
    async fetch(url, options = {}) {
      if (!url.endsWith('/searchDocuments')) return { ok: true, json: async () => ({}) };
      const request = JSON.parse(options.body);
      calls.push(request);
      assert.equal(request.pagination.perPage, 20, 'perPage searchDocuments');
      if (kind === 'malformed') return { ok: true, json: async () => ({ errors: [{ message: 'GraphQL failed' }], data: { searchSedDocuments: null } }) };
      if (kind === 'empty') return { ok: true, json: async () => ({ data: { searchSedDocuments: { documents: [], cursors: { next: null } } } }) };
      if (kind === 'overlap') {
        const page = calls.length;
        const documents = page === 1
          ? [{ id: 'one', ticket: { id: 11 } }, { id: 'two', ticket: { id: 11 } }, { ticket: {} }]
          : [{ id: 'two', ticket: { id: 11 } }, { id: 'three', ticket: {} }, { ticket: {} }];
        return { ok: true, json: async () => ({ data: { searchSedDocuments: { documents, cursors: { next: page === 1 ? 'next' : null } } } }) };
      }
      const page = calls.length;
      const documents = Array.from({ length: 20 }, (_, i) => ({ id: (page - 1) * 20 + i + 1 }));
      const cursor = page < maxPages || kind === 'truncated' ? 'cursor-' + page : null;
      return { ok: true, json: async () => ({ data: { searchSedDocuments: { documents, cursors: { next: cursor } } } }) };
    }
  };
  vm.runInNewContext(injector, { window, Headers, URLSearchParams, console, setTimeout, Intl });
  window.__OZON_MSG_HANDLER__({ data: { source: 'CRM_BRIDGE', type: 'FETCH_DUE_DATE', payload: {
    requestId: kind, panelVersion: '3.1.21', dueDateYMD: '2026-12-10', overdue: true
  } } });
  let timer;
  const result = await Promise.race([
    complete,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timeout ' + kind)), 10000); })
  ]).finally(() => clearTimeout(timer));
  return { result, calls };
}

test('deadline search distinguishes complete, partial, empty and malformed results', async () => {
  const ok = await scenario('complete');
  assert.equal(ok.calls.length, maxPages);
  assert.equal(ok.result.error, undefined);
  assert.equal(ok.result.dueTodayDocs.length, 4000);
  const empty = await scenario('empty');
  assert.equal(empty.result.error, undefined);
  assert.deepEqual(empty.result.dueTodayDocs.length, 0);
  const malformed = await scenario('malformed');
  assert.ok(malformed.result.error || malformed.result.incomplete || malformed.result.partial, 'GraphQL errors не должны отображаться как полный нулевой ответ');
  const truncated = await scenario('truncated');
  assert.equal(truncated.calls.length, maxPages);
  assert.ok(truncated.result.error || truncated.result.incomplete || truncated.result.partial, 'продолжение после 4000 документов должно быть явно обозначено');
  assert.equal(truncated.result.dueTodayDocs.length, 4000);
  assert.equal(truncated.result.incomplete, true);
});

test('deadline search deduplicates repeated document IDs but not ticket IDs or missing IDs', async () => {
  const { result, calls } = await scenario('overlap');
  assert.equal(calls.length, 2);
  assert.equal(result.dueTodayDocs.length, 5);
  assert.deepEqual(Array.from(result.dueTodayDocs, doc => doc.id || null), ['one', 'two', null, 'three', null]);
});
