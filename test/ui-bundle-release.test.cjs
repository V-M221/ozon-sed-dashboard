const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const file = name => readFileSync(path.join(root, name), 'utf8');
test('legacy updater can install the complete UI without downloading new assets', () => {
  const html = file('sidepanel.html'), script = file('sidepanel.js'), updater = file('update.bat');
  assert.match(updater, /'sidepanel\.html','sidepanel\.js'/);
  assert.doesNotMatch(html, /<(?:script|link)\b[^>]+(?:src|href)="(?:preview-|chrome-mock)/);
  assert.deepEqual([...html.matchAll(/<script\b[^>]+src="([^"]+)"/g)].map(m=>m[1]), ['sidepanel.js']);
  for (const match of html.matchAll(/url\(\s*["']?([^\s)"']+)/g)) assert(match[1].startsWith('data:'), `Unbundled asset: ${match[1]}`);
  assert.match(html, /data:font\/woff;base64,/); assert.match(html, /data:image\/svg\+xml;base64,/);
  assert.match(html, /SIL OPEN FONT LICENSE/);
  assert.match(script, /function handleOperatorPickerKeys/);assert.match(script, /const selectSelector =/);assert.match(script, /const WEEKDAYS =/);
});
test('all toolbar and drawer controls used at startup are present', () => {
  const html=file('sidepanel.html'), script=file('sidepanel.js');
  for(const id of ['btnNextPushStep','btnBackPushStep','pushStepOperators','pushStepReview','btnCsvDeadline','exBtnCsv','rgBtnCsv']) assert.match(html,new RegExp(`id="${id}"`));
  assert.match(script,/chrome\.runtime\.getURL\(`sidepanel\.html\?widget=\$\{mode\}`\)/);
  assert.doesNotMatch(html, /<span class="brand-logo"/);
});
