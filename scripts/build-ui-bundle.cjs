// Build the production panel as two self-contained files. Older update.bat
// downloads only sidepanel.html and sidepanel.js, so UI assets must be bundled.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const ui = path.join(root, 'ui');
const read = file => fs.readFileSync(path.join(ui, file), 'utf8');
const stylesheetNames = ['preview-forms.css', 'preview-calendar.css', 'preview-table-obi.css', 'preview-compact-obi.css'];
const mimetypes = { '.svg': 'image/svg+xml', '.woff': 'font/woff' };
function bundleUrls(css) {
  return css.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/g, (original, quote, url) => {
    if (/^(data:|https?:|#)/.test(url)) return original;
    const ext = path.extname(url);
    if (!mimetypes[ext]) throw new Error('Unsupported asset: ' + url);
    const content = fs.readFileSync(path.join(ui, url)).toString('base64');
    return `url("data:${mimetypes[ext]};base64,${content}")`;
  });
}
const licenseNames = ['fonts/OFL-Inter.txt', 'fonts/OFL-Onest.txt'];
const licenses = licenseNames.map(name => `/* ${name}\n${read(name).replaceAll('*/', '* /')}\n*/`).join('\n');
const css = licenses + '\n' + stylesheetNames.map(name => `/* ${name} */\n${bundleUrls(read(name))}`).join('\n');
let html = read('source.html');
for (const [index, name] of stylesheetNames.entries()) {
  const link = `  <link rel="stylesheet" href="${name}">`;
  if (!html.includes(link)) throw new Error('Missing stylesheet link: ' + name);
  html = html.replace(link, index === 0 ? `  <style>\n${css}\n  </style>` : '');
}
for (const name of ['chrome-mock.js', 'preview-calendar.js', 'preview-widget-ui.js']) {
  const tag = `  <script src="${name}"></script>`;
  if (!html.includes(tag)) throw new Error('Missing script tag: ' + name);
  html = html.replace(tag, '');
}
const version = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).version;
const source = read('source.js').replace(/const PANEL_BUILD_VERSION = '[^']+';/, `const PANEL_BUILD_VERSION = '${version}';`);
if (!source.includes(`const PANEL_BUILD_VERSION = '${version}';`)) throw new Error('Panel version was not stamped');
const enhancements = ['preview-calendar.js', 'preview-widget-ui.js'].map(name => `\n/* ${name} */\n${read(name)}`).join('\n');
const tpl=read('load-plan.html');

const fieldStyles=read('preview-calendar.css')+'\n'+read('preview-compact-obi.css').split('\n').filter(line=>line.startsWith('.pv-calendar')).join('\n');
const [layout,app]=tpl.replace('<!--calendar-style-->',fieldStyles).split('<!--code-->');
// The form is re-rendered inside a shadow root. Keep the shared popup in the page.
const calendar=read('preview-calendar.js')
  .replace(/const IDS = .*?;/,"const IDS = ['date'];")
  .replace('document.getElementById(id)','root.getElementById(id)')
  .replace('const target = event.target;', 'const target = event.composedPath()[0];')
  .replace('active.anchor.contains(event.target)','active.anchor.contains(event.composedPath()[0])')
  .replace("button.addEventListener('click',", "input.addEventListener('click', () => open(input,button,wrapper)); button.addEventListener('click',")
  .replace(/  if \(document.readyState[\s\S]*?else initialize\(\);/,'  mountCalendar = initialize; dismissCalendar = () => close(false);');
const code='let mountCalendar, dismissCalendar;\n'+calendar+'\n'+app;
const plan = 'function initLoadPlan(){\nconst host=document.createElement("div");document.getElementById("widgetStart").before(host);const root=host.attachShadow({mode:"open"});root.innerHTML='+JSON.stringify(layout)+';\n'+code+'\n}\n';
const script = source + "\n" + plan + '\n\n// The production UI enhancements are bundled for compatibility with existing updaters.\nif (document.body && typeof document.body.querySelectorAll === "function") {\n' + enhancements + '\n}\n';
fs.writeFileSync(path.join(root, 'sidepanel.html'), html);
fs.writeFileSync(path.join(root, 'sidepanel.js'), script);
console.log(`Built self-contained dashboard ${version}`);
