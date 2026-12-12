const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setImmediate: settle } = require('node:timers/promises');
const test = require('node:test');
const vm = require('node:vm');

const file = name => readFileSync(path.join(__dirname, '..', name), 'utf8');
const released = JSON.parse(file('manifest.json')).version;
const panelScript = file('sidepanel.js');
const html = file('sidepanel.html');
const newer = String(Number(released.split('.')[0]) + 1);
const floorKey = 'o3_sed_required_version';

function openPanel(installedVersion, remoteVersion, storage, tabs = [{ id: 7 }]) {
  const commands = [];
  const reloads = [];
  const document = {
    body: { setAttribute() {}, classList: { remove() {} } },
    addEventListener() {},
    createElement: () => ({}),
    getElementById: id => elements.get(id)
  };
  const elements = new Map();
  for (const match of html.matchAll(/<[^>]*\sid="([^"]+)"[^>]*>/g)) {
    elements.set(match[1], {
      hidden: /\shidden\b/.test(match[0]), inert: /\sinert\b/.test(match[0]),
      addEventListener() {}, appendChild() {}, focus() { document.activeElement = this; }
    });
  }
  const context = {
    document, window: { addEventListener() {} }, AbortController, setTimeout, clearTimeout, setInterval() {},
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    async fetch() {
      const version = typeof remoteVersion === 'function' ? remoteVersion() : remoteVersion;
      if (!version) throw new Error('offline');
      return { ok: true, json: async () => ({ version }) };
    },
    chrome: {
      runtime: { getManifest: () => ({ version: installedVersion }), reload: () => reloads.push(true), onMessage: { addListener() {} } },
      tabs: { query: async () => tabs, sendMessage: async (_, command) => { commands.push(command); } }
    }
  };
  vm.runInNewContext(panelScript, context);
  return { elements, commands, reloads };
}

function assertBlocked(panel) {
  assert.equal(panel.elements.get('updateBanner').hidden, false);
  const content = panel.elements.get('dashboardContent');
  assert.equal(content.hidden, true);
  assert.equal(content.inert, true);
  assert.ok(panel.commands.every(command => command.type === 'WIDGET_UPDATE_REQUIRED'));
}

test('release manifest and installed dashboard code carry the same version', () => {
  const build = panelScript.match(/const PANEL_BUILD_VERSION = ['"]([^'"]+)['"]/);
  assert.equal(build?.[1], released, 'stamp the dashboard build when bumping manifest.json');
});

test('a newer manifest blocks before CRM starts, including a later offline reload', async () => {
  const storage = new Map();
  const panel = openPanel(released, newer, storage);
  await settle();
  assertBlocked(panel);
  assert.equal(storage.get(floorKey), newer);
  panel.elements.get('btnApplyUpdate').onclick();
  assert.equal(panel.reloads.length, 1);
  const offline = openPanel(released, null, storage);
  assertBlocked(offline);
  await settle();
  assertBlocked(offline);
});

test('downloading only the manifest cannot unlock an older copy of the dashboard', async () => {
  const storage = new Map();
  const partial = openPanel(newer, null, storage);
  await settle();
  assertBlocked(partial);
  assert.match(partial.elements.get('updateBannerText').textContent, /не полностью/i);
  assert.notEqual(storage.get(floorKey), newer, 'a partial local install is not a remote observation');
  assert.ok(!partial.commands.some(command => command.payload?.blockedVersion === newer));
});

test('missing tab or denied scripting hides the whole dashboard',async()=>{
  for(const tabs of [[],[{id:7}]]) {
    const panel=openPanel(released,released,new Map(),tabs);
    await settle();
    assert.equal(panel.elements.get('sedUnavailable').hidden,false);
    assert.equal(panel.elements.get('dashboardContent').hidden,true);
    assert.equal(panel.elements.get('dashboardContent').inert,true);
    assert.equal(panel.elements.get('updateBanner').hidden,true);
    assert.equal(panel.commands.length,0);
  }
});

test('each tab waits for its own explicit first load, including repeat visits',()=>{
  const elements = new Map(), calls=[];
  const context={panelAccess:'ready',deadlinePeriod:'overdue',
    document:{getElementById(id){
      if(!elements.has(id))elements.set(id,{textContent:id,classList:{toggle(){}},setAttribute(){},focus(){}});
      return elements.get(id);
    }},
    fetchWidgetData:mode=>calls.push(mode),changeDeadlinePeriod:()=>calls.push('deadlines')};
  vm.runInNewContext(panelScript.slice(panelScript.indexOf('const widgetTabs ='),panelScript.indexOf("document.getElementById('dlBtnReload').onclick")),context);
  const tabs=['tabExecutors','tabRegistrars','tabDeadlines'];
  tabs.forEach(id=>elements.get(id).onclick());
  assert.deepEqual(calls,[]);
  for(const id of tabs){
    elements.get(id).onclick();
    assert.equal(elements.get('widgetStart').hidden,false);
    elements.get('widgetStartLoad').onclick();
    assert.equal(elements.get('widgetStart').hidden,true);
  }
  tabs.forEach(id=>elements.get(id).onclick());
  assert.deepEqual(calls,['executors','registrars','deadlines']);
});

test('network recovery blocks an open panel without waiting for a reload', async () => {
  let version = null;
  const panel = openPanel(released, () => version, new Map());
  await settle();
  assert.equal(panel.elements.get('versionWarning').hidden, false);
  version = newer;
  panel.elements.get('retryVersion').onclick();
  await settle();
  assertBlocked(panel);
  assert.equal(panel.elements.get('versionWarning').hidden, true);
});
