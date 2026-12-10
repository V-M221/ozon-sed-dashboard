const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'sidepanel.js'), 'utf8');
const start = source.indexOf('function getInternalRequestId(d) {');
const end = source.indexOf('function getDocType(d)', start);
assert.ok(start >= 0 && end > start);
const context = vm.createContext({ CRM_BASE_URL: 'https://crm.bank.ozon.ru' });
vm.runInContext(source.slice(start, end) + '\nthis.api={getDocumentId,getCrmRecordUrl};', context);

test('links use document ID safely and never invent an ID', () => {
  const { getDocumentId, getCrmRecordUrl } = context.api;
  assert.equal(getDocumentId({ id: '', ID: '42' }), '42');
  assert.equal(getCrmRecordUrl({ ID: 'a/b' }), 'https://crm.bank.ozon.ru/sed/document/a%2Fb');
  assert.equal(getCrmRecordUrl({ documentName: 'Без ID' }), '');
  assert.equal(getCrmRecordUrl({ isInternalRequest: true }), '');
  assert.match(getCrmRecordUrl({ isInternalRequest: true, internalRequestId: '123' }), /alertIdIn=123/);
});
