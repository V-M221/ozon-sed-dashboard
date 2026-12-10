const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'sidepanel.js'), 'utf8');
const start = source.indexOf('function getOrigin(d) {');
const end = source.indexOf('function getInternalRequestTheme(d) {', start);
assert.ok(start >= 0 && end > start);
const context = vm.createContext({});
vm.runInContext(source.slice(start, end) + '\nthis.api = {getOrigin, formatOriginRu, originFilterOptions};', context);
const { getOrigin, formatOriginRu, originFilterOptions } = context.api;

const expected = {
  AUTO:'Авто', BANK_ALERT:'Внутренний алерт банка', CB:'ЛК ЦБ',
  CHANNEL_INTERNAL_REQUEST:'Внутренний запрос', CHAT:'Чат', COURT:'Суд',
  CRM:'CRM', EDO:'ЭДО Диадок', EMAIL:'Email', EZP:'ЭЗП', FTS:'ФТС',
  INVEST_CHAT:'Инвест', KONTUR_EXTERN:'Контурн.Экстерн', LK_GOSUSLUGI:'ЛК Госуслуги',
  LK_NOTARIATE:'ЛК Нотариата', LK_SFU:'ЛК СФУ', MESSENGER:'Мессенджер', OFFICE:'Офис',
  OFFLINE_APPEAL:'Оффлайн обращение', PHONE_CALL:'Звонки', POST_MAIL:'Почта РФ',
  SCAN_CENTER:'Скан-центр', SMEV:'СМЭВ', SOCIAL_NETWORKS:'Соц. сети', VIDEOCALL:'Видеозвонок'
};

test('all CRM origins use the supplied labels without changing filter codes', () => {
  for (const [code, label] of Object.entries(expected)) {
    assert.equal(getOrigin({ origin: code }), code);
    assert.equal(formatOriginRu(code), label, code);
  }
  const options = originFilterOptions(new Set(['EMAIL', 'POST_MAIL', 'CHANNEL_INTERNAL_REQUEST']));
  assert.equal(options.labels.EMAIL, 'Email');
  assert.equal(options.labels.POST_MAIL, 'Почта РФ');
  assert.ok(options.values.includes('CHANNEL_INTERNAL_REQUEST'));
});

test('missing and future CRM origin values have safe readable fallbacks', () => {
  assert.equal(formatOriginRu(''), 'Не указано');
  assert.equal(formatOriginRu('UNKNOWN_CHANNEL'), 'UNKNOWN_CHANNEL');
  assert.equal(formatOriginRu('FUTURE_CHANNEL'), 'FUTURE_CHANNEL');
  assert.equal(getOrigin({}), '');
  assert.equal(getOrigin({ ticket: { firstOrigin: 'EDO' } }), 'EDO');
});

test('colliding display labels keep distinct raw values and recognisable choices', () => {
  const options = originFilterOptions(new Set(['', 'Не указано', 'CHAT', 'Чат']));
  assert.equal(options.values.length, 4);
  assert.equal(options.labels[''], 'Не указано (пусто)');
  assert.equal(options.labels['Не указано'], 'Не указано (текст)');
  assert.equal(options.labels.CHAT, 'Чат (код: CHAT)');
  assert.equal(options.labels['Чат'], 'Чат (текст)');
});
