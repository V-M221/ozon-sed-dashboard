const CRM_BASE_URL = "https://crm.bank.ozon.ru";
const CHATZONE_BASE_URL = "https://chatzone.o3t.ru/ozon/messages/@";
const CHATZONE_POSTS_API_URL = "https://chatzone.o3t.ru/api/v4/posts";
const CHATZONE_TARGET_CHANNEL_ID = "qdgf4un9p3f6mp543oi9uqne9c";

const loadOptions = {};
const PANEL_BUILD_VERSION = '3.1.33';
const localVersion = chrome.runtime.getManifest().version;
let panelAccess = 'checking';

let drillStore = new Map();
let assignedTooltipStore = new Map();
let activeDrawerDocs = [];
let activeDrawerMode = 'executors';
let selectedSlotIdx = null;
let cellSeq = 0;
let logsArray = [];

let rawOverdueDocs = [];
let rawDatedDocs = [];
let rawAssignedDocs = [];
let rawHoldDocs = [];
let rawClosedInternalRequestDocs = [];
let rawInternalRequestsInWork = [];
let rawInternalRequestsOnHold = [];
let closedRequestsLoading = false;
const executorQueues = { requestId: null, fetchedAt: null, ready: new Map() };

function showQueueStatus(message = '') {
  const time = executorQueues.fetchedAt ? formatDateTimeWithSecRu(executorQueues.fetchedAt) : '';
  document.getElementById('exQueueStatus').textContent = [time, message].filter(Boolean).join(' · ') || '—';
}

let operatorStatusRequestSequence = 0;
const activeOperatorStatusRequestIds = { executors: null, registrars: null };
let filteredDeadlineDocs = [];
let deadlinePeriod = 'overdue';
let targetDueYMD = '';
let loadedDueYMD = '';
let activeDueRequest = '';
let loadedOverdueYMD = '';
let dueDateError = '';
let loadedDueIncomplete = false;
let loadedOverdueIncomplete = false;
let deadlineAggregateGrouping = 'type';
let deadlineAggregateSecondGrouping = '';
let deadlineAggregateThirdGrouping = '';
const deadlineAggregateCollapsed = new Set();
let deadlineAggregateSelection = null;
let deadlineAggregateDatePage = 0;
const DEADLINE_AGGREGATE_STORAGE_KEY = 'deadlineAggregateGroupingV1';
const DEADLINE_AGGREGATE_FIELDS = ['type', 'queue', 'origin'];
function normalizeDeadlineAggregateGrouping(saved) {
  if (!saved || typeof saved !== 'object') return { first: 'type', second: '', third: '' };
  const values = [saved.first, saved.second || '', saved.third || ''];
  if (values.some(value => value && !DEADLINE_AGGREGATE_FIELDS.includes(value))) return { first: 'type', second: '', third: '' };
  const levels = values.filter(Boolean);
  if (new Set(levels).size !== levels.length) return { first: 'type', second: '', third: '' };
  return { first: levels[0] || '', second: levels[1] || '', third: levels[2] || '' };
}
function readDeadlineAggregateGrouping() {
  try { return normalizeDeadlineAggregateGrouping(JSON.parse(localStorage.getItem(DEADLINE_AGGREGATE_STORAGE_KEY) || 'null')); }
  catch (_) { return null; }
}
const initialDeadlineAggregateGrouping = readDeadlineAggregateGrouping() || { first: 'type', second: '', third: '' };
deadlineAggregateGrouping = initialDeadlineAggregateGrouping.first;
deadlineAggregateSecondGrouping = initialDeadlineAggregateGrouping.second;
deadlineAggregateThirdGrouping = initialDeadlineAggregateGrouping.third;
function saveDeadlineAggregateGrouping() {
  try { localStorage.setItem(DEADLINE_AGGREGATE_STORAGE_KEY, JSON.stringify({ first: deadlineAggregateGrouping, second: deadlineAggregateSecondGrouping, third: deadlineAggregateThirdGrouping })); }
  catch (_) { /* Storage can be unavailable in private or restricted profiles. */ }
}
const DEADLINE_DATE_PAGE_SIZE = 14;
const NO_DEADLINE = '__NO_DEADLINE__';

const ASSIGN_STATE = {
  Deadline: { selectedAlertIds: new Set(), selectedOperator: null, searchResults: [], isAssigning: false, assignmentRequestId: null, lastAssignmentCompletedId: null, debounceTimer: null }
};

// Состояние модального окна рассылки уведомлений в Chatzone ("Дополнительные теги")
const PUSH_MODAL_STATE = {
  docs: [],
  queuesList: [], // [{ queueKey, queueName, docs }]
  extraOperatorsByQueue: new Map(), // queueKey -> Map(upn -> { id, fullName, upn, tag })
  debounceTimers: new Map(),
  isSending: false,
  step: 1,
  returnFocus: null
};

const OPERATOR_STATUS_MAP = {
  ONLINE: { label: 'Готов', cls: 'st-ONLINE' },
  BREAK: { label: 'Перерыв', cls: 'st-BREAK' },
  OFFLINE: { label: 'Не в сети', cls: 'st-OFFLINE' },
  POSTPROCESSING: { label: 'Постобработка', cls: 'st-POSTPROCESSING' },
  TRAINING: { label: 'Тренинг', cls: 'st-TRAINING' },
  UNKNOWN_STATUS: { label: 'Неизвестен', cls: 'st-UNKNOWN_STATUS' }
};

const TICKET_STATUS_MAP = {
  ACKNOWLEDGED: 'Просмотрен',
  ASSIGNED: 'В работе',
  CLOSED: 'Завершен',
  CREATED: 'В очереди',
  ON_HOLD: 'На удержании',
  TRANSFERRED_TO_DEVELOPMENT: 'Передано в разработку',
  WAITING_FOR_CUSTOMER: 'Ожидает ответа от клиента'
};

function formatTicketStatusRu(rawStatus) {
  if (!rawStatus) return '—';
  return TICKET_STATUS_MAP[rawStatus] || rawStatus;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function formatOperatorHtml(d, includeGroup = true) {
  const label = getOperatorLabel(d);
  const grp = getOperatorGroup(d);
  if (label === 'Не назначен') {
    const grpPart = includeGroup ? ` <span style="color:var(--o3-text-sec); font-weight:400;">(${grp})</span>` : '';
    return `<span style="color:var(--o3-red); font-weight:700;">Не назначен</span>${grpPart}`;
  }
  return includeGroup ? `${label} (${grp})` : label;
}

const CHECK_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M13.5 4.5L6.5 11.5L2.5 7.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const COPY_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2.5" y="2.5" width="8.5" height="8.5" rx="1.8" fill="currentColor"/><path d="M6 13.2H11.4C12.3941 13.2 13.2 12.3941 13.2 11.4V6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const CHATZONE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 2.5C4.686 2.5 2 4.79 2 7.62C2 9.15 2.785 10.525 4.03 11.46L3.45 13.65L6.03 12.48C6.655 12.65 7.315 12.74 8 12.74C11.314 12.74 14 10.45 14 7.62C14 4.79 11.314 2.5 8 2.5Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/></svg>`;

const STOPWATCH_ICON_SVG = `<svg class="o3-svg-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M10 1C9.44772 1 9 1.44772 9 2C9 2.55228 9.44772 3 10 3H14C14.5523 3 15 2.55228 15 2C15 1.44772 14.5523 1 14 1H10Z" fill="currentColor"/><path d="M19.7071 3.29289C19.3166 2.90237 18.6834 2.90237 18.2929 3.29289C17.9024 3.68342 17.9024 4.31658 18.2929 4.70711L19.2929 5.70711C19.6834 6.09763 20.3166 6.09763 20.7071 5.70711C21.0976 5.31658 21.0976 4.68342 20.7071 4.29289L19.7071 3.29289Z" fill="currentColor"/><path d="M12 22C17.5842 22 21 18.5842 21 13C21 7.4158 17.5842 4 12 4C6.4158 4 3 7.4158 3 13C3 18.5842 6.4158 22 12 22ZM15.8 9.6L13.8396 12.2139C13.9428 12.4552 14 12.7209 14 13C14 14.1046 13.1046 15 12 15C10.8954 15 10 14.1046 10 13C10 11.8954 10.8954 11 12 11C12.081 11 12.1609 11.0048 12.2394 11.0142L14.2 8.4C14.5314 7.95817 15.1582 7.86863 15.6 8.2C16.0418 8.53137 16.1314 9.15817 15.8 9.6Z" fill="currentColor"/></svg>`;
const BELL_ICON_SVG = `<svg class="o3-svg-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M13 4C13 3.44772 12.5523 3 12 3C11.4477 3 11 3.44772 11 4C7.33114 4.3927 6.65279 7.03586 6.1079 9.11821C5.91732 9.84651 5.74307 10.5124 5.46291 11C5.29239 11.2968 5.09424 11.5495 4.89986 11.7975C4.4393 12.3849 4 12.9452 4 14C3.99998 16 6.99107 18 12 18C17.0089 18 20 16 20 14C20 12.9496 19.5524 12.3896 19.085 11.8048C18.885 11.5545 18.6813 11.2997 18.5076 11C18.2223 10.5077 18.0479 9.83368 17.8573 9.09717C17.3196 7.01851 16.6531 4.39152 13 4Z" fill="currentColor"/><path d="M9.30324 19C8.94643 18.9786 8.93152 19.4088 9.13668 19.701C9.68323 20.4796 10.8712 21 12 21C13.1436 21 14.3291 20.4662 14.8711 19.6705C15.0716 19.376 15.0524 18.975 14.6965 19.0003C14.6965 19.0003 13.5134 19.1875 12 19.1875C10.5031 19.1875 9.30324 19 9.30324 19Z" fill="currentColor"/></svg>`;
const ASSIGN_ICON_SVG = `<svg class="o3-svg-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 3C9 3 7 5 7 8C7 11 9 13 12 13C15 13 17 11 17 8C17 5 15 3 12 3Z" fill="currentColor"/><path d="M7.50001 14C8.12006 14.002 8.4838 14.1733 8.90908 14.3734C9.51262 14.6576 10.2401 15 12 15C13.7574 15 14.4853 14.6569 15.0883 14.3726C15.5147 14.1716 15.8787 14 16.5 14C17.8675 14 17.7271 15 17 15.1366C15.5359 15.4116 15 16.1699 15 18C15 20.3972 14.5403 20.9555 12.2983 20.9974C12.197 20.9991 12.0947 21 11.9913 21C6.5 21 4 18.5 4 17.5C4 16.5 6.5 13.9967 7.50001 14Z" fill="currentColor"/><path d="M20 17C20 16.4477 19.5523 16 19 16C18.4477 16 18 16.4477 18 17V18H17C16.4477 18 16 18.4477 16 19C16 19.5523 16.4477 20 17 20H18V21C18 21.5523 18.4477 22 19 22C19.5523 22 20 21.5523 20 21V20H21C21.5523 20 22 19.5523 22 19C22 18.4477 21.5523 18 21 18H20V17Z" fill="currentColor"/></svg>`;
const DOC_ICON_SVG = `<svg class="o3-svg-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 12.0063C4 7.32539 4 5.07735 5.12315 3.99769C6.16098 3.00004 8.15971 3.00003 12.0017 3C12.5023 3 13.5006 3 14 3.09991C15.0142 3.3028 15.5 3.5 17.5 5.5C19.5 7.5 19.7028 8.01415 19.9 9C20 9.5 20.0028 11.7514 19.9972 12.2514C19.9473 16.7726 19.9232 18.9573 18.8194 20.0129C17.7873 20.9999 15.8235 21 12 21C8.18547 21 6.15464 20.9999 5.12139 20.0081C4 18.9317 4 16.6871 4 12.0063ZM8 10C8 10.5523 8.44771 11 9 11H15C15.5523 11 16 10.5523 16 10C16 9.44771 15.5523 9 15 9H9C8.44771 9 8 9.44771 8 10ZM9 13C8.44771 13 8 13.4477 8 14C8 14.5523 8.44771 15 9 15H13C13.5523 15 14 14.5523 14 14C14 13.4477 13.5523 13 13 13H9Z" fill="currentColor"/></svg>`;

const INCOMING_ARROW_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M12.5 3.5L3.5 12.5M3.5 12.5H10.5M3.5 12.5V5.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const OUTGOING_ARROW_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.5 12.5L12.5 3.5M12.5 3.5H5.5M12.5 3.5V10.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function getHeadingBadgeHtml(heading) {
  const isInc = heading === 'INCOMING';
  const dirClass = isInc ? 'dir-INCOMING' : 'dir-OUTGOING';
  const titleText = formatHeadingRu(heading);
  const iconSvg = isInc ? INCOMING_ARROW_SVG : OUTGOING_ARROW_SVG;
  return `<span class="dir-badge dir-icon-badge ${dirClass}" title="Направление: ${titleText}">${iconSvg}</span>`;
}

function upnToTag(upn) {
  if (!upn) return '';
  const clean = String(upn).split('@')[0].trim();
  return clean ? `@${clean}` : '';
}

(function createAssignedTooltip() {
  const tt = document.createElement('div');
  tt.id = 'assignedFloatingTooltip';
  tt.className = 'assigned-floating-tooltip';
  document.getElementById('dashboardContent').appendChild(tt);
})();

function buildPersonActionButtonsHtml(upn) {
  if (!upn) return '';
  const cleanUpn = String(upn).trim();
  const username = cleanUpn.split('@')[0].trim();
  if (!username) return '';
  const safeUpn = escapeHtml(cleanUpn);
  const safeUsername = escapeHtml(username);
  const chatUrl = `${CHATZONE_BASE_URL}${encodeURIComponent(username)}`;

  return `<span class="op-actions">
    <button type="button" class="icon-action-btn" data-copy-upn="${safeUpn}" title="Скопировать логин: ${safeUpn}" aria-label="Скопировать логин ${safeUpn}">${COPY_ICON_SVG}</button>
    <a class="icon-action-btn" href="${chatUrl}" target="_blank" data-chatzone-link="1" title="Написать в Chatzone (@${safeUsername})" aria-label="Написать в Chatzone @${safeUsername}">${CHATZONE_ICON_SVG}</a>
  </span>`;
}

function initCustomDimensions() {
  const savedColW = localStorage.getItem('o3_sed_first_col_w');
  if (savedColW) document.documentElement.style.setProperty('--first-col-width', `${savedColW}px`);

  const savedTblH = localStorage.getItem('o3_sed_table_h_manual_v2');
  if (savedTblH && Number.isFinite(Number(savedTblH)) && Number(savedTblH) >= 200) {
    document.documentElement.style.setProperty('--table-height', `${savedTblH}px`);
    document.documentElement.classList.add('manual-table-height');
  }

  const savedDrwW = localStorage.getItem('o3_sed_drawer_w');
  if (savedDrwW) document.documentElement.style.setProperty('--drawer-width', `${savedDrwW}px`);
}

document.addEventListener('dblclick', (e) => {
  if (!e.target.closest('.table-height-resizer')) return;
  document.documentElement.style.removeProperty('--table-height');
  document.documentElement.classList.remove('manual-table-height');
  localStorage.removeItem('o3_sed_table_h_manual_v2');
});

document.addEventListener('mousedown', (e) => {
  const colHandle = e.target.closest('.col-resizer');
  if (colHandle) {
    e.preventDefault();
    e.stopPropagation();
    const th = colHandle.parentElement;
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width;
    colHandle.classList.add('resizing');

    function onMoveCol(ev) {
      const newW = Math.max(190, Math.min(720, Math.round(startWidth + (ev.clientX - startX))));
      document.documentElement.style.setProperty('--first-col-width', `${newW}px`);
      localStorage.setItem('o3_sed_first_col_w', String(newW));
    }
    function onUpCol() {
      colHandle.classList.remove('resizing');
      document.removeEventListener('mousemove', onMoveCol);
      document.removeEventListener('mouseup', onUpCol);
    }
    document.addEventListener('mousemove', onMoveCol);
    document.addEventListener('mouseup', onUpCol);
    return;
  }

  const tblHandle = e.target.closest('.table-height-resizer');
  if (tblHandle) {
    e.preventDefault();
    const wrap = tblHandle.previousElementSibling;
    if (!wrap) return;
    const startY = e.clientY;
    const startHeight = wrap.getBoundingClientRect().height;
    tblHandle.classList.add('resizing');

    function onMoveTbl(ev) {
      const newH = Math.max(200, Math.min(window.innerHeight - 100, Math.round(startHeight + (ev.clientY - startY))));
      document.documentElement.style.setProperty('--table-height', `${newH}px`);
      document.documentElement.classList.add('manual-table-height');
      localStorage.setItem('o3_sed_table_h_manual_v2', String(newH));
    }
    function onUpTbl() {
      tblHandle.classList.remove('resizing');
      document.removeEventListener('mousemove', onMoveTbl);
      document.removeEventListener('mouseup', onUpTbl);
    }
    document.addEventListener('mousemove', onMoveTbl);
    document.addEventListener('mouseup', onUpTbl);
    return;
  }

  const drwHandle = e.target.closest('#drawerResizer');
  if (drwHandle) {
    e.preventDefault();
    const drawer = document.getElementById('drillDrawer');
    const startX = e.clientX;
    const startWidth = drawer.getBoundingClientRect().width;
    drwHandle.classList.add('resizing');

    function onMoveDrw(ev) {
      const newW = Math.max(310, Math.min(window.innerWidth - 180, Math.round(startWidth - (ev.clientX - startX))));
      document.documentElement.style.setProperty('--drawer-width', `${newW}px`);
      localStorage.setItem('o3_sed_drawer_w', String(newW));
    }
    function onUpDrw() {
      drwHandle.classList.remove('resizing');
      document.removeEventListener('mousemove', onMoveDrw);
      document.removeEventListener('mouseup', onUpDrw);
    }
    document.addEventListener('mousemove', onMoveDrw);
    document.addEventListener('mouseup', onUpDrw);
  }
});

document.addEventListener('click', (e) => {
  const chatLink = e.target.closest('[data-chatzone-link]');
  if (chatLink) {
    e.stopPropagation();
    return;
  }
  const copyBtn = e.target.closest('[data-copy-upn]');
  if (copyBtn) {
    e.preventDefault();
    e.stopPropagation();
    const upn = copyBtn.getAttribute('data-copy-upn');
    navigator.clipboard.writeText(upn).then(() => {
      copyBtn.classList.add('copied');
      copyBtn.innerHTML = CHECK_SVG;
      setTimeout(() => {
        copyBtn.classList.remove('copied');
        copyBtn.innerHTML = COPY_ICON_SVG;
      }, 1100);
    });
  }
});

document.addEventListener('mouseover', (e) => {
  const btn = e.target.closest('[data-assigned-tip]');
  const tt = document.getElementById('assignedFloatingTooltip');
  if (!tt) return;
  if (!btn) {
    tt.style.display = 'none';
    return;
  }
  const key = btn.getAttribute('data-assigned-tip');
  const tip = assignedTooltipStore.get(key);
  const docs = tip && tip.docs;
  if (!docs || !docs.length) {
    tt.style.display = 'none';
    return;
  }

  const refNow = STATE.executors.fetchedAt || new Date().toISOString();
  const sorted = [...docs].sort((a, b) => new Date(a.updatedAt || a.createdAt || 0) - new Date(b.updatedAt || b.createdAt || 0));
  const maxShow = 18;
  const shown = sorted.slice(0, maxShow);

  const itemLabel = docs.some(d => d.isInternalRequest) ? 'элем.' : 'док.';
  let html = `<div class="aft-title">${tip.label}: ${docs.length} ${itemLabel} (время с посл. апдейта)</div>`;
  html += shown.map(d => {
    const dur = formatStatusDuration(d.updatedAt || d.createdAt, refNow) || 'только что';
    const typeName = d.isInternalRequest ? `Внутренний запрос · ${getInternalRequestTheme(d)}` : getDocType(d);
    const docNum = d.isInternalRequest ? d.internalRequestId : d.documentName || '';
    return `<div class="aft-row">
      <div class="aft-type">${escapeHtml(typeName)}<span class="aft-doc">${docNum ? `(${escapeHtml(docNum)})` : ''}</span></div>
      <div class="aft-dur" style="display:inline-flex; align-items:center; gap:3px;">${STOPWATCH_ICON_SVG} ${dur}</div>
    </div>`;
  }).join('');

  if (docs.length > maxShow) {
    html += `<div style="margin-top:4px; font-size:10.5px; color:var(--o3-text-sec);">...и еще ${docs.length - maxShow} док. (нажмите для полного списка)</div>`;
  }
  tt.innerHTML = html;
  tt.style.display = 'block';
});

document.addEventListener('mousemove', (e) => {
  const tt = document.getElementById('assignedFloatingTooltip');
  if (!tt || tt.style.display !== 'block') return;
  const pad = 14;
  let x = e.clientX + pad;
  let y = e.clientY + pad;
  const rect = tt.getBoundingClientRect();
  if (x + rect.width > window.innerWidth - 10) x = Math.max(10, e.clientX - rect.width - pad);
  if (y + rect.height > window.innerHeight - 10) y = Math.max(10, e.clientY - rect.height - pad);
  tt.style.left = `${x}px`;
  tt.style.top = `${y}px`;
});

function applyTheme(theme) {
  document.body.setAttribute('data-theme', theme);
  localStorage.setItem('o3_sed_theme', theme);
  const btn = document.getElementById('btnThemeToggle');
  if (btn) btn.innerText = theme === 'dark' ? 'Светлая' : 'Тёмная';
}

document.getElementById('btnThemeToggle').onclick = () => {
  const cur = document.body.getAttribute('data-theme') || 'light';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
};

const multiSelectRegistry = new Map();

function initMultiSelect(containerId, labelText, placeholderText, onChange) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const state = { containerId, labelText, placeholderText, options: [], selected: new Set(), onChange };
  multiSelectRegistry.set(containerId, state);

  el.innerHTML = `
    <button type="button" class="o3-filter-trigger" aria-expanded="false" aria-controls="${containerId}Options" aria-label="${labelText}: ${placeholderText}">
      <span class="o3-filter-copy"><span class="o3-field-label">${escapeHtml(labelText)}</span><span class="o3-field-value">${escapeHtml(placeholderText)}</span></span>
      <span class="o3-field-arrow" aria-hidden="true"></span>
    </button>
    <div class="o3-dropdown" id="${containerId}Options">
      <div class="o3-dd-search-wrap"><input type="text" class="o3-dd-search" aria-label="Поиск по списку" placeholder="Поиск..."></div>
      <div class="o3-dd-list"></div>
    </div>
  `;

  const searchInput = el.querySelector('.o3-dd-search');
  const dropdown = el.querySelector('.o3-dropdown');
  renderMultiSelectOptions(state, '');

  const trigger = el.querySelector('.o3-filter-trigger');
  trigger.addEventListener('click', () => {
    const wasOpen = el.classList.contains('open');
    closeAllMultiSelects();
    if (!wasOpen) {
      el.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
      positionMultiSelectDropdown(el, dropdown);
      if (searchInput) {
        searchInput.value = '';
        renderMultiSelectOptions(state, '');
        searchInput.focus();
      }
    }
  });

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.classList.contains('open')) {
      closeAllMultiSelects();
      trigger.focus();
    }
  });

  dropdown.addEventListener('click', (e) => {
    e.stopPropagation();
    const item = e.target.closest('.o3-dd-item');
    if (!item) return;
    const val = item.getAttribute('data-val');
    if (val === '__CLEAR_ALL__') state.selected.clear();
    else if (state.selected.has(val)) state.selected.delete(val);
    else state.selected.add(val);

    updateMultiSelectHeader(state);
    renderMultiSelectOptions(state, searchInput ? searchInput.value : '');
    if (state.onChange) state.onChange();
    const selectedItem = Array.from(dropdown.querySelectorAll('.o3-dd-item')).find(option => option.getAttribute('data-val') === val);
    if (selectedItem) selectedItem.focus();
  });

  if (searchInput) {
    searchInput.addEventListener('input', (e) => renderMultiSelectOptions(state, e.target.value));
  }
}

function positionMultiSelectDropdown(el, dropdown) {
  dropdown.style.left = '0px';
  dropdown.style.top = '';
  dropdown.style.bottom = '';
  if (!dropdown.getBoundingClientRect || !el.getBoundingClientRect) return;
  const rect = dropdown.getBoundingClientRect();
  const fieldRect = el.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
  const shift = Math.max(12 - rect.left, Math.min(0, viewportWidth - 12 - rect.right));
  dropdown.style.left = `${shift}px`;
  if (rect.bottom > viewportHeight - 12 && fieldRect.top > viewportHeight - fieldRect.bottom) {
    dropdown.style.top = 'auto';
    dropdown.style.bottom = 'calc(100% + 4px)';
  }
}

window.addEventListener('resize', () => {
  document.querySelectorAll('.o3-field.open').forEach(el => {
    const dropdown = el.querySelector('.o3-dropdown');
    if (dropdown) positionMultiSelectDropdown(el, dropdown);
  });
});

function setMultiSelectOptions(containerId, items, customLabels = {}) {
  const state = multiSelectRegistry.get(containerId);
  if (!state) return;
  state.options = items.map(v => ({ value: String(v), label: customLabels[v] || String(v) }));
  const validValues = new Set(state.options.map(o => o.value));
  Array.from(state.selected).forEach(val => {
    if (!validValues.has(val)) state.selected.delete(val);
  });
  updateMultiSelectHeader(state);
  renderMultiSelectOptions(state, '');
}

function syncExecutorSharedFilter(sourceId, kind, rerender = true) {
  const source = multiSelectRegistry.get(sourceId);
  if (!source) return;
  const targetIds = {
    DocType: ['exWrapDocType', 'alertDocTypeFilter'],
    Heading: ['exWrapHeading', 'alertHeadingFilter'],
    Queue: ['exWrapQueue', 'alertQueueFilter'],
    Origin: ['exWrapOrigin', 'alertOriginFilter']
  }[kind];
  targetIds.forEach(id => {
    if (id === sourceId) return;
    const target = multiSelectRegistry.get(id);
    if (!target) return;
    target.selected = new Set(source.selected);
    updateMultiSelectHeader(target);
    renderMultiSelectOptions(target, '');
  });
  if (rerender) renderWidgetTable('executors');
}

function updateMultiSelectHeader(state) {
  const el = document.getElementById(state.containerId);
  if (!el) return;
  const valEl = el.querySelector('.o3-field-value');
  const trigger = el.querySelector('.o3-filter-trigger');
  if (state.selected.size === 0) {
    valEl.textContent = state.placeholderText;
  } else {
    const labels = state.options.filter(o => state.selected.has(o.value)).map(o => o.label);
    valEl.textContent = labels.join(', ');
  }
  trigger.title = state.labelText + ': ' + valEl.textContent;
  trigger.setAttribute('aria-label', trigger.title);
  trigger.classList.toggle('has-selection', state.selected.size > 0);
}

function renderMultiSelectOptions(state, searchQuery) {
  const el = document.getElementById(state.containerId);
  if (!el) return;
  const listEl = el.querySelector('.o3-dd-list');
  const q = (searchQuery || '').trim().toLowerCase();
  const filtered = state.options.filter(o => !q || o.label.toLowerCase().includes(q));

  let html = `<button type="button" class="o3-dd-item ${state.selected.size === 0 ? 'selected' : ''}" data-val="__CLEAR_ALL__">
    <span class="o3-dd-item-text">${state.placeholderText}</span>
    <span class="o3-dd-check">${CHECK_SVG}</span>
  </button>`;

  html += filtered.map(o => {
    const isSel = state.selected.has(o.value);
    return `<button type="button" class="o3-dd-item ${isSel ? 'selected' : ''}" aria-pressed="${isSel}" data-val="${escapeHtml(o.value)}">
      <span class="o3-dd-item-text" title="${escapeHtml(o.label)}">${escapeHtml(o.label)}</span>
      <span class="o3-dd-check">${CHECK_SVG}</span>
    </button>`;
  }).join('');
  if (q && filtered.length === 0) html += '<div class="o3-dd-empty" role="status">Ничего не найдено</div>';
  listEl.innerHTML = html;
}

function getMultiSelectValues(containerId) {
  const st = multiSelectRegistry.get(containerId);
  return st ? st.selected : new Set();
}

function resetMultiSelect(containerId) {
  const st = multiSelectRegistry.get(containerId);
  if (!st) return;
  st.selected.clear();
  updateMultiSelectHeader(st);
  renderMultiSelectOptions(st, '');
}

function closeAllMultiSelects() {
  document.querySelectorAll('.o3-field.open').forEach(el => {
    el.classList.remove('open');
    el.querySelector('.o3-filter-trigger').setAttribute('aria-expanded', 'false');
  });
}

function stateLoadingLabel(label) { return label + ': загрузка'; }

function setFiltersSkeleton(prefix, show) {
  const fields = ['Entity', 'Heading', 'DocType', 'Group', 'Person', 'Queue', 'Origin', 'Mark'];
  if (prefix === 'rg') fields.push('Result');
  fields.forEach(f => {
    const containerId = `${prefix}Wrap${f}`;
    const el = document.getElementById(containerId);
    const st = multiSelectRegistry.get(containerId);
    if (!el || !st) return;
    const valEl = el.querySelector('.o3-field-value');
    if (!valEl) return;

    const trigger = el.querySelector('.o3-filter-trigger');
    trigger.disabled = show;
    if (show) {
      el.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
      el.classList.add('loading-sk');
      trigger.setAttribute('aria-busy', 'true');
      trigger.setAttribute('aria-label', stateLoadingLabel(st.labelText));
      valEl.textContent = 'Загрузка…';
    } else {
      el.classList.remove('loading-sk');
      trigger.removeAttribute('aria-busy');
      updateMultiSelectHeader(st);
    }
  });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.o3-field')) closeAllMultiSelects();
  if (!e.target.closest('.op-picker-wrap')) {
    document.querySelectorAll('.op-picker-dd.open').forEach(el => el.classList.remove('open'));
  }
});

function addLog(level, message, details = null, customTime = null) {
  const timeStr = customTime || (new Date().toLocaleTimeString('ru-RU', { hour12: false }) + '.' + String(new Date().getMilliseconds()).padStart(3, '0'));
  logsArray.push({ time: timeStr, level, message, details });

  const listEl = document.getElementById('logList');
  const countEl = document.getElementById('logCount');
  const accEl = document.getElementById('logAccordion');
  if (countEl) countEl.innerText = logsArray.length;

  if (listEl) {
    const item = document.createElement('div');
    item.className = 'log-entry';
    let html = `<span class="log-time">[${escapeHtml(timeStr)}]</span><span class="log-${escapeHtml(level)}">${escapeHtml(message)}</span>`;
    if (details) {
      const safeDetails = escapeHtml(details);
      html += `<div class="log-details">${safeDetails}</div>`;
    }
    item.innerHTML = html;
    listEl.appendChild(item);
    listEl.scrollTop = listEl.scrollHeight;
  }
  if (level === 'error' && accEl) {
    accEl.classList.add('has-error');
    accEl.open = true;
  }
}

document.getElementById('btnClearLogs').onclick = (e) => {
  e.preventDefault();
  e.stopPropagation();
  logsArray = [];
  document.getElementById('logList').innerHTML = '';
  document.getElementById('logCount').innerText = '0';
  document.getElementById('logAccordion').classList.remove('has-error');
};

document.getElementById('btnCopyLogs').onclick = (e) => {
  e.preventDefault();
  e.stopPropagation();
  const text = logsArray.map(l => `[${l.time}] [${l.level.toUpperCase()}] ${l.message}${l.details ? '\n  -> ' + l.details : ''}`).join('\n');
  navigator.clipboard.writeText(text || 'Логи пусты').then(() => alert('Логи скопированы в буфер обмена!'));
};

const STATE = {
  executors: {
    prefix: 'ex', mode: 'executors', roleTitle: 'Исполнитель', dateColName: 'Дата_Закрытия',
    docs: [], fetchedAt: null, groupsExpandedByDefault: false, groupExpansion: new Map(), expandedUsers: new Set(), expandedGroupDocTypes: new Set(), totalDocTypesExpanded: false,
    expandedGroupRequestThemes: new Set(), expandedUserRequestThemes: new Set(), totalRequestThemesExpanded: false,
    allUsersExpanded: false, isTotalsBreakdownExpanded: false, isMarksExpanded: false, lastExportRows: [], hasLoadedOnce: false, loading: false, requestId: null
  },
  registrars: {
    prefix: 'rg', mode: 'registrars', roleTitle: 'Регистратор', dateColName: 'Дата_Создания',
    docs: [], fetchedAt: null, groupsExpandedByDefault: false, groupExpansion: new Map(), expandedUsers: new Set(), expandedGroupDocTypes: new Set(), totalDocTypesExpanded: false,
    expandedGroupRequestThemes: new Set(), expandedUserRequestThemes: new Set(), totalRequestThemesExpanded: false,
    allUsersExpanded: false, isTotalsBreakdownExpanded: false, isMarksExpanded: false, lastExportRows: [], hasLoadedOnce: false, loading: false, requestId: null
  }
};

function formatYMDToRu(ymd) {
  if (!ymd) return '—';
  const [y, m, d] = ymd.split('-');
  return `${d}.${m}.${y}`;
}

function formatDateOnlyRu(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleDateString('ru-RU');
}

function formatDateTimeRu(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleDateString('ru-RU') + ' ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function formatDateTimeWithSecRu(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleDateString('ru-RU') + ' ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatTimeHMS(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return '—';
  return dateObj.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatStatusDuration(setAtIso, referenceIso) {
  if (!setAtIso) return '';
  const start = new Date(setAtIso);
  const end = referenceIso ? new Date(referenceIso) : new Date();
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((end - start) / 1000));
  if (diffSec < 60) return `${diffSec} сек`;
  const totalMins = Math.floor(diffSec / 60);
  if (totalMins < 60) return `${totalMins} мин`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs < 24) return mins > 0 ? `${hrs} ч ${mins} м` : `${hrs} ч`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days} д ${remHrs} ч` : `${days} д`;
}

function getPersonStatusRender(statusInfo, fetchedAtIso, personLabel) {
  if (!personLabel || personLabel === 'Не назначен' || personLabel === 'Не указан') return { html: '', text: '' };
  if (statusInfo && statusInfo.loading) return { html: '<span class="op-status-skeleton"><span class="sk-inline"></span></span>', text: 'Загружается' };
  const rawSt = (statusInfo && statusInfo.status) ? statusInfo.status : 'UNKNOWN_STATUS';
  const meta = OPERATOR_STATUS_MAP[rawSt] || OPERATOR_STATUS_MAP.UNKNOWN_STATUS;
  const dur = formatStatusDuration(statusInfo && statusInfo.setAt, fetchedAtIso);
  const durPart = dur ? ` <span class="op-status-dur">· ${dur}</span>` : '';
  const sinceTitle = (statusInfo && statusInfo.setAt) ? `Установлен: ${formatDateTimeWithSecRu(statusInfo.setAt)}` : 'Время установки статуса не найдено';
  const html = `<span class="op-status-badge ${meta.cls}" title="Статус: ${meta.label} (${sinceTitle})"><span class="op-status-dot"></span>${meta.label}${durPart}</span>`;
  const text = dur ? `${meta.label} (${dur})` : meta.label;
  return { html, text };
}

function getDocActivityDate(d, mode) {
  const t = d.ticket || {};
  const closed = d.isInternalRequest ? d.internalRequestClosedAt || t.closedAt : t.closedAt;
  const rawIso = mode === 'registrars' ? d.createdAt
    : t.status === 'CLOSED' || closed ? closed : d.updatedAt || d.createdAt;
  if (!rawIso) return null;
  const dt = new Date(rawIso);
  return isNaN(dt.getTime()) ? null : dt;
}

function getDocSlotIndex(d, mode) {
  const dt = getDocActivityDate(d, mode);
  if (!dt) return -1;
  return dt.getHours() * 4 + Math.floor(dt.getMinutes() / 15);
}

function formatSlotRange(slotIdx) {
  const startMin = slotIdx * 15;
  const endMin = startMin + 15;
  const h1 = String(Math.floor(startMin / 60)).padStart(2, '0');
  const m1 = String(startMin % 60).padStart(2, '0');
  const h2 = String(Math.floor(endMin / 60) % 24).padStart(2, '0');
  const m2 = String(endMin % 60).padStart(2, '0');
  return `${h1}:${m1}–${h2}:${m2}`;
}

function formatHeadingRu(h) {
  if (h === 'INCOMING') return 'Входящий';
  if (h === 'OUTGOING') return 'Исходящий';
  return h || '—';
}

function getLegalEntity(d) {
  const name = String(d.documentName || '').trim();
  const dashIdx = name.indexOf('-');
  return dashIdx > 0 ? name.slice(0, dashIdx).trim().toUpperCase() : 'Без префикса';
}

function getOperatorLabel(d) {
  const t = d.ticket || {};
  const opInfo = d.operatorInfo || {};
  const upn = (t.operator && t.operator.upn) || '';
  if (!upn) return 'Не назначен';
  return opInfo.fullName ? `${opInfo.fullName} (${upn})` : upn;
}

function getOperatorUpn(d) { return (d.ticket && d.ticket.operator && d.ticket.operator.upn) || ''; }
function getOperatorGroup(d) { return (d.operatorInfo && d.operatorInfo.groupName) || 'Без группы'; }

function getCreatorLabel(d) {
  const t = d.ticket || {};
  const crInfo = d.creatorInfo || {};
  const upn = t.creator || '';
  if (!upn) return 'Не указан';
  return crInfo.fullName ? `${crInfo.fullName} (${upn})` : upn;
}

function getCreatorUpn(d) { return (d.ticket && d.ticket.creator) || ''; }
function getCreatorGroup(d) { return (d.creatorInfo && d.creatorInfo.groupName) || 'Без группы'; }
function getOrigin(d) {
  const t = d && d.ticket || {};
  const value = d && (d.origin || d.firstOrigin) || t.origin || t.firstOrigin || '';
  return String(value || '');
}

// Keep CRM channel codes as filter values; translate only where they are displayed.
const ORIGIN_TRANSLATIONS = Object.freeze({
  AUTO: 'Авто', BANK_ALERT: 'Внутренний алерт банка', CB: 'ЛК ЦБ',
  CHANNEL_INTERNAL_REQUEST: 'Внутренний запрос', CHAT: 'Чат', COURT: 'Суд',
  CRM: 'CRM', EDO: 'ЭДО Диадок', EMAIL: 'Email', EZP: 'ЭЗП', FTS: 'ФТС',
  INVEST_CHAT: 'Инвест', KONTUR_EXTERN: 'Контурн.Экстерн',
  LK_GOSUSLUGI: 'ЛК Госуслуги', LK_NOTARIATE: 'ЛК Нотариата', LK_SFU: 'ЛК СФУ',
  MESSENGER: 'Мессенджер', OFFICE: 'Офис', OFFLINE_APPEAL: 'Оффлайн обращение',
  PHONE_CALL: 'Звонки', POST_MAIL: 'Почта РФ', SCAN_CENTER: 'Скан-центр',
  SMEV: 'СМЭВ', SOCIAL_NETWORKS: 'Соц. сети', VIDEOCALL: 'Видеозвонок'
});

function formatOriginRu(value) {
  const raw = String(value || '').trim();
  return Object.prototype.hasOwnProperty.call(ORIGIN_TRANSLATIONS, raw)
    ? ORIGIN_TRANSLATIONS[raw] : (raw || 'Не указано');
}

function originFilterOptions(values) {
  const sorted = Array.from(values).sort((a, b) => formatOriginRu(a).localeCompare(formatOriginRu(b), 'ru'));
  const counts = new Map();
  for (const value of sorted) {
    const label = formatOriginRu(value);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const labels = Object.fromEntries(sorted.map(value => {
    const label = formatOriginRu(value);
    if (counts.get(label) < 2) return [value, label];
    const suffix = !value ? 'пусто' : (Object.prototype.hasOwnProperty.call(ORIGIN_TRANSLATIONS, value) ? `код: ${value}` : 'текст');
    return [value, `${label} (${suffix})`];
  }));
  return { values: sorted, labels };
}
function getInternalRequestTheme(d) {
  const t = d && d.ticket || {};
  const theme = d && (d.themeName || d.theme_name || (d.theme && d.theme.themeName));
  return String(theme || t.themeName || (t.theme && t.theme.themeName) || 'Без темы');
}
function getPersonByMode(d, mode) { return mode === 'registrars' ? getCreatorLabel(d) : getOperatorLabel(d); }
function getPersonUpnByMode(d, mode) { return mode === 'registrars' ? getCreatorUpn(d) : getOperatorUpn(d); }
function getGroupByMode(d, mode) { return mode === 'registrars' ? getCreatorGroup(d) : getOperatorGroup(d); }

function getPersonStatusInfoByMode(d, mode) {
  const info = mode === 'registrars' ? d.creatorInfo : d.operatorInfo;
  if (!info) return { status: 'UNKNOWN_STATUS', setAt: null };
  return { status: info.currentStatus || 'UNKNOWN_STATUS', setAt: info.statusSetAt || null, loading: !!info.statusLoading };
}

function getDocumentResult(d) {
  return d.resultUnavailable ? 'Не удалось загрузить' : (d.resultName || d.ticket?.result?.name?.trim() || 'Без результата');
}

function getInternalRequestId(d) {
  return d.internalRequestId || d.ticket?.id || d.id;
}

function getDocumentId(d) {
  for (const id of [d?.id, d?.ID]) {
    if (id != null && String(id).trim() !== '') return String(id).trim();
  }
  return '';
}

function getCrmRecordUrl(d) {
  if (d.isInternalRequest) {
    const id = getInternalRequestId(d);
    return id == null || String(id).trim() === '' ? '' : `${CRM_BASE_URL}/statistics/tickets?alertIdIn=${encodeURIComponent(id)}&created=lastMonth%2CtodayEnd`;
  }
  const id = getDocumentId(d);
  return id ? `${CRM_BASE_URL}/sed/document/${encodeURIComponent(id)}` : '';
}

function getDocType(d) { return d.documentTypeName || 'Не указан'; }
function getQueueName(d) { return (d.ticket && d.ticket.queue && d.ticket.queue.name) || 'Без очереди'; }
function getMarksArray(d) { return (Array.isArray(d.ticketMarks) ? d.ticketMarks : []).map(m => m && m.name).filter(Boolean); }

function getSkCardsMarkup() {
  return `<div style="padding:12px;">
    <div class="sk-line" style="height:54px;"></div>
    <div class="sk-line" style="height:54px;"></div>
    <div class="sk-line" style="height:54px; margin-bottom:0;"></div>
  </div>`;
}

function showSkeleton(prefix, show) {
  document.getElementById(`${prefix}Skeleton`).style.display = show ? 'block' : 'none';
  document.getElementById(`${prefix}Table`).style.display = show ? 'none' : 'table';

  setFiltersSkeleton(prefix, show);

  const asOfEl = document.getElementById(`${prefix}AsOfTime`);
  if (asOfEl && show) {
    asOfEl.innerHTML = `<span class="sk-inline"></span>`;
  }

  if (show) document.getElementById(prefix+'BtnCsv').disabled=true;
  if (prefix === 'ex' && show) renderDeadlinePanel();
  document.getElementById(prefix+'Docs').hidden = show;

}

const documentProgress = {executors:new Map(),registrars:new Map(),deadlines:new Map()};

function paintSteps(prefix, steps) {
  const names = {waiting:'ожидание',active:'загрузка',done:'готово',error:'ошибка'};
  const host = document.getElementById(prefix+'Steps');
  host.innerHTML = steps.filter(([,state])=>state).map(([label,state],i)=>
    '<span data-state="'+state+'" aria-label="'+label+', '+names[state]+'"><i aria-hidden="true">'+
    ({active:'',done:'✓',error:'!',waiting:i+1}[state])+'</i>'+label+'</span>').join('');
}

function documentSteps(mode) {
  const pages = [...documentProgress[mode].values()];
  const groups = [['marks','Метки'],['people','Сотрудники']];
  if (mode === 'registrars') groups.push(['results','Результаты регистрации']);
  return groups.map(([key,label])=>{
    const total = pages.reduce((n,p)=>n+p.total,0);
    const count = pages.reduce((n,p)=>n+p[key],0);
    if (!total) {
      const complete = mode === 'executors' && dayStep === 'done' &&
        !queueSteps.slice(0,2).some(state=>state==='active'||state==='waiting');
      return [label,complete?'done':'waiting'];
    }
    return [label+' '+count+'/'+total,count===total?'done':'active'];
  });
}

function paintDocumentProgress(mode) {
  if (mode === 'executors') return renderExecutorSteps();
  const prefix = mode === 'deadlines' ? 'dl' : 'rg';
  const page = documentProgress[mode].get('daily');
  paintSteps(prefix, [['Документы'+(page?' · пачка '+page.page:''),'active'],...documentSteps(mode)]);
}

function receiveDocumentProgress({mode,requestId,status,stage,page,count,total}) {
  const streams = documentProgress[mode];
  if (!requestId || !(streams instanceof Map)) return;
  if (status) {
    if (mode !== 'executors' || !['ASSIGNED','ON_HOLD'].includes(status) || requestId !== executorQueues.requestId) return;
  } else if (mode === 'deadlines' ? requestId !== activeDueRequest :
      !STATE[mode].loading || requestId !== STATE[mode].requestId) return;
  if (![page,count,total].every(Number.isSafeInteger) || page<1 || count<0 || count>total) return;
  const key = status || 'daily';
  if (stage === 'page') streams.set(key,{page,total,marks:0,people:0,results:0});
  else if (['marks','people','results'].includes(stage) && streams.get(key)?.page === page) streams.get(key)[stage]=count;
  else return;
  paintDocumentProgress(mode);
}

let queueSteps = [];
let dayStep, requestStep;
function renderExecutorSteps() {
  const running = STATE.executors.loading || closedRequestsLoading || executorQueues.requestId;
  const requests = requestStep === 'error' || queueSteps[2] === 'error' ? 'error'
    : [requestStep,queueSteps[2]].includes('active') ? 'active'
    : [requestStep,queueSteps[2]].includes('waiting') ? 'waiting' : 'done';
  const steps = [['Закрытые',dayStep],['На удержании',queueSteps[0]],['В работе',queueSteps[1]],
    ...documentSteps('executors'),['Запросы',requests]];
  const opts=loadOptions.executors || {};
  for(const [name,enabled] of [['В работе',opts.work],['На удержании',opts.hold],['Запросы',opts.activeRequests || opts.closedRequests]]) {
    if(enabled===false) steps.splice(steps.findIndex(([title])=>title===name),1);
  }
  paintSteps('ex',steps);
  const failed = steps.some(([,state])=>state==='error');
  document.getElementById('exProgressBar').classList.toggle('active', Boolean(running || failed));
  document.getElementById('exBtnStop').innerText = running ? 'Стоп' : 'Закрыть';
  if (!STATE.executors.loading) document.getElementById('exProgressText').innerText =
    failed ? 'Часть данных не загрузилась' : '';
}

function setProgress(prefix, active, text = '') {
  const bar = document.getElementById(`${prefix}ProgressBar`);
  bar.classList.toggle('active', active);
  if (text) document.getElementById(`${prefix}ProgressText`).innerText = text;
}

let sourceTabId = null;

function showSedUnavailable() {
  if (panelAccess !== 'ready') return;
  panelAccess = 'unavailable';
  const dashboard = document.getElementById('dashboardContent');
  dashboard.hidden = dashboard.inert = true;
  document.body.classList.remove('drawer-open');
  document.getElementById('versionCheckStatus').hidden = true;
  document.getElementById('sedUnavailable').hidden = false;
  document.getElementById('sedMissingTitle').focus();
}

async function findSedTab() {
  try {
    const tab = await querySedTab();
    if (tab) return tab;
  } catch (error) {
    console.warn('СЭД', error);
  }
  showSedUnavailable();
  return null;
}

async function querySedTab() {
  if (panelAccess !== 'ready') return null;
  let tabs = await chrome.tabs.query({ url: "https://crm.bank.ozon.ru/*" });
  if (panelAccess !== 'ready') return null;
  if (!tabs?.length) {
    const allTabs = await chrome.tabs.query({});
    tabs = allTabs.filter(tab => tab.url?.startsWith(CRM_BASE_URL + '/'));
  }
  if (panelAccess !== 'ready') return null;
  // Reordering CRM tabs must not move an open panel to a different search queue.
  const source = tabs.find(tab => tab.id === sourceTabId) || tabs[0];
  sourceTabId = source?.id ?? null;
  return source || null;
}

async function connectSedBridge(tabId, requireFreshScripts = false) {
  if (panelAccess !== 'ready') {
    if (requireFreshScripts) throw new Error('Доступ к СЭД недоступен. Обновите расширение и вкладку СЭД.');
    return;
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['bridge.js'], world: 'ISOLATED' });
    if (panelAccess !== 'ready') {
      if (requireFreshScripts) throw new Error('Доступ к СЭД недоступен. Обновите расширение и вкладку СЭД.');
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ['injector.js'], world: 'MAIN' });
    await new Promise(r => setTimeout(r, 60));
  } catch (err) {
    addLog('warn', `Предупреждение при обновлении скрипта в tabId=${tabId}: ${err.message}`);
    if (requireFreshScripts) throw new Error('Не удалось обновить подключение к СЭД. Обновите вкладку СЭД и повторите назначение.');
  }
}

async function sendWidgetCommand(tabId, command) {
  if (panelAccess !== 'ready') return;
  return chrome.tabs.sendMessage(tabId, {
    ...command, payload: { ...command.payload, panelVersion: localVersion }
  });
}

async function ensureConnectionAndSend(tabId, command) {
  const requireFreshScripts = command.type === 'ASSIGN_TICKETS';
  await connectSedBridge(tabId, requireFreshScripts);
  if (requireFreshScripts && panelAccess !== 'ready') throw new Error('Доступ к СЭД недоступен. Обновите расширение и вкладку СЭД.');
  if (command.type === 'FETCH_OPERATOR_STATUSES' && (!operatorStatusesEnabled(command.payload.mode) ||
      activeOperatorStatusRequestIds[command.payload.mode] !== command.payload.requestId)) return;
  return sendWidgetCommand(tabId, command);
}

// Each panel cancels only its own work, on the CRM tab that actually received it.
const dispatchedLoads = new Map();

function stopDispatchedLoad(section, type) {
  const load = dispatchedLoads.get(section);
  if (!load) return;
  dispatchedLoads.delete(section);
  if (type === 'STOP_FETCH' && dispatchedLoads.get('executors') === load) {
    dispatchedLoads.delete('executors');
  }
  sendWidgetCommand(load.tabId, {
    target: 'INJECTOR', type, payload: { requestId: load.requestId }
  }).catch(() => {});
}

function finishQueueError(error) {
  dispatchedLoads.delete('queues');
  executorQueues.requestId = null;
  queueSteps = queueSteps.map(x=>x === 'done' ? x : 'error');
  renderExecutorSteps();
  showQueueStatus('не удалось обновить');
  addLog('warn', 'Не удалось обновить текущие очереди: ' + error);
}

async function fetchWidgetData(mode, refreshQueues = true) {
  if (panelAccess !== 'ready') return;
  const st = STATE[mode];
  const p = st.prefix;
  const dateYMD = document.getElementById(`${p}Date`).value;
  if (!dateYMD) return;

  const requestId = crypto.randomUUID();
  st.requestId = requestId;
  st.loading = true;
  const includeQueues = mode === 'executors' && refreshQueues;
  if (includeQueues || mode==='registrars') documentProgress[mode].clear();
  else documentProgress[mode].delete('daily');
  if (mode==='registrars') paintDocumentProgress(mode);
  if (includeQueues) stopDispatchedLoad('queues', 'STOP_FETCH');
  stopDispatchedLoad(mode, 'STOP_DATE');
  if (mode === 'executors') {
    closedRequestsLoading = loadOptions.executors?.closedRequests !== false;
    dayStep = 'active';
    requestStep = 'waiting';
    if (includeQueues) queueSteps = ['waiting','waiting','waiting'];
    else if (!executorQueues.requestId) queueSteps = [];
    renderExecutorSteps();
    rawClosedInternalRequestDocs = [];
    st.docs = [];
    st.fetchedAt = null;
    st.lastExportRows = [];
    document.getElementById('exBtnCsv').disabled = true;
    document.getElementById('internalRequestWarning').hidden = true;
    if (includeQueues) {
      executorQueues.requestId = requestId;
      executorQueues.fetchedAt = null;
      executorQueues.ready.clear();
      rawAssignedDocs = [];
      rawHoldDocs = [];
      rawInternalRequestsInWork = [];
      rawInternalRequestsOnHold = [];
      showQueueStatus('обновляются…');
    }
  }

  document.getElementById(`${p}SysDate`).innerText = formatYMDToRu(dateYMD);
  showSkeleton(p, true);
  setProgress(p, true, `Подключение к crm.bank.ozon.ru и запрос документов за ${formatYMDToRu(dateYMD)}...`);

  addLog('info', `Запуск обновления виджета [${mode}] за дату ${dateYMD}`);

  const tab = await findSedTab();
  if (panelAccess !== 'ready') return;
  if (!tab) {
    if (requestId === executorQueues.requestId) finishQueueError('Нет связи с СЭД');
    if (requestId !== st.requestId) return;
    st.loading = false;
    if (mode === 'executors') { closedRequestsLoading = false; dayStep = requestStep = 'error'; renderExecutorSteps(); }
    showSkeleton(p, false);
    if (mode === 'executors') renderWidgetTable(mode);
    const msg = 'Не найдена открытая вкладка https://crm.bank.ozon.ru/! Откройте СЭД в браузере и нажмите «Обновить».';
    setProgress(p, true, msg);
    addLog('error', msg);
    return;
  }

  try {
    await connectSedBridge(tab.id);
    if (panelAccess !== 'ready') return;
    // Selection may have changed while the bridge was connecting.
    const includeDay = requestId === st.requestId;
    const loadQueues = includeQueues && requestId === executorQueues.requestId;
    if (!includeDay && !loadQueues) return;
    const load = { tabId: tab.id, requestId };
    if (includeDay) dispatchedLoads.set(mode, load);
    if (loadQueues) dispatchedLoads.set('queues', load);
    await sendWidgetCommand(tab.id, {
      target: 'INJECTOR',
      type: 'FETCH_DATE',
      payload: { dateYMD, mode, requestId, options: loadOptions[mode], includeDay, includeQueues: loadQueues }
    });
  } catch (e) {
    if (requestId === executorQueues.requestId) finishQueueError(e.message);
    if (requestId !== st.requestId) return;
    st.loading = false;
    if (mode === 'executors') { closedRequestsLoading = false; dayStep = requestStep = 'error'; renderExecutorSteps(); }
    showSkeleton(p, false);
    if (mode === 'executors') renderWidgetTable(mode);
    setProgress(p, true, 'Ошибка связи со вкладкой СЭД: ' + e.message);
    addLog('error', 'Ошибка при отправке команды FETCH_DATE', e.stack || e.message);
  }
}

function operatorStatusesEnabled(mode) {
  return document.getElementById(STATE[mode].prefix + 'Table')?.dataset.statusVisible === 'true';
}

async function requestOperatorStatuses(mode) {
  if (panelAccess !== 'ready' || !operatorStatusesEnabled(mode)) return;
  if (panelAccess !== 'ready') return;
  const sources = mode === 'executors'
    ? [...STATE.executors.docs, ...rawAssignedDocs, ...rawHoldDocs, ...rawClosedInternalRequestDocs, ...rawInternalRequestsInWork, ...rawInternalRequestsOnHold]
    : STATE.registrars.docs;
  const ids = new Set();
  sources.forEach(d => {
    const info = mode === 'registrars' ? d.creatorInfo : d.operatorInfo;
    const id = Number(info && info.operatorId);
    if (info && info.statusLoading && Number.isFinite(id) && id > 0) ids.add(id);
  });
  if (ids.size === 0) return;

  const requestId = `${mode}-${Date.now()}-${++operatorStatusRequestSequence}`;
  activeOperatorStatusRequestIds[mode] = requestId;
  const tab = await findSedTab();
  if (panelAccess !== 'ready') return;
  if (!tab) {
    sources.forEach(d => {
      const info = mode === 'registrars' ? d.creatorInfo : d.operatorInfo;
      if (info) info.statusLoading = false;
    });
    renderWidgetTable(mode);
    return;
  }
  try {
    await ensureConnectionAndSend(tab.id, {
      target: 'INJECTOR',
      type: 'FETCH_OPERATOR_STATUSES',
      payload: { mode, requestId, operatorIds: Array.from(ids) }
    });
  } catch (e) {
    addLog('warn', `Не удалось дозагрузить статусы операторов: ${e.message}`);
    sources.forEach(d => {
      const info = mode === 'registrars' ? d.creatorInfo : d.operatorInfo;
      if (info) info.statusLoading = false;
    });
    renderWidgetTable(mode);
  }
}

const moscowDayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });

function deadlineDay(value) {
  if (!value) return NO_DEADLINE;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? NO_DEADLINE : moscowDayFormatter.format(date);
}

function formatDeadlineDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('ru-RU', {
    timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric'
  });
}

// An empty key denotes missing data; literal placeholder names retain their own identity.
function deadlineGroup(doc, grouping = deadlineAggregateGrouping) {
  const raw = grouping === 'type' ? doc.documentTypeName : grouping === 'origin' ? getOrigin(doc) : doc.ticket?.queue?.name;
  return String(raw ?? '').trim();
}
function deadlineAggregateGroupLabel(kind, value) {
  if (kind === 'origin') return formatOriginRu(value);
  const missingLabel = kind === 'type' ? 'Не указан' : 'Без очереди';
  if (!value) return missingLabel;
  return value === missingLabel ? value + ' (название)' : value;
}
function deadlineGroupFilterOptions(values, kind) {
  const sorted = Array.from(values).sort((a, b) => deadlineAggregateGroupLabel(kind, a).localeCompare(deadlineAggregateGroupLabel(kind, b), 'ru'));
  return { values: sorted, labels: Object.fromEntries(sorted.map(value => [value, deadlineAggregateGroupLabel(kind, value)])) };
}
function matchesDeadlineGroupFilter(doc, kind, selected) {
  return !selected.size || selected.has(deadlineGroup(doc, kind));
}
function deadlineMatchesSelection(doc, selection) {
  const path = selection.path || (selection.group ? [{ kind: deadlineAggregateGrouping, value: selection.group }] : []);
  return path.every(item => deadlineGroup(doc, item.kind) === item.value) &&
    (!selection.day || deadlineDay(doc.deadline) === selection.day);
}
function deadlinePathKey(path) { return JSON.stringify(path); }
function deadlinePathEqual(a, b) { return deadlinePathKey(a || []) === deadlinePathKey(b || []); }
function buildDeadlineAggregate(docs, first, second, third = '') {
  const levels = [first, second, third].filter(Boolean), roots = new Map(), dateTotals = new Map();
  for (const doc of docs) {
    const day = deadlineDay(doc.deadline);
    dateTotals.set(day, (dateTotals.get(day) || 0) + 1);
    let children = roots;
    for (const kind of levels) {
      const key = deadlineGroup(doc, kind);
      if (!children.has(key)) children.set(key, { value: key, counts: new Map(), total: 0, children: new Map() });
      const item = children.get(key);
      item.total++;
      item.counts.set(day, (item.counts.get(day) || 0) + 1);
      children = item.children;
    }
  }
  const dates = Array.from(dateTotals.keys()).sort((a, b) => {
    if (a === NO_DEADLINE) return b === NO_DEADLINE ? 0 : 1;
    if (b === NO_DEADLINE) return -1;
    return a.localeCompare(b);
  });
  function sortRows(map, depth) {
    return Array.from(map.values()).sort((a, b) => deadlineAggregateGroupLabel(levels[depth], a.value).localeCompare(deadlineAggregateGroupLabel(levels[depth], b.value), 'ru'))
      .map(row => ({ ...row, children: sortRows(row.children, depth + 1) }));
  }
  return { rows: sortRows(roots, 0), dates, dateTotals, total: docs.length };
}
function moscowDate(dayOffset = 0) {
  return moscowDayFormatter.format(Date.now() + dayOffset * 86400000);
}

function getDeadlineDate() {
  if (deadlinePeriod === 'custom') return document.getElementById('dueTargetDate').value;
  return moscowDate(deadlinePeriod === 'overdue' ? -1 : deadlinePeriod === 'tomorrow' ? 1 : 0);
}

async function changeDeadlinePeriod(period, force = false) {
  if (panelAccess !== 'ready') return;
  const previousPeriod = deadlinePeriod;
  deadlinePeriod = period;
  const date = getDeadlineDate();
  const sameView = previousPeriod === period && date === targetDueYMD;
  if (sameView && activeDueRequest && !force) return;
  if (!sameView) {
    ASSIGN_STATE.Deadline.selectedAlertIds.clear();
    deadlineAggregateSelection = null;
    deadlineAggregateDatePage = 0;
  }
  const dateInput = document.getElementById('dueTargetDate');
  dateInput.hidden = period !== 'custom';
  document.querySelectorAll('[data-period]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.period === period));
  });
  stopDispatchedLoad('deadlines', 'STOP_DATE');
  targetDueYMD = date;
  activeDueRequest = '';
  const cached = period === 'overdue' ? loadedOverdueYMD : loadedDueYMD;
  const retry = Boolean(dueDateError);
  dueDateError = '';
  if (!date || (!force && !retry && date === cached)) {
    if (date && !sameView) collapseDeadlineTables(period === 'overdue' ? rawOverdueDocs : rawDatedDocs);
    renderDeadlinePanel();
    return;
  }

  const requestId = crypto.randomUUID();
  activeDueRequest = requestId;
  documentProgress.deadlines.clear();
  paintDocumentProgress('deadlines');
  renderDeadlinePanel();
  try {
    const tab = await findSedTab();
    if (panelAccess !== 'ready') return;
    if (!tab) throw new Error('Откройте вкладку СЭД.');
    if (requestId !== activeDueRequest) return;
    await connectSedBridge(tab.id);
    if (panelAccess !== 'ready' || requestId !== activeDueRequest) return;
    dispatchedLoads.set('deadlines', { tabId: tab.id, requestId });
    await sendWidgetCommand(tab.id, {
      target: 'INJECTOR', type: 'FETCH_DUE_DATE', payload: { dueDateYMD: date, options: loadOptions.deadlines, overdue: period === 'overdue', requestId }
    });
  } catch (err) {
    if (requestId !== activeDueRequest) return;
    activeDueRequest = '';
    dueDateError = err.message;
    renderDeadlinePanel();
  }
}

function filterAlertDocsByExecutorsUI(docs) {
  const p = 'ex';
  const selEntities = getMultiSelectValues(`${p}WrapEntity`);
  const selHeadings = getMultiSelectValues(`${p}WrapHeading`);
  const selDocTypes = getMultiSelectValues(`${p}WrapDocType`);
  const selGroups = getMultiSelectValues(`${p}WrapGroup`);
  const selPersons = getMultiSelectValues(`${p}WrapPerson`);
  const selQueues = getMultiSelectValues(`${p}WrapQueue`);
  const selOrigins = getMultiSelectValues(`${p}WrapOrigin`);
  const selMarks = getMultiSelectValues(`${p}WrapMark`);

  return (docs || []).filter(d => {
    if (selEntities.size > 0 && !selEntities.has(getLegalEntity(d))) return false;
    if (selHeadings.size > 0 && !selHeadings.has(d.heading || '')) return false;
    if (!matchesDeadlineGroupFilter(d, 'type', selDocTypes)) return false;
    if (selGroups.size > 0 && !selGroups.has(getOperatorGroup(d))) return false;
    if (selPersons.size > 0 && !selPersons.has(getOperatorLabel(d))) return false;
    if (!matchesDeadlineGroupFilter(d, 'queue', selQueues)) return false;
    if (selOrigins.size > 0 && !selOrigins.has(getOrigin(d))) return false;

    if (selMarks.size > 0) {
      const mks = getMarksArray(d);
      let markMatched = false;
      if (selMarks.has('__ANY__') && mks.length > 0) markMatched = true;
      if (selMarks.has('__NONE__') && mks.length === 0) markMatched = true;
      if (mks.some(m => selMarks.has(m))) markMatched = true;
      if (!markMatched) return false;
    }
    return true;
  });
}

function updateAssignToolbarState(section) {
  const st = ASSIGN_STATE[section];
  if (!st) return;

  const docs = filteredDeadlineDocs;
  const validAlertIds = new Set(docs.map(d => validTicketId(d.ticket && d.ticket.id)).filter(id => id !== null));
  const explanation = document.getElementById('deadlineSelectExplanation');
  if (explanation) {
    const invalid = docs.filter(d => validTicketId(d.ticket && d.ticket.id) === null).length;
    const duplicates = docs.length - invalid - validAlertIds.size;
    explanation.textContent = [invalid ? `Без Ticket ID: ${invalid} (действия недоступны)` : '', duplicates ? `Документов: ${docs.length}; уникальных тикетов для действий: ${validAlertIds.size}` : ''].filter(Boolean).join(' · ');
  }

  Array.from(st.selectedAlertIds).forEach(id => {
    if (!validAlertIds.has(id)) st.selectedAlertIds.delete(id);
  });

  const selCountEl = document.getElementById(`selCount${section}`);
  if (selCountEl) selCountEl.innerText = st.selectedAlertIds.size;

  const chkAllEl = document.getElementById(`chkAll${section}`);
  if (chkAllEl) {
    chkAllEl.disabled = validAlertIds.size === 0;
    chkAllEl.checked = validAlertIds.size > 0 && st.selectedAlertIds.size === validAlertIds.size;
    chkAllEl.indeterminate = st.selectedAlertIds.size > 0 && st.selectedAlertIds.size < validAlertIds.size;
  }

  const btnAssignEl = document.getElementById(`btnAssign${section}`);
  if (btnAssignEl) {
    const canAssign = !st.isAssigning && st.selectedOperator && st.selectedAlertIds.size > 0;
    btnAssignEl.disabled = !canAssign;
    const assignLabel = st.isAssigning
      ? 'Назначение...'
      : (st.selectedAlertIds.size > 0 ? `Назначить (${st.selectedAlertIds.size})` : 'Назначить');
    btnAssignEl.innerHTML = `${ASSIGN_ICON_SVG} <span>${assignLabel}</span>`;
  }

  const btnPushEl = document.getElementById(`btnPush${section}`);
  if (btnPushEl) {
    btnPushEl.disabled = st.selectedAlertIds.size === 0;
    const pushLabel = st.selectedAlertIds.size > 0
      ? `Уведомить (${st.selectedAlertIds.size})`
      : 'Уведомить';
    btnPushEl.innerHTML = `${BELL_ICON_SVG} <span>${pushLabel}</span>`;
  }
}

// Настройки представлений живут в профиле браузера; вид и сортировка независимы.
// Only positive decimal integer IDs may be used for CRM ticket actions.
function validTicketId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[0-9]+$/.test(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
const deadlineDocumentTokens = new WeakMap();
let nextDeadlineDocumentToken = 0;
function deadlineDocumentToken(doc) {
  if (!deadlineDocumentTokens.has(doc)) deadlineDocumentTokens.set(doc, String(++nextDeadlineDocumentToken));
  return deadlineDocumentTokens.get(doc);
}

const DEADLINE_VIEW_KEY = 'o3_sed_deadline_detail_settings_v1';
const DEADLINE_FIELDS = {
  document: { label: 'Документ', value: d => d.isInternalRequest ? getInternalRequestId(d) : d.documentName || getDocumentId(d) },
  actions: { label: 'Действия', value: () => '', noSort: true },
  deadline: { label: 'Срок исполнения', value: d => d.deadline || '', display: d => formatDeadlineDateTime(d.deadline), kind: 'date' },
  heading: { label: 'Направление', value: d => d.heading || '', display: d => formatHeadingRu(d.heading) },
  entity: { label: 'Юрлицо', value: d => getLegalEntity(d) },
  status: { label: 'Статус', value: d => (d.ticket || {}).status || '', display: d => formatTicketStatusRu((d.ticket || {}).status) },
  closed: { label: 'Дата закрытия', executorOnly: true, kind: 'date', value: d => d.internalRequestClosedAt || d.ticket?.closedAt || '' },
  updated: { label: 'Дата изменения', executorOnly: true, kind: 'date', value: d => d.updatedAt || '' },
  created: { label: 'Создан', value: d => d.createdAt || '', display: d => formatDateTimeRu(d.createdAt), kind: 'date' },
  type: { label: 'Тип документа', value: d => d.isInternalRequest ? getInternalRequestTheme(d) : d.documentTypeName || '', display: d => d.isInternalRequest ? (d.categoryName || 'Без категории')+' · '+getInternalRequestTheme(d) : getDocType(d) },
  queue: { label: 'Подразделение', value: d => ((d.ticket || {}).queue || {}).name || '', display: d => getQueueName(d) },
  ticket: { label: 'Ticket ID', value: d => (d.ticket || {}).id || '', kind: 'number' },
  origin: { label: 'Происхождение', value: d => String(d.origin || d.firstOrigin || (d.ticket || {}).origin || (d.ticket || {}).firstOrigin || ''), display: d => formatOriginRu(getOrigin(d)) },
  operator: { label: 'Исполнитель', value: d => getOperatorUpn(d), display: d => deadlinePersonLabel(d, 'operator') },
  creator: { label: 'Регистратор', value: d => getCreatorUpn(d), display: d => deadlinePersonLabel(d, 'creator') },
  correspondent: { label: 'Корреспондент', value: d => (d.correspondent || {}).fullName || '' },
  marks: { label: 'Метки', value: d => getMarksArray(d).join(', ') }
};
const DEADLINE_GROUP_FIELDS = ['heading', 'queue', 'type', 'origin', 'operator', 'creator'];
const DEADLINE_DEFAULT_FIELDS = ['document', 'actions', 'deadline', 'heading', 'type', 'queue', 'origin', 'operator', 'creator', 'correspondent'];
function deadlineDefaultSettings() {
  return { view: 'table', table: { fields: [...DEADLINE_DEFAULT_FIELDS], sort: 'deadline', direction: 'asc', groups: [] }, cards: { fields: [...DEADLINE_DEFAULT_FIELDS], sort: 'deadline', direction: 'asc' } };
}
function normalizeDeadlineSettings(input) {
  const result = deadlineDefaultSettings();
  if (!input || typeof input !== 'object') return result;
  // The deadline list is always a table, including for previously saved card preferences.
  result.view = 'table';
  for (const view of ['table', 'cards']) {
    const source = input[view];
    if (!source || typeof source !== 'object') continue;
    if (Array.isArray(source.fields)) {
      result[view].fields = [...new Set(source.fields.filter(k => Object.hasOwn(DEADLINE_FIELDS, k)))];
      // Migrates older settings while preserving any user-defined order.
      for (const required of ['actions', 'document']) if (!result[view].fields.includes(required)) result[view].fields.unshift(required);
    }
    if (Object.hasOwn(DEADLINE_FIELDS, source.sort) && !DEADLINE_FIELDS[source.sort].noSort) result[view].sort = source.sort;
    result[view].direction = source.direction === 'desc' ? 'desc' : 'asc';
    if (view === 'table' && Array.isArray(source.groups)) result.table.groups = [...new Set(source.groups.filter(k => DEADLINE_GROUP_FIELDS.includes(k)))];
  }
  return result;
}
function readDeadlineSettings() {
  try { return normalizeDeadlineSettings(JSON.parse(localStorage.getItem(DEADLINE_VIEW_KEY) || 'null')); } catch { return deadlineDefaultSettings(); }
}
let deadlineViewSettings = readDeadlineSettings();
const deadlineCollapsedGroups = new Set();
function saveDeadlineSettings() {
  try { localStorage.setItem(DEADLINE_VIEW_KEY, JSON.stringify(deadlineViewSettings)); } catch (e) { console.warn('Не удалось сохранить настройки сроков', e); }
}
function deadlineFieldText(key, doc) {
  const field = DEADLINE_FIELDS[key];
  const value = field.display ? field.display(doc) : field.value(doc);
  if (field.kind === 'date' && !field.display) return formatDateTimeRu(value);
  return value == null || value === '' ? '—' : String(value);
}
function deadlineSortedDocs(docs, view, settings = deadlineViewSettings) {
  const { sort, direction } = settings[view];
  const field = DEADLINE_FIELDS[sort];
  const factor = direction === 'desc' ? -1 : 1;
  const stableTie = (a, b) => {
    const aid = getDocumentId(a.doc);
    const bid = getDocumentId(b.doc);
    if (aid && bid) return aid.localeCompare(bid, 'ru', { numeric: true }) || a.index - b.index;
    if (aid || bid) return aid ? -1 : 1;
    return a.index - b.index;
  };
  return docs.map((doc, index) => ({ doc, index })).sort((a, b) => {
    const av = field.kind === 'number' ? validTicketId(field.value(a.doc)) : field.value(a.doc);
    const bv = field.kind === 'number' ? validTicketId(field.value(b.doc)) : field.value(b.doc);
    const aEmpty = av == null || av === '', bEmpty = bv == null || bv === '';
    if (aEmpty || bEmpty) return aEmpty === bEmpty ? stableTie(a, b) : (aEmpty ? 1 : -1);
    let comparison;
    if (field.kind === 'date') {
      const at = Date.parse(av), bt = Date.parse(bv);
      if (!Number.isFinite(at) || !Number.isFinite(bt)) return Number.isFinite(at) === Number.isFinite(bt) ? stableTie(a, b) : (Number.isFinite(at) ? -1 : 1);
      comparison = sort === 'deadline' ? deadlineDay(av).localeCompare(deadlineDay(bv)) : at - bt;
    } else if (field.kind === 'number') comparison = Number(av) - Number(bv);
    else comparison = deadlineFieldText(sort, a.doc).localeCompare(deadlineFieldText(sort, b.doc), 'ru', { sensitivity: 'base', numeric: true });
    return comparison ? factor * comparison : stableTie(a, b);
  }).map(item => item.doc);
}
function deadlineGroupIdentity(key, doc) {
  if (key==='type' && doc.isInternalRequest) return deadlineFieldText(key,doc);
  if (key === 'type' || key === 'queue') return deadlineGroup(doc, key);
  const raw = DEADLINE_FIELDS[key].value(doc);
  if (key === 'operator' || key === 'creator') return String(raw || '').trim().toLocaleLowerCase('ru');
  return String(raw || '').trim();
}
function deadlinePersonLabel(doc, key) {
  const raw = String(key === 'operator' ? getOperatorUpn(doc) : getCreatorUpn(doc)).trim();
  if (!raw) return 'Не указан';
  const info = key === 'operator' ? doc.operatorInfo : doc.creatorInfo;
  // Результат поиска CRM может быть первым неподходящим профилем. Используем ФИО
  // только если возвращённый профиль сам подтверждает совпадение UPN.
  const matched = String(info?.upn || '').trim().toLowerCase() === raw.toLowerCase();
  if (!matched) return raw;
  const name = info.fullName ? `${info.fullName} (${raw})` : raw;
  return info.groupName ? `${name} · ${info.groupName}` : name;
}
function deadlineGroupLabel(key, doc) {
  if (key === 'type' && doc.isInternalRequest) return deadlineFieldText(key,doc);
  if (key === 'type' || key === 'queue') return deadlineAggregateGroupLabel(key, deadlineGroup(doc, key));
  const raw = DEADLINE_FIELDS[key].value(doc);
  if (key === 'operator' || key === 'creator') return String(raw || '').trim() || 'Не указан';
  return deadlineFieldText(key, doc);
}
function deadlineCheckAndActions(d, section) {
  const id = validTicketId((d.ticket || {}).id);
  const valid = id !== null;
  const name = escapeHtml(d.documentName || getDocumentId(d) || 'Без номера');
  const checked = valid && ASSIGN_STATE[section].selectedAlertIds.has(id);
  return { id: valid ? id : 0, checked, check: valid
    ? `<input type="checkbox" class="doc-check-input" data-doc-check="${section}" data-alert-id="${id}" ${checked ? 'checked' : ''} aria-label="Выбрать документ ${name}">`
    : '<span class="deadline-unavailable" title="Действия недоступны: нет корректного Ticket ID" aria-label="Действия недоступны: нет корректного Ticket ID">—</span>',
    actions: valid ? `<button type="button" class="btn-single-assign" data-single-assign="${section}" data-alert-id="${id}" title="Назначить" aria-label="Назначить документ ${name}">${ASSIGN_ICON_SVG}</button> <button type="button" class="btn-single-push" data-single-push="${section}" data-alert-id="${id}" data-doc-token="${deadlineDocumentToken(d)}" title="Уведомить" aria-label="Уведомить о документе ${name}">${BELL_ICON_SVG}</button>` : '' };
}
function deadlineFieldHtml(key, d) {
  const text = escapeHtml(deadlineFieldText(key, d));
  const actions = key === 'operator' ? buildPersonActionButtonsHtml(getOperatorUpn(d)) : key === 'creator' ? buildPersonActionButtonsHtml(getCreatorUpn(d)) : '';
  return `<span class="deadline-field-wrap"><details class="deadline-detail-value"><summary title="Показать полностью">${text}</summary><div class="deadline-detail-popover">${text}</div></details>${actions}</span>`;
}
function deadlineDocLink(d) {
  const url = getCrmRecordUrl(d);
  const title = escapeHtml(d.isInternalRequest ? 'Запрос №'+getInternalRequestId(d) : d.documentName || getDocumentId(d) || 'Без номера');
  return url
    ? `<a class="deadline-detail-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="Открыть документ в СЭД">${DOC_ICON_SVG}<span>${title} ↗</span></a>`
    : `<span class="deadline-detail-link" title="Ссылка недоступна: нет ID документа">${DOC_ICON_SVG}<span>${title}</span></span>`;
}
function setDetailDepth(docs, keys, depth, collapsed = deadlineCollapsedGroups) {
  if (!Number.isInteger(depth) || depth < 1 || depth > keys.length + 1) return;
  collapsed.clear();
  if (depth > keys.length) return;
  for (const doc of docs) {
    const path = [];
    for (const key of keys) {
      path.push([key, deadlineGroupIdentity(key, doc)]);
      if (path.length >= depth) collapsed.add(encodeURIComponent(JSON.stringify(path)));
    }
  }
}
// Hidden descendants are already closed. Close every visible branch below this row too.
function collapseDeadlineTables(docs) {
  setDetailDepth(docs, deadlineViewSettings.table.groups, 1);
  deadlineAggregateCollapsed.clear();
  const levels = [deadlineAggregateGrouping, deadlineAggregateSecondGrouping, deadlineAggregateThirdGrouping].filter(Boolean);
  for (const doc of docs) {
    const path = [];
    for (const kind of levels.slice(0, -1)) {
      path.push({ kind, value: deadlineGroup(doc, kind) });
      deadlineAggregateCollapsed.add(deadlinePathKey(path));
    }
  }
}

function toggleTreeBranch(button, collapsed, aggregate) {
  const attr = aggregate ? 'data-aggregate-toggle' : 'data-deadline-collapse';
  const keyOf = el => aggregate ? decodeURIComponent(el.getAttribute(attr)) : el.getAttribute(attr);
  const key = keyOf(button);
  if (collapsed.delete(key)) return;
  collapsed.add(key);
  const row = button.closest('tr');
  const depthOf = tr => Number(aggregate ? tr.className.match(/deadline-aggregate-depth-(\d+)/)?.[1] : tr.dataset.depth);
  const depth = depthOf(row);
  for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
    if (depthOf(next) <= depth) break;
    const child = next.querySelector('button[' + attr + ']');
    if (child) collapsed.add(keyOf(child));
  }
}
function detailDepthLinks(keys, enabled) {
  if (!keys.length) return 'Без группировки';
  return [...keys.map(key => DEADLINE_FIELDS[key].label), 'Все документы'].map((label, index) => {
    const action = index === keys.length ? 'Раскрыть все группы документов' : 'Показать группы до уровня «' + label + '»';
    return `<button type="button" class="deadline-level-link" data-detail-depth="${index + 1}" aria-controls="listDeadline" title="${escapeHtml(action)}" aria-label="${escapeHtml(action)}" ${enabled ? '' : 'disabled'}>${escapeHtml(label)}</button>`;
  }).join('<span aria-hidden="true"> → </span>');
}
function deadlineGroupRows(docs, keys, row, depth = 0, path = [], closed = deadlineCollapsedGroups, span = 1 + deadlineViewSettings.table.fields.length) {
  if (depth >= keys.length) return docs.map(row).join('');
  const key = keys[depth];
  const groups = new Map();
  for (const doc of docs) {
    const identity = deadlineGroupIdentity(key, doc);
    if (!groups.has(identity)) groups.set(identity, { label: deadlineGroupLabel(key, doc), docs: [] });
    groups.get(identity).docs.push(doc);
  }
  const entries = [...groups.entries()].sort((a, b) => !a[0] ? 1 : !b[0] ? -1 : a[1].label.localeCompare(b[1].label, 'ru', { numeric: true }));
  const duplicateLabels = new Map();
  if (key === 'origin') for (const [, group] of entries) duplicateLabels.set(group.label, (duplicateLabels.get(group.label) || 0) + 1);
  return entries.map(([id, group]) => {
    const label = key === 'origin' && duplicateLabels.get(group.label) > 1
      ? `${group.label} (${id ? (id === group.label ? 'значение CRM' : id) : 'нет значения'})`
      : group.label;
    const nextPath = [...path, [key, id]];
    const token = encodeURIComponent(JSON.stringify(nextPath));
    const collapsed = closed.has(token);
    const guides = '<span class="detail-guide" aria-hidden="true"></span>'.repeat(depth);
    const header = `<tr class="deadline-detail-group" data-depth="${depth}"><td colspan="${span}"><button type="button" data-deadline-collapse="${token}" aria-expanded="${!collapsed}">${guides}<span class="obi-disclosure" data-expanded="${!collapsed}" aria-hidden="true"></span><span class="detail-group-name"><span>${escapeHtml(DEADLINE_FIELDS[key].label)}: </span>${escapeHtml(label)}</span><span class="detail-group-count">(${group.docs.length})</span></button></td></tr>`;
    return header + (collapsed ? '' : deadlineGroupRows(group.docs, keys, row, depth + 1, nextPath, closed, span));
  }).join('');
}
const widthStorageKey = 'sed.deadlines.columnWidths.v1';
const aggregateWidthKey = 'sed.deadlines.aggregateWidths.v1';
function bindColumnWidths(table, aggregate = false) {
  const ex=table?.id==='exTable', report = ex || table?.id==='rgTable';
  const rgList=table?.parentElement?.id==='rgList', exList=table?.parentElement?.id==='exList';
  const storageKey = ex ? exWidths : report ? rgWidths : exList ? 'sed.executors.details.widths.v1' : rgList ? 'sed.registrars.details.widths.v1' : aggregate ? aggregateWidthKey : widthStorageKey;
  if (!table) return;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
  const headers = [...table.tHead.rows[0].cells];
  const fit = fitsScreen(ex ? 'executors' : exList ? 'exDocs' : report ? 'registrars' : rgList ? 'rgDocs' : aggregate ? 'summary' : 'documents');
  table.classList.remove('fit-screen');
  if (aggregate) {
    table.style.width = '';
    table.classList.remove('custom-widths');
  }
  const defaults = aggregate ? headers.map(th => Math.round(th.getBoundingClientRect().width)) : [];
  const widths = headers.map((th,index) => {
    const key = aggregate ? (index === 0 ? 'group' : index === headers.length-1 ? 'total' : 'date:' + th.textContent) : th.dataset.column;
    const fallback = ex ? (index===0?398:index<5?190:152) : report ? (index===0 ? 420 : index===1 ? 210 : 160) : aggregate ? defaults[index] : ({selection:72, actions:88, document:160})[key] || 160;
    const min = report ? (index===0 ? 180 : 90) : aggregate ? (index === 0 ? 180 : 90) : key === 'selection' ? 64 : key === 'actions' ? 84 : 96;
    const clamp = n => Math.max(min, Math.min(1200, Math.round(n)));
    const width = Number.isFinite(saved[key]) ? clamp(saved[key]) : fallback;

    const handle = document.createElement('span');
    handle.className = 'document-separator';
    handle.tabIndex = 0;
    handle.setAttribute('role','separator');
    handle.setAttribute('aria-orientation','vertical');
    handle.setAttribute('aria-label','Ширина столбца «' + (aggregate || report ? th.textContent : DEADLINE_FIELDS[key]?.label || 'Выбор') + '»');
    handle.setAttribute('aria-valuemin',min);
    handle.setAttribute('aria-valuemax',1200);
    handle.setAttribute('aria-valuenow',width);
    handle.title = 'Потяните для изменения ширины. Двойной щелчок — вернуть исходную ширину';
    th.append(handle);
    function resize(n, commit) {
      const value = clamp(n);
      widths[th.cellIndex] = value;

      handle.setAttribute('aria-valuenow',value);
      layout();
      if (commit) {
        if (value === fallback) delete saved[key]; else saved[key] = value;
        try { localStorage.setItem(storageKey,JSON.stringify(saved)); } catch {}
      }
    }
    handle.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      const start = widths[th.cellIndex];
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('dragging');
      handle.onpointermove = move => resize(start + move.clientX - e.clientX, false);
      handle.onlostpointercapture = () => {
        handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
        handle.classList.remove('dragging');
        resize(start,false);
      };
      handle.onpointerup = up => {
        handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
        handle.classList.remove('dragging');
        resize(start + up.clientX - e.clientX,true);
      };
    };
    handle.ondblclick = () => resize(fallback,true);
    handle.onkeydown = e => {
      if (!['ArrowLeft','ArrowRight','Home'].includes(e.key)) return;
      e.preventDefault();
      resize(e.key === 'Home' ? fallback : widths[th.cellIndex] + (e.key === 'ArrowLeft' ? -8 : 8),true);
    };
    return width;
  });
  function layout() {
    if (aggregate) table.classList.add('custom-widths');
    const total = widths.reduce((a,b) => a+b,0);
    table.classList.toggle('fit-screen',fit);
    headers.forEach((cell,i) => cell.style.width = fit ? (100 * widths[i] / total) + '%' : widths[i] + 'px');
    table.style.width = fit ? '100%' : total + 'px';
  }
  if (fit || !aggregate || widths.some((w,i) => w !== defaults[i])) layout();
}

function renderDeadlineDetailsTable(docs, section, settings = deadlineViewSettings, closed = deadlineCollapsedGroups) {
  const report = section === 'Registrars' || section === 'Executors';
  const fields = settings.table.fields;
  const sorted = deadlineSortedDocs(docs || [], 'table', settings);
  const row = d => {
    const item = report ? {id:escapeHtml(getDocumentId(d)),check:null} : deadlineCheckAndActions(d, section);
    return `<tr class="doc-card ${item.checked ? 'selected-doc' : ''}" data-card-alert-id="${item.id}">${report ? '' : '<td>'+item.check+'</td>'}${fields.map(key => `<td class="deadline-column-${key}">${key === 'document' ? deadlineDocLink(d) : key === 'actions' ? item.actions : deadlineFieldHtml(key, d)}</td>`).join('')}</tr>`;
  };
  const rows = deadlineGroupRows(sorted, settings.table.groups, row, 0, [], closed, fields.length + (report ? 0 : 1));
  const sortFields = report ? new Set(fields) : new Set(['deadline', 'type', 'queue', 'origin']);
  const headers = fields.map(key => {
    const label = escapeHtml(DEADLINE_FIELDS[key].label);
    if (!sortFields.has(key)) return `<th scope="col" data-column="${key}" class="deadline-column-${key}">${label}</th>`;
    const active = settings.table.sort === key;
    const direction = settings.table.direction;
    const next = active && direction === 'asc' ? 'убыванию' : 'возрастанию';
    return `<th scope="col" data-column="${key}" class="deadline-column-${key}"${active ? ` aria-sort="${direction === 'asc' ? 'ascending' : 'descending'}"` : ''}><button type="button" class="deadline-sort-button" data-deadline-sort="${key}" aria-label="${label}: сортировать по ${next}"><span class="sort-label">${label}</span><span aria-hidden="true">${active ? (direction === 'asc' ? ' ↑' : ' ↓') : ' ↕'}</span></button></th>`;
  }).join('');
  return `<table class="deadline-details-table" aria-label="Список документов"><thead><tr>${report ? '' : '<th scope="col" data-column="selection">Выбор</th>'}${headers}</tr></thead><tbody>${rows || `<tr><td colspan="${fields.length + (report ? 0 : 1)}">Документов не найдено.</td></tr>`}</tbody></table>`;
}
function renderDeadlineCardsList(docs, section) {
  if (!docs || !docs.length) return '<div class="deadline-card-empty">Документов не найдено.</div>';
  return `<div class="deadline-cards-grid">${deadlineSortedDocs(docs, 'cards').map(d => {
    const item = deadlineCheckAndActions(d, section);
    const fields = deadlineViewSettings.cards.fields.map(key => key === 'document'
      ? `<div class="deadline-card-document">${deadlineDocLink(d)}</div>`
      : key === 'actions' ? `<div class="doc-badges-row">${item.actions}</div>`
      : `<div><strong>${escapeHtml(DEADLINE_FIELDS[key].label)}:</strong> ${deadlineFieldHtml(key, d)}</div>`).join('');
    return `<div class="doc-card ${item.checked ? 'selected-doc' : ''}" data-card-alert-id="${item.id}"><div class="deadline-card-head">${item.check}</div><div class="doc-meta deadline-card-fields">${fields}</div></div>`;
  }).join('')}</div>`;
}
function fitsScreen(name) {
  try { return localStorage.getItem('sed.deadlines.layout.' + name) !== 'scroll'; } catch { return true; }
}
function saveSizing(name, fit) {
  if (fitsScreen(name) === fit) return;
  localStorage.setItem('sed.deadlines.layout.' + name, fit ? 'fit' : 'scroll');
}
function settingsGrip(key, enabled = true) {
  return '<span aria-hidden="true" class="settings-grip"' +
    (enabled ? ' data-grip="' + key + '" title="Перетащить для изменения порядка">⠿' : '>') + '</span>';
}
function rowPositions(host) {
  return new Map([...host.querySelectorAll('[data-grip]')].map(grip =>
    [grip.dataset.grip, grip.parentElement.getBoundingClientRect().top]));
}
function animateSettingsRows(host, before) {
  if (!before || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const grip of host.querySelectorAll('[data-grip]')) {
    const row = grip.parentElement;
    const dy = before.get(grip.dataset.grip) - row.getBoundingClientRect().top;
    if (dy) row.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], {duration:180, easing:'ease-out'});
  }
}
function bindSettingsDrag(host, getOrder, render) {
  host.addEventListener('pointerdown', event => {
    const grip = event.target.closest('[data-grip]');
    if (!grip || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const row = grip.parentElement;
    const rows = [...row.parentElement.querySelectorAll('[data-grip]')].map(g => g.parentElement);
    const start = rows.indexOf(row);
    const scroller = row.closest('.deadline-settings-content');
    const initialScroll = scroller.scrollTop;
    const boxes = rows.map(r => r.getBoundingClientRect());
    let target = start, y = event.clientY, frame;
    grip.setPointerCapture(event.pointerId);
    row.classList.add('settings-dragging');
    function update() {
      const area = scroller.getBoundingClientRect();
      const last = scroller.scrollTop;
      scroller.scrollTop += y < area.top + 24 ? -7 : y > area.bottom - 24 ? 7 : 0;
      const delta = y - event.clientY + scroller.scrollTop - initialScroll;
      const top = Math.max(boxes[0].top, Math.min(boxes.at(-1).top, boxes[start].top + delta));
      target = boxes.reduce((best, box, i) => Math.abs(top-box.top) < Math.abs(top-boxes[best].top) ? i : best, 0);
      rows.forEach((r, i) => {
        const shift = i === start ? top-boxes[start].top :
          i > start && i <= target ? -boxes[start].height :
          i < start && i >= target ? boxes[start].height : 0;
        r.style.transform = 'translateY(' + shift + 'px)';
      });
      if (last !== scroller.scrollTop) frame = requestAnimationFrame(update);
    }
    function move(e) {
      if (e.pointerId !== event.pointerId) return;
      y = e.clientY;
      cancelAnimationFrame(frame);
      update();
    }
    function finish(e) {
      if (e.pointerId !== event.pointerId) return;
      cancelAnimationFrame(frame);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', finish);
      grip.removeEventListener('lostpointercapture', finish);
      const before = rowPositions(host);
      rows.forEach(r => r.style.removeProperty('transform'));
      row.classList.remove('settings-dragging');
      if (e.type !== 'pointerup' || start === target || !grip.isConnected) return;
      const order = getOrder();
      const from = order.indexOf(grip.dataset.grip);
      const to = order.indexOf(rows[target].querySelector('[data-grip]').dataset.grip);
      if (from < 0 || to < 0) return;
      order.splice(to, 0, order.splice(from, 1)[0]);
      render();
      animateSettingsRows(host, before);
    }
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', finish);
    grip.addEventListener('lostpointercapture', finish);
  });
}
function deadlineSettingsMarkup(deadlineDraftSettings, deadlineSettingsTab, deadlineSettingsSearch, deadlineSettingsConflict, fitDocuments, report) {
  const view = deadlineDraftSettings.view;
  const cfg = deadlineDraftSettings[view];
  const available = key => !DEADLINE_FIELDS[key].executorOnly || report?.prefix === 'ex';
  const groupTab = view === 'table' ? `<button type="button" data-settings-tab="groups" aria-pressed="${deadlineSettingsTab === 'groups'}">Группировка</button>` : '';
  let body;
  if (deadlineSettingsTab === 'fields') {
    const keys = [...cfg.fields, ...Object.keys(DEADLINE_FIELDS).filter(k => available(k) && !cfg.fields.includes(k) && (!report || k !== "actions"))].filter(k => DEADLINE_FIELDS[k].label.toLocaleLowerCase('ru').includes(deadlineSettingsSearch.toLocaleLowerCase('ru')));
    body = `<fieldset class="table-sizing"><legend>Ширина таблицы</legend><label><input type="radio" name="documentSize" value="scroll" ${fitDocuments ? "" : "checked"} id="documentSizeScroll">Горизонтальная прокрутка</label><label><input type="radio" name="documentSize" value="fit" ${fitDocuments ? "checked" : ""} id="documentSizeFit">Вместить в экран</label></fieldset><label class="deadline-settings-search">Поиск поля <input data-settings-search type="search" value="${escapeHtml(deadlineSettingsSearch)}"></label><p>${report ? 'Документ доступен всегда.' : 'Документ и действия доступны всегда.'} Отмеченные поля показаны в указанном порядке.</p><div class="deadline-settings-list">${keys.map(key => {
      const index = cfg.fields.indexOf(key), on = index !== -1;
      return `<div class="deadline-settings-row">${settingsGrip(key,on)}<label><input type="checkbox" data-settings-field="${key}" ${on ? 'checked' : ''} ${key === 'document' || key === 'actions' ? 'disabled title="Обязательное поле"' : ''}> ${escapeHtml(DEADLINE_FIELDS[key].label)}</label><span>${on ? `<button type="button" data-field-move="${key}" data-direction="-1" aria-label="Переместить ${escapeHtml(DEADLINE_FIELDS[key].label)} вверх" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-field-move="${key}" data-direction="1" aria-label="Переместить ${escapeHtml(DEADLINE_FIELDS[key].label)} вниз" ${index === cfg.fields.length - 1 ? 'disabled' : ''}>↓</button>` : ''}</span></div>`;
    }).join('')}</div>`;
  } else if (deadlineSettingsTab === 'groups' && view === 'table') {
    body = `<p>Порядок определяет вложенность групп. Сортировка действует внутри последней группы.</p><div class="deadline-settings-list">${cfg.groups.map((key, index) => `<div class="deadline-settings-row">${settingsGrip(key)}<span>${index + 1}. ${escapeHtml(DEADLINE_FIELDS[key].label)}</span><span><button type="button" data-group-move="${key}" data-direction="-1" aria-label="Переместить выше" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-group-move="${key}" data-direction="1" aria-label="Переместить ниже" ${index === cfg.groups.length - 1 ? 'disabled' : ''}>↓</button><button type="button" data-group-remove="${key}" aria-label="Удалить ${escapeHtml(DEADLINE_FIELDS[key].label)}">×</button></span></div>`).join('') || '<p>Группировка не выбрана.</p>'}</div><label>Добавить группировку <select data-settings-add-group><option value="">Выберите поле</option>${DEADLINE_GROUP_FIELDS.filter(k => !cfg.groups.includes(k)).map(k => `<option value="${k}">${escapeHtml(DEADLINE_FIELDS[k].label)}</option>`).join('')}</select></label>`;
  } else {
    body = `<label>Поле сортировки <select data-settings-sort>${Object.entries(DEADLINE_FIELDS).filter(([k, f]) => available(k) && !f.noSort).map(([k, f]) => `<option value="${k}" ${cfg.sort === k ? 'selected' : ''}>${escapeHtml(f.label)}</option>`).join('')}</select></label><label>Направление <select data-settings-direction><option value="asc" ${cfg.direction === 'asc' ? 'selected' : ''}>По возрастанию</option><option value="desc" ${cfg.direction === 'desc' ? 'selected' : ''}>По убыванию</option></select></label><p>Пустые значения отображаются в конце.</p>`;
  }
  return `<div class="deadline-settings-backdrop"><section class="deadline-detail-settings" role="dialog" aria-modal="true" aria-labelledby="deadlineSettingsTitle"><div class="deadline-settings-head"><h2 id="deadlineSettingsTitle">Настройки ${view === 'table' ? 'таблицы' : 'карточек'}</h2><button type="button" data-settings-close aria-label="Закрыть">×</button></div><div class="deadline-settings-tabs" role="group" aria-label="Раздел настроек"><button type="button" data-settings-tab="fields" aria-pressed="${deadlineSettingsTab === 'fields'}">Поля</button>${groupTab}<button type="button" data-settings-tab="sort" aria-pressed="${deadlineSettingsTab === 'sort'}">Сортировка</button></div><div class="deadline-settings-content">${deadlineSettingsConflict ? '<p class="deadline-settings-conflict" role="status">Настройки изменились в другом окне. Можно применить свой черновик или <button type="button" data-settings-reload>загрузить сохранённые</button>.</p>' : ''}${body}</div><div class="deadline-settings-foot"><button type="button" class="btn btn-primary" data-settings-apply>Применить</button><button type="button" class="btn btn-ghost" data-settings-close>Отмена</button><button type="button" class="btn btn-ghost" data-settings-reset>Вернуть по умолчанию</button></div></section></div>`;
}
function initDeadlineViewControls() {
  const widget = document.getElementById('widgetDeadlines');
  const toolbar = widget.querySelector('.assign-toolbar');


  toolbar.insertAdjacentHTML('beforebegin', '<div class="rg-tools" id="deadlineSlice"><span id="deadlineAggregateSelection" role="status"></span><button type="button" class="deadline-small-config" id="deadlineAggregateReset" hidden>Сбросить</button></div>');
  toolbar.insertAdjacentHTML('beforeend', '<div id="deadlineSelectExplanation" class="deadline-select-explanation" role="status"></div>');
  widget.insertAdjacentHTML('beforeend', '<div id="deadlineSettingsHost"></div>');
  const host = document.getElementById('deadlineSettingsHost');

  initDocumentControls(false);
}
function initDocumentControls(report) {
  const {prefix,rgCollapsed,readRgDetails,rgNormalize,rgDetailKey,rgDetailWidths,rgDetailDefaults}=report||{};
  const widget = document.getElementById(report ? prefix+'Docs' : 'widgetDeadlines');
  const list = document.getElementById(report ? prefix+'List' : 'listDeadline');
  const host = document.getElementById(report ? prefix+'DocHost' : 'deadlineSettingsHost');
  const closed = report ? rgCollapsed : deadlineCollapsedGroups;
  const sizeName = report ? prefix+'Docs' : 'documents';
  const readView = report ? readRgDetails : readDeadlineSettings;
  const normalize = report ? rgNormalize : normalizeDeadlineSettings;
  let settingsTrigger, deadlineDraftSettings=null, deadlineSettingsTab='fields', deadlineSettingsSearch='', deadlineSettingsConflict=false;
  let fitDocuments=false, resetDocumentWidths=false;
  let viewSettings=readView();
  function saveView(){
    if(report) localStorage.setItem(rgDetailKey,JSON.stringify(prefix==='ex' ? {...viewSettings, dateColumnsVersion:1} : viewSettings));
    else { deadlineViewSettings=viewSettings; saveDeadlineSettings(); }
  }
  function redraw(){
    if(report)report.redraw(viewSettings);
    else {deadlineViewSettings=viewSettings;renderDeadlinePanel();}
  }
function renderDeadlineSettings() {

  if (!host) return;
  const scroll = host.querySelector('.deadline-settings-content')?.scrollTop || 0;
  host.innerHTML = deadlineDraftSettings ? deadlineSettingsMarkup(deadlineDraftSettings,deadlineSettingsTab,deadlineSettingsSearch,deadlineSettingsConflict,fitDocuments,report) : '';
  const content = host.querySelector('.deadline-settings-content');
  if (content) content.scrollTop = scroll;
}

  widget.addEventListener('click', event => {
    const sortButton = event.target.closest('[data-deadline-sort]');
    if (sortButton && (report || ['deadline', 'type', 'queue', 'origin'].includes(sortButton.dataset.deadlineSort)) && !deadlineDraftSettings) {
      const key = sortButton.dataset.deadlineSort;
      viewSettings = readView();
      const table = viewSettings.table;
      table.direction = table.sort === key && table.direction === 'asc' ? 'desc' : 'asc';
      table.sort = key;
      saveView();
      redraw();
      widget.querySelector(`[data-deadline-sort="${key}"]`)?.focus();
      return;
    }
    const trigger = event.target.closest(report ? '#'+prefix+'DocSettings' : '#detailGroupingOpen');
    if (trigger) {
      settingsTrigger = trigger;
      list.querySelectorAll('.deadline-detail-value[open]').forEach(details => { details.open = false; });
      viewSettings = readView();
      fitDocuments = fitsScreen(sizeName); resetDocumentWidths = false; deadlineDraftSettings = normalize(viewSettings); deadlineSettingsTab = 'groups'; deadlineSettingsSearch = ''; deadlineSettingsConflict = false; renderDeadlineSettings();
      host.querySelector('[data-settings-close]').focus();
    }
    const depthButton = event.target.closest('button[data-detail-depth]');
    if (depthButton && !deadlineDraftSettings) {
      const depth = Number(depthButton.dataset.detailDepth);
      setDetailDepth(report ? report.visible : filteredDeadlineDocs, viewSettings.table.groups, depth, closed);
      const getTable = () => widget.querySelector('.deadline-details-table');
      animateTreeChange(getTable(), redraw, getTable);
      widget.querySelector(`button[data-detail-depth="${depth}"]`)?.focus({preventScroll:true});
      return;
    }
    const toggle = event.target.closest('[data-deadline-collapse]') ||
      (!event.target.closest('button,a,input,select,textarea') &&
        event.target.closest('.deadline-detail-group')?.querySelector('[data-deadline-collapse]'));
    if (toggle) {
      const key = toggle.dataset.deadlineCollapse;
      toggleTreeBranch(toggle, closed, false);
      animateTreeChange(toggle.closest('table'), redraw, () => widget.querySelector('.deadline-details-table'));
      const next = [...widget.querySelectorAll('[data-deadline-collapse]')].find(x => x.dataset.deadlineCollapse === key);
      next?.focus({ preventScroll: true });
    }
  });
  bindSettingsDrag(host, () => deadlineDraftSettings[deadlineDraftSettings.view][deadlineSettingsTab], renderDeadlineSettings);
  function discardDeadlineDraft() {
    deadlineDraftSettings = null; viewSettings = readView();
    renderDeadlineSettings(); redraw(); settingsTrigger?.focus({ preventScroll: true });
  }
  host.addEventListener('click', event => {
    const el = event.target.closest('button'); if (!el || !deadlineDraftSettings) return;
    if (el.closest('.obi-compact-select')) return;
    const cfg = deadlineDraftSettings[deadlineDraftSettings.view];
    if (el.hasAttribute('data-settings-close')) { discardDeadlineDraft(); return; }
    if (el.hasAttribute('data-settings-apply')) {
      saveSizing(sizeName, fitDocuments);
      if (resetDocumentWidths) localStorage.removeItem(report ? rgDetailWidths : widthStorageKey);
      const draft = normalize(deadlineDraftSettings);
      const fresh = readView(); fresh[draft.view] = draft[draft.view]; fresh.view = draft.view;
      const regroup = fresh.table.groups.join() !== viewSettings.table.groups.join();
      if (regroup) closed.clear();
      viewSettings = fresh;
      deadlineDraftSettings = null;
      saveView();
      renderDeadlineSettings();
      const getTable = () => widget.querySelector('.deadline-details-table');
      if (regroup) animateTreeChange(getTable(), redraw, getTable);
      else redraw();
      settingsTrigger?.focus({ preventScroll: true });
      return;
    }
    if (el.hasAttribute('data-settings-reset')) { fitDocuments = true; resetDocumentWidths = true; const defaults = (report ? rgDetailDefaults() : deadlineDefaultSettings()); deadlineDraftSettings[deadlineDraftSettings.view] = defaults[deadlineDraftSettings.view]; }
    if (el.hasAttribute('data-settings-reload')) { fitDocuments = fitsScreen(sizeName); resetDocumentWidths = false; deadlineDraftSettings = readView(); deadlineSettingsConflict = false; }
    if (el.dataset.settingsTab) deadlineSettingsTab = el.dataset.settingsTab;
    const before = (el.dataset.fieldMove || el.dataset.groupMove) && rowPositions(host);
    for (const [attribute, array] of [['fieldMove', cfg.fields], ['groupMove', cfg.groups]]) {
      if (!array || !el.dataset[attribute]) continue;
      const index = array.indexOf(el.dataset[attribute]), next = index + Number(el.dataset.direction);
      if (index >= 0 && next >= 0 && next < array.length) [array[index], array[next]] = [array[next], array[index]];
    }
    if (el.dataset.groupRemove) cfg.groups = cfg.groups.filter(k => k !== el.dataset.groupRemove);
    const focusSelector = el.dataset.fieldMove ? `[data-field-move="${el.dataset.fieldMove}"][data-direction="${el.dataset.direction}"]` : el.dataset.groupMove ? `[data-group-move="${el.dataset.groupMove}"][data-direction="${el.dataset.direction}"]` : el.dataset.settingsTab ? `[data-settings-tab="${el.dataset.settingsTab}"]` : '';
    renderDeadlineSettings();
    animateSettingsRows(host, before);
    let next = focusSelector && host.querySelector(focusSelector);
    if (!next || next.disabled) next = el.dataset.fieldMove ? host.querySelector(`[data-field-move="${el.dataset.fieldMove}"]:not(:disabled)`) : el.dataset.groupMove ? host.querySelector(`[data-group-move="${el.dataset.groupMove}"]:not(:disabled)`) : el.dataset.groupRemove ? host.querySelector('[data-settings-add-group]') : null;
    (next || host.querySelector('[data-settings-tab]') || host.querySelector('[data-settings-close]'))?.focus();
  });
  host.addEventListener('change', event => {
    if (!deadlineDraftSettings) return;
    const el = event.target, cfg = deadlineDraftSettings[deadlineDraftSettings.view];
    if (el.name === 'documentSize') { fitDocuments = el.value === 'fit'; return; }
    if (el.dataset.settingsField) { const key = el.dataset.settingsField; if (el.checked && !cfg.fields.includes(key)) cfg.fields.push(key); else if (!el.checked) cfg.fields = cfg.fields.filter(k => k !== key); }
    if (el.hasAttribute('data-settings-add-group') && DEADLINE_GROUP_FIELDS.includes(el.value) && !cfg.groups.includes(el.value)) cfg.groups.push(el.value);
    if (el.hasAttribute('data-settings-sort') && Object.hasOwn(DEADLINE_FIELDS, el.value) && !DEADLINE_FIELDS[el.value].noSort) cfg.sort = el.value;
    if (el.hasAttribute('data-settings-direction')) cfg.direction = el.value === 'desc' ? 'desc' : 'asc';
    const focusSelector = el.dataset.settingsField ? `[data-settings-field="${el.dataset.settingsField}"]` : el.hasAttribute('data-settings-add-group') ? '[data-settings-add-group]' : el.hasAttribute('data-settings-sort') ? '[data-settings-sort]' : '[data-settings-direction]';
    renderDeadlineSettings();
    const next = host.querySelector(focusSelector); if (next) next.focus();
  });
  host.addEventListener('input', event => { if (!event.target.hasAttribute('data-settings-search')) return; const pos = event.target.selectionStart; deadlineSettingsSearch = event.target.value; renderDeadlineSettings(); const search = host.querySelector('[data-settings-search]'); search.focus(); search.setSelectionRange(pos, pos); });
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape') { discardDeadlineDraft(); event.stopPropagation(); return; }
    if (event.key === 'Tab') { const controls = [...host.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)')]; if (!controls.length) return; if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); } else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); } }
  });
  window.addEventListener('storage', event => { if (event.key !== (report ? rgDetailKey : DEADLINE_VIEW_KEY)) return; if (deadlineDraftSettings) { deadlineSettingsConflict = true; renderDeadlineSettings(); host.querySelector('[data-settings-reload]')?.focus(); } else { viewSettings = readView(); redraw(); } });

  list.addEventListener('toggle', event => {
    if (!event.target.matches('.deadline-detail-value') || !event.target.open) return;
    list.querySelectorAll('.deadline-detail-value[open]').forEach(details => { if (details !== event.target) details.open = false; });
  }, true);
  document.addEventListener('click', event => {
    if (event.target.closest('.deadline-detail-value')) return;
    list.querySelectorAll('.deadline-detail-value[open]').forEach(details => { details.open = false; });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || deadlineDraftSettings) return;
    const open = list.querySelector('.deadline-detail-value[open]');
    if (open) { open.open = false; open.querySelector('summary')?.focus(); event.stopPropagation(); }
  });
}
// Animate only explicit hierarchy changes; data refreshes remain immediate.
function animateTreeChange(table, update, currentTable = () => table) {
  let body = table?.querySelector('tbody');
  if (!body || !Element.prototype.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches || body.rows.length > 600) {
    update();
    return;
  }
  function rowsByKey() {
    const result = new Map(), occurrences = new Map();
    let group = '', person = '';
    for (const row of body.rows) {
      const groupCell = row.querySelector('[data-grp]'), personCell = row.querySelector('[data-usr]');
      if (groupCell) { group = groupCell.getAttribute('data-grp'); person = ''; }
      if (personCell) person = personCell.getAttribute('data-usr');
      if (row.classList.contains('total-row')) { group = '__total__'; person = ''; }
      const aggregate = row.querySelector('button[data-aggregate-kind="row"]');
      const detail = row.querySelector('[data-deadline-collapse]');
      const base = row.dataset.rgPath || (detail ? 'detail:' + detail.dataset.deadlineCollapse
        : row.hasAttribute('data-card-alert-id') ? 'doc:' + row.dataset.cardAlertId
        : aggregate ? 'aggregate:' + aggregate.getAttribute('data-path')
        : groupCell ? 'group:' + group : personCell ? 'person:' + person
        : [group, person, row.className, row.cells[0]?.textContent.trim()].join('\u0000'));
      const index = occurrences.get(base) || 0;
      occurrences.set(base, index + 1);
      result.set(base + '\u0000' + index, row);
    }
    return result;
  }
  const before = new Map();
  rowsByKey().forEach((row, key) => before.set(key, row.getBoundingClientRect()));
  update();
  // The documents panel replaces its table, while the summary keeps its tbody.
  body = currentTable()?.querySelector('tbody');
  if (!body || body.rows.length > 600) return;
  const duration = 180, easing = 'cubic-bezier(.2, 0, 0, 1)';
  rowsByKey().forEach((row, key) => {
    const rect = row.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight || !rect.height) return;
    const previous = before.get(key);
    if (!previous) {
      row.animate([{ opacity: 0, clipPath: 'inset(0 0 75% 0)' }, { opacity: 1, clipPath: 'inset(0 0 0 0)' }], { duration, easing });
    } else {
      const offset = previous.top - rect.top;
      if (Math.abs(offset) > 0.5 && Math.abs(offset) < window.innerHeight * 2) {
        row.animate([{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }], { duration, easing });
      }
    }
  });
}
function renderDeadlineAggregate(docs, ready, message, incomplete, size = docs.length, period = 'За весь период') {
  const table = document.getElementById('deadlineAggregateTable');
  const thead = table.querySelector('thead');
  const tbody = table.querySelector('tbody');
  const status = document.getElementById('deadlineAggregateStatus');
  const pagination = document.getElementById('deadlineAggregatePagination');
  const reset = document.getElementById('deadlineAggregateReset');
  const selectionLabel = document.getElementById('deadlineAggregateSelection');
  const selection = deadlineAggregateSelection;
  const title = kind => ({ type: 'Тип документа', queue: 'Подразделение', origin: 'Происхождение' })[kind] || '';
  const levels = [deadlineAggregateGrouping, deadlineAggregateSecondGrouping, deadlineAggregateThirdGrouping].filter(Boolean);
  document.getElementById('deadlineAggregateGroupingLabel').innerHTML = levels.length > 1
    ? levels.map((level, index) => `<button type="button" class="deadline-level-link" data-expand-depth="${index + 1}" aria-label="Раскрыть сводку до уровня: ${escapeHtml(title(level))}" title="Раскрыть до этого уровня" ${!ready || !docs.length ? 'disabled' : ''}>${escapeHtml(title(level))}</button>`).join('<span aria-hidden="true"> → </span>')
    : (levels.map(level => escapeHtml(title(level))).join('') || 'Без группировки');
  reset.hidden = !selection;
  const selectionPathLabel = (item, index, path) => {
    const label = deadlineAggregateGroupLabel(item.kind, item.value);
    if (item.kind !== 'origin') return label;
    const siblings = new Set(docs.filter(doc => path.slice(0, index).every(parent => deadlineGroup(doc, parent.kind) === parent.value))
      .map(doc => deadlineGroup(doc, 'origin')));
    const sameLabels = [...siblings].filter(value => deadlineAggregateGroupLabel('origin', value) === label);
    if (sameLabels.length < 2) return label;
    return label + ' (' + (!item.value ? 'нет значения' : item.value === label ? 'значение CRM' : item.value) + ')';
  };
  const pathTitle = selection?.path?.map(selectionPathLabel).join(' → ');
  const range = selection?.day ? (selection.day === NO_DEADLINE ? 'Без срока' : formatYMDToRu(selection.day)) : period;
  selectionLabel.textContent = !ready ? '' : (selection ? [pathTitle,range].filter(Boolean).join(' · ') : 'Все документы') + ' (' + size + ')';
  document.getElementById('deadlineSlice').hidden = !ready;

  table.hidden = !ready || !docs.length;
  pagination.hidden = true;
  if (!ready || !docs.length) {
    thead.innerHTML = '';
    tbody.innerHTML = '';
    status.textContent = message || (ready ? 'Нет документов по выбранным фильтрам.' : 'Загрузка документов…');
    if (ready && incomplete) status.textContent += ' Доступна только часть документов.';
    return;
  }
  status.textContent = incomplete ? 'Загружена только часть документов. Сводка и список могут быть неполными.' : '';
  const aggregate = buildDeadlineAggregate(docs, deadlineAggregateGrouping, deadlineAggregateSecondGrouping, deadlineAggregateThirdGrouping);
  const allDates = aggregate.dates;
  const pageCount = Math.ceil(allDates.length / DEADLINE_DATE_PAGE_SIZE);
  deadlineAggregateDatePage = Math.min(deadlineAggregateDatePage, pageCount - 1);
  const start = deadlineAggregateDatePage * DEADLINE_DATE_PAGE_SIZE;
  const visibleDates = allDates.slice(start, start + DEADLINE_DATE_PAGE_SIZE);
  const displayDate = day => day === NO_DEADLINE ? 'Без срока' : formatYMDToRu(day);
  const groupTitle = levels.map(title).join(' / ') || 'Документы';
  thead.innerHTML = '<tr><th scope="col">' + escapeHtml(groupTitle) + '</th>' +
    visibleDates.map(day => '<th scope="col">' + displayDate(day) + '</th>').join('') + '<th scope="col">Всего за период</th></tr>';
  function metric(kind, path, day, value, label) {
    if (!value) return '0';
    const selected = !!selection && deadlinePathEqual(selection.path, path) && selection.day === day;
    const key = path.length ? path[path.length - 1].value : '';
    return '<button type="button" data-aggregate-kind="' + kind + '" data-key="' + escapeHtml(encodeURIComponent(key)) +
      '" data-path="' + escapeHtml(encodeURIComponent(deadlinePathKey(path))) + '"' +
      (day ? ' data-day="' + escapeHtml(day) + '"' : '') + ' aria-pressed="' + selected + '" aria-label="' +
      escapeHtml(label + ': ' + value) + '">' + value + '</button>';
  }
  function rowsFor(items, depth, parentPath) {
    const kind = levels[depth];
    const counts = new Map();
    for (const item of items) {
      const label = deadlineAggregateGroupLabel(kind, item.value);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return items.map(item => {
      const path = parentPath.concat([{ kind, value: item.value }]);
      let groupLabel = deadlineAggregateGroupLabel(kind, item.value);
      if (kind === 'origin' && counts.get(groupLabel) > 1) groupLabel += ' (' + (!item.value ? 'нет значения' : item.value === groupLabel ? 'значение CRM' : item.value) + ')';
      const label = escapeHtml(groupLabel), encoded = escapeHtml(encodeURIComponent(item.value));
      const pathAttr = escapeHtml(encodeURIComponent(deadlinePathKey(path)));
      const selected = !!selection && deadlinePathEqual(selection.path, path) && !selection.day;
      const name = '<button type="button" data-aggregate-kind="row" data-key="' + encoded + '" data-path="' + pathAttr + '" aria-pressed="' + selected + '" title="' + label + '" aria-label="' + escapeHtml(title(kind) + ': ' + groupLabel) + '">' + label + '</button>';
      const hasChildren = item.children.length > 0, collapsed = deadlineAggregateCollapsed.has(deadlinePathKey(path));
      const toggle = hasChildren ? '<button type="button" class="deadline-aggregate-toggle" data-aggregate-toggle="' + pathAttr + '" aria-expanded="' + !collapsed + '" aria-label="' + (collapsed ? 'Развернуть ' : 'Свернуть ') + escapeHtml(title(kind) + ': ' + groupLabel) + '">' + (collapsed ? '▸' : '▾') + '</button>' : '<span class="deadline-aggregate-toggle-placeholder" aria-hidden="true"></span>';
      const cells = visibleDates.map(day => '<td>' + metric('cell', path, day, item.counts.get(day) || 0, groupLabel + ', ' + displayDate(day)) + '</td>').join('');
      const guides = '<span class="deadline-aggregate-guide" aria-hidden="true"></span>'.repeat(depth);
      let html = '<tr class="deadline-aggregate-depth-' + depth + '"><th scope="row"><div class="deadline-aggregate-node">' + guides + toggle + name + '</div></th>' + cells + '<td>' + metric('row-total', path, null, item.total, groupLabel + ', всего за период') + '</td></tr>';
      if (hasChildren && !collapsed) html += rowsFor(item.children, depth + 1, path);
      return html;
    }).join('');
  }
  let html = levels.length ? rowsFor(aggregate.rows, 0, []) : '';
  html += '<tr class="deadline-aggregate-total"><th scope="row">Всего</th>' + visibleDates.map(day => '<td>' + metric('date-total', [], day, aggregate.dateTotals.get(day), 'Всего за ' + displayDate(day)) + '</td>').join('') +
    '<td><button type="button" data-aggregate-kind="grand-total" data-key="" data-path="%5B%5D" aria-label="Все документы за период: ' + aggregate.total + '">' + aggregate.total + '</button></td></tr>';
  tbody.innerHTML = html;
  pagination.hidden = pageCount <= 1;
  document.getElementById('deadlineAggregatePage').textContent = 'Даты ' + (start + 1) + '–' + (start + visibleDates.length) + ' из ' + allDates.length;
  document.getElementById('deadlineAggregatePrev').disabled = deadlineAggregateDatePage === 0;
  document.getElementById('deadlineAggregateNext').disabled = deadlineAggregateDatePage >= pageCount - 1;
}

function renderDeadlinePanel() {
  const overdue = deadlinePeriod === 'overdue';
  const waiting = Boolean(activeDueRequest);
  setProgress('dl', waiting);
  const error = dueDateError;
  const needsDate = !targetDueYMD;
  const ready = !waiting && !error && !needsDate && (overdue ? loadedOverdueYMD : loadedDueYMD) === targetDueYMD;
  const baseDocs = ready ? filterAlertDocsByExecutorsUI(overdue ? rawOverdueDocs : rawDatedDocs) : [];
  const selection = deadlineAggregateSelection;
  filteredDeadlineDocs = selection
    ? baseDocs.filter(doc => deadlineMatchesSelection(doc, selection))
    : baseDocs;
  const incomplete = overdue ? loadedOverdueIncomplete : loadedDueIncomplete;
  renderDeadlineAggregate(baseDocs, ready, needsDate ? 'Выберите дату истечения срока.' : error, incomplete, filteredDeadlineDocs.length, overdue ? 'Просроченные за весь период' : formatYMDToRu(targetDueYMD));
  const summary = document.getElementById('deadlineAggregateTable');
  if (!summary.hidden && summary.offsetWidth) bindColumnWidths(summary,true);
  const scope = document.querySelector('[data-period][aria-pressed="true"]').textContent;
  document.getElementById('deadlineSummaryScope').textContent = deadlinePeriod === 'custom' && targetDueYMD ? formatYMDToRu(targetDueYMD) : scope;
  const count = document.getElementById('deadlineCount');
  count.className = 'alert-pill ' + (overdue ? 'red' : 'amber');
  count.textContent = ready ? baseDocs.length : (waiting && !needsDate ? '…' : '—');
  const groupingLabel = document.getElementById('detailGroupingLabel');
  if (groupingLabel) groupingLabel.innerHTML = detailDepthLinks(deadlineViewSettings.table.groups,
    ready && !needsDate && !error && filteredDeadlineDocs.length > 0);
  const list = document.getElementById('listDeadline');
  if (needsDate || error) {
    list.textContent = needsDate ? 'Выберите дату истечения срока.' : error;
  } else {
    list.innerHTML = ready ? renderDeadlineDetailsTable(filteredDeadlineDocs, 'Deadline') : getSkCardsMarkup();
    if (ready) bindColumnWidths(list.querySelector('.deadline-details-table'));
  }
  document.getElementById('btnCsvDeadline').disabled = !filteredDeadlineDocs.length;
  updateAssignToolbarState('Deadline');
}

function bindDeadlineFilterControls() {
  const groupingConfig = document.getElementById('deadlineAggregateConfig');
  const groupingList = document.getElementById('deadlineAggregateLevels');
  const groupingAdd = document.getElementById('deadlineAggregateAdd');
  const conflictMessage = document.getElementById('deadlineAggregateConflict');
  const conflictReload = document.getElementById('deadlineAggregateReload');
  const applyButton = document.getElementById('deadlineAggregateApply');
  let draftBase = null, draftConflict = false, draftLevels = [];
  const currentGrouping = () => ({ first: deadlineAggregateGrouping, second: deadlineAggregateSecondGrouping, third: deadlineAggregateThirdGrouping });
  const sameGrouping = (a, b) => a && b && a.first === b.first && a.second === b.second && (a.third || '') === (b.third || '');
  const titles = { type: 'Тип документа', queue: 'Подразделение', origin: 'Происхождение' };
  function setAppliedGrouping(grouping) {
    grouping = normalizeDeadlineAggregateGrouping(grouping);
    if (sameGrouping(currentGrouping(), grouping)) return false;
    deadlineAggregateGrouping = grouping.first;
    deadlineAggregateSecondGrouping = grouping.second;
    deadlineAggregateThirdGrouping = grouping.third;
    deadlineAggregateCollapsed.clear(); deadlineAggregateSelection = null; deadlineAggregateDatePage = 0;
    return true;
  }
  function showConflict() { draftConflict = true; conflictMessage.hidden = false; conflictReload.hidden = false; applyButton.disabled = true; }
  function renderDraft(focusSelector = '') {
    groupingList.innerHTML = draftLevels.map((key, index) => `<div class="deadline-settings-row">${settingsGrip(key)}<span>${index + 1}. ${titles[key]}</span><span><button type="button" data-aggregate-move="${key}" data-direction="-1" aria-label="Переместить ${titles[key]} выше" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-aggregate-move="${key}" data-direction="1" aria-label="Переместить ${titles[key]} ниже" ${index === draftLevels.length - 1 ? 'disabled' : ''}>↓</button><button type="button" data-aggregate-remove="${key}" aria-label="Удалить ${titles[key]}">×</button></span></div>`).join('') || '<p>Группировка не выбрана.</p>';
    groupingAdd.innerHTML = '<option value="">Выберите поле</option>' + DEADLINE_AGGREGATE_FIELDS.filter(key => !draftLevels.includes(key)).map(key => `<option value="${key}">${titles[key]}</option>`).join('');
    groupingAdd.disabled = draftLevels.length === DEADLINE_AGGREGATE_FIELDS.length;
    if (focusSelector) { const next = groupingList.querySelector(focusSelector); (next && !next.disabled ? next : !groupingAdd.disabled ? groupingAdd : !applyButton.disabled ? applyButton : document.getElementById('deadlineAggregateClose')).focus(); }
  }
  let resetSummaryWidths = false;
  function loadDraft() {
    resetSummaryWidths = false;
    const fit = fitsScreen('summary');
    document.getElementById('summarySizeFit').checked = fit;
    document.getElementById('summarySizeScroll').checked = !fit;
    draftBase = currentGrouping(); draftLevels = [draftBase.first, draftBase.second, draftBase.third].filter(Boolean);
    draftConflict = false; conflictMessage.hidden = true; conflictReload.hidden = true; applyButton.disabled = false;
    renderDraft();
  }
  groupingConfig.addEventListener('toggle', () => {
    if (groupingConfig.open) { const stored = readDeadlineAggregateGrouping(); if (stored && setAppliedGrouping(stored)) renderDeadlinePanel(); loadDraft(); applyButton.focus(); }
  });
  bindSettingsDrag(groupingList, () => draftLevels, renderDraft);
  groupingList.addEventListener('click', event => {
    const remove = event.target.closest('[data-aggregate-remove]');
    const move = event.target.closest('[data-aggregate-move]');
    if (remove) { draftLevels = draftLevels.filter(key => key !== remove.dataset.aggregateRemove); renderDraft(); groupingAdd.focus(); return; }
    if (move) {
      const before = rowPositions(groupingList);
      const key = move.dataset.aggregateMove, index = draftLevels.indexOf(key), next = index + Number(move.dataset.direction);
      if (index >= 0 && next >= 0 && next < draftLevels.length) [draftLevels[index], draftLevels[next]] = [draftLevels[next], draftLevels[index]];
      renderDraft(`[data-aggregate-move="${key}"][data-direction="${move.dataset.direction}"]`);
      animateSettingsRows(groupingList, before);
    }
  });
  groupingAdd.addEventListener('change', () => { const key = groupingAdd.value; if (DEADLINE_AGGREGATE_FIELDS.includes(key) && !draftLevels.includes(key)) draftLevels.push(key); renderDraft(); if (groupingAdd.disabled) (groupingList.querySelector?.(`[data-aggregate-remove="${key}"]`) || applyButton).focus(); else groupingAdd.focus(); });
  applyButton.addEventListener('click', () => {
    const stored = readDeadlineAggregateGrouping();
    if (stored && !sameGrouping(stored, draftBase)) { if (setAppliedGrouping(stored)) renderDeadlinePanel(); showConflict(); return; }
    if (draftConflict) return;
    saveSizing('summary', document.getElementById('summarySizeFit').checked);
    if (resetSummaryWidths) localStorage.removeItem(aggregateWidthKey);
    if (setAppliedGrouping({ first: draftLevels[0] || '', second: draftLevels[1] || '', third: draftLevels[2] || '' })) saveDeadlineAggregateGrouping();
    groupingConfig.open = false; renderDeadlinePanel(); groupingConfig.querySelector?.('summary')?.focus();
  });
  conflictReload.addEventListener('click', () => { const stored = readDeadlineAggregateGrouping(); if (stored && setAppliedGrouping(stored)) renderDeadlinePanel(); loadDraft(); (groupingAdd.disabled ? applyButton : groupingAdd).focus(); });
  window.addEventListener('storage', event => {
    if (event.key !== DEADLINE_AGGREGATE_STORAGE_KEY && event.key !== null) return;
    const stored = readDeadlineAggregateGrouping(); if (!stored) return;
    if (groupingConfig.open && draftBase && !sameGrouping(stored, draftBase)) showConflict();
    if (setAppliedGrouping(stored)) renderDeadlinePanel();
  });
  const closeAggregateSettings = () => { groupingConfig.open = false; groupingConfig.querySelector?.('summary')?.focus(); };
  document.getElementById('deadlineAggregateCancel').addEventListener('click', closeAggregateSettings);
  document.getElementById('deadlineAggregateClose').addEventListener('click', closeAggregateSettings);
  groupingConfig.addEventListener('click', event => { if (groupingConfig.open && event.target === groupingConfig) closeAggregateSettings(); });
  groupingConfig.addEventListener('keydown', event => {
    if (!groupingConfig.open) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeAggregateSettings(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...groupingConfig.querySelectorAll('section button:not(:disabled), section select:not(:disabled), section input:checked')].filter(el => !el.hidden);
    if (!controls.length) return;
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
    else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
  });
  document.getElementById('deadlineAggregateDefaults').addEventListener('click', () => {
    resetSummaryWidths = true;
    document.getElementById('summarySizeFit').checked = true;
    document.getElementById('summarySizeScroll').checked = false;
    draftLevels = ['type'];
    renderDraft();
    groupingAdd.focus();
  });
  document.getElementById('deadlineAggregateReset').addEventListener('click', () => {
    deadlineAggregateSelection = null;
    renderDeadlinePanel();
  });
  document.getElementById('deadlineAggregateGroupingLabel').addEventListener('click', event => {
    const button = event.target.closest('button[data-expand-depth]');
    if (!button) return;
    const levels = [deadlineAggregateGrouping, deadlineAggregateSecondGrouping, deadlineAggregateThirdGrouping].filter(Boolean);
    const targetDepth = Number(button.dataset.expandDepth);
    if (!Number.isInteger(targetDepth) || targetDepth < 1 || targetDepth > levels.length) return;
    const docs = filterAlertDocsByExecutorsUI(deadlinePeriod === 'overdue' ? rawOverdueDocs : rawDatedDocs);
    const aggregate = buildDeadlineAggregate(docs, ...levels);
    deadlineAggregateCollapsed.clear();
    function applyDepth(items, depth, parentPath) {
      for (const item of items) {
        const path = parentPath.concat([{ kind: levels[depth], value: item.value }]);
        if (item.children.length && path.length >= targetDepth) deadlineAggregateCollapsed.add(deadlinePathKey(path));
        if (item.children.length) applyDepth(item.children, depth + 1, path);
      }
    }
    applyDepth(aggregate.rows, 0, []);
    animateTreeChange(document.getElementById('deadlineAggregateTable'), renderDeadlinePanel);
    document.querySelector(`#deadlineAggregateGroupingLabel button[data-expand-depth="${targetDepth}"]`)?.focus();
  });
  const aggregateTable = document.getElementById('deadlineAggregateTable');
  const clearAncestorHighlight = () => aggregateTable.querySelectorAll('.deadline-aggregate-ancestor').forEach(row => row.classList.remove('deadline-aggregate-ancestor'));
  aggregateTable.addEventListener('pointerover', event => {
    const row = event.target.closest('tbody tr');
    if (!row || !aggregateTable.contains(row)) { clearAncestorHighlight(); return; }
    if (row.contains(event.relatedTarget)) return;
    clearAncestorHighlight();
    const depthMatch = row.className.match(/(?:^|\s)deadline-aggregate-depth-(\d+)(?:\s|$)/);
    if (!depthMatch) return;
    let depth = Number(depthMatch[1]);
    for (let previous = row.previousElementSibling; previous && depth > 0; previous = previous.previousElementSibling) {
      const match = previous.className.match(/(?:^|\s)deadline-aggregate-depth-(\d+)(?:\s|$)/);
      if (match && Number(match[1]) < depth) {
        previous.classList.add('deadline-aggregate-ancestor');
        depth = Number(match[1]);
      }
    }
  });
  aggregateTable.addEventListener('pointerleave', clearAncestorHighlight);
  aggregateTable.addEventListener('click', event => {
    const toggle = event.target.closest('button[data-aggregate-toggle]') ||
      (!event.target.closest('button,a,input,select,textarea') &&
        event.target.closest('tbody tr')?.querySelector('button[data-aggregate-toggle]'));
    if (toggle && toggle.getAttribute('data-aggregate-toggle') != null) {
      const key = decodeURIComponent(toggle.getAttribute('data-aggregate-toggle'));
      toggleTreeBranch(toggle, deadlineAggregateCollapsed, true);
      animateTreeChange(aggregateTable, renderDeadlinePanel);
      const replacement = Array.from(document.querySelectorAll('button[data-aggregate-toggle]')).find(item => item.getAttribute('data-aggregate-toggle') === toggle.getAttribute('data-aggregate-toggle'));
      if (replacement) replacement.focus({preventScroll:true});
      return;
    }
    const button = event.target.closest('button[data-aggregate-kind]');
    if (!button) return;
    const kind = button.getAttribute('data-aggregate-kind');
    const group = decodeURIComponent(button.getAttribute('data-key'));
    const pathAttr = button.getAttribute('data-path');
    const path = pathAttr ? JSON.parse(decodeURIComponent(pathAttr)) : group ? [{ kind: deadlineAggregateGrouping, value: group }] : [];
    const day = kind === 'cell' || kind === 'date-total' ? button.getAttribute('data-day') : null;
    const selection = deadlineAggregateSelection;
    deadlineAggregateSelection = kind === 'grand-total' || (selection && deadlinePathEqual(selection.path, path) && selection.day === day)
      ? null : { group, path, day };
    renderDeadlinePanel();
    // Rendering replaces table rows; keep keyboard focus on the activated control.
    const buttons = document.getElementById('deadlineAggregateTable').querySelectorAll('button[data-aggregate-kind]');
    const replacement = Array.from(buttons).find(item =>
      item.getAttribute('data-aggregate-kind') === button.getAttribute('data-aggregate-kind') &&
      item.getAttribute('data-key') === button.getAttribute('data-key') &&
      item.getAttribute('data-path') === button.getAttribute('data-path') &&
      item.getAttribute('data-day') === button.getAttribute('data-day')
    );
    if (replacement) replacement.focus();
  });
  document.getElementById('deadlineAggregatePrev').addEventListener('click', () => {
    deadlineAggregateDatePage = Math.max(0, deadlineAggregateDatePage - 1);
    renderDeadlinePanel();
  });
  document.getElementById('deadlineAggregateNext').addEventListener('click', () => {
    deadlineAggregateDatePage++;
    renderDeadlinePanel();
  });
  initMultiSelect('alertHeadingFilter', 'Направление', 'Все направления', () => syncExecutorSharedFilter('alertHeadingFilter', 'Heading'));
  initMultiSelect('alertDocTypeFilter', 'Тип документа', 'Все типы документов', () => syncExecutorSharedFilter('alertDocTypeFilter', 'DocType'));
  initMultiSelect('alertOriginFilter', 'Происхождение', 'Все происхождения', () => syncExecutorSharedFilter('alertOriginFilter', 'Origin'));
  initMultiSelect('alertQueueFilter', 'Очередь', 'Все очереди', () => syncExecutorSharedFilter('alertQueueFilter', 'Queue'));
  document.querySelectorAll('[data-period]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.period !== deadlinePeriod || getDeadlineDate() !== targetDueYMD || dueDateError) {
        changeDeadlinePeriod(btn.dataset.period);
      }
    });
  });
  document.getElementById('dueTargetDate').addEventListener('change', () => changeDeadlinePeriod('custom'));
  populateDeadlineFilterOptions();
}

function populateDocumentTypeOptions() {
  const docs = [
    ...STATE.executors.docs, ...rawOverdueDocs, ...rawDatedDocs,
    ...rawAssignedDocs, ...rawHoldDocs
  ];
  const types = new Set(docs.map(d => deadlineGroup(d, 'type')));
  for (const id of ['exWrapDocType', 'alertDocTypeFilter']) {
    for (const selected of getMultiSelectValues(id)) types.add(selected);
  }
  const options = deadlineGroupFilterOptions(types, 'type');
  setMultiSelectOptions('exWrapDocType', options.values, options.labels);
  setMultiSelectOptions('alertDocTypeFilter', options.values, options.labels);
}

function populateDeadlineFilterOptions() {
  populateDocumentTypeOptions();
  const headingLabels = { INCOMING: 'Входящие', OUTGOING: 'Исходящие' };
  setMultiSelectOptions('exWrapHeading', ['INCOMING', 'OUTGOING'], headingLabels);
  setMultiSelectOptions('alertHeadingFilter', ['INCOMING', 'OUTGOING'], headingLabels);
  syncExecutorSharedFilter('exWrapHeading', 'Heading', false);
  const docs = [
    ...STATE.executors.docs, ...rawOverdueDocs, ...rawDatedDocs,
    ...rawAssignedDocs, ...rawHoldDocs, ...rawClosedInternalRequestDocs,
    ...rawInternalRequestsInWork, ...rawInternalRequestsOnHold
  ];
  const origins = originFilterOptions(new Set(docs.map(getOrigin)));
  const queues = deadlineGroupFilterOptions(new Set(docs.map(d => deadlineGroup(d, 'queue'))), 'queue');
  setMultiSelectOptions('alertOriginFilter', origins.values, origins.labels);
  setMultiSelectOptions('alertQueueFilter', queues.values, queues.labels);
  syncExecutorSharedFilter('exWrapOrigin', 'Origin', false);
  syncExecutorSharedFilter('exWrapQueue', 'Queue', false);
}

async function requestOperatorsSearch(section, queryText) {
  if (panelAccess !== 'ready') return;
  const ddEl = document.getElementById(`opDd${section}`);
  if (ddEl) {
    ddEl.innerHTML = `<div class="op-dd-empty op-dd-loading" role="status">Поиск операторов в СЭД…</div>`;
    ddEl.classList.add('open');
  }
  const tab = await findSedTab();
  if (panelAccess !== 'ready') return;
  if (!tab) {
    if (ddEl) ddEl.innerHTML = `<div class="op-dd-empty" style="color:var(--o3-red);">Откройте вкладку crm.bank.ozon.ru</div>`;
    return;
  }
  try {
    await ensureConnectionAndSend(tab.id, { target: 'INJECTOR', type: 'SEARCH_OPERATORS', payload: { section, query: queryText } });
  } catch (err) {
    if (ddEl) ddEl.innerHTML = `<div class="op-dd-empty" style="color:var(--o3-red);">Ошибка: ${escapeHtml(err.message)}</div>`;
  }
}

// Native option buttons remain usable with Tab/Enter; arrows provide faster navigation.
const pendingOperatorNavigation = new WeakMap();
function restoreOperatorInputFocus(input) {
  if (!input) return;
  input.__skipOperatorFocusSearch = true;
  input.focus();
  input.__skipOperatorFocusSearch = false;
}
function focusPendingOperatorOption(section) {
  const input = document.getElementById(`opInput${section}`);
  const dropdown = document.getElementById(`opDd${section}`);
  if (!input || !dropdown) return;
  const direction = pendingOperatorNavigation.get(input);
  if (!direction) return;
  pendingOperatorNavigation.delete(input);
  if (document.activeElement !== input) return;
  const options = dropdown.querySelectorAll('button.op-dd-option');
  (direction > 0 ? options[0] : options[options.length - 1])?.focus();
}
function handleOperatorPickerKeys(event) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(event.key)) return;
  const wrap = event.target.closest('.op-picker-wrap');
  if (!wrap) return;
  const input = wrap.querySelector('.op-picker-input');
  const dropdown = wrap.querySelector('.op-picker-dd');
  if (!input || !dropdown) return;
  if (event.key === 'Escape') {
    if (!dropdown.classList.contains('open')) return;
    event.preventDefault(); event.stopPropagation();
    pendingOperatorNavigation.delete(input);
    dropdown.classList.remove('open');
    if (document.activeElement !== input) restoreOperatorInputFocus(input);
    return;
  }
  const options = Array.from(dropdown.querySelectorAll('button.op-dd-option'));
  if (!options.length) {
    if (dropdown.querySelector('.op-dd-empty:not(.op-dd-loading)')) return;
    if (event.target === input && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault(); event.stopPropagation();
      pendingOperatorNavigation.set(input, event.key === 'ArrowDown' ? 1 : -1);
      if (!dropdown.classList.contains('open')) requestOperatorsSearch(input.dataset.pushQkey || input.id.replace(/^opInput/, ''), input.value.trim());
    }
    return;
  }
  if (!dropdown.classList.contains('open')) return;
  event.preventDefault(); event.stopPropagation();
  const current = options.indexOf(document.activeElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
    : event.key === 'ArrowDown' ? Math.min(options.length - 1, current + 1)
    : Math.max(0, current < 0 ? options.length - 1 : current - 1);
  options[next].focus();
}
function renderOperatorDropdownItems(section, items) {
  if (section && section.startsWith('PushQ_')) {
    renderPushModalOperatorDropdown(section, items);
    return;
  }

  const st = ASSIGN_STATE[section];
  if (!st) return;
  st.searchResults = items || [];
  const ddEl = document.getElementById(`opDd${section}`);
  if (!ddEl) return;

  if (!items || items.length === 0) {
    ddEl.innerHTML = `<div class="op-dd-empty">Операторы не найдены</div>`;
    ddEl.classList.add('open');
    pendingOperatorNavigation.delete(document.getElementById(`opInput${section}`));
    return;
  }
  ddEl.innerHTML = items.map(op => {
    const isSel = st.selectedOperator && Number(st.selectedOperator.id) === Number(op.id);
    const safeName = escapeHtml(op.fullName || '');
    const safeUpn = escapeHtml(op.upn || '');
    return `<button type="button" class="op-dd-option ${isSel ? 'active' : ''}" data-op-id="${escapeHtml(op.id == null ? '' : op.id)}" data-op-name="${safeName}" data-op-upn="${safeUpn}">
      <span class="op-dd-name">${escapeHtml(op.fullName || op.upn || '')}</span>
      <span class="op-dd-upn">${escapeHtml(op.upn || '')} · ID: ${escapeHtml(op.id == null ? '' : op.id)}</span>
    </button>`;
  }).join('');
  ddEl.classList.add('open');
  focusPendingOperatorOption(section);
}

// =========================================================================
// ЛОГИКА РАССЫЛКИ НАПОМИНАНИЙ В CHATZONE (МОДАЛКА "ДОПОЛНИТЕЛЬНЫЕ ТЕГИ")
// =========================================================================
function openPushModalForAlertIds(alertIds, oneDocument = null) {
  const idSet = new Set((alertIds || []).map(validTicketId).filter(id => id !== null));
  const sourceDocs = oneDocument ? filteredDeadlineDocs.filter(d => d === oneDocument) : filteredDeadlineDocs;
  const selectedDocs = sourceDocs.filter(d => idSet.has(validTicketId(d.ticket && d.ticket.id)));
  if (!selectedDocs.length) {
    alert('Выберите хотя бы один документ для отправки уведомления!');
    return;
  }

  PUSH_MODAL_STATE.returnFocus = document.activeElement;
  PUSH_MODAL_STATE.docs = selectedDocs;
  PUSH_MODAL_STATE.queuesList = [];
  PUSH_MODAL_STATE.extraOperatorsByQueue.clear();
  PUSH_MODAL_STATE.isSending = false;

  const grouped = new Map();
  selectedDocs.forEach(d => {
    const qName = getQueueName(d);
    if (!grouped.has(qName)) grouped.set(qName, []);
    grouped.get(qName).push(d);
  });

  let idx = 0;
  for (const [queueName, qDocs] of grouped.entries()) {
    const queueKey = `PushQ_${++idx}`;
    PUSH_MODAL_STATE.queuesList.push({ queueKey, queueName, docs: qDocs });
    PUSH_MODAL_STATE.extraOperatorsByQueue.set(queueKey, new Map());
  }

  renderPushModalTable();
  updatePushModalPreview();

  const statusEl = document.getElementById('pushModalStatus');
  if (statusEl) statusEl.innerText = '';
  const btnSend = document.getElementById('btnConfirmPushSend');
  if (btnSend) {
    btnSend.disabled = false;
    btnSend.innerText = `Отправить в Chatzone (${PUSH_MODAL_STATE.queuesList.length} сообщ.)`;
  }

  setPushStep(1, false);
  document.getElementById('pushModal').classList.add('open');
  document.getElementById('pushOperatorsHeading').focus();
}

function closePushModal() {
  if (PUSH_MODAL_STATE.isSending) return;
  document.getElementById('pushModal').classList.remove('open');
  if (PUSH_MODAL_STATE.returnFocus?.isConnected) PUSH_MODAL_STATE.returnFocus.focus();
  PUSH_MODAL_STATE.returnFocus = null;
}

function setPushStep(step, moveFocus = true) {
  if (PUSH_MODAL_STATE.isSending || ![1, 2].includes(step)) return;
  PUSH_MODAL_STATE.step = step;
  document.getElementById('pushStepOperators').hidden = step !== 1;
  document.getElementById('pushStepReview').hidden = step !== 2;
  document.getElementById('btnBackPushStep').hidden = step !== 2;
  document.getElementById('btnNextPushStep').hidden = step !== 1;
  document.getElementById('btnConfirmPushSend').hidden = step !== 2;
  document.querySelectorAll('#pushModal [data-push-step]').forEach(button => {
    if (Number(button.dataset.pushStep) === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  if (step === 2) updatePushModalPreview();
  if (moveFocus) document.getElementById(step === 1 ? 'pushOperatorsHeading' : 'pushReviewHeading').focus();
}

function renderPushModalTable() {
  const tbody = document.getElementById('pushModalTableBody');
  if (!tbody) return;

  tbody.innerHTML = PUSH_MODAL_STATE.queuesList.map(q => {
    const typeCounts = new Map();
    q.docs.forEach(d => {
      const tName = getDocType(d);
      typeCounts.set(tName, (typeCounts.get(tName) || 0) + 1);
    });
    const typesSummary = Array.from(typeCounts.entries())
      .map(([tName, cnt]) => cnt > 1 ? `${tName} (${cnt})` : tName)
      .join(', ');

    return `<article class="push-queue" data-push-queue-row="${q.queueKey}">
      <div class="push-queue-name">${escapeHtml(q.queueName)}</div>
      <div class="push-queue-meta">Документов: ${q.docs.length} · Типы: ${escapeHtml(typesSummary)}</div>
      <label class="push-queue-label" for="opInput${q.queueKey}">Дополнительные операторы</label>
      <div id="chips_${q.queueKey}" class="tag-chips-wrap"></div>
      <div class="op-picker-wrap">
        <input type="text" id="opInput${q.queueKey}" class="op-picker-input" data-push-qkey="${q.queueKey}" placeholder="Поиск по ФИО или email" autocomplete="off">
        <div id="opDd${q.queueKey}" class="op-picker-dd" data-push-dd="${q.queueKey}"></div>
      </div>
    </article>`;
  }).join('');
}

function renderQueueChips(queueKey) {
  const wrap = document.getElementById(`chips_${queueKey}`);
  const map = PUSH_MODAL_STATE.extraOperatorsByQueue.get(queueKey);
  if (!wrap || !map) return;

  wrap.innerHTML = Array.from(map.values()).map(op => {
    const safeUpn = escapeHtml(op.upn || '');
    return `<span class="tag-chip" title="${escapeHtml(op.fullName || '')} (${safeUpn})">
      ${escapeHtml(op.tag || '')} <span style="font-weight:400; opacity:0.85;">(${escapeHtml(op.fullName || op.upn || '')})</span>
      <button type="button" data-remove-chip-q="${queueKey}" data-remove-chip-upn="${safeUpn}" title="Удалить тег">✕</button>
    </span>`;
  }).join('');
}

function renderPushModalOperatorDropdown(queueKey, items) {
  const ddEl = document.getElementById(`opDd${queueKey}`);
  if (!ddEl) return;

  if (!items || items.length === 0) {
    ddEl.innerHTML = `<div class="op-dd-empty">Операторы не найдены</div>`;
    ddEl.classList.add('open');
    pendingOperatorNavigation.delete(document.getElementById(`opInput${queueKey}`));
    return;
  }

  const selectedMap = PUSH_MODAL_STATE.extraOperatorsByQueue.get(queueKey) || new Map();

  ddEl.innerHTML = items.map(op => {
    const isSel = selectedMap.has(op.upn);
    const safeName = escapeHtml(op.fullName || '');
    const safeUpn = escapeHtml(op.upn || '');
    const tag = upnToTag(op.upn);
    return `<button type="button" class="op-dd-option ${isSel ? 'active' : ''}" data-push-opt-q="${queueKey}" data-op-id="${escapeHtml(op.id == null ? '' : op.id)}" data-op-name="${safeName}" data-op-upn="${safeUpn}">
      <span class="op-dd-name">${escapeHtml(op.fullName || op.upn || '')} ${isSel ? '✓' : ''}</span>
      <span class="op-dd-upn">${escapeHtml(tag)} (${safeUpn})</span>
    </button>`;
  }).join('');
  ddEl.classList.add('open');
  focusPendingOperatorOption(queueKey);
}

function buildQueueMessagesList() {
  const today = moscowDate();

  return PUSH_MODAL_STATE.queuesList.map(q => {
    const extraMap = PUSH_MODAL_STATE.extraOperatorsByQueue.get(q.queueKey) || new Map();
    const extraTagsArr = Array.from(extraMap.values()).map(op => op.tag).filter(Boolean);
    const extraTagsStr = extraTagsArr.join(' ');

    const lines = q.docs.map(d => {
      const docNum = d.documentName || getDocumentId(d) || 'Без номера';
      const docType = getDocType(d);
      const docUrl = getCrmRecordUrl(d);
      const docMarkdownLink = docUrl ? `[${docNum}](${docUrl})` : docNum;
      const deadlineKey = deadlineDay(d.deadline);
      const deadlineDate = deadlineKey === NO_DEADLINE ? '—' : formatYMDToRu(deadlineKey);
      const execTag = upnToTag(getOperatorUpn(d));

      const tagsForDoc = [execTag, extraTagsStr].filter(Boolean).join(' ');
      const parts = [];
      if (d.deadline && Number.isFinite(Date.parse(d.deadline)) && moscowDayFormatter.format(new Date(d.deadline)) < today) {
        parts.push('Просроченный документ!');
      }
      parts.push(docMarkdownLink, docType, deadlineDate);
      if (tagsForDoc) parts.push(tagsForDoc);
      return parts.join(' , ');
    });

    const messageText = `## ${q.queueName}\n` + lines.join('\n');
    return {
      queueName: q.queueName,
      messageText
    };
  });
}

function updatePushModalPreview() {
  const previewEl = document.getElementById('pushPreviewBox');
  if (!previewEl) return;
  const msgs = buildQueueMessagesList();
  previewEl.textContent = msgs.map((m, idx) => `--- Сообщение #${idx + 1} (${m.queueName}) ---\n${m.messageText}`).join('\n\n');
}

async function sendSingleChatzonePost(messageText) {
  if (panelAccess !== 'ready') return;
  let csrfToken = '';
  try {
    if (chrome.cookies && chrome.cookies.get) {
      const cookie = await chrome.cookies.get({ url: 'https://chatzone.o3t.ru', name: 'MMCSRF' });
      if (cookie && cookie.value) csrfToken = cookie.value;
    }
  } catch (e) {}

  const headers = {
    'accept': 'application/json',
    'content-type': 'application/json',
    'x-requested-with': 'XMLHttpRequest'
  };
  if (csrfToken) {
    headers['x-csrf-token'] = csrfToken;
  }

  const bodyObj = {
    file_ids: [],
    message: messageText,
    props: { hidePreview: false },
    metadata: {},
    channel_id: CHATZONE_TARGET_CHANNEL_ID,
    root_id: "",
    create_at: 0,
    update_at: Date.now(),
    reply_count: 0
  };

  if (panelAccess !== 'ready') return;
  const res = await fetch(CHATZONE_POSTS_API_URL, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(bodyObj)
  });

  if (!res.ok) {
    let errTxt = '';
    try { errTxt = await res.text(); } catch (e) {}
    throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 150)}`);
  }
  return res.json();
}

async function executePushMessagesSend() {
  if (panelAccess !== 'ready') return;
  if (PUSH_MODAL_STATE.isSending) return;
  const messages = buildQueueMessagesList();
  if (!messages.length) return;

  PUSH_MODAL_STATE.isSending = true;
  const statusEl = document.getElementById('pushModalStatus');
  const btnSend = document.getElementById('btnConfirmPushSend');
  if (btnSend) btnSend.disabled = true;
  const navigation = document.querySelectorAll('#pushModal [data-push-step], #btnClosePushModal, #btnCancelPushModal, #btnBackPushStep');
  navigation.forEach(button => { button.disabled = true; });

  let sentCount = 0;
  try {
    for (let i = 0; i < messages.length; i++) {
      const item = messages[i];
      if (statusEl) {
        statusEl.style.color = 'var(--o3-blue)';
        statusEl.innerText = `Отправка сообщения ${i + 1} из ${messages.length} (${item.queueName})...`;
      }
      await sendSingleChatzonePost(item.messageText);
      if (panelAccess !== 'ready') return;
      sentCount++;
      addLog('success', `Отправлено уведомление в Chatzone по очереди «${item.queueName}»`);
    }

    if (statusEl) {
      statusEl.style.color = 'var(--o3-green)';
      statusEl.innerText = `Успешно отправлено ${sentCount} сообщ. в Chatzone!`;
    }
    setTimeout(() => {
      closePushModal();
    }, 900);
  } catch (err) {
    addLog('error', `Ошибка отправки в Chatzone: ${err.message}`);
    if (statusEl) {
      statusEl.style.color = 'var(--o3-red)';
      statusEl.innerText = `Ошибка: ${err.message} (убедитесь, что вы авторизованы в chatzone.o3t.ru)`;
    }
    if (btnSend) btnSend.disabled = false;
  } finally {
    PUSH_MODAL_STATE.isSending = false;
    navigation.forEach(button => { button.disabled = false; });
  }
}

function bindPushModalEvents() {
  const modalEl = document.getElementById('pushModal');
  const tbody = document.getElementById('pushModalTableBody');
  const btnClose = document.getElementById('btnClosePushModal');
  const btnCancel = document.getElementById('btnCancelPushModal');
  const btnConfirm = document.getElementById('btnConfirmPushSend');

  if (btnClose) btnClose.onclick = closePushModal;
  if (btnCancel) btnCancel.onclick = closePushModal;
  if (btnConfirm) btnConfirm.onclick = () => { if (PUSH_MODAL_STATE.step === 2) executePushMessagesSend(); };
  document.getElementById('btnNextPushStep').onclick = () => setPushStep(2);
  document.getElementById('btnBackPushStep').onclick = () => setPushStep(1);
  modalEl.querySelectorAll('[data-push-step]').forEach(button => {
    button.onclick = () => setPushStep(Number(button.dataset.pushStep));
  });
  modalEl.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      const dropdown = modalEl.querySelector('.op-picker-dd.open');
      if (dropdown) dropdown.classList.remove('open'); else closePushModal();
      event.stopPropagation();
    }
    if (event.key !== 'Tab') return;
    const controls = [...modalEl.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')].filter(el => el.getClientRects().length);
    if (!controls.length) return;
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
    else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
  });

  if (tbody) {
    tbody.addEventListener('keydown', handleOperatorPickerKeys);
    tbody.addEventListener('focusin', (e) => {
      const inp = e.target.closest('[data-push-qkey]');
      if (!inp || inp.__skipOperatorFocusSearch) return;
      const qKey = inp.getAttribute('data-push-qkey');
      requestOperatorsSearch(qKey, inp.value.trim());
    });

    tbody.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-push-qkey]');
      if (!inp) return;
      const qKey = inp.getAttribute('data-push-qkey');
      const prevTimer = PUSH_MODAL_STATE.debounceTimers.get(qKey);
      if (prevTimer) clearTimeout(prevTimer);

      const timer = setTimeout(() => {
        requestOperatorsSearch(qKey, inp.value.trim());
      }, 260);
      PUSH_MODAL_STATE.debounceTimers.set(qKey, timer);
    });

    tbody.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-remove-chip-q]');
      if (removeBtn) {
        e.preventDefault();
        e.stopPropagation();
        const qKey = removeBtn.getAttribute('data-remove-chip-q');
        const upn = removeBtn.getAttribute('data-remove-chip-upn');
        const map = PUSH_MODAL_STATE.extraOperatorsByQueue.get(qKey);
        if (map && upn) {
          map.delete(upn);
          renderQueueChips(qKey);
          updatePushModalPreview();
        }
        return;
      }

      const opt = e.target.closest('[data-push-opt-q]');
      if (opt) {
        e.preventDefault();
        e.stopPropagation();
        const restoreInputFocus = document.activeElement === opt;
        const qKey = opt.getAttribute('data-push-opt-q');
        const upn = opt.getAttribute('data-op-upn') || '';
        const fullName = opt.getAttribute('data-op-name') || '';
        const id = Number(opt.getAttribute('data-op-id'));
        const tag = upnToTag(upn);

        if (qKey && upn && tag) {
          const map = PUSH_MODAL_STATE.extraOperatorsByQueue.get(qKey);
          if (map) {
            if (map.has(upn)) map.delete(upn);
            else map.set(upn, { id, fullName, upn, tag });
            renderQueueChips(qKey);
            updatePushModalPreview();
          }
        }
        const ddEl = document.getElementById(`opDd${qKey}`);
        if (ddEl) ddEl.classList.remove('open');
        const inpEl = document.getElementById(`opInput${qKey}`);
        if (inpEl) inpEl.value = '';
        if (restoreInputFocus) restoreOperatorInputFocus(inpEl);
      }
    });
  }
}

function selectAssignOperator(section, op) {
  const st = ASSIGN_STATE[section];
  if (!st) return;
  st.selectedOperator = op;

  const inputEl = document.getElementById(`opInput${section}`);
  const clearEl = document.getElementById(`opClear${section}`);
  const ddEl = document.getElementById(`opDd${section}`);

  if (inputEl) {
    inputEl.value = op ? `${op.fullName} (${op.upn})` : '';
    inputEl.classList.toggle('has-selected', Boolean(op));
  }
  if (clearEl) clearEl.style.display = op ? 'block' : 'none';
  if (ddEl) ddEl.classList.remove('open');
  updateAssignToolbarState(section);
}

function setAssignStatusLine(section, text, color = 'var(--o3-blue)') {
  const el = document.getElementById(`assignStatus${section}`);
  if (!el) return;
  if (!text) {
    el.classList.remove('visible');
    el.innerHTML = '';
    return;
  }
  el.style.color = color;
  el.textContent = text;
  el.classList.add('visible');
}

async function triggerAssignTickets(section, customAlertIds = null) {
  if (panelAccess !== 'ready') return;
  const st = ASSIGN_STATE[section];
  if (!st || st.isAssigning) return;
  const selected = st.selectedOperator;
  const operatorId = validTicketId(selected && selected.id);
  if (operatorId === null) {
    alert('Сначала найдите и выберите оператора из выпадающего списка сверху!');
    const inp = document.getElementById(`opInput${section}`);
    if (inp) inp.focus();
    return;
  }
  // Freeze both the recipient and the exact IDs before any asynchronous work.
  const operator = { ...selected, id: operatorId };
  const visibleIds = new Set(filteredDeadlineDocs.map(d => validTicketId(d.ticket && d.ticket.id)).filter(id => id !== null));
  const requested = customAlertIds || Array.from(st.selectedAlertIds);
  const alertIds = Array.from(new Set(requested.map(validTicketId).filter(id => id !== null && visibleIds.has(id))));
  if (!alertIds.length) {
    alert('Отметьте галочками хотя бы один документ для назначения!');
    return;
  }
  const requestId = crypto.randomUUID();
  st.isAssigning = true;
  st.assignmentRequestId = requestId;
  st.lastAssignmentCompletedId = null;
  updateAssignToolbarState(section);
  setAssignStatusLine(section, `Назначение 0 из ${alertIds.length} док. на ${operator.fullName}...`);
  let sent = false;
  try {
    const tab = await findSedTab();
    if (panelAccess !== 'ready') return;
    if (!tab) { alert('Не найдена открытая вкладка https://crm.bank.ozon.ru/!'); return; }
    await ensureConnectionAndSend(tab.id, {
      target: 'INJECTOR', type: 'ASSIGN_TICKETS', payload: { section, alertIds, operator, requestId }
    });
    sent = true;
  } catch (err) {
    setAssignStatusLine(section, `Ошибка отправки команды: ${err.message}`, 'var(--o3-red)');
  } finally {
    if (!sent && st.assignmentRequestId === requestId) { st.isAssigning = false; st.assignmentRequestId = null; updateAssignToolbarState(section); }
  }
}

function applyLocalTicketAssignment(alertIds, operator, operatorInfo) {
  const idSet = new Set((alertIds || []).map(validTicketId).filter(id => id !== null));
  if (!idSet.size || !operator) return;

  const nowIso = new Date().toISOString();
  const fallbackInfo = operatorInfo || {
    operatorId: Number(operator.id),
    fullName: operator.fullName || '',
    groupId: '',
    groupName: 'Без группы',
    currentStatus: 'UNKNOWN_STATUS',
    statusSetAt: null
  };

  const updateDoc = (d) => {
    const t = d.ticket || {};
    const tid = validTicketId(t.id);
    if (tid === null || !idSet.has(tid)) return false;
    t.operator = { id: Number(operator.id), upn: operator.upn };
    t.status = 'ASSIGNED';
    d.updatedAt = nowIso;
    d.operatorInfo = { ...fallbackInfo, fullName: fallbackInfo.fullName || operator.fullName || '' };
    return true;
  };

  const newlyAssignedDocs = [];
  [rawOverdueDocs, rawDatedDocs].forEach(arr => {
    arr.forEach(d => {
      if (updateDoc(d)) newlyAssignedDocs.push(d);
    });
  });

  const existingAssignedMap = new Map();
  rawAssignedDocs.forEach(d => {
    const id = getDocumentId(d);
    if (id) existingAssignedMap.set(id, d);
    updateDoc(d);
  });

  newlyAssignedDocs.forEach(d => {
    const id = getDocumentId(d);
    if (d && (id ? !existingAssignedMap.has(id) : !rawAssignedDocs.includes(d))) {
      rawAssignedDocs.push(d);
      if (id) existingAssignedMap.set(id, d);
    }
  });
}

function bindAssignSectionEvents(section) {
  const st = ASSIGN_STATE[section];
  const chkAllEl = document.getElementById(`chkAll${section}`);
  const inputEl = document.getElementById(`opInput${section}`);
  const clearEl = document.getElementById(`opClear${section}`);
  const ddEl = document.getElementById(`opDd${section}`);
  const btnAssignEl = document.getElementById(`btnAssign${section}`);
  const btnPushEl = document.getElementById(`btnPush${section}`);
  const listEl = document.getElementById(`list${section}`);

  if (chkAllEl) {
    chkAllEl.addEventListener('change', (e) => {
      const docs = filteredDeadlineDocs;
      st.selectedAlertIds.clear();
      if (e.target.checked) {
        docs.forEach(d => {
          const aid = validTicketId(d.ticket && d.ticket.id);
          if (aid !== null) st.selectedAlertIds.add(aid);
        });
      }
      renderDeadlinePanel();
    });
  }

  if (inputEl) {
    inputEl.addEventListener('keydown', handleOperatorPickerKeys);
    inputEl.addEventListener('focus', () => {
      if (inputEl.__skipOperatorFocusSearch) return;
      const q = st.selectedOperator ? '' : inputEl.value.trim();
      if (st.searchResults.length > 0 && !q) ddEl.classList.add('open');
      else requestOperatorsSearch(section, q);
    });

    inputEl.addEventListener('input', (e) => {
      const val = e.target.value;
      if (st.selectedOperator) {
        st.selectedOperator = null;
        inputEl.classList.remove('has-selected');
        if (clearEl) clearEl.style.display = 'none';
        updateAssignToolbarState(section);
      }
      if (st.debounceTimer) clearTimeout(st.debounceTimer);
      st.debounceTimer = setTimeout(() => requestOperatorsSearch(section, val.trim()), 260);
    });
  }

  if (clearEl) {
    clearEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      selectAssignOperator(section, null);
      if (inputEl) {
        inputEl.focus();
        requestOperatorsSearch(section, '');
      }
    });
  }

  if (ddEl) {
    ddEl.addEventListener('keydown', handleOperatorPickerKeys);
    ddEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const opt = e.target.closest('.op-dd-option');
      if (!opt) return;
      const restoreInputFocus = document.activeElement === opt;
      selectAssignOperator(section, {
        id: Number(opt.getAttribute('data-op-id')),
        fullName: opt.getAttribute('data-op-name') || '',
        upn: opt.getAttribute('data-op-upn') || ''
      });
      if (restoreInputFocus) restoreOperatorInputFocus(inputEl);
    });
  }

  if (btnAssignEl) {
    btnAssignEl.addEventListener('click', (e) => {
      e.preventDefault();
      triggerAssignTickets(section);
    });
  }

  if (btnPushEl) {
    btnPushEl.addEventListener('click', (e) => {
      e.preventDefault();
      openPushModalForAlertIds(Array.from(st.selectedAlertIds));
    });
  }

  if (listEl) {
    listEl.addEventListener('change', (e) => {
      const chk = e.target.closest(`[data-doc-check="${section}"]`);
      if (!chk) return;
      const alertId = validTicketId(chk.getAttribute('data-alert-id'));
      if (alertId === null) return;
      if (chk.checked) st.selectedAlertIds.add(alertId);
      else st.selectedAlertIds.delete(alertId);

      listEl.querySelectorAll(`[data-doc-check="${section}"][data-alert-id="${alertId}"]`).forEach(other => {
        other.checked = chk.checked;
        const card = other.closest('.doc-card');
        if (card) card.classList.toggle('selected-doc', chk.checked);
      });
      updateAssignToolbarState(section);
    });

    listEl.addEventListener('click', (e) => {
      const singleBtn = e.target.closest(`[data-single-assign="${section}"]`);
      if (singleBtn) {
        e.preventDefault();
        e.stopPropagation();
        const alertId = validTicketId(singleBtn.getAttribute('data-alert-id'));
        if (alertId !== null) triggerAssignTickets(section, [alertId]);
        return;
      }

      const pushSingleBtn = e.target.closest(`[data-single-push="${section}"]`);
      if (pushSingleBtn) {
        e.preventDefault();
        e.stopPropagation();
        const alertId = validTicketId(pushSingleBtn.getAttribute('data-alert-id'));
        const token = pushSingleBtn.getAttribute('data-doc-token');
        const doc = filteredDeadlineDocs.find(item => deadlineDocumentToken(item) === token);
        if (alertId !== null && doc) openPushModalForAlertIds([alertId], doc);
      }
    });
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (panelAccess !== 'ready') return;
  if (msg.type === 'LIVE_LOG' && msg.payload) {
    addLog(msg.payload.level, msg.payload.message, msg.payload.details, msg.payload.time);
    return;
  }
  if (msg.type === 'DOCUMENT_PROGRESS' && msg.payload) {
    receiveDocumentProgress(msg.payload);
    return;
  }
  if (msg.type === 'EXECUTOR_SECTION_PROGRESS') {
    const { requestId, status, state } = msg.payload;
    if (!requestId || requestId !== executorQueues.requestId || !['done','error'].includes(state)) return;
    if (!['ASSIGNED','ON_HOLD'].includes(status)) return;
    if (state === 'done' && Array.isArray(msg.payload.docs)) {
      if (status === 'ASSIGNED') rawAssignedDocs = msg.payload.docs;
      else rawHoldDocs = msg.payload.docs;
      executorQueues.ready.set(status, msg.payload.fetchedAtIso || new Date().toISOString());
      populateDropdowns('executors');
      populateDeadlineFilterOptions();
    }
    if (!STATE.executors.loading) renderWidgetTable('executors');
    queueSteps[status === 'ON_HOLD' ? 0 : 1] = state;
    if (queueSteps.slice(0,2).every(x=>x === 'done' || x === 'error')) {
      queueSteps[2] = 'active';
      if (requestId === STATE.executors.requestId) requestStep = 'active';
    }
    renderExecutorSteps();
    return;
  }
  if (msg.type === 'LIVE_PROGRESS') {
    const mode = (msg.payload && msg.payload.mode) || 'executors';
    if (msg.payload.requestId !== STATE[mode].requestId) return;
    setProgress(STATE[mode].prefix, true, msg.payload.text);
    return;
  }
  if (msg.type === 'LIVE_RESULT') {
    const mode = (msg.payload && msg.payload.mode) || 'executors';
    const st = STATE[mode];
    if (msg.payload.requestId !== st.requestId) return;
    st.loading = false;
    if (mode === 'registrars') dispatchedLoads.delete(mode);
    st.docs = msg.payload.items || [];
    collapseReportTables(mode);
    st.fetchedAt = msg.payload.fetchedAt || new Date().toISOString();
    st.hasLoadedOnce = true;

    const asOfEl = document.getElementById(`${st.prefix}AsOfTime`);
    if (asOfEl) asOfEl.innerText = formatDateTimeWithSecRu(st.fetchedAt);

    if (mode === 'executors') {
      dayStep = 'done';
      if (executorQueues.requestId === st.requestId) {
        queueSteps = ['active','active','waiting'];
        documentProgress.executors.clear();
      }
      else requestStep = 'active';
      renderExecutorSteps();
    } else setProgress(st.prefix, false);
    populateDropdowns(mode);
    renderWidgetTable(mode);
    requestOperatorStatuses(mode);
    return;
  }
  if (msg.type === 'EXECUTOR_WORKLOAD_RESULT' && msg.payload) {
    if (msg.payload.requestId !== executorQueues.requestId) return;
    dispatchedLoads.delete('queues');
    if (msg.payload.error) {
      finishQueueError(msg.payload.error);
    } else {
      if (!executorQueues.ready.has('ASSIGNED')) rawAssignedDocs = msg.payload.assignedDocs;
      if (!executorQueues.ready.has('ON_HOLD')) rawHoldDocs = msg.payload.onHoldDocs;
      rawInternalRequestsInWork = msg.payload.internalRequestsInWork;
      rawInternalRequestsOnHold = msg.payload.internalRequestsOnHold;
      collapseReportTables('executors');
      executorQueues.fetchedAt = msg.payload.fetchedAtIso;
      executorQueues.requestId = null;
      showQueueStatus();
      queueSteps = ['done','done','done'];
      renderExecutorSteps();
    }
    populateDropdowns('executors');
    populateDeadlineFilterOptions();
    renderWidgetTable('executors');
    requestOperatorStatuses('executors');
    return;
  }
  if (msg.type === 'CLOSED_INTERNAL_REQUESTS_RESULT' && msg.payload) {
    if (msg.payload.requestId !== STATE.executors.requestId) return;
    closedRequestsLoading = false;
    dispatchedLoads.delete('executors');
    requestStep = msg.payload.error ? 'error' : 'done';
    renderExecutorSteps();
    rawClosedInternalRequestDocs = msg.payload.closedInternalRequests || [];
    if (!msg.payload.error) collapseReportTables('executors');
    document.getElementById('internalRequestWarning').hidden = !msg.payload.error;
    if (msg.payload.error) addLog('warn', `Не удалось загрузить внутренние запросы: ${msg.payload.error}`);
    populateDropdowns('executors');
    populateDeadlineFilterOptions();
    renderWidgetTable('executors');
    requestOperatorStatuses('executors');
    return;
  }
  if (msg.type === 'OPERATOR_STATUSES_RESULT' && msg.payload) {
    const { mode, requestId, statuses } = msg.payload;
    if (!STATE[mode] || !operatorStatusesEnabled(mode) || activeOperatorStatusRequestIds[mode] !== requestId) return;
    const statusById = new Map((statuses || []).map(item => [String(item.operatorId), item]));
    const sources = mode === 'executors'
      ? [...STATE.executors.docs, ...rawAssignedDocs, ...rawHoldDocs, ...rawClosedInternalRequestDocs, ...rawInternalRequestsInWork, ...rawInternalRequestsOnHold]
      : STATE.registrars.docs;
    sources.forEach(d => {
      const info = mode === 'registrars' ? d.creatorInfo : d.operatorInfo;
      if (!info) return;
      const result = statusById.get(String(info.operatorId));
      if (result) {
        info.currentStatus = result.status || 'UNKNOWN_STATUS';
        info.statusSetAt = result.setAt || null;
      }
      info.statusLoading = false;
    });
    renderWidgetTable(mode);
    return;
  }
  if (msg.type === 'DUE_DATE_RESULT' && msg.payload) {
    if (!activeDueRequest || msg.payload.requestId !== activeDueRequest || msg.payload.dueDateYMD !== targetDueYMD) return;
    dispatchedLoads.delete('deadlines');
    activeDueRequest = '';
    dueDateError = msg.payload.error || '';
    if (!dueDateError) collapseDeadlineTables(msg.payload.dueTodayDocs || []);
    if (deadlinePeriod === 'overdue') {
      loadedOverdueIncomplete = !dueDateError && Boolean(msg.payload.incomplete);
      loadedOverdueYMD = dueDateError ? '' : targetDueYMD;
      rawOverdueDocs = msg.payload.dueTodayDocs || [];
    } else {
      loadedDueIncomplete = !dueDateError && Boolean(msg.payload.incomplete);
      loadedDueYMD = dueDateError ? '' : targetDueYMD;
      rawDatedDocs = msg.payload.dueTodayDocs || [];
    }
    populateDropdowns('executors');
    populateDeadlineFilterOptions();
    renderDeadlinePanel();
    return;
  }
  if (msg.type === 'SEARCH_OPERATORS_RESULT' && msg.payload) {
    renderOperatorDropdownItems(msg.payload.section, msg.payload.items);
    return;
  }
  if (msg.type === 'SEARCH_OPERATORS_ERROR' && msg.payload) {
    const ddEl = document.getElementById(`opDd${msg.payload.section}`);
    if (ddEl) {
      ddEl.innerHTML = `<div class="op-dd-empty" style="color:var(--o3-red);">Ошибка: ${escapeHtml(msg.payload.message)}</div>`;
      ddEl.classList.add('open');
    }
    return;
  }
  if (msg.type === 'ASSIGN_TICKETS_PROGRESS' && msg.payload) {
    const { section, requestId, current, total, alertID } = msg.payload;
    const st = ASSIGN_STATE[section];
    if (!requestId || !st || !st.isAssigning || st.assignmentRequestId !== requestId) return;
    setAssignStatusLine(section, `Назначение ${current} из ${total} (Ticket ID: ${alertID})...`);
    return;
  }
  if (msg.type === 'ASSIGN_TICKETS_RESULT' && msg.payload) {
    const { section, requestId, operator, operatorInfo, succeededAlertIds, failedItems } = msg.payload;
    const st = ASSIGN_STATE[section];
    // The bridge broadcasts events to every panel: only the originator may finish this request.
    if (!requestId || !st || !st.isAssigning || st.assignmentRequestId !== requestId) return;
    st.isAssigning = false;
    st.assignmentRequestId = null;
    st.lastAssignmentCompletedId = requestId;
    (succeededAlertIds || []).forEach(id => { const valid = validTicketId(id); if (valid !== null) st.selectedAlertIds.delete(valid); });
    if (succeededAlertIds && succeededAlertIds.length > 0) {
      applyLocalTicketAssignment(succeededAlertIds, operator, operatorInfo);
      populateDropdowns('executors');
      renderWidgetTable('executors');
    } else {
      updateAssignToolbarState(section);
    }

    if (!failedItems || failedItems.length === 0) {
      setAssignStatusLine(section, `Назначено ${succeededAlertIds.length} док. на ${operator.fullName} (${operator.upn})`, 'var(--o3-green)');
    } else {
      setAssignStatusLine(section, `Назначено: ${succeededAlertIds.length}, ошибок: ${failedItems.length} (см. лог внизу)`, 'var(--o3-amber)');
    }
    setTimeout(() => {
      if (ASSIGN_STATE[section] && !ASSIGN_STATE[section].isAssigning && ASSIGN_STATE[section].lastAssignmentCompletedId === requestId) setAssignStatusLine(section, '');
    }, 5000);
    return;
  }
  if (msg.type === 'LIVE_ERROR') {
    const mode = (msg.payload && msg.payload.mode) || 'executors';
    if (msg.payload.requestId !== STATE[mode].requestId) return;
    STATE[mode].loading = false;
    if (mode === 'registrars') dispatchedLoads.delete(mode);
    if (mode === 'executors') {
      dayStep = 'error';
      requestStep = 'active';
      if (executorQueues.requestId === STATE[mode].requestId) queueSteps = ['active','active','waiting'];
      renderExecutorSteps();
    }
    const p = STATE[mode].prefix;
    showSkeleton(p, false);
    if (mode === 'executors') renderWidgetTable(mode);
    const errText = msg.payload.message || String(msg.payload);
    setProgress(p, true, errText);
    addLog('error', `Ошибка выполнения [${mode}]: ${errText}`);
  }
});

function populateDropdowns(mode) {
  const st = STATE[mode];
  const p = st.prefix;
  const entities = new Set(), docTypes = new Set(), groups = new Set(), persons = new Set(), queues = new Set(), origins = new Set(), marks = new Set();
  const documentSourceDocs = mode === 'executors' ? [...st.docs, ...rawOverdueDocs, ...rawDatedDocs, ...rawAssignedDocs, ...rawHoldDocs] : st.docs;
  const sourceDocs = mode === 'executors' ? [...documentSourceDocs, ...rawClosedInternalRequestDocs, ...rawInternalRequestsInWork, ...rawInternalRequestsOnHold] : st.docs;

  documentSourceDocs.forEach(d => {
    entities.add(getLegalEntity(d));
    docTypes.add(deadlineGroup(d, 'type'));
    getMarksArray(d).forEach(m => marks.add(m));
  });
  sourceDocs.forEach(d => {
    groups.add(getGroupByMode(d, mode));
    persons.add(getPersonByMode(d, mode));
    queues.add(deadlineGroup(d, 'queue'));
    origins.add(getOrigin(d));
  });

  if (mode === 'registrars') {
    const results = [...new Set(st.docs.map(getDocumentResult))].sort((a, b) => a.localeCompare(b, 'ru'));
    setMultiSelectOptions('rgWrapResult', results);
  }
  setMultiSelectOptions(`${p}WrapEntity`, Array.from(entities).sort());
  setMultiSelectOptions(`${p}WrapHeading`, ['INCOMING', 'OUTGOING'], { 'INCOMING': 'Входящие', 'OUTGOING': 'Исходящие' });
  if (mode === 'executors') populateDocumentTypeOptions();
  else {
    const options = deadlineGroupFilterOptions(docTypes, 'type');
    setMultiSelectOptions(`${p}WrapDocType`, options.values, options.labels);
  }
  setMultiSelectOptions(`${p}WrapGroup`, Array.from(groups).sort());
  setMultiSelectOptions(`${p}WrapPerson`, Array.from(persons).sort());
  const queueOptions = deadlineGroupFilterOptions(queues, 'queue');
  setMultiSelectOptions(`${p}WrapQueue`, queueOptions.values, queueOptions.labels);
  const originOptions = originFilterOptions(origins);
  setMultiSelectOptions(`${p}WrapOrigin`, originOptions.values, originOptions.labels);
  setMultiSelectOptions(`${p}WrapMark`, ['__ANY__', '__NONE__', ...Array.from(marks).sort()], { '__ANY__': 'С метками', '__NONE__': 'Без меток' });
}

function makeDrillCell(docsArr, title, sub, mode, extraClass = '') {
  const cnt = docsArr ? docsArr.length : 0;
  const clsAttr = extraClass ? ` class="${extraClass}"` : '';
  if (cnt === 0) return `<td class="cell-zero ${extraClass}">0</td>`;
  const key = `d_${++cellSeq}`;
  drillStore.set(key, { docs: docsArr, title, sub, mode });
  return `<td${clsAttr}><span class="cell-btn" title="Нажмите для просмотра графика активности и документов (${cnt} шт.)" data-drill="${key}">${cnt}</span></td>`;
}

function makePairedMetricValue(docsArr, title, sub, kind, shortLabel, tooltipLabel = '') {
  const cnt = docsArr ? docsArr.length : 0;
  if (cnt === 0) return `<span class="paired-metric ${kind} zero">0 ${shortLabel}</span>`;
  const key = `as_${++cellSeq}`;
  drillStore.set(key, { docs: docsArr, title, sub, mode: 'executors' });
  if (tooltipLabel) assignedTooltipStore.set(key, { docs: docsArr, label: tooltipLabel });
  return `<button type="button" class="cell-btn paired-metric ${kind}" data-drill="${key}" ${tooltipLabel ? `data-assigned-tip="${key}"` : ''}>${cnt} ${shortLabel}</button>`;
}

function queueMetric(status, items, title, sub, kind, unit, tooltip) {
  const part = kind === 'metric-request' ? 'REQUESTS' : status;
  if (executorQueues.fetchedAt || executorQueues.ready.has(part)) {
    return makePairedMetricValue(items, title, sub, kind, unit, tooltip);
  }
  if (!executorQueues.requestId || queueSteps[part === 'REQUESTS' ? 2 : part === 'ASSIGNED' ? 1 : 0] === 'error') {
    return '<span class="paired-metric zero" title="Нет данных">— ' + unit + '</span>';
  }
  return '<span class="paired-metric ' + kind + ' loading" aria-label="Загрузка: ' + unit + '"><span class="sk-inline"></span> ' + unit + '</span>';
}

function makePairedStatusCell(status, documentItems, requestItems, title, sub, statusLabel) {
  return `<td class="paired-count-cell"><div class="paired-count-values">
    ${queueMetric(status, documentItems, title, `${sub} · документы`, 'metric-document', 'док.', `Документы ${statusLabel}`)}
    ${queueMetric(status, requestItems, title, `${sub} · внутренние запросы`, 'metric-request', 'зап.', `Внутренние запросы ${statusLabel}`)}
  </div></td>`;
}

function makePairedClosedCell(documentItems, requestItems, loadingRequests, title, sub, dateRu) {
  const requestValue = loadingRequests
    ? '<span class="paired-metric metric-request loading"><span class="sk-inline"></span> запр.</span>'
    : makePairedMetricValue(requestItems, title, `${sub} · внутренние запросы за ${dateRu}`, 'metric-request', 'запр.');
  return `<td class="paired-count-cell" title="Закрыто за ${dateRu}"><div class="paired-count-values">
    ${makePairedMetricValue(documentItems, title, `${sub} · документы за ${dateRu}`, 'metric-document', 'док.')}
    ${requestValue}
  </div></td>`;
}

function isGroupExpanded(state, name) {
  return state.groupExpansion.get(name) ?? state.groupsExpandedByDefault;
}

function setAllGroupsExpanded(state, expanded) {
  state.groupsExpandedByDefault = expanded;
  state.groupExpansion.clear();
}

const rgNames = {group:'Группа',person:'Регистратор',type:'Тип документа'};
const rgValues = {group:getCreatorGroup,person:getCreatorLabel,type:getDocType};
const rgKey = 'sed.registrars.view.v1';
const rgWidths = 'sed.registrars.widths.v1';
const rgDefault = () => ({levels:Object.keys(rgNames),sort:'total',desc:true,breakdown:false,marks:false});
function readRgView() {
  try {
    const view = JSON.parse(localStorage.getItem(rgKey));
    if (Array.isArray(view?.levels) && new Set(view.levels).size === view.levels.length &&
        view.levels.every(k=>Object.hasOwn(rgNames,k))) return {...rgDefault(),...view};
  } catch {}
  return rgDefault();
}
let rgView = readRgView();
const rgOpen = new Set(), rgTypes = new Set();
const rgEl = id => document.getElementById('rg'+id);
function rgSave() { localStorage.setItem(rgKey,JSON.stringify(rgView)); }
function rgCloseBranch(key) {
  for (const set of [rgOpen,rgTypes]) {
    for (const path of set) if (path === key || path.startsWith(key+'/')) set.delete(path);
  }
}
function rgPath(key,value) { return key + '/' + encodeURIComponent(value); }
function rgExpand(depth) {
  rgOpen.clear(); rgTypes.clear();
  for (const doc of STATE.registrars.docs) {
    let path = '';
    for (const key of rgView.levels.slice(0,depth)) {
      path = rgPath(path,rgValues[key](doc));
      rgOpen.add(path);
    }
  }
}
function collapseReportTables(mode) {
  const st = STATE[mode];
  if (mode === 'registrars') {
    rgExpand(0);
    registrarDetails.collapse(st.docs);
    return;
  }
  setAllGroupsExpanded(st, false);
  st.expandedUsers.clear();
  st.expandedGroupDocTypes.clear();
  st.expandedGroupRequestThemes.clear();
  st.expandedUserRequestThemes.clear();
  st.totalDocTypesExpanded = st.totalRequestThemesExpanded = st.allUsersExpanded = false;
  executorDetails.collapse([...st.docs, ...rawAssignedDocs, ...rawHoldDocs,
    ...rawClosedInternalRequestDocs, ...rawInternalRequestsInWork, ...rawInternalRequestsOnHold]);
}

function rgUpdate() {
  animateTreeChange(rgEl('Table'),()=>renderWidgetTable('registrars'));
}
function initRegistrars() {
  const panel = rgEl('TableSettings'), list = rgEl('Levels'), add = rgEl('Add');
  let draft, reset;
  function paint() {
    list.innerHTML = draft.map((k,i)=>`<div class="deadline-settings-row">${settingsGrip(k)}<span>${i+1}. ${rgNames[k]}</span><span>
      <button data-up="${k}" aria-label="Переместить ${rgNames[k]} вверх" ${i===0?'disabled':''}>↑</button>
      <button data-down="${k}" aria-label="Переместить ${rgNames[k]} вниз" ${i===draft.length-1?'disabled':''}>↓</button>
      <button data-remove="${k}" aria-label="Удалить ${rgNames[k]}">×</button></span></div>`).join('');
    add.innerHTML='<option value="">Выберите поле</option>'+Object.keys(rgNames).filter(k=>!draft.includes(k)).map(k=>`<option value="${k}">${rgNames[k]}</option>`).join('');
    add.disabled=draft.length===3;
  }
  bindSettingsDrag(list,()=>draft,paint);
  list.onclick=e=>{
    const b=e.target.closest('button');
    if (!b) return;
    const k=b.dataset.up || b.dataset.down || b.dataset.remove;
    const i=draft.indexOf(k), before=rowPositions(list);
    draft.splice(i,1);
    if (!b.dataset.remove) draft.splice(i+(b.dataset.up?-1:1),0,k);
    paint(); animateSettingsRows(list,before);
    (list.querySelector(`[data-up="${k}"]:enabled,[data-down="${k}"]:enabled`) || add).focus();
  };
  add.onchange=()=>{if(add.value) draft.push(add.value);paint();};
  rgEl('Configure').onclick=()=>{
    draft=[...rgView.levels];reset=false;
    rgEl('ShowStatuses').checked=rgEl('Table').dataset.statusVisible==='true';
    rgEl(fitsScreen('registrars')?'Fit':'Scroll').checked=true;
    paint();panel.showModal();
  };
  panel.querySelectorAll('[data-rg-close]').forEach(b=>b.onclick=()=>panel.close());
  rgEl('Defaults').onclick=()=>{
    reset=true;draft=rgDefault().levels;rgEl('Fit').checked=true;
    rgEl('ShowStatuses').checked=false;paint();
  };
  rgEl('Apply').onclick=()=>{
    if(reset || draft.join()!==rgView.levels.join()) { rgExpand(0); registrarDetails.clear(); }
    if(reset){rgView=rgDefault();localStorage.removeItem(rgWidths);}
    rgView.levels=draft;rgSave();
    saveSizing('registrars',rgEl('Fit').checked);
    rgEl('ShowStatuses').dispatchEvent(new Event('change'));
    panel.close();rgUpdate();
  };
  rgEl('Depth').onclick=e=>{
    const b=e.target.closest('[data-rg-depth]');
    if(!b)return;
    const depth=Number(b.dataset.rgDepth);
    rgExpand(depth);rgUpdate();
    rgEl('Depth').querySelectorAll('button')[depth]?.focus({preventScroll:true});
  };
  rgEl('Table').addEventListener('click',e=>{
    if(e.target.closest('.document-separator,[data-copy-upn],[data-chatzone-link],a'))return;
    const drill=e.target.closest('[data-drill]');
    const sort=e.target.closest('[data-rg-sort]');
    const toggle=e.target.closest('[data-rg-toggle]');
    const types=e.target.closest('[data-rg-types]');
    const row=e.target.closest('tr[data-rg-branch]');
    if(!drill && !sort && !toggle && !types && !row)return;
    e.stopImmediatePropagation();
    if(drill){const item=drillStore.get(drill.dataset.drill);
      registrarDetails.select(item);
      rgEl('Docs').scrollIntoView({block:'start'});return;}
    if(sort){
      const k=sort.dataset.rgSort;
      rgView.desc=rgView.sort===k?!rgView.desc:k!=='label';
      rgView.sort=k;rgSave();
    }else if(toggle){
      const k=toggle.dataset.rgToggle;
      rgView[k]=!rgView[k];
      if(!rgView[k]){
        if(k==='breakdown') rgView.marks=false;
        if(rgView.sort.startsWith('mark:') || (k==='breakdown' && ['with','without'].includes(rgView.sort))) rgView.sort='total';
      }
      rgSave();
    }else if(types){
      const k=types.dataset.rgTypes;
      if(rgTypes.has(k))rgTypes.delete(k);else rgTypes.add(k);
    }else{
      const k=row.dataset.rgBranch;
      if(rgOpen.has(k)||rgTypes.has(k))rgCloseBranch(k);else rgOpen.add(k);
    }
    const focus=sort||toggle||types||row.querySelector('button');
    const id=focus.id;
    rgUpdate();
    document.getElementById(id)?.focus({preventScroll:true});
  });
}
function renderRegistrars(docs,dateRu) {
  const st=STATE.registrars, table=rgEl('Table'), levels=rgView.levels;
  for(const [id,item] of drillStore)if(item.mode==='registrars')drillStore.delete(id);
  const marks=new Map();
  for(const d of docs) for(const m of getMarksArray(d)) marks.set(m,(marks.get(m)||0)+1);
  const names=[...marks.keys()].sort((a,b)=>marks.get(b)-marks.get(a));
  rgEl('SysTotal').textContent=docs.length;
  rgEl('SysGroups').textContent=new Set(docs.map(getCreatorGroup)).size;
  rgEl('SysUsers').textContent=new Set(docs.map(getCreatorLabel)).size;
  rgEl('SysMarksCount').textContent=names.length;
  rgEl('Depth').innerHTML=levels.map((k,i)=>`<button class="deadline-level-link" data-rg-depth="${i}" ${!docs.length||levels.length===1?'disabled':''}>${rgNames[k]}</button>`).join(' → ')||'Без группировки';
  const columns=[['label',levels.map(k=>rgNames[k]).join(' / ')||'Документы'],['total','Всего документов','breakdown']];
  if(rgView.breakdown){
    columns.push(['without','Без метки'],['with','С метками','marks']);
    if(rgView.marks)for(const m of names)columns.push(['mark:'+m,m]);
  }
  const sort=columns.some(([k])=>k===rgView.sort)?rgView.sort:'total';
  table.tHead.innerHTML='<tr>'+columns.map(([key,title,toggle],i)=>{
    const active=key===sort, label=escapeHtml(title);
    const arrow=active?(rgView.desc?'↓':'↑'):'↕';
    const extra=toggle?`<button id="rgToggle${i}" class="rg-extra" data-rg-toggle="${toggle}" aria-expanded="${rgView[toggle]}" aria-label="${toggle==='marks'?'Разбивка по меткам':'Детализация количества документов'}" title="${toggle==='marks'?'Разбивка по меткам':'Детализация количества документов'}">${rgView[toggle]?'−':'+'}</button>`:'';
    return `<th scope="col" data-column="${escapeHtml(key)}" title="${label}" ${active?'aria-sort="'+(rgView.desc?'descending':'ascending')+'"':''}><div class="rg-head"><button id="rgSort${i}" class="deadline-sort-button" data-rg-sort="${escapeHtml(key)}" aria-label="Сортировать по столбцу «${label}»"><span class="sort-label">${label}</span><span aria-hidden="true">${arrow}</span></button>${extra}</div></th>`;
  }).join('')+'</tr>';
  const csv=[];
  function bucket(items) {
    const data=new Map([['total',items],['with',[]],['without',[]]]);
    for(const doc of items){
      const tags=getMarksArray(doc);
      data.get(tags.length?'with':'without').push(doc);
      for(const tag of tags){
        const id='mark:'+tag;
        if(!data.has(id))data.set(id,[]);
        data.get(id).push(doc);
      }
    }
    return data;
  }
  function line(label,values,items,key,depth,path,branch,total=false) {
    const expanded=rgOpen.has(path)||rgTypes.has(path);
    const doc=items[0], person=values.person;
    const status=person?getPersonStatusRender(getPersonStatusInfoByMode(doc,'registrars'),st.fetchedAt,person):null;
    const actions=key==='person'?status.html+buildPersonActionButtonsHtml(getCreatorUpn(doc)):'';
    const title=total?'Итого за '+dateRu:Object.values(values).join(' · ');
    const data=bucket(items);
    const out={'Актуально_На':formatDateTimeWithSecRu(st.fetchedAt),[st.dateColName]:dateRu,'Группа':total?'ВСЕ ГРУППЫ':values.group||'','Регистратор':total?'ОБЩИЙ ИТОГ':person||'[ИТОГО ПО ГРУППЕ]','Логин_UPN':person?getCreatorUpn(doc):'','Текущий_Статус':status?.text||'','Тип_Документа':values.type||'ВСЕ ТИПЫ','Всего':items.length,'Без_Метки':data.get('without').length,'С_Меткой_Всего':data.get('with').length};
    for(const m of names)out['Метка: '+m]=data.get('mark:'+m)?.length||0;
    csv.push(out);
    const disclosure=branch?`<button class="obi-row-disclosure" id="rgBranch${path}" aria-expanded="${expanded}" aria-label="${expanded?'Свернуть':'Раскрыть'} ${escapeHtml(label)}"></button>`:'<span class="rg-space"></span>';
    const quick=total|| (key==='group' && branch && !values.type && levels[depth+1]!=='type');
    const shortcut=quick?`<button class="tree-detail-control" id="rgTypes${path}" data-rg-types="${path}" title="По типам документов" aria-label="По типам документов" aria-expanded="${rgTypes.has(path)}">${DOC_ICON_SVG}</button>`:'';
    const cells=columns.slice(1).map(([k,name])=>makeDrillCell(data.get(k)||[],title,name+' за '+dateRu,'registrars')).join('');
    const badge=key==='group'&&!person?`<span class="grp-badge">${new Set(items.map(getCreatorLabel)).size}</span>`:'';
    return `<tr data-rg-path="${path}" ${branch?'data-rg-branch="'+path+'"':''} class="${total?'total-row':depth===0?'group-row':''}"><td><div class="rg-line">${'<span class="rg-guide"></span>'.repeat(depth)}${total?'':disclosure}<span class="rg-name" title="${escapeHtml(label)}">${escapeHtml(label)}</span>${badge}${actions}${shortcut}</div></td>${cells}</tr>`;
  }
  function tree(items,depth=0,values={},parent='',typesOnly=false) {
    const key=typesOnly?'type':levels[depth];
    if(!key)return '';
    const groups=new Map();
    for(const doc of items){
      const name=rgValues[key](doc);
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push(doc);
    }
    const rows=[...groups].map(([label,items])=>({label,items,count:sort==='total'?items.length:sort==='label'?0:bucket(items).get(sort)?.length||0}));
    rows.sort((a,b)=>(rgView.desc?-1:1)*(sort==='label'?a.label.localeCompare(b.label,'ru'):a.count-b.count));
    return rows.map(({label,items})=>{
      const path=rgPath(parent,label), next={...values,[key]:label}, branch=!typesOnly && depth+1<levels.length;
      let html=line(label,next,items,key,depth,path,branch);
      if(branch && rgTypes.has(path))html+=tree(items,depth+1,next,path+'/types',true);
      if(branch && rgOpen.has(path))html+=tree(items,depth+1,next,path);
      return html;
    }).join('');
  }
  let html='';
  if(docs.length){
    html=tree(docs)+line('Итого за '+dateRu,{},docs,null,0,'total',false,true);
    if(rgTypes.has('total'))html+=tree(docs,1,{},'total',true);
  }else html=`<tr><td colspan="${columns.length}">За ${dateRu} документов по выбранным фильтрам не найдено.</td></tr>`;
  table.tBodies[0].innerHTML=html;
  for(const cell of table.querySelectorAll('[data-drill]')){
    const row=cell.closest('tr');
    const item=drillStore.get(cell.dataset.drill);
    item.sliceKey=JSON.stringify([row.dataset.rgPath, columns[cell.closest('td').cellIndex][0]]);
    cell.title='Показать документы под сводкой';
    cell.setAttribute('aria-label',item.title+' · '+item.sub+' ('+item.docs.length+')');
    cell.tabIndex=0;cell.setAttribute('role','button');
    cell.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();cell.click();}};
  }
  st.lastExportRows=csv;
  rgEl('BtnCsv').disabled=!docs.length;
  showSkeleton('rg',false);
  bindColumnWidths(table);
  registrarDetails.update(docs);
}

function createReportDetails(prefix,mode){
let previousSources=[];
const rgEl=id=>document.getElementById(prefix+id);
const rgDetailKey='sed.'+mode+'.details.v1';
const rgDetailWidths='sed.'+mode+'.details.widths.v1';
function rgDetailDefaults(){
  const cfg=deadlineDefaultSettings();
  cfg.table={fields:['document','created','creator','type','heading','queue','origin','status','marks'],groups:[],sort:'created',direction:'desc'};
  if(prefix==='ex') cfg.table.fields=['document','type','operator','status','queue','created','closed','updated','deadline','creator','marks'];
  return cfg;
}
function rgNormalize(input){
  if(!input?.table)return rgDetailDefaults();
  const cfg=normalizeDeadlineSettings(input);
  cfg.table.fields=cfg.table.fields.filter(k=>k!=='actions');
  return cfg;
}
function readRgDetails(){
  try {
    const saved=JSON.parse(localStorage.getItem(rgDetailKey));
    const cfg=rgNormalize(saved);
    if(prefix==='ex' && !saved?.dateColumnsVersion && Array.isArray(saved?.table?.fields)) {
      const fields=cfg.table.fields;
      const after=fields.includes('created')?'created':'document';
      fields.splice(fields.indexOf(after)+1,0,...['closed','updated'].filter(k=>!fields.includes(k)));
    }
    return cfg;
  }catch{return rgDetailDefaults();}
}
let rgDetails=readRgDetails(), rgSubset=null, rgSlot=null, rgFiltered=[], rgVisible=[];
const rgCollapsed=new Set();
function selectRgSlice(item){
  rgSubset=item;rgSlot=null;
  rgEl('Search').value='';
  renderRgDocs();
}
function renderRgDocs(){
  const docs=rgSubset?.docs||rgFiltered;
  const query=rgEl('Search').value.trim().toLowerCase();
  const requests=!!docs[0]?.isInternalRequest;
  rgVisible=docs.filter(d=>(rgSlot===null||getDocSlotIndex(d,mode)===rgSlot)&&(!query||
    [d.documentName,d.internalRequestId,d.categoryName,d.isInternalRequest?getInternalRequestTheme(d):'',getDocumentId(d),d.ticket?.id,getCreatorLabel(d),getOperatorLabel(d),getDocType(d),d.correspondent?.fullName,...getMarksArray(d)].join(' ').toLowerCase().includes(query)));
  rgEl('Slice').textContent=(rgSubset?[rgSubset.title,rgSubset.sub].join(' · '):prefix==='ex'?'Закрытые документы за '+formatYMDToRu(exEl('Date').value):'Все документы')+' ('+rgVisible.length+')';
  rgEl('DocCsv').disabled=!rgVisible.length;
  rgEl('Clear').hidden=!rgSubset&&!query&&rgSlot===null;
  rgEl('DocDepth').innerHTML=detailDepthLinks(rgDetails.table.groups,!!rgVisible.length).replaceAll('listDeadline',prefix+'List').replace('Все документы',requests?'Все запросы':'Все документы');
  const list=rgEl('List');
  list.innerHTML=renderDeadlineDetailsTable(rgVisible,prefix==='ex'?'Executors':'Registrars',rgDetails,rgCollapsed);
  if(requests){
    for(const [field,title] of [['document','Запрос'],['type','Категория / Тема']]){
      const label=list.querySelector('th.deadline-column-'+field+' .sort-label');
      if(label)label.textContent=title;
    }
  }
  bindColumnWidths(list.querySelector('table'));
  renderActivityAnalytics(docs,mode,prefix,rgSlot);
  for(const btn of rgEl('Table').querySelectorAll('[data-drill]')){
    const item=drillStore.get(btn.dataset.drill);
    btn.setAttribute('aria-pressed',String(!!rgSubset && item?.sliceKey===rgSubset.sliceKey));
  }
}
function initRgDocs(){
  rgEl('DocCsv').onclick=()=>exportReportList(deadlineSortedDocs(rgVisible,'table',rgDetails),mode);
  rgEl('Clear').onclick=()=>selectRgSlice(null);
  rgEl('Search').oninput=renderRgDocs;
  rgEl('actChartBars').onclick=e=>{
    const bar=e.target.closest('[data-slot]');
    if(!bar)return;
    const slot=Number(bar.dataset.slot);
    rgSlot=rgSlot===slot?null:slot;renderRgDocs();
  };
  rgEl('btnClearSlotFilter').onclick=()=>{rgSlot=null;renderRgDocs();};
  initDocumentControls({prefix,rgCollapsed,readRgDetails,rgNormalize,rgDetailKey,rgDetailWidths,rgDetailDefaults,
    get visible(){return rgVisible;},redraw(view){rgDetails=view;renderRgDocs();}});
}
return {init:initRgDocs,
  collapse(docs){setDetailDepth(docs,rgDetails.table.groups,1,rgCollapsed);},
  clear(){rgSubset=null;rgSlot=null;},
  select(item){selectRgSlice(rgSubset && item.sliceKey===rgSubset.sliceKey?null:item);},
  update(docs,extra=[]){
    const sources=[docs,...extra];
    const changed=sources.some((items,i)=>items.length!==previousSources[i]?.length || items.some((doc,j)=>doc!==previousSources[i][j]));
    previousSources=sources;
    rgFiltered=docs;
    if(changed)selectRgSlice(null);else renderRgDocs();
  }};
}
const registrarDetails=createReportDetails('rg','registrars');
const executorDetails=createReportDetails('ex','executors');

const exWidths='sed.executors.widths.v1';
const exViewKey='sed.executors.summary.v1';
const exEl=id=>document.getElementById('ex'+id);
let exSort='activity', exDesc=true;
function saveExecutorView(){
  const st=STATE.executors;
  localStorage.setItem(exViewKey,JSON.stringify({sort:exSort,desc:exDesc,breakdown:st.isTotalsBreakdownExpanded,marks:st.isMarksExpanded}));
}
function initExecutorSummary(){
  const st=STATE.executors, dialog=exEl('TableSettings');
  try{
    const view=JSON.parse(localStorage.getItem(exViewKey));
    if(view){
      exSort=view.sort||'activity';exDesc=view.desc!==false;
      st.isTotalsBreakdownExpanded=!!view.breakdown;st.isMarksExpanded=!!view.marks;
    }
  }catch{}
  let reset=false;
  function sync(){
    exEl('ShowMarks').disabled=!exEl('ShowBreakdown').checked;
    if(exEl('ShowMarks').disabled)exEl('ShowMarks').checked=false;
  }
  exEl('ShowBreakdown').onchange=sync;
  exEl('Configure').onclick=()=>{
    reset=false;
    exEl(fitsScreen('executors')?'Fit':'Scroll').checked=true;
    exEl('ShowStatuses').checked=exEl('Table').dataset.statusVisible==='true';
    exEl('ShowBreakdown').checked=st.isTotalsBreakdownExpanded;
    exEl('ShowMarks').checked=st.isMarksExpanded;
    sync();dialog.showModal();
  };
  dialog.querySelectorAll('[data-ex-close]').forEach(b=>b.onclick=()=>dialog.close());
  exEl('Defaults').onclick=()=>{
    reset=true;exEl('Fit').checked=true;
    exEl('ShowStatuses').checked=false;exEl('ShowBreakdown').checked=false;sync();
  };
  exEl('Apply').onclick=()=>{
    saveSizing('executors',exEl('Fit').checked);
    if(reset){localStorage.removeItem(exWidths);exSort='activity';exDesc=true;}
    st.isTotalsBreakdownExpanded=exEl('ShowBreakdown').checked;
    st.isMarksExpanded=exEl('ShowMarks').checked;
    exEl('ShowStatuses').dispatchEvent(new Event('change'));
    saveExecutorView();dialog.close();renderWidgetTable('executors');
  };
}
function executorColumns(st,marks){
  const cols=[['name','Группа / Исполнитель'],['work','В работе'],['hold','На удержании'],['closed','Закрыто'],['total','Всего документов','breakdown']];
  if(st.isTotalsBreakdownExpanded){
    cols.push(['without','Без метки'],['with','С метками','marks']);
    if(st.isMarksExpanded)for(const m of marks)cols.push(['mark:'+m,m]);
  }
  return cols;
}
function compareExecutors(a,b){
  const value=item=>{
    switch(exSort){
      case 'name':return item.groupName||item.person||'';
      case 'work':return item.assigned.length+item.internalRequestsInWork.length;
      case 'hold':return item.onHold.length+item.internalRequestsOnHold.length;
      case 'closed':return item.all.length+item.internalRequests.length;
      case 'total':return item.all.length;
      case 'without':return item.noMark.length;
      case 'with':return item.withMarks.length;
      default:return exSort.startsWith('mark:')?(item.byMark[exSort.slice(5)]||[]).length:
        item.all.length+item.assigned.length+item.onHold.length+item.internalRequests.length+item.internalRequestsInWork.length+item.internalRequestsOnHold.length;
    }
  };
  return (exDesc?-1:1)*(exSort==='name'?value(a).localeCompare(value(b),'ru'):value(a)-value(b));
}
function executorHead(columns,st,date){
  return '<tr>'+columns.map(([key,title,toggle],i)=>{
    const active=exSort===key, label=escapeHtml(title);
    const expanded=toggle==='marks'?st.isMarksExpanded:st.isTotalsBreakdownExpanded;
    const hint=i===1||i===2?'Снимок очередей · документы / запросы':i===3?'За '+date+' · документы / запросы':i===4?'Закрытые документы за '+date:title;
    const extra=toggle?`<button type="button" class="rg-extra report-header-control" ${toggle==='marks'?'data-toggle-marks="executors"':'data-toggle-breakdown'} aria-expanded="${expanded}" aria-label="${toggle==='marks'?'Разбивка по меткам':'Детализация количества документов'}">${expanded?'−':'+'}</button>`:'';
    return `<th scope="col" data-column="${escapeHtml(key)}" title="${escapeHtml(hint)}" ${active?'aria-sort="'+(exDesc?'descending':'ascending')+'"':''}><div class="rg-head"><button type="button" class="deadline-sort-button" data-ex-sort="${escapeHtml(key)}" aria-label="Сортировать по столбцу «${label}»"><span class="sort-label">${label}</span><span aria-hidden="true">${active?(exDesc?'↓':'↑'):'↕'}</span></button>${extra}</div></th>`;
  }).join('')+'</tr>';
}
function finishExecutorTable(columns,filtered,date,sources){
  const table=exEl('Table');
  bindColumnWidths(table);
  for(const button of exEl('Depth').querySelectorAll('button'))button.disabled=!table.querySelector('[data-grp]');
  let group='',person='';
  for(const row of table.tBodies[0].rows){
    if(row.classList.contains('group-row')){group=row.querySelector('[data-grp]').dataset.grp;person='';}
    if(row.classList.contains('operator-row'))person=row.querySelector('.operator-name').title;
    if(row.classList.contains('total-row')){group='';person='';}
    if(row.classList.contains('tree-depth-1'))person='';
    row.dataset.context=[group,person].filter(Boolean).join(' → ');
  }
  for(const cell of table.querySelectorAll('[data-drill]')){
    const item=drillStore.get(cell.dataset.drill), index=cell.closest('td').cellIndex;
    const [key,label]=columns[index], requests=item.docs[0]?.isInternalRequest;
    const type=requests?'Внутренние запросы':'Документы';
    const row=cell.closest('tr');
    const context=row.dataset.context;
    item.sliceKey=JSON.stringify([context,item.title,item.sub,key,type]);
    const queue=index===1||index===2;
    const snapshot=executorQueues.fetchedAt || executorQueues.ready.get(index===1?'ASSIGNED':'ON_HOLD');
    const period=queue?'снимок очередей '+formatDateTimeWithSecRu(snapshot):'за '+date;
    if(context){
      const detail=row.classList.contains('doctype-row')?row.cells[0].title:'';
      item.title=[context,detail].filter(Boolean).join(' → ');
    } else item.title=item.title.replace(/^Группа: /,'');
    item.sub=(key==='total'?'Закрытые документы':label+' · '+type)+' · '+period;
    if(cell.tagName!=='BUTTON'){
      cell.tabIndex=0;cell.setAttribute('role','button');
      cell.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();cell.click();}};
    }
    cell.title='Показать под сводкой';
    cell.setAttribute('aria-label',item.title+' · '+item.sub+' ('+item.docs.length+')');
  }
  executorDetails.update(filtered,sources);
}
function renderWidgetTable(mode) {
  const st = STATE[mode];
  const p = st.prefix;
  const isExec = (mode === 'executors');

  if (isExec) renderDeadlinePanel();
  if (isExec && !st.fetchedAt && (st.loading || st.requestId || st.hasLoadedOnce)) {
    if (!st.loading) {
      document.querySelector('#exTable tbody').innerHTML = '';
      document.querySelector('#exTable thead').innerHTML = '';
      for (const id of ['exAsOfTime', 'exSysTotal', 'exSysGroups', 'exSysUsers', 'exSysMarksCount']) {
        document.getElementById(id).textContent = '—';
      }
    }
    return;
  }
  if (isExec) {
    assignedTooltipStore.clear();
    for(const [id,item] of drillStore)if(item.mode==='executors')drillStore.delete(id);
  }

  const dateVal = document.getElementById(`${p}Date`).value;
  const dateRu = formatYMDToRu(dateVal);

  const selEntities = getMultiSelectValues(`${p}WrapEntity`);
  const selHeadings = getMultiSelectValues(`${p}WrapHeading`);
  const selDocTypes = getMultiSelectValues(`${p}WrapDocType`);
  const selGroups = getMultiSelectValues(`${p}WrapGroup`);
  const selPersons = getMultiSelectValues(`${p}WrapPerson`);
  const selQueues = getMultiSelectValues(`${p}WrapQueue`);
  const selOrigins = getMultiSelectValues(`${p}WrapOrigin`);
  const selMarks = getMultiSelectValues(`${p}WrapMark`);

  const selectedResults = isExec ? null : getMultiSelectValues('rgWrapResult');
  const matchesActiveFilters = (d) => {
    if (selectedResults?.size && !selectedResults.has(getDocumentResult(d))) return false;
    if (selEntities.size > 0 && !selEntities.has(getLegalEntity(d))) return false;
    if (selHeadings.size > 0 && !selHeadings.has(d.heading || '')) return false;
    if (!matchesDeadlineGroupFilter(d, 'type', selDocTypes)) return false;
    if (selGroups.size > 0 && !selGroups.has(getGroupByMode(d, mode))) return false;
    if (selPersons.size > 0 && !selPersons.has(getPersonByMode(d, mode))) return false;
    if (!matchesDeadlineGroupFilter(d, 'queue', selQueues)) return false;
    if (selOrigins.size > 0 && !selOrigins.has(getOrigin(d))) return false;
    if (selMarks.size > 0) {
      const mks = getMarksArray(d);
      let markMatched = false;
      if (selMarks.has('__ANY__') && mks.length > 0) markMatched = true;
      if (selMarks.has('__NONE__') && mks.length === 0) markMatched = true;
      if (mks.some(m => selMarks.has(m))) markMatched = true;
      if (!markMatched) return false;
    }
    return true;
  };

  const filtered = st.docs.filter(matchesActiveFilters);
  if (!isExec) return renderRegistrars(filtered,dateRu);
  const filteredAssigned = isExec ? rawAssignedDocs.filter(matchesActiveFilters) : [];
  const filteredOnHold = isExec ? rawHoldDocs.filter(matchesActiveFilters) : [];
  const internalRequestGroups = getMultiSelectValues(`${p}WrapGroup`);
  const internalRequestPeople = getMultiSelectValues(`${p}WrapPerson`);
  const internalRequestQueues = getMultiSelectValues(`${p}WrapQueue`);
  const internalRequestOrigins = getMultiSelectValues(`${p}WrapOrigin`);
  const matchesInternalRequestFilters = (d) =>
    (internalRequestGroups.size === 0 || internalRequestGroups.has(getOperatorGroup(d))) &&
    (internalRequestPeople.size === 0 || internalRequestPeople.has(getOperatorLabel(d))) &&
    matchesDeadlineGroupFilter(d, 'queue', internalRequestQueues) &&
    (internalRequestOrigins.size === 0 || internalRequestOrigins.has(getOrigin(d)));
  const filteredInternalRequests = isExec ? rawClosedInternalRequestDocs.filter(matchesInternalRequestFilters) : [];
  const filteredInternalRequestsInWork = isExec ? rawInternalRequestsInWork.filter(matchesInternalRequestFilters) : [];
  const filteredInternalRequestsOnHold = isExec ? rawInternalRequestsOnHold.filter(matchesInternalRequestFilters) : [];

  const marksSet = new Set(), groupsMap = new Map(), uniqueUsers = new Set();
  const grandAssigned = [], grandNoMark = [], grandWithMarks = [], grandByMark = {};

  function ensureHierarchyNode(d) {
    const person = getPersonByMode(d, mode);
    const upn = getPersonUpnByMode(d, mode);
    const grpName = getGroupByMode(d, mode);
    const statusInfo = getPersonStatusInfoByMode(d, mode);
    const docType = getDocType(d);
    uniqueUsers.add(person);

    if (!groupsMap.has(grpName)) groupsMap.set(grpName, { groupName: grpName, assigned: [], onHold: [], internalRequests: [], internalRequestsInWork: [], internalRequestsOnHold: [], all: [], noMark: [], withMarks: [], byMark: {}, users: new Map() });
    const g = groupsMap.get(grpName);
    if (!g.users.has(person)) g.users.set(person, { person, upn, statusInfo, assigned: [], onHold: [], internalRequests: [], internalRequestsInWork: [], internalRequestsOnHold: [], all: [], noMark: [], withMarks: [], byMark: {}, docTypes: new Map() });
    const u = g.users.get(person);
    if (!u.upn && upn) u.upn = upn;
    if ((!u.statusInfo || u.statusInfo.status === 'UNKNOWN_STATUS') && statusInfo.status !== 'UNKNOWN_STATUS') u.statusInfo = statusInfo;
    if (d.isInternalRequest) return { g, u, dt: null };
    if (!u.docTypes.has(docType)) u.docTypes.set(docType, { docType, assigned: [], onHold: [], all: [], noMark: [], withMarks: [], byMark: {} });
    return { g, u, dt: u.docTypes.get(docType) };
  }

  filtered.forEach(d => {
    const docMarks = getMarksArray(d);
    const hasMk = docMarks.length > 0;
    const { g, u, dt } = ensureHierarchyNode(d);

    if (hasMk) {
      grandWithMarks.push(d);
      docMarks.forEach(mName => {
        marksSet.add(mName);
        if (!grandByMark[mName]) grandByMark[mName] = [];
        grandByMark[mName].push(d);
      });
    } else grandNoMark.push(d);

    g.all.push(d); u.all.push(d); dt.all.push(d);
    if (hasMk) {
      g.withMarks.push(d); u.withMarks.push(d); dt.withMarks.push(d);
      docMarks.forEach(mName => {
        if (!g.byMark[mName]) g.byMark[mName] = [];
        if (!u.byMark[mName]) u.byMark[mName] = [];
        if (!dt.byMark[mName]) dt.byMark[mName] = [];
        g.byMark[mName].push(d); u.byMark[mName].push(d); dt.byMark[mName].push(d);
      });
    } else {
      g.noMark.push(d); u.noMark.push(d); dt.noMark.push(d);
    }
  });

  if (isExec) {
    filteredAssigned.forEach(d => {
      const { g, u, dt } = ensureHierarchyNode(d);
      grandAssigned.push(d); g.assigned.push(d); u.assigned.push(d); dt.assigned.push(d);
    });
  }

  if (isExec) {
    filteredOnHold.forEach(d => {
      const { g, u, dt } = ensureHierarchyNode(d);
      g.onHold.push(d); u.onHold.push(d); dt.onHold.push(d);
    });
    filteredInternalRequests.forEach(d => {
      const { g, u } = ensureHierarchyNode(d);
      g.internalRequests.push(d);
      u.internalRequests.push(d);
    });
    filteredInternalRequestsInWork.forEach(d => {
      const { g, u } = ensureHierarchyNode(d);
      g.internalRequestsInWork.push(d);
      u.internalRequestsInWork.push(d);
    });
    filteredInternalRequestsOnHold.forEach(d => {
      const { g, u } = ensureHierarchyNode(d);
      g.internalRequestsOnHold.push(d);
      u.internalRequestsOnHold.push(d);
    });
  }

  const sortedMarks = Array.from(marksSet).sort((a, b) => (grandByMark[b]?.length || 0) - (grandByMark[a]?.length || 0));
  const columns=executorColumns(st,sortedMarks);
  if(!columns.some(([k])=>k===exSort))exSort='activity';
  const sortedGroups = Array.from(groupsMap.values()).sort(compareExecutors);
  const collectDocTypes = (users) => {
    const map = new Map();
    users.forEach(u => u.docTypes.forEach(dt => {
      if (!map.has(dt.docType)) map.set(dt.docType, { docType: dt.docType, assigned: [], onHold: [], all: [], noMark: [], withMarks: [], byMark: {} });
      const target = map.get(dt.docType);
      ['assigned', 'onHold', 'all', 'noMark', 'withMarks'].forEach(key => target[key].push(...(dt[key] || [])));
      Object.entries(dt.byMark).forEach(([mark, docs]) => {
        if (!target.byMark[mark]) target.byMark[mark] = [];
        target.byMark[mark].push(...docs);
      });
    }));
    return Array.from(map.values()).sort((a, b) => (b.all.length + b.assigned.length + b.onHold.length) - (a.all.length + a.assigned.length + a.onHold.length));
  };
  const grandDocTypes = collectDocTypes(sortedGroups.flatMap(g => Array.from(g.users.values())));

  document.getElementById(`${p}SysTotal`).innerText = filtered.length;
  document.getElementById(`${p}SysGroups`).innerText = sortedGroups.length;
  document.getElementById(`${p}SysUsers`).innerText = uniqueUsers.size;
  document.getElementById(`${p}SysMarksCount`).innerText = sortedMarks.length;

  const thead = document.querySelector(`#${p}Table thead`);
  const tbody = document.querySelector(`#${p}Table tbody`);
  const hasMarkChildren = st.isTotalsBreakdownExpanded && st.isMarksExpanded && sortedMarks.length>0;
  thead.innerHTML=executorHead(columns,st,dateRu);

  function renderBreakdownCells(noMarkDocs, withMarksDocs, byMark, title, subPrefix) {
    if (!st.isTotalsBreakdownExpanded) return '';
    const base = `${makeDrillCell(noMarkDocs, title, `${subPrefix}Без метки за ${dateRu}`, mode)}${makeDrillCell(withMarksDocs, title, `${subPrefix}Все с метками за ${dateRu}`, mode, 'marks-parent-cell')}`;
    const marks = hasMarkChildren
      ? sortedMarks.map(mark => makeDrillCell((byMark && byMark[mark]) || [], title, `${subPrefix}Метка: «${mark}» · Дата: ${dateRu}`, mode)).join('')
      : '';
    return base + marks;
  }

  const markColumns = st.isTotalsBreakdownExpanded ? 2 + (hasMarkChildren ? sortedMarks.length : 0) : 0;
  const tableColumns = (isExec ? 5 : 2) + markColumns;

  function detailHeading(label, icon, message = '', depth = 1) {
    return `<tr class="detail-section tree-depth-${depth}">
      <td class="sticky-col"><strong><span aria-hidden="true">${icon}</span>${label}</strong></td>
      <td colspan="${tableColumns - 1}">${message}</td></tr>`;
  }

  function detailStatusCells(assigned, onHold, closed, title, subtitle, unit) {
    if (!isExec) return '';
    const isDocument = unit === 'док.';
    const kind = isDocument ? 'metric-document' : 'metric-request';
    const name = isDocument ? 'Документы' : 'Запросы';
    return `<td>${queueMetric('ASSIGNED', assigned, title, subtitle, kind, unit, name + ' в работе')}</td>
      <td>${queueMetric('ON_HOLD', onHold, title, subtitle, kind, unit, name + ' на удержании')}</td>
      <td>${makePairedMetricValue(closed, title, subtitle + ' · закрыто за ' + dateRu, kind, unit)}</td>`;
  }

  const exportTimes = { 'Актуально_На': formatDateTimeWithSecRu(st.fetchedAt) };
  if (isExec) exportTimes['Очереди_На'] = formatDateTimeWithSecRu(executorQueues.fetchedAt);
  const expRows = [];
  let html = '';

  function renderRequestBreakdown(requestDocs, contextLabel, depth = 1) {
    const categories = new Map();
    for (const doc of requestDocs) {
      const category = doc.categoryName || 'Без категории';
      const theme = getInternalRequestTheme(doc);
      if (!categories.has(category)) categories.set(category, { docs: [], themes: new Map() });
      const entry = categories.get(category);
      entry.docs.push(doc);
      if (!entry.themes.has(theme)) entry.themes.set(theme, []);
      entry.themes.get(theme).push(doc);
    }

    function renderRequestRow(category, theme, docs) {
      const closed = docs.filter(d => d.ticket.status === 'CLOSED');
      const assigned = docs.filter(d => d.ticket.status === 'ASSIGNED');
      const onHold = docs.filter(d => d.ticket.status === 'ON_HOLD');
      const name = theme || category;
      const label = theme ? `${category} · ${theme}` : category;
      expRows.push({
        ...exportTimes, [st.dateColName]: dateRu,
        'Группа': contextLabel, [st.roleTitle]: theme ? '[ТЕМА ЗАПРОСА]' : '[КАТЕГОРИЯ ЗАПРОСА]',
        'Категория_Внутреннего_Запроса': category, 'Тема_Внутреннего_Запроса': theme,
        'В_Работе_ASSIGNED': assigned.length, 'На_Удержании_ON_HOLD': onHold.length,
        'Внутренние_Запросы_Закрыто': closed.length, 'Всего': 0, 'Без_Метки': 0, 'С_Меткой_Всего': 0
      });
      return `<tr class="doctype-row ${theme ? 'request-theme-row' : 'request-category-row'} tree-depth-${depth + (theme ? 2 : 1)}">
        <td class="sticky-col" title="${escapeHtml(label)}">${theme ? 'Тема' : 'Категория'} · ${escapeHtml(name)}</td>
        ${detailStatusCells(assigned, onHold, closed, label, contextLabel, 'запр.')}
        <td class="detail-na" colspan="${1 + markColumns}" title="Только для документов">—</td></tr>`;
    }

    const message = closedRequestsLoading ? 'Загрузка…' : (categories.size ? '' : 'Нет запросов');
    const heading = detailHeading('Запросы', CHATZONE_ICON_SVG, message, depth);
    return heading + Array.from(categories).sort((a, b) => b[1].docs.length - a[1].docs.length || a[0].localeCompare(b[0], 'ru')).map(([category, { docs, themes }]) => {
      const categoryRow = renderRequestRow(category, '', docs);
      const themeRows = Array.from(themes).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ru'))
        .map(([theme, items]) => renderRequestRow(category, theme, items));
      return categoryRow + themeRows.join('');
    }).join('');
  }

  function detailControls(docAction, docKey, docsOpen, requestKey, requestsOpen) {
    const attribute = `${docAction}="${escapeHtml(docKey)}"`;
    const doc = `<button type="button" class="tree-detail-control" ${attribute} aria-label="Документы" title="Документы · типы документов" aria-expanded="${docsOpen}"><span aria-hidden="true">${DOC_ICON_SVG}</span></button>`;
    const request = isExec ? `<button type="button" class="tree-detail-control" data-request-themes="${escapeHtml(requestKey)}" aria-label="Запросы" title="Запросы · категории и темы" aria-expanded="${requestsOpen}"><span aria-hidden="true">${CHATZONE_ICON_SVG}</span></button>` : '';
    return `<span class="tree-detail-controls">${doc}${request}</span>`;
  }

  const allInternalRequests = [...filteredInternalRequests, ...filteredInternalRequestsInWork, ...filteredInternalRequestsOnHold];

  sortedGroups.forEach(g => {
    const isCol = !isGroupExpanded(st, g.groupName);
    const sortedUsers = Array.from(g.users.values()).sort(compareExecutors);
    const groupDocTypes = collectDocTypes(sortedUsers);
    const isGroupTypesExpanded = st.expandedGroupDocTypes.has(g.groupName);
    const groupRequestKey = `group:${encodeURIComponent(g.groupName)}`;
    const isGroupRequestsExpanded = st.expandedGroupRequestThemes.has(groupRequestKey);
    const groupRequests = [...g.internalRequests, ...g.internalRequestsInWork, ...g.internalRequestsOnHold];
    const groupAssignedAll = [...g.assigned, ...g.internalRequestsInWork];
    const groupOnHoldAll = [...g.onHold, ...g.internalRequestsOnHold];

    const gExp = {
      ...exportTimes, [st.dateColName]: dateRu, 'Группа': g.groupName,
      [st.roleTitle]: '[ИТОГО ПО ГРУППЕ]', 'Логин_UPN': '', 'Текущий_Статус': '', 'Тип_Документа': 'ВСЕ ТИПЫ',
      ...(isExec ? { 'В_Работе_ASSIGNED': groupAssignedAll.length, 'На_Удержании_ON_HOLD': groupOnHoldAll.length, 'Внутренние_Запросы_Закрыто': g.internalRequests.length } : {}),
      'Всего': g.all.length, 'Без_Метки': g.noMark.length, 'С_Меткой_Всего': g.withMarks.length
    };
    sortedMarks.forEach(m => { gExp[`Метка: ${m}`] = (g.byMark[m] || []).length; });
    expRows.push(gExp);

    html += `<tr class="group-row">
      <td class="sticky-col" data-grp="${escapeHtml(g.groupName)}"><span class="group-line"><button type="button" class="obi-row-disclosure" aria-expanded="${!isCol}" aria-label="${isCol ? 'Развернуть' : 'Свернуть'} группу ${escapeHtml(g.groupName)}"></button><span class="group-name" title="${escapeHtml(g.groupName)}">${escapeHtml(g.groupName)}</span><span class="grp-badge">${sortedUsers.length}</span>${detailControls('data-grp-types', g.groupName, !isCol && isGroupTypesExpanded, groupRequestKey, !isCol && isGroupRequestsExpanded)}</span></td>
      ${isExec ? makePairedStatusCell('ASSIGNED', g.assigned, g.internalRequestsInWork, `Группа: ${g.groupName}`, 'Документы и внутренние запросы', 'в работе (снимок очередей)') : ''}
      ${isExec ? makePairedStatusCell('ON_HOLD', g.onHold, g.internalRequestsOnHold, `Группа: ${g.groupName}`, 'Документы и внутренние запросы', 'на удержании (снимок очередей)') : ''}
      ${isExec ? makePairedClosedCell(g.all, g.internalRequests, closedRequestsLoading, `Группа: ${g.groupName}`, 'Итого', dateRu) : ''}
      ${makeDrillCell(g.all, `Группа: ${g.groupName}`, `Все документы подразделения за ${dateRu}`, mode)}
      ${renderBreakdownCells(g.noMark, g.withMarks, g.byMark, `Группа: ${g.groupName}`, '')}
    </tr>`;

    if (!isCol && isGroupTypesExpanded) {
      html += detailHeading('Документы', DOC_ICON_SVG, groupDocTypes.length ? '' : 'Нет документов');
      groupDocTypes.forEach(dt => {
        const row = {
          ...exportTimes, [st.dateColName]: dateRu, 'Группа': g.groupName,
          [st.roleTitle]: '[ИТОГО ПО ГРУППЕ]', 'Логин_UPN': '', 'Текущий_Статус': '', 'Тип_Документа': dt.docType,
          ...(isExec ? { 'В_Работе_ASSIGNED': dt.assigned.length, 'На_Удержании_ON_HOLD': dt.onHold.length, 'Внутренние_Запросы_Закрыто': 0 } : {}),
          'Всего': dt.all.length, 'Без_Метки': dt.noMark.length, 'С_Меткой_Всего': dt.withMarks.length
        };
        sortedMarks.forEach(m => { row[`Метка: ${m}`] = (dt.byMark[m] || []).length; });
        expRows.push(row);
        html += `<tr class="doctype-row tree-depth-2"><td class="sticky-col" title="${escapeHtml(dt.docType)}">${escapeHtml(dt.docType)}</td>${detailStatusCells(dt.assigned, dt.onHold, dt.all, `Группа: ${g.groupName} · ${dt.docType}`, 'Документы этого типа', 'док.')}${makeDrillCell(dt.all, `Группа: ${g.groupName} · ${dt.docType}`, `Все документы типа «${dt.docType}» за ${dateRu}`, mode)}${renderBreakdownCells(dt.noMark, dt.withMarks, dt.byMark, `Группа: ${g.groupName} · ${dt.docType}`, '')}</tr>`;
      });
    }

    if (!isCol && isGroupRequestsExpanded) html += renderRequestBreakdown(groupRequests, `Группа: ${g.groupName}`);
    if (!isCol) {
      sortedUsers.forEach(u => {
        const userKey = `${g.groupName}__${u.person}`;
        const isUserExp = st.expandedUsers.has(userKey);
        const userRequestKey = `user:${encodeURIComponent(userKey)}`;
        const isUserRequestsExpanded = st.expandedUserRequestThemes.has(userRequestKey);
        const userRequests = [...u.internalRequests, ...u.internalRequestsInWork, ...u.internalRequestsOnHold];
        const userAssignedAll = [...u.assigned, ...u.internalRequestsInWork];
        const userOnHoldAll = [...u.onHold, ...u.internalRequestsOnHold];
        const sortedDocTypes = Array.from(u.docTypes.values()).sort((a, b) => (b.all.length + b.assigned.length + b.onHold.length) - (a.all.length + a.assigned.length + a.onHold.length));
        const statusRender = getPersonStatusRender(u.statusInfo, st.fetchedAt, u.person);
        const actionsHtml = buildPersonActionButtonsHtml(u.upn);
        const assignedDetailsStr = isExec ? u.assigned.map(ad => `${getDocType(ad)} (${formatStatusDuration(ad.updatedAt || ad.createdAt, st.fetchedAt)})`).join(', ') : '';

        const uExp = {
          ...exportTimes, [st.dateColName]: dateRu, 'Группа': g.groupName,
          [st.roleTitle]: u.person, 'Логин_UPN': u.upn || '', 'Текущий_Статус': statusRender.text, 'Тип_Документа': '[ВСЕ ТИПЫ СОТРУДНИКА]',
          ...(isExec ? { 'В_Работе_ASSIGNED': userAssignedAll.length, 'На_Удержании_ON_HOLD': userOnHoldAll.length, 'Внутренние_Запросы_Закрыто': u.internalRequests.length, 'Детали_В_Работе': assignedDetailsStr } : {}),
          'Всего': u.all.length, 'Без_Метки': u.noMark.length, 'С_Меткой_Всего': u.withMarks.length
        };
        sortedMarks.forEach(m => { uExp[`Метка: ${m}`] = (u.byMark[m] || []).length; });
        expRows.push(uExp);

        const personDisplayHtml = u.person === 'Не назначен'
          ? `<span style="color:var(--o3-red); font-weight:700;">Не назначен</span>`
          : escapeHtml(u.person);

        html += `<tr class="operator-row">
          <td class="sticky-col" data-usr="${escapeHtml(userKey)}" title="Развернуть детализацию сотрудника">
            <span class="operator-line"><button type="button" class="obi-row-disclosure" aria-expanded="${isUserExp || isUserRequestsExpanded}" aria-label="${isUserExp || isUserRequestsExpanded ? 'Свернуть' : 'Развернуть'} ${escapeHtml(u.person)}"></button><span class="operator-name" title="${escapeHtml(u.person)}">${personDisplayHtml}</span>${statusRender.html}${actionsHtml}</span>
          </td>
      ${isExec ? makePairedStatusCell('ASSIGNED', u.assigned, u.internalRequestsInWork, u.person, `Группа: ${g.groupName}`, 'в работе (снимок очередей)') : ''}
      ${isExec ? makePairedStatusCell('ON_HOLD', u.onHold, u.internalRequestsOnHold, u.person, `Группа: ${g.groupName}`, 'на удержании (снимок очередей)') : ''}
      ${isExec ? makePairedClosedCell(u.all, u.internalRequests, closedRequestsLoading, u.person, `Группа: ${g.groupName}`, dateRu) : ''}
          ${makeDrillCell(u.all, u.person, `Группа: ${g.groupName} · Статус: ${statusRender.text || '—'} · Все документы за ${dateRu}`, mode)}
          ${renderBreakdownCells(u.noMark, u.withMarks, u.byMark, u.person, `Группа: ${g.groupName} · `)}
        </tr>`;

        if (isUserExp) {
          html += detailHeading('Документы', DOC_ICON_SVG, sortedDocTypes.length ? '' : 'Нет документов', 2);
          sortedDocTypes.forEach(dt => {
            const dtExp = {
              ...exportTimes, [st.dateColName]: dateRu, 'Группа': g.groupName,
              [st.roleTitle]: u.person, 'Логин_UPN': u.upn || '', 'Текущий_Статус': statusRender.text, 'Тип_Документа': dt.docType,
              ...(isExec ? { 'В_Работе_ASSIGNED': dt.assigned.length, 'На_Удержании_ON_HOLD': dt.onHold.length, 'Внутренние_Запросы_Закрыто': 0, 'Детали_В_Работе': '' } : {}),
              'Всего': dt.all.length, 'Без_Метки': dt.noMark.length, 'С_Меткой_Всего': dt.withMarks.length
            };
            sortedMarks.forEach(m => { dtExp[`Метка: ${m}`] = (dt.byMark[m] || []).length; });
            expRows.push(dtExp);

            html += `<tr class="doctype-row tree-depth-3">
              <td class="sticky-col" title="${escapeHtml(dt.docType)}">${escapeHtml(dt.docType)}</td>
              ${detailStatusCells(dt.assigned, dt.onHold, dt.all, `${u.person} · ${dt.docType}`, 'Документы этого типа', 'док.')}
              ${makeDrillCell(dt.all, `${u.person} · ${dt.docType}`, `Все документы типа «${dt.docType}» за ${dateRu}`, mode)}
              ${renderBreakdownCells(dt.noMark, dt.withMarks, dt.byMark, `${u.person} · ${dt.docType}`, `Группа: ${g.groupName} · `)}
            </tr>`;
          });
        }
        if (isUserRequestsExpanded) html += renderRequestBreakdown(userRequests, `${g.groupName} · ${u.person}`, 2);
      });
    }
  });

  if (sortedGroups.length > 0) {
    const totalAssignedAll = [...grandAssigned, ...filteredInternalRequestsInWork];
    const totalOnHoldAll = [...filteredOnHold, ...filteredInternalRequestsOnHold];
    const totExp = {
      ...exportTimes, [st.dateColName]: dateRu, 'Группа': 'ВСЕ ГРУППЫ',
      [st.roleTitle]: 'ОБЩИЙ ИТОГ', 'Логин_UPN': '', 'Текущий_Статус': '', 'Тип_Документа': 'ВСЕ ТИПЫ',
      ...(isExec ? { 'В_Работе_ASSIGNED': totalAssignedAll.length, 'На_Удержании_ON_HOLD': totalOnHoldAll.length, 'Внутренние_Запросы_Закрыто': filteredInternalRequests.length, 'Детали_В_Работе': '' } : {}),
      'Всего': filtered.length, 'Без_Метки': grandNoMark.length, 'С_Меткой_Всего': grandWithMarks.length
    };
    sortedMarks.forEach(m => { totExp[`Метка: ${m}`] = (grandByMark[m] || []).length; });
    expRows.push(totExp);

    html += `<tr class="total-row">
      <td class="sticky-col"><span class="group-line"><span class="summary-total-label">ИТОГО ЗА ${dateRu}</span>${detailControls('data-total-types', '', st.totalDocTypesExpanded, 'total', st.totalRequestThemesExpanded)}</span></td>
      ${isExec ? makePairedStatusCell('ASSIGNED', grandAssigned, filteredInternalRequestsInWork, 'Все подразделения', 'Общий итог', 'в работе (снимок очередей)') : ''}
      ${isExec ? makePairedStatusCell('ON_HOLD', filteredOnHold, filteredInternalRequestsOnHold, 'Все подразделения', 'Общий итог', 'на удержании (снимок очередей)') : ''}
      ${isExec ? makePairedClosedCell(filtered, filteredInternalRequests, closedRequestsLoading, 'Все подразделения', 'Общий итог', dateRu) : ''}
      ${makeDrillCell(filtered, `Все подразделения за ${dateRu}`, 'Общий итог за день', mode)}
      ${renderBreakdownCells(grandNoMark, grandWithMarks, grandByMark, `Общий итог за ${dateRu}`, '')}
    </tr>`;

    if (st.totalDocTypesExpanded) {
      html += detailHeading('Документы', DOC_ICON_SVG, grandDocTypes.length ? '' : 'Нет документов');
      grandDocTypes.forEach(dt => {
        const row = {
          ...exportTimes, [st.dateColName]: dateRu, 'Группа': 'ВСЕ ГРУППЫ',
          [st.roleTitle]: 'ОБЩИЙ ИТОГ', 'Логин_UPN': '', 'Текущий_Статус': '', 'Тип_Документа': dt.docType,
          ...(isExec ? { 'В_Работе_ASSIGNED': dt.assigned.length, 'На_Удержании_ON_HOLD': dt.onHold.length, 'Внутренние_Запросы_Закрыто': 0 } : {}),
          'Всего': dt.all.length, 'Без_Метки': dt.noMark.length, 'С_Меткой_Всего': dt.withMarks.length
        };
        sortedMarks.forEach(m => { row[`Метка: ${m}`] = (dt.byMark[m] || []).length; });
        expRows.push(row);
        html += `<tr class="doctype-row tree-depth-2"><td class="sticky-col" title="${escapeHtml(dt.docType)}">${escapeHtml(dt.docType)}</td>${detailStatusCells(dt.assigned, dt.onHold, dt.all, `Все подразделения · ${dt.docType}`, 'Документы этого типа', 'док.')}${makeDrillCell(dt.all, `Общий итог · ${dt.docType}`, `Все документы типа «${dt.docType}» за ${dateRu}`, mode)}${renderBreakdownCells(dt.noMark, dt.withMarks, dt.byMark, `Общий итог · ${dt.docType}`, '')}</tr>`;
      });
    }
    if (st.totalRequestThemesExpanded) html += renderRequestBreakdown(allInternalRequests, 'Общий итог');
  } else {
    html = `<tr><td colspan="${tableColumns}" style="padding:28px; color:var(--o3-text-sec);">За ${dateRu} документов по выбранным фильтрам не найдено.</td></tr>`;
  }

  tbody.innerHTML = html;
  st.lastExportRows = expRows;
  if (isExec) document.getElementById('exBtnCsv').disabled = !expRows.length || !executorQueues.fetchedAt || closedRequestsLoading;
  showSkeleton(p, false);
  finishExecutorTable(columns,filtered,dateRu,[filteredAssigned,filteredOnHold,filteredInternalRequests,filteredInternalRequestsInWork,filteredInternalRequestsOnHold]);
}

function renderActivityAnalytics(docs, mode, prefix = '', slot = selectedSlotIdx) {
  const isReg = (mode === 'registrars');
  document.getElementById(prefix + 'actFirstLbl').innerText = isReg ? 'Первый созданный' : 'Первый документ';
  document.getElementById(prefix + 'actLastLbl').innerText = isReg ? 'Последний созданный' : 'Последний документ';
  document.getElementById(prefix + 'actChartTitle').innerText = isReg
    ? 'График регистрации по 15-минутным интервалам (клик по столбику фильтрует список)'
    : 'График активности по 15-минутным интервалам (клик по столбику фильтрует список)';

  const slots = new Array(96).fill(0);
  let minDate = null, maxDate = null;

  docs.forEach(d => {
    const dt = getDocActivityDate(d, mode);
    if (!dt) return;
    if (!minDate || dt < minDate) minDate = dt;
    if (!maxDate || dt > maxDate) maxDate = dt;
    const slotIdx = dt.getHours() * 4 + Math.floor(dt.getMinutes() / 15);
    if (slotIdx >= 0 && slotIdx < 96) slots[slotIdx]++;
  });

  document.getElementById(prefix + 'actFirstVal').innerText = minDate ? formatTimeHMS(minDate) : '—';
  document.getElementById(prefix + 'actLastVal').innerText = maxDate ? formatTimeHMS(maxDate) : '—';

  if (minDate && maxDate) {
    const totalMins = Math.floor((maxDate - minDate) / 60000);
    const hrs = Math.floor(totalMins / 60), mins = totalMins % 60;
    document.getElementById(prefix + 'actSpanVal').innerText = hrs > 0 ? `${hrs} ч ${mins} мин` : `${mins} мин`;
  } else document.getElementById(prefix + 'actSpanVal').innerText = '—';

  let maxSlotCount = 0, peakSlotIdx = -1;
  slots.forEach((cnt, idx) => {
    if (cnt > maxSlotCount) { maxSlotCount = cnt; peakSlotIdx = idx; }
  });

  document.getElementById(prefix + 'actPeakVal').innerText = (maxSlotCount > 0 && peakSlotIdx >= 0)
    ? `${formatSlotRange(peakSlotIdx)} (${maxSlotCount} шт.)`
    : '—';

  const barsContainer = document.getElementById(prefix + 'actChartBars');
  barsContainer.innerHTML = slots.map((cnt, idx) => {
    const heightPct = maxSlotCount > 0 ? Math.max(4, Math.round((cnt / maxSlotCount) * 100)) : 2;
    const rangeStr = formatSlotRange(idx);
    const isZero = cnt === 0 ? 'zero' : '';
    const isPeak = (cnt === maxSlotCount && cnt > 0) ? 'peak' : '';
    const isSel = (slot === idx) ? 'selected' : '';

    return `<div class="bar-col ${isZero} ${isPeak} ${isSel}" data-slot="${idx}" title="${rangeStr} — Документов: ${cnt} шт.">
      ${cnt > 0 ? `<span class="bar-val">${cnt}</span>` : ''}
      <div class="bar-fill" style="height:${cnt > 0 ? heightPct : 2}%;"></div>
    </div>`;
  }).join('');

  document.getElementById(prefix + 'btnClearSlotFilter').style.display = (slot !== null) ? 'inline' : 'none';
}

function openDrawer(key) {
  const item = drillStore.get(key);
  if (!item) return;
  activeDrawerDocs = item.docs;
  activeDrawerMode = item.mode || 'executors';
  selectedSlotIdx = null;

  document.getElementById('drTitle').innerText = `${item.title} (${activeDrawerDocs.length} док.)`;
  document.getElementById('drSub').innerText = item.sub;
  document.getElementById('drSearch').value = '';

  renderActivityAnalytics(activeDrawerDocs, activeDrawerMode);
  renderDrawerList('');
  document.getElementById('drillDrawer').classList.add('open');
  document.body.classList.add('drawer-open');
}

function renderDrawerList(q) {
  const query = (q ?? document.getElementById('drSearch').value).trim().toLowerCase();
  const listEl = document.getElementById('drList');

  const matched = activeDrawerDocs.filter(d => {
    if (selectedSlotIdx !== null && getDocSlotIndex(d, activeDrawerMode) !== selectedSlotIdx) return false;
    if (!query) return true;
    const t = d.ticket || {};
    const corr = d.correspondent || {};
    const hay = [
      d.documentName, getDocumentId(d), d.documentTypeName, t.id, t.status, formatTicketStatusRu(t.status),
      getOperatorLabel(d), getCreatorLabel(d), corr.fullName, ...getMarksArray(d)
    ].join(' ').toLowerCase();
    return hay.includes(query);
  });

  const sortedMatched = [...matched].sort((a, b) => {
    const da = getDocActivityDate(a, activeDrawerMode);
    const db = getDocActivityDate(b, activeDrawerMode);
    return (da ? da.getTime() : 0) - (db ? db.getTime() : 0);
  });

  const refNow = STATE.executors.fetchedAt || new Date().toISOString();

  listEl.innerHTML = sortedMatched.map(d => {
    const t = d.ticket || {};
    const corr = d.correspondent || {};
    const docTitle = d.isInternalRequest ? `Запрос №${getInternalRequestId(d) || 'Без номера'}` : d.documentName || getDocumentId(d) || 'Без номера';
    const linkTitle = d.isInternalRequest ? 'Открыть внутренний запрос в CRM' : 'Открыть карточку документа в СЭД';
    const docUrl = getCrmRecordUrl(d);
    const marksHtml = getMarksArray(d).map(m => `<span class="mark-pill">${m}</span>`).join('');

    const creatorActions = buildPersonActionButtonsHtml(getCreatorUpn(d));
    const operatorActions = buildPersonActionButtonsHtml(getOperatorUpn(d));
    const sinceUpdateDur = formatStatusDuration(d.updatedAt || d.createdAt, refNow);

    return `<div class="doc-card">
      <div class="doc-top">
        ${docUrl ? `<a href="${escapeHtml(docUrl)}" target="_blank" rel="noopener" title="${linkTitle}">${d.isInternalRequest ? CHATZONE_ICON_SVG : DOC_ICON_SVG}<span>${escapeHtml(docTitle)} (Открыть ↗)</span></a>` : `<span title="Ссылка недоступна: нет ID">${escapeHtml(docTitle)}</span>`}
        <div class="doc-badges-row">
          ${getHeadingBadgeHtml(d.heading)}
          <span class="dir-badge badge-entity">ЮЛ: ${getLegalEntity(d)}</span>
          <span class="dir-badge badge-status">${formatTicketStatusRu(t.status)}</span>
        </div>
      </div>
      <div class="doc-meta">
        <div>${d.isInternalRequest
          ? `<strong>Категория:</strong> ${escapeHtml(d.categoryName || 'Без категории')} · <strong>Тема:</strong> ${escapeHtml(getInternalRequestTheme(d))}`
          : `<strong>Тип документа:</strong> ${escapeHtml(getDocType(d))}`} · <strong>Очередь:</strong> ${getQueueName(d)} · <strong>Ticket ID:</strong> ${t.id || '—'}</div>
        ${activeDrawerMode === 'registrars' ? `<div><strong>Результат:</strong> ${escapeHtml(getDocumentResult(d))}</div>` : ''}
        <div><strong>Регистратор:</strong> ${getCreatorLabel(d)} (${getCreatorGroup(d)})${creatorActions}</div>
        <div><strong>Исполнитель:</strong> ${formatOperatorHtml(d)}${operatorActions}</div>
        <div><strong>Создан:</strong> ${formatDateTimeRu(d.createdAt)} · <strong>Посл. апдейт:</strong> ${formatDateTimeRu(d.updatedAt)} (${sinceUpdateDur || 'только что'}) · <strong>Дедлайн:</strong> ${escapeHtml(formatDeadlineDateTime(d.deadline))}</div>
        ${corr.fullName ? `<div><strong>Корреспондент:</strong> ${corr.fullName}</div>` : ''}
        ${marksHtml ? `<div>${marksHtml}</div>` : ''}
      </div>
    </div>`;
  }).join('');
}

document.getElementById('actChartBars').addEventListener('click', (e) => {
  const col = e.target.closest('[data-slot]');
  if (!col) return;
  const idx = parseInt(col.getAttribute('data-slot'), 10);
  selectedSlotIdx = (selectedSlotIdx === idx) ? null : idx;
  renderActivityAnalytics(activeDrawerDocs, activeDrawerMode);
  renderDrawerList();
});

document.getElementById('btnClearSlotFilter').onclick = () => {
  selectedSlotIdx = null;
  renderActivityAnalytics(activeDrawerDocs, activeDrawerMode);
  renderDrawerList();
};

function bindWidgetEvents(mode) {
  const st = STATE[mode];
  const p = st.prefix;

  const rerender = () => renderWidgetTable(mode);
  if (mode === 'registrars') initMultiSelect('rgWrapResult', 'Результат', 'Все результаты', rerender);
  initMultiSelect(`${p}WrapEntity`, 'Юрлицо Финтеха', 'Все юрлица', rerender);
  initMultiSelect(`${p}WrapHeading`, 'Направление', 'Все направления', mode === 'executors' ? () => syncExecutorSharedFilter(`${p}WrapHeading`, 'Heading') : rerender);
  initMultiSelect(`${p}WrapDocType`, 'Тип документа', 'Все типы документов', mode === 'executors' ? () => syncExecutorSharedFilter(`${p}WrapDocType`, 'DocType') : rerender);
  initMultiSelect(`${p}WrapGroup`, mode === 'registrars' ? 'Группа регистраторов' : 'Группа исполнителей', 'Все группы', rerender);
  initMultiSelect(`${p}WrapPerson`, mode === 'registrars' ? 'Регистратор' : 'Исполнитель', mode === 'registrars' ? 'Все регистраторы' : 'Все исполнители', rerender);
  initMultiSelect(`${p}WrapQueue`, 'Очередь', 'Все очереди', mode === 'executors' ? () => syncExecutorSharedFilter(`${p}WrapQueue`, 'Queue') : rerender);
  initMultiSelect(`${p}WrapOrigin`, 'Происхождение', 'Все происхождения', mode === 'executors' ? () => syncExecutorSharedFilter(`${p}WrapOrigin`, 'Origin') : rerender);
  initMultiSelect(`${p}WrapMark`, 'Метка тикета', 'Все метки', rerender);

  if(mode==='executors')document.getElementById('widgetExecutors').addEventListener('click',e=>{
    if(!e.target.closest('#exTable,#exDepth')||e.target.closest('.document-separator'))return;
    const sort=e.target.closest('[data-ex-sort]');
    if(sort){
      const key=sort.dataset.exSort;
      exDesc=exSort===key?!exDesc:key!=='name';
      exSort=key;saveExecutorView();renderWidgetTable(mode);
      Array.from(exEl('Table').querySelectorAll('[data-ex-sort]')).find(b=>b.dataset.exSort===key)?.focus({preventScroll:true});
      return;
    }
    const metric=e.target.closest('[data-drill]');
    if(metric){
      executorDetails.select(drillStore.get(metric.dataset.drill));
      exEl('Docs').scrollIntoView({block:'start'});return;
    }
    if (e.target.closest('.col-resizer') || e.target.closest('[data-copy-upn]') || e.target.closest('[data-chatzone-link]')) return;
    const depthButton = e.target.closest('[data-widget-depth]');
    if (depthButton) {
      const depth = depthButton.dataset.widgetDepth;
      setAllGroupsExpanded(st, depth !== 'group');
      st.expandedUsers.clear();
      st.expandedGroupDocTypes.clear();
      st.expandedGroupRequestThemes.clear();
      st.expandedUserRequestThemes.clear();
      if (depth === 'documents') {
        const source = mode === 'executors' ? [...st.docs, ...rawAssignedDocs, ...rawHoldDocs, ...rawClosedInternalRequestDocs, ...rawInternalRequestsInWork, ...rawInternalRequestsOnHold] : st.docs;
        source.forEach(doc => {
          const user = `${getGroupByMode(doc, mode)}__${getPersonByMode(doc, mode)}`;
          st.expandedUsers.add(user);
          if (mode === 'executors') st.expandedUserRequestThemes.add('user:' + encodeURIComponent(user));
        });
      }
      st.totalDocTypesExpanded = false;
      st.totalRequestThemesExpanded = false;
      st.allUsersExpanded = false;
      animateTreeChange(document.getElementById(`${p}Table`), () => renderWidgetTable(mode));
      depthButton.focus({preventScroll:true});
      return;
    }
    const requestThemes = e.target.closest('[data-request-themes]');
    if (requestThemes) {
      e.stopPropagation();
      const key = requestThemes.getAttribute('data-request-themes');
      if (key === 'total') st.totalRequestThemesExpanded = !st.totalRequestThemesExpanded;
      else if (key.startsWith('group:')) {
        const group = decodeURIComponent(key.slice(6));
        if (isGroupExpanded(st, group) && st.expandedGroupRequestThemes.has(key)) st.expandedGroupRequestThemes.delete(key);
        else st.expandedGroupRequestThemes.add(key);
        st.groupExpansion.set(group, true);
      } else if (key.startsWith('user:')) {
        if (st.expandedUserRequestThemes.has(key)) st.expandedUserRequestThemes.delete(key);
        else st.expandedUserRequestThemes.add(key);
      }
      animateTreeChange(document.getElementById(`${p}Table`), () => renderWidgetTable(mode));
      return;
    }
    if (e.target.closest('[data-toggle-breakdown]')) {
      const restoreFocus = e.target.closest('.report-header-control') === document.activeElement;
      st.isTotalsBreakdownExpanded = !st.isTotalsBreakdownExpanded;
      if(!st.isTotalsBreakdownExpanded)st.isMarksExpanded=false;
      saveExecutorView();
      renderWidgetTable(mode);
      if (restoreFocus) document.querySelector(`#${p}Table [data-toggle-breakdown] .report-header-control`)?.focus();
      return;
    }
    if (e.target.closest(`[data-toggle-marks="${mode}"]`)) {
      const restoreFocus = e.target.closest('.report-header-control') === document.activeElement;
      st.isMarksExpanded = !st.isMarksExpanded;
      saveExecutorView();
      renderWidgetTable(mode);
      if (restoreFocus) document.querySelector(`#${p}Table [data-toggle-marks] .report-header-control`)?.focus();
      return;
    }
    const grpTypes = e.target.closest('[data-grp-types]');
    if (grpTypes) {
      e.stopPropagation();
      const gName = grpTypes.getAttribute('data-grp-types');
      const wasVisible = isGroupExpanded(st, gName) && st.expandedGroupDocTypes.has(gName);
      st.groupExpansion.set(gName, true);
      if (wasVisible) st.expandedGroupDocTypes.delete(gName);
      else st.expandedGroupDocTypes.add(gName);
      animateTreeChange(document.getElementById(`${p}Table`), () => renderWidgetTable(mode));
      return;
    }
    const totalTypes = e.target.closest('[data-total-types]');
    if (totalTypes) {
      st.totalDocTypesExpanded = !st.totalDocTypesExpanded;
      animateTreeChange(document.getElementById(`${p}Table`), () => renderWidgetTable(mode));
      return;
    }
    const grp = e.target.closest('tr.group-row')?.querySelector('[data-grp]');
    if (grp) {
      const gName = grp.getAttribute('data-grp');
      const restoreDisclosureFocus = e.target.closest('.obi-row-disclosure') === document.activeElement;
      if(isGroupExpanded(st,gName)){
        st.expandedGroupDocTypes.delete(gName);
        st.expandedGroupRequestThemes.delete('group:'+encodeURIComponent(gName));
        for(const user of st.expandedUsers)if(user.startsWith(gName+'__'))st.expandedUsers.delete(user);
        for(const user of st.expandedUserRequestThemes)if(user.startsWith('user:'+encodeURIComponent(gName+'__')))st.expandedUserRequestThemes.delete(user);
      }
      st.groupExpansion.set(gName, !isGroupExpanded(st, gName));
      animateTreeChange(document.getElementById(`${p}Table`), () => renderWidgetTable(mode));
      if (restoreDisclosureFocus) {
        const row = Array.from(document.querySelectorAll(`#${p}Table [data-grp]`)).find(node => node.getAttribute('data-grp') === gName);
        if (row) row.querySelector('.obi-row-disclosure')?.focus();
      }
      return;
    }
    const usr = e.target.closest('tr.operator-row')?.querySelector('[data-usr]');
    if (usr) {
      const userKey = usr.getAttribute('data-usr');
      const restoreDisclosureFocus = e.target.closest('.obi-row-disclosure') === document.activeElement;
      const requestKey = 'user:' + encodeURIComponent(userKey);
      const both = mode === 'executors';
      const open = st.expandedUsers.has(userKey) || (both && st.expandedUserRequestThemes.has(requestKey));
      if (open) st.expandedUsers.delete(userKey);
      else st.expandedUsers.add(userKey);
      if (both) {
        if (open) st.expandedUserRequestThemes.delete(requestKey);
        else st.expandedUserRequestThemes.add(requestKey);
      }
      animateTreeChange(document.getElementById(`${p}Table`), () => renderWidgetTable(mode));
      if (restoreDisclosureFocus) {
        const row = Array.from(document.querySelectorAll(`#${p}Table [data-usr]`)).find(node => node.getAttribute('data-usr') === userKey);
        if (row) row.querySelector('.obi-row-disclosure')?.focus();
      }
      return;
    }

  });

  document.getElementById(`${p}Date`).addEventListener('change', () => fetchWidgetData(mode, false));
  document.getElementById(`${p}BtnReload`).onclick = () => fetchWidgetData(mode);

  document.getElementById(`${p}BtnStop`).onclick = () => {
    if (mode === 'executors' && executorQueues.requestId) {
      stopDispatchedLoad('queues', 'STOP_FETCH');
      executorQueues.requestId = null;
      showQueueStatus('обновление остановлено');
    }
    stopDispatchedLoad(mode, 'STOP_FETCH');
    st.requestId = null;
    st.loading = false;
    if (mode === 'executors') {
      closedRequestsLoading = false;
      queueSteps = [];
    }
    setProgress(p, false);
    showSkeleton(p, false);
    if (mode === 'executors') renderWidgetTable(mode);
  };

  document.getElementById(`${p}BtnReset`).onclick = () => {
    if (mode === 'registrars') resetMultiSelect('rgWrapResult');
    ['Entity', 'Heading', 'DocType', 'Group', 'Person', 'Queue', 'Origin', 'Mark'].forEach(field => resetMultiSelect(`${p}Wrap${field}`));
    if (mode === 'executors') {
      syncExecutorSharedFilter(`${p}WrapHeading`, 'Heading', false);
      syncExecutorSharedFilter(`${p}WrapDocType`, 'DocType', false);
      syncExecutorSharedFilter(`${p}WrapQueue`, 'Queue', false);
      syncExecutorSharedFilter(`${p}WrapOrigin`, 'Origin', false);
    }
    renderWidgetTable(mode);
  };

  document.getElementById(`${p}BtnCsv`).onclick = () => {
    const dt = document.getElementById(`${p}Date`).value || 'date';
    downloadCsv(`sed_${mode}_${dt}.csv`, st.lastExportRows);
  };

  document.getElementById(`${p}BtnExpandTab`).onclick = () => {
    chrome.tabs.create({ url: chrome.runtime.getURL(`sidepanel.html?widget=${mode}`) });
  };
}

let showLoadPlan;
const widgetTabs = {
  executors: ['tabExecutors', 'widgetExecutors', 'exHeaderActions'],
  registrars: ['tabRegistrars', 'widgetRegistrars', 'rgHeaderActions'],
  deadlines: ['tabDeadlines', 'widgetDeadlines', 'dlHeaderActions']
};

const startedWidgets = new Set();
let activeWidgetMode;
function activateWidgetTab(mode) {
  if (panelAccess !== 'ready') return;
  activeWidgetMode = mode;
  const started = startedWidgets.has(mode);
  document.getElementById('widgetStart').hidden = started;
  document.getElementById('widgetStartTitle').textContent = document.getElementById(widgetTabs[mode][0]).textContent;
  for (const [name, [tabId, panelId, actionsId]] of Object.entries(widgetTabs)) {
    const selected = name === mode;
    const tab = document.getElementById(tabId);
    tab.setAttribute('aria-pressed', String(selected));
    tab.classList.toggle('active', selected);
    document.getElementById(panelId).hidden = !selected || !started;
    document.getElementById(actionsId).classList.toggle('awaiting-load', !startedWidgets.has(name));
    document.getElementById(actionsId).hidden = !selected;
  }
  if(typeof showLoadPlan==="function") showLoadPlan(mode);
}

document.getElementById('widgetStartLoad').onclick = () => {
  const mode = activeWidgetMode;
  if (panelAccess !== 'ready' || !mode || startedWidgets.has(mode)) return;
  startedWidgets.add(mode);
  activateWidgetTab(mode);
  document.getElementById(widgetTabs[mode][0]).focus({preventScroll:true});
  if (mode === 'deadlines') changeDeadlinePeriod(deadlinePeriod, true);
  else fetchWidgetData(mode);
};

for (const [mode, [tabId]] of Object.entries(widgetTabs)) {
  document.getElementById(tabId).onclick = () => activateWidgetTab(mode);
}
document.getElementById('dlBtnReload').onclick = () => changeDeadlinePeriod(deadlinePeriod, true);
document.getElementById('dlBtnExpandTab').onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html?widget=deadlines') });
};

document.getElementById('btnDrClose').onclick = () => {
  document.getElementById('drillDrawer').classList.remove('open');
  document.body.classList.remove('drawer-open');
};
document.getElementById('drSearch').addEventListener('input', (e) => renderDrawerList(e.target.value));

function downloadCsv(filename, rows) {
  if (!rows || !rows.length) return alert('Нет данных для выгрузки!');
  const headers = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
  const csvContent = [
    headers.join(';'),
    ...rows.map(row => headers.map(h => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(';'))
  ].join('\r\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

function exportAlertDocsCsv(docs, filename, incomplete = false) {
  const rows = (docs || []).map(d => {
    const t = d.ticket || {};
    const corr = d.correspondent || {};
    return {
      'Номер_Документа': d.documentName || '',
      'Юрлицо_Финтеха': getLegalEntity(d),
      'Ссылка_На_Документ': getCrmRecordUrl(d),
      'Дедлайн': formatDeadlineDateTime(d.deadline),
      'Дата_Создания': formatDateTimeRu(d.createdAt),
      'Посл_Апдейт': formatDateTimeRu(d.updatedAt),
      'Статус': formatTicketStatusRu(t.status),
      'Направление': formatHeadingRu(d.heading),
      'Тип_Документа': getDocType(d),
      'Очередь': getQueueName(d),
      'Ticket_ID': t.id || '',
      'Метки': getMarksArray(d).join(' | '),
      'Исполнитель': getOperatorLabel(d),
      'Логин_Исполнителя': getOperatorUpn(d),
      'Группа_Исполнителя': getOperatorGroup(d),
      'Регистратор': getCreatorLabel(d),
      'Логин_Регистратора': getCreatorUpn(d),
      'Корреспондент': corr.fullName || '',
      ...(incomplete ? { 'Выборка': 'Неполная' } : {})
    };
  });
  downloadCsv(filename, rows);
}

document.getElementById('btnCsvDeadline').onclick = () => {
  const scope = deadlinePeriod === 'overdue' ? 'overdue' : 'due_' + targetDueYMD;
  const incomplete = deadlinePeriod === 'overdue' ? loadedOverdueIncomplete : loadedDueIncomplete;
  exportAlertDocsCsv(filteredDeadlineDocs, `sed_${scope}_documents.csv`, incomplete);
};

function exportReportList(docs,mode) {
  const rows = docs.map(d => {
    const t = d.ticket || {};
    const corr = d.correspondent || {};
    return {
      'Номер_Документа': d.documentName || '',
      ...(d.isInternalRequest ? {'Номер_Запроса':getInternalRequestId(d),'Категория':d.categoryName||'Без категории','Тема':getInternalRequestTheme(d)} : {}),
      'Юрлицо_Финтеха': getLegalEntity(d),
      'Ссылка_На_Документ': getCrmRecordUrl(d),
      'ID_Документа': getDocumentId(d),
      ...(mode === 'registrars' ? { 'Результат': getDocumentResult(d) } : {}),
      'Направление': formatHeadingRu(d.heading),
      'Тип_Документа': getDocType(d),
      'Очередь': getQueueName(d),
      'Ticket_ID': t.id || '',
      'Статус': formatTicketStatusRu(t.status),
      'Метки': getMarksArray(d).join(' | '),
      'Регистратор': getCreatorLabel(d),
      'Логин_Регистратора': getCreatorUpn(d),
      'Группа_Регистратора': getCreatorGroup(d),
      'Исполнитель': getOperatorLabel(d),
      'Логин_Исполнителя': getOperatorUpn(d),
      'Группа_Исполнителя': getOperatorGroup(d),
      'Дата_Создания': formatDateTimeRu(d.createdAt),
      'Дата_Изменения': formatDateTimeRu(d.updatedAt),
      'Дата_Закрытия': formatDateTimeRu(d.internalRequestClosedAt || t.closedAt),
      'Корреспондент': corr.fullName || ''
    };
  });
  downloadCsv(`sed_${mode}_${docs[0]?.isInternalRequest?"requests":"documents"}.csv`, rows);
};

document.getElementById('btnDrCsv').onclick = () => exportReportList(activeDrawerDocs,activeDrawerMode);
// === АВТОПРОВЕРКА ОБНОВЛЕНИЙ С GITHUB (логин V-M221) ===
const GITHUB_MANIFEST_URL = "https://raw.githubusercontent.com/V-M221/ozon-sed-dashboard/main/manifest.json";

const REQUIRED_VERSION_KEY = 'o3_sed_required_version';
const VERSION_CHECK_INTERVAL = 60000;
let requiredVersion = null;
let versionCheck = null;
let lastVersionCheck = -Infinity;

function validChromeVersion(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('.');
  return parts.length <= 4 && parts.every(part =>
    /^(0|[1-9][0-9]{0,4})$/.test(part) && Number(part) <= 65535
  ) && parts.some(part => Number(part) > 0);
}

function compareVersionNumbers(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return Math.sign(diff);
  }
  return 0;
}

async function notifyCrmTabsOfUpdate(blockedVersion) {
  try {
    const tabs = await chrome.tabs.query({ url: CRM_BASE_URL + '/*' });
    await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, {
      target: 'INJECTOR', type: 'WIDGET_UPDATE_REQUIRED', payload: { blockedVersion }
    })));
  } catch {}
}

function rememberRequiredVersion(candidate) {
  let stored = null;
  try { stored = localStorage.getItem(REQUIRED_VERSION_KEY); } catch {}
  for (const version of [stored, candidate]) {
    if (validChromeVersion(version) && (!requiredVersion || compareVersionNumbers(version, requiredVersion) > 0)) {
      requiredVersion = version;
    }
  }
  if (requiredVersion && (!validChromeVersion(stored) || compareVersionNumbers(requiredVersion, stored) > 0)) {
    try { localStorage.setItem(REQUIRED_VERSION_KEY, requiredVersion); } catch {}
  }

  const buildOrder = compareVersionNumbers(PANEL_BUILD_VERSION, localVersion);
  const needsUpdate = requiredVersion && compareVersionNumbers(requiredVersion, localVersion) > 0;
  if (!buildOrder && !needsUpdate) return;

  let message = `Установлена версия v${localVersion}.`;
  if (buildOrder) {
    document.getElementById('updateTitle').textContent = 'Повторите обновление';
    message = `Обновление установлено не полностью. Версия манифеста v${localVersion}, версия панели v${PANEL_BUILD_VERSION}.`;
  }
  if (needsUpdate) message += ` Для работы нужна v${requiredVersion} или новее.`;
  document.getElementById('updateBannerText').textContent = message;
  if (panelAccess === 'blocked') return;
  panelAccess = 'blocked';
  document.getElementById('sedUnavailable').hidden = true;
  document.body.classList.remove('drawer-open');
  const dashboard = document.getElementById('dashboardContent');
  dashboard.inert = true;
  dashboard.hidden = true;
  document.getElementById('versionCheckStatus').hidden = true;
  document.getElementById('updateBanner').hidden = false;
  document.getElementById('btnApplyUpdate').focus();
  // A repaired installation must be able to use the same open CRM tabs.
  void notifyCrmTabsOfUpdate(buildOrder < 0 ? PANEL_BUILD_VERSION : localVersion);
}

async function fetchMainVersion() {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => { resolve(null); controller.abort(); }, 5000);
  });
  try {
    const manifestVersion = fetch(`${GITHUB_MANIFEST_URL}?t=${Date.now()}`, {
      cache: 'no-store', signal: controller.signal
    }).then(async response => response.ok ? (await response.json())?.version : null);
    return await Promise.race([manifestVersion, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let versionRetry;
function checkForGithubUpdates() {
  rememberRequiredVersion(null);
  if (versionCheck || Date.now() - lastVersionCheck < VERSION_CHECK_INTERVAL) return versionCheck;
  lastVersionCheck = Date.now();
  versionCheck = fetchMainVersion().then(async version => {
    rememberRequiredVersion(version);
    clearTimeout(versionRetry);
    const failed = !validChromeVersion(version) && panelAccess !== 'blocked';
    document.getElementById('versionWarning').hidden = !failed;
    if (failed) {
      lastVersionCheck = -Infinity;
      versionRetry = setTimeout(() => { if (!document.hidden) checkForGithubUpdates(); }, 30000);
    }
    if (panelAccess === 'checking') {
      panelAccess = 'ready';
      const tab = await findSedTab();
      if (!tab || panelAccess !== 'ready') return;
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => true });
      } catch {
        showSedUnavailable();
        return;
      }
      if (panelAccess !== 'ready') return;
      document.getElementById('versionCheckStatus').hidden = true;
      const dashboard = document.getElementById('dashboardContent');
      dashboard.inert = false;
      dashboard.hidden = false;
      initDashboard();
    }
  }).finally(() => { versionCheck = null; });
  return versionCheck;
}

function initDashboard() {
  initCustomDimensions();
  bindPushModalEvents();

  const now = new Date();
  const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  document.getElementById('exDate').value = ymd;
  document.getElementById('rgDate').value = ymd;

  document.getElementById('dueTargetDate').value = moscowDate();

  bindWidgetEvents('executors');
  initRegistrars(); registrarDetails.init(); executorDetails.init(); initExecutorSummary();
  bindWidgetEvents('registrars');
  initDeadlineViewControls();
  bindDeadlineFilterControls();
  bindAssignSectionEvents('Deadline');

  const params = new URLSearchParams(window.location.search);
  const requestedWidget = params.get('widget');
  if(typeof initLoadPlan==="function") showLoadPlan=initLoadPlan();
  activateWidgetTab(Object.hasOwn(widgetTabs, requestedWidget) ? requestedWidget : 'executors');
}

try { applyTheme(localStorage.getItem('o3_sed_theme') || 'light'); } catch {}
document.getElementById('retrySed').onclick = () => window.location.reload();
chrome.tabs.onRemoved?.addListener(id => {
  if (id === sourceTabId) showSedUnavailable();
});
chrome.tabs.onUpdated?.addListener((id, change) => {
  if (id === sourceTabId && change.url && !change.url.startsWith(CRM_BASE_URL + '/')) showSedUnavailable();
});
const btnReloadExt = document.getElementById('btnReloadExt');
btnReloadExt.innerText = `v${localVersion}`;
btnReloadExt.onclick = () => chrome.runtime.reload();
document.getElementById('btnApplyUpdate').onclick = () => chrome.runtime.reload();
window.addEventListener('storage', event => {
  if (event.key === REQUIRED_VERSION_KEY || event.key === null) rememberRequiredVersion(event.newValue);
});
document.getElementById('retryVersion').onclick = () => {
  lastVersionCheck = -Infinity;
  checkForGithubUpdates();
};
window.addEventListener('online', checkForGithubUpdates);
window.addEventListener('focus', checkForGithubUpdates);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkForGithubUpdates();
});
setInterval(() => {
  if (!document.hidden) checkForGithubUpdates();
}, VERSION_CHECK_INTERVAL / 2);
checkForGithubUpdates();

function initLoadPlan(){
const host=document.createElement("div");document.getElementById("widgetStart").before(host);const root=host.attachShadow({mode:"open"});root.innerHTML="<style>\n:host{display:block;color:var(--o3-text);font:14px/1.45 'Preview Onest',sans-serif;--line:var(--o3-border);--paper:var(--o3-surface);--muted:var(--o3-text-sec);--blue:var(--o3-blue);--pale:var(--o3-blue-light)}\n*{box-sizing:border-box}button,input{font:inherit;color:inherit}button{background:none;border:0;cursor:pointer;min-height:32px;padding:5px 12px;border-radius:8px;white-space:nowrap}button:hover{background:var(--o3-surface-hover)}button:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--blue);outline-offset:2px}header,.row,nav,.steps,.choices,footer,.line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\nheader{font-size:13px;gap:12px;padding:2px 6px}header b{font-size:15px}nav,.choices{background:var(--o3-bg);border-radius:11px;padding:3px;gap:2px}nav{background:var(--o3-border-light)}nav button[aria-pressed=true],.choices button[aria-pressed=true]{background:var(--paper);box-shadow:0 1px 4px #07102622;font-weight:550}nav button{padding-inline:18px}\n.spacer{flex:1}.ghost,input[type=date]{background:var(--paper);border:1px solid var(--line);border-radius:9px}.note,small,.muted{color:var(--muted);font-size:13px}.note{font-size:12px}\nsection{max-width:620px;margin:clamp(22px,7vh,80px) auto 18px;background:var(--paper);border:1px solid var(--o3-border-light);border-radius:20px;box-shadow:var(--o3-shadow);padding:24px 28px 20px}\nh1,h2,p{margin:0}h1{font-size:22px;letter-spacing:-.6px;font-weight:600}h2{font-size:15px;font-weight:600}\n.steps{gap:10px;font-size:13px;margin:18px 0 22px;color:var(--muted)}.steps i{font-style:normal;display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--o3-border-light);margin-right:6px}.steps .active{color:var(--blue);font-weight:550}.active i{background:var(--o3-brand);color:white}.steps hr{flex:1;border:0;border-top:1px solid var(--line)}\n.block{margin:20px 0 0}.label{display:block;font-weight:550;margin-bottom:8px}.choices{display:flex;width:100%;font-size:13px}.choices button{flex:1;padding-inline:9px}.choices button[aria-pressed=true]{color:var(--blue)}\ninput[type=date]{padding:6px 10px;width:158px;min-height:36px}input[type=checkbox]{width:17px;height:17px;accent-color:var(--o3-brand);margin:0}label.row{cursor:pointer;min-height:34px}.link{color:var(--blue);padding:4px 8px;font-size:13px}.primary,.primary:hover{color:white;background:var(--o3-brand);font-weight:550;padding:8px 18px}.primary:hover{background:var(--o3-brand-hover)}\nfooter{border-top:1px solid var(--o3-border-light);padding-top:16px;margin-top:22px}.info{margin-top:8px;font-size:13px;color:var(--muted)}.sub{padding:10px 12px;background:var(--o3-bg);border-radius:10px;font-size:13px}.switch{appearance:none!important;width:34px!important;height:20px!important;background:var(--o3-text-muted);border-radius:20px;padding:3px;cursor:pointer}.switch:checked{background:var(--o3-brand)}.switch:before{content:'';display:block;width:14px;height:14px;border-radius:50%;background:white;transition:transform .15s}.switch:checked:before{transform:translateX(14px)}\ndetails{max-width:620px;margin:0 auto 15px;color:var(--muted);padding:0 14px;font-size:13px}summary{cursor:pointer}pre{background:var(--paper);padding:14px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}\n.report{background:var(--paper);border-radius:16px;margin:12px 0;padding:14px;overflow:auto}.report details{max-width:none;margin:12px 0 0;padding:0}.toolbar{margin-bottom:10px}.chip{padding:5px 9px;border-radius:7px;background:var(--o3-bg);font-size:13px}\ntable{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:7px 10px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap;font-weight:400}th{background:var(--o3-bg);color:var(--muted)}td:first-child,th:first-child{text-align:left}td:first-child{width:36%}td button{min-height:20px;padding:0;color:var(--blue)}.group{background:var(--o3-group-bg);color:var(--blue)}.child td:first-child{padding-left:32px}.total{font-weight:550}.error{color:var(--o3-red)}.loading{height:3px;background:var(--pale);margin:18px 0}.loading div{height:100%;background:var(--blue);animation:load .9s linear forwards}@keyframes load{from{width:0}to{width:100%}}\n@media(max-width:620px){section{padding:17px;margin-top:18px}.choices{flex-wrap:wrap}.choices button{padding:4px 6px}header{gap:6px}nav{order:3;width:100%}nav button{flex:1;padding-inline:6px}.steps{font-size:12px;gap:4px}.steps i{margin-right:3px}.steps hr{min-width:4px}.note{font-size:11px}}\n\n/* Calendar field uses the same compact styles as the dashboard. */\n/* Preview-only single-date calendar, adapted from the supplied desktop reference. */\n.pv-calendar-field {\n  display: inline-flex;\n  align-items: center;\n  min-width: 0;\n  max-width: 100%;\n  width: 100%;\n  gap: 6px;\n}\n.pv-calendar-field[hidden] { display: none !important; }\n.pv-calendar-field .o3-date-input {\n  flex: 1 1 auto;\n  min-width: 0;\n}\n.pv-calendar-field input[type=\"date\"]::-webkit-calendar-picker-indicator { display: none; }\n.pv-calendar-field:has(.inline-due-date) {\n  width: auto;\n  min-height: 44px;\n  padding: 0 10px 0 14px;\n  border: 1px solid var(--o3-border);\n  border-radius: 12px;\n  background: var(--o3-surface);\n}\n.pv-calendar-field .inline-due-date {\n  width: 135px;\n  min-width: 0;\n  height: auto;\n  min-height: 0;\n  padding: 0;\n  border: 0;\n  margin: 0;\n  background: transparent;\n  color: var(--o3-text);\n  font: inherit;\n}\n.pv-calendar-trigger {\n  display: inline-flex;\n  flex: 0 0 26px;\n  align-items: center;\n  justify-content: center;\n  width: 26px;\n  height: 24px;\n  padding: 0;\n  border: 0;\n  border-radius: 6px;\n  background: transparent;\n  color: var(--o3-text-muted);\n  cursor: pointer;\n}\n.pv-calendar-trigger:hover,\n.pv-calendar-trigger[aria-expanded=\"true\"] { color: var(--o3-blue); background: var(--o3-blue-light); }\n.pv-calendar-trigger:disabled { opacity: .45; cursor: default; }\n.pv-calendar-trigger:focus-visible,\n.pv-calendar :is(button, select):focus-visible { outline: 2px solid var(--o3-brand); outline-offset: 2px; }\n.pv-calendar {\n  position: fixed;\n  z-index: 20000;\n  max-width: calc(100vw - 16px);\n  max-height: calc(100vh - 16px);\n  overflow: auto;\n  padding: 12px;\n  border: 1px solid var(--o3-border-light);\n  border-radius: 8px;\n  background: var(--o3-surface-elevated);\n  box-shadow: var(--o3-dropdown-shadow);\n  color: var(--o3-text);\n  font-family: inherit;\n  font-size: 14px;\n  line-height: 1.25;\n}\n.pv-calendar-navigation { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }\n.pv-calendar-title { color: var(--o3-text-sec); font-size: 12px; font-weight: 500; }\n.pv-calendar .pv-calendar-nav {\n  display: inline-flex; align-items: center; justify-content: center;\n  width: 28px; height: 28px; padding: 0; border: 0; border-radius: 7px;\n  background: transparent; color: var(--o3-text); font: inherit; font-size: 22px; line-height: 1; cursor: pointer;\n}\n.pv-calendar .pv-calendar-nav:hover { background: var(--o3-surface-hover); }\n.pv-calendar .pv-calendar-nav:disabled { opacity: .35; cursor: not-allowed; }\n.pv-calendar-months { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }\n.pv-calendar[data-month-count=\"1\"] .pv-calendar-months { grid-template-columns: minmax(0, 1fr); gap: 0; }\n.pv-calendar-month { min-width: 0; }\n.pv-calendar-selects { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; }\n.pv-calendar .pv-calendar-selects select {\n  appearance: none; min-width: 0; width: 100%; height: 44px; margin: 0; padding: 0 34px 0 12px;\n  border: 1px solid var(--o3-border); border-radius: 12px;\n  background-color: var(--o3-surface); color: var(--o3-text);\n  background-image: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16' fill='none'%3E%3Cpath d='m4 6 4 4 4-4' stroke='%23758294' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  background-repeat: no-repeat; background-position: right 11px center;\n  font-family: inherit; font-size: 14px; font-weight: 400; cursor: pointer;\n}\nbody[data-theme=\"dark\"] .pv-calendar .pv-calendar-selects select { color-scheme: dark; }\n.pv-calendar .pv-calendar-selects option { background: var(--o3-surface); color: var(--o3-text); }\n.pv-calendar-row { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 0; }\n.pv-calendar-weekdays { color: var(--o3-text-sec); font-size: 12px; text-align: center; }\n.pv-calendar-weekdays span { padding: 5px 0; }\n.pv-calendar .pv-calendar-day {\n  display: grid; place-items: center; width: 100%; height: 36px;\n  padding: 0; border: 0; border-radius: 8px;\n  background: transparent; color: var(--o3-text); font: inherit;\n  font-size: 14px; font-weight: 400; cursor: pointer;\n}\n.pv-calendar .pv-calendar-day:hover:not(:disabled) { background: var(--o3-surface-hover); }\n.pv-calendar .pv-calendar-weekend:not(.pv-calendar-outside):not(.pv-calendar-selected) { color: var(--o3-pink); }\n.pv-calendar .pv-calendar-outside { color: var(--o3-text-muted); }\n.pv-calendar .pv-calendar-today { box-shadow: inset 0 0 0 1px var(--o3-blue); }\n.pv-calendar .pv-calendar-selected,\n.pv-calendar .pv-calendar-selected:hover:not(:disabled) { background: var(--o3-brand); color: var(--o3-on-brand); font-weight: 600; }\n.pv-calendar .pv-calendar-day:disabled { opacity: .35; cursor: not-allowed; }\n.pv-calendar-visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }\n@media (max-width: 719px) {\n  .pv-calendar-months { grid-template-columns: minmax(0, 1fr); gap: 0; }\n}\n.pv-calendar-field:has(.inline-due-date) { border-color: var(--preview-input-border); }\n.pv-calendar-field .inline-due-date { font-size: 14px; }\n\n.pv-calendar-field { gap: 2px; }\n.pv-calendar-field .o3-date-input, .pv-calendar-field .inline-due-date { font-size: 13px; }\n.pv-calendar-trigger { flex-basis: 22px; width: 22px; height: 24px; }\n.pv-calendar-field:has(.inline-due-date) { height: 32px; min-height: 32px; padding: 0 8px 0 10px; border-radius: 10px; }\n.pv-calendar-field .inline-due-date { width: 120px; }\n.pv-calendar .pv-calendar-selects select {\n.pv-calendar-field:has(.inline-due-date){background:var(--paper);border-color:var(--line)}\n.pv-calendar-field:focus-within{border-color:var(--blue);box-shadow:0 0 0 1px var(--blue)}\n.pv-calendar-field .inline-due-date{outline:none;cursor:pointer}\n.pv-calendar-trigger{min-height:24px}\n.block:has(.switch)+.block:has(.switch){border-top:1px solid var(--o3-border-light);padding-top:15px}.block:has(.switch) .choices{margin-top:5px}</style>\n<div id=\"screen\"></div>\n";
let mountCalendar, dismissCalendar;
/* Preview-only calendar for the dashboard's single-date fields. */
(function () {
  'use strict';

  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const IDS = ['date'];
  const DAY_MS = 86400000;
  const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
  const fullDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
  let active = null;

  function utcDate(year, month, day) {
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month, day);
    return date;
  }
  function toYmd(date) {
    const year = String(date.getUTCFullYear()).padStart(4, '0');
    return `${year}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }
  function parseYmd(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
    const [year, month, day] = value.split('-').map(Number);
    if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = utcDate(year, month - 1, day);
    return toYmd(date) === value ? date : null;
  }
  function addMonths(year, month, offset) {
    const date = utcDate(year, month + offset, 1);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
  }
  function dateEnabled(input, value) {
    return !!parseYmd(value) && (!input.min || value >= input.min) && (!input.max || value <= input.max);
  }
  function focusDateForMonth(input, year, month, day) {
    const last = utcDate(year, month + 1, 0).getUTCDate();
    let value = toYmd(utcDate(year, month, Math.min(Math.max(day || 1, 1), last)));
    const first = toYmd(utcDate(year, month, 1)), end = toYmd(utcDate(year, month, last));
    if (parseYmd(input.min) && value < input.min && input.min <= end) value = input.min;
    if (parseYmd(input.max) && value > input.max && input.max >= first) value = input.max;
    return value;
  }
  function displayDate(value) {
    const date = parseYmd(value);
    return date ? fullDate.format(date) : value;
  }
  function queryDay(value) {
    if (!active) return null;
    return active.popup.querySelector(`[data-calendar-day="${value}"]:not(.pv-calendar-outside)`) || active.popup.querySelector(`[data-calendar-day="${value}"]`);
  }
  function calendarMonthMarkup(year, month, offset) {
    const first = utcDate(year, month, 1);
    const mondayOffset = (first.getUTCDay() + 6) % 7;
    const gridStart = utcDate(year, month, 1 - mondayOffset);
    const selected = active.input.value;
    const today = moscowDate.format(new Date());
    const minYear = Math.max(1, Math.min(year - 100, Number((active.input.min || '').slice(0, 4)) || year));
    const maxYear = Math.min(9999, Math.max(year + 100, Number((active.input.max || '').slice(0, 4)) || year));
    let rows = '';
    for (let week = 0; week < 6; week++) {
      let days = '';
      for (let day = 0; day < 7; day++) {
        const date = new Date(gridStart.getTime() + (week * 7 + day) * DAY_MS);
        if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) { days += '<span role="gridcell" aria-disabled="true"></span>'; continue; }
        const value = toYmd(date), outside = date.getUTCMonth() !== month;
        const classes = ['pv-calendar-day', outside ? 'pv-calendar-outside' : '', day >= 5 ? 'pv-calendar-weekend' : '', value === today ? 'pv-calendar-today' : '', value === selected && !outside ? 'pv-calendar-selected' : ''].filter(Boolean).join(' ');
        days += `<button type="button" role="gridcell" class="${classes}" data-calendar-day="${value}" aria-label="${displayDate(value)}" aria-selected="${value === selected && !outside}"${value === today ? ' aria-current="date"' : ''} tabindex="${value === active.focusDate && !outside ? '0' : '-1'}"${dateEnabled(active.input, value) ? '' : ' disabled'}>${date.getUTCDate()}</button>`;
      }
      rows += `<div class="pv-calendar-row" role="row">${days}</div>`;
    }
    const months = MONTHS.map((name, index) => `<option value="${index}"${index === month ? ' selected' : ''}>${name}</option>`).join('');
    let years = '';
    for (let value = minYear; value <= maxYear; value++) years += `<option value="${value}"${value === year ? ' selected' : ''}>${value}</option>`;
    return `<section class="pv-calendar-month" data-month-offset="${offset}" aria-label="${MONTHS[month]} ${year}"><div class="pv-calendar-selects"><label class="pv-calendar-visually-hidden" for="pv-month-${offset}">Месяц</label><select id="pv-month-${offset}" data-calendar-month aria-label="Месяц ${offset + 1}">${months}</select><label class="pv-calendar-visually-hidden" for="pv-year-${offset}">Год</label><select id="pv-year-${offset}" data-calendar-year aria-label="Год ${offset + 1}">${years}</select></div><div role="grid" aria-label="${MONTHS[month]} ${year}"><div class="pv-calendar-row pv-calendar-weekdays" role="row">${WEEKDAYS.map(day => `<span role="columnheader">${day}</span>`).join('')}</div>${rows}</div></section>`;
  }
  function positionPopup() {
    if (!active) return;
    const rect = active.anchor.getBoundingClientRect(), popup = active.popup;
    const width = Math.min(window.innerWidth - 16, active.monthCount === 2 ? 568 : 292);
    popup.style.width = `${Math.max(0, width)}px`;
    const popupRect = popup.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popupRect.width - 8));
    const below = window.innerHeight - rect.bottom, above = rect.top;
    const top = below >= popupRect.height + 8 || below >= above
      ? Math.min(rect.bottom + 8, Math.max(8, window.innerHeight - popupRect.height - 8))
      : Math.max(8, rect.top - popupRect.height - 8);
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }
  function render(focusDay = false) {
    if (!active) return;
    const second = addMonths(active.year, active.month, 1);
    const count = window.innerWidth >= 720 && second.year <= 9999 ? 2 : 1;
    active.monthCount = count;
    active.popup.dataset.monthCount = String(count);
    const firstMonth = active.year === 1 && active.month === 0;
    const lastMonth = active.year === 9999 && active.month === 11;
    active.popup.innerHTML = `<div class="pv-calendar-navigation"><button type="button" class="pv-calendar-nav" data-calendar-prev aria-label="Предыдущий месяц"${firstMonth ? ' disabled' : ''}>‹</button><span class="pv-calendar-title">Выберите дату</span><button type="button" class="pv-calendar-nav" data-calendar-next aria-label="Следующий месяц"${lastMonth ? ' disabled' : ''}>›</button></div><div class="pv-calendar-months">${calendarMonthMarkup(active.year, active.month, 0)}${count === 2 ? calendarMonthMarkup(second.year, second.month, 1) : ''}</div>`;
    positionPopup();
    if (focusDay) {
      const day = queryDay(active.focusDate);
      const fallback = active.popup.querySelector('[data-calendar-prev]:not(:disabled)') || active.popup.querySelector('[data-calendar-next]:not(:disabled)') || active.popup.querySelector('[data-calendar-month]');
      (day && !day.disabled ? day : fallback)?.focus();
    }
  }
  function close(restoreFocus = false) {
    if (!active) return;
    const { button, popup, input } = active;
    button.setAttribute('aria-expanded', 'false');
    popup.remove();
    active = null;
    if (restoreFocus && button.isConnected && !input.hidden && !input.disabled) button.focus();
  }
  function open(input, button, anchor) {
    if (active && active.input === input) { close(true); return; }
    close(false);
    if (input.disabled || input.hidden) return;
    let current = parseYmd(input.value) || parseYmd(moscowDate.format(new Date()));
    if (input.min && toYmd(current) < input.min && parseYmd(input.min)) current = parseYmd(input.min);
    if (input.max && toYmd(current) > input.max && parseYmd(input.max)) current = parseYmd(input.max);
    const popup = document.createElement('div');
    popup.className = 'pv-calendar';
    popup.id = 'pv-calendar-popup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', button.getAttribute('aria-label') || 'Выбор даты');
    document.body.appendChild(popup);
    active = { input, button, anchor, popup, year: current.getUTCFullYear(), month: current.getUTCMonth(), focusDate: toYmd(current), monthCount: 1 };
    button.setAttribute('aria-expanded', 'true');
    render();
    const day = queryDay(active.focusDate);
    const fallback = popup.querySelector('[data-calendar-prev]:not(:disabled)') || popup.querySelector('[data-calendar-next]:not(:disabled)') || popup.querySelector('[data-calendar-month]');
    (day && !day.disabled ? day : fallback)?.focus();
  }
  function changeMonth(offset) {
    const next = addMonths(active.year, active.month, offset);
    if (next.year < 1 || next.year > 9999) return;
    active.year = next.year; active.month = next.month;
    const day = parseYmd(active.focusDate)?.getUTCDate() || 1;
    const last = utcDate(next.year, next.month + 1, 0).getUTCDate();
    active.focusDate = focusDateForMonth(active.input, next.year, next.month, Math.min(day, last));
    render();
    const nav = active.popup.querySelector(offset < 0 ? '[data-calendar-prev]' : '[data-calendar-next]');
    const other = active.popup.querySelector(offset < 0 ? '[data-calendar-next]' : '[data-calendar-prev]');
    const dayButton = queryDay(active.focusDate);
    (nav && !nav.disabled ? nav : other && !other.disabled ? other : dayButton && !dayButton.disabled ? dayButton : active.popup.querySelector('[data-calendar-month]'))?.focus();
  }
  function setFocusDate(date) {
    if (!active || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
    const value = toYmd(date);
    if (!dateEnabled(active.input, value)) return;
    const visible = [addMonths(active.year, active.month, 0), ...(active.monthCount === 2 ? [addMonths(active.year, active.month, 1)] : [])];
    if (!visible.some(month => month.year === date.getUTCFullYear() && month.month === date.getUTCMonth())) {
      active.year = date.getUTCFullYear(); active.month = date.getUTCMonth();
    }
    active.focusDate = value; render(true);
  }
  function choose(value) {
    if (!active || !dateEnabled(active.input, value)) return;
    const input = active.input, changed = input.value !== value;
    close(true);
    if (changed) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  function initialize() {
    for (const id of IDS) {
      const input = root.getElementById(id);
      if (!input || input.dataset.previewCalendar === 'ready') continue;
      input.dataset.previewCalendar = 'ready';
      const wrapper = document.createElement('span');
      wrapper.className = 'pv-calendar-field';
      input.before(wrapper); wrapper.appendChild(input);
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pv-calendar-trigger';
      const label = input.getAttribute('aria-label') || (input.labels && input.labels[0]?.textContent.trim()) || 'Дата';
      button.setAttribute('aria-label', `Открыть календарь: ${label}`);
      button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'pv-calendar-popup'); button.setAttribute('aria-expanded', 'false');
      button.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5.5" width="17" height="15" rx="3" stroke="currentColor" stroke-width="1.7"/><path d="M7.5 3.5v4M16.5 3.5v4M4 10h16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
      wrapper.appendChild(button);
      function syncState() { wrapper.hidden = input.hidden; button.disabled = input.disabled; if (active && active.input === input && (input.hidden || input.disabled)) close(false); }
      syncState();
      new MutationObserver(syncState).observe(input, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
      const widget = input.closest('[id^="widget"]');
      if (widget) new MutationObserver(() => {
        if (active && active.input === input && (widget.hidden || widget.getAttribute('aria-hidden') === 'true' || widget.style.display === 'none')) close(false);
      }).observe(widget, { attributes: true, attributeFilter: ['hidden', 'style', 'aria-hidden'] });
      input.addEventListener('click', () => open(input,button,wrapper)); button.addEventListener('click', () => open(input, button, wrapper));
      input.addEventListener('keydown', event => { if ((event.altKey && event.key === 'ArrowDown') || event.key === 'F4') { event.preventDefault(); open(input, button, wrapper); } });
      input.addEventListener('change', () => { if (!active || active.input !== input) return; const date = parseYmd(input.value); if (date) { active.year = date.getUTCFullYear(); active.month = date.getUTCMonth(); active.focusDate = toYmd(date); render(); } });
    }
  }
  document.addEventListener('click', event => {
    if (!active) return;
    const target = event.composedPath()[0];
    if (!active.popup.contains(target)) { if (!active.anchor.contains(target)) close(false); return; }
    const day = target.closest('[data-calendar-day]');
    if (day && !day.disabled) { choose(day.dataset.calendarDay); return; }
    if (target.closest('[data-calendar-prev]')) changeMonth(-1);
    else if (target.closest('[data-calendar-next]')) changeMonth(1);
  });
  document.addEventListener('change', event => {
    if (!active || !active.popup.contains(event.target)) return;
    const section = event.target.closest('[data-month-offset]');
    if (!section || !event.target.matches('[data-calendar-month], [data-calendar-year]')) return;
    const year = Number(section.querySelector('[data-calendar-year]').value), month = Number(section.querySelector('[data-calendar-month]').value);
    let next = addMonths(year, month, -Number(section.dataset.monthOffset));
    if (next.year < 1) next = { year, month };
    active.year = next.year; active.month = next.month;
    active.focusDate = focusDateForMonth(active.input, year, month, 1);
    const isMonth = event.target.matches('[data-calendar-month]'), offset = section.dataset.monthOffset;
    render();
    active.popup.querySelector(`[data-month-offset="${offset}"] ${isMonth ? '[data-calendar-month]' : '[data-calendar-year]'}`)?.focus();
  });
  document.addEventListener('keydown', event => {
    if (!active) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const day = event.target.closest('[data-calendar-day]');
    if (!day || !active.popup.contains(day)) return;
    const date = parseYmd(day.dataset.calendarDay);
    if (!date) return;
    const deltas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -((date.getUTCDay() + 6) % 7), End: 6 - ((date.getUTCDay() + 6) % 7) };
    if (Object.hasOwn(deltas, event.key)) { event.preventDefault(); setFocusDate(new Date(date.getTime() + deltas[event.key] * DAY_MS)); }
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      const next = addMonths(date.getUTCFullYear(), date.getUTCMonth(), (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1));
      if (next.year < 1 || next.year > 9999) return;
      const last = utcDate(next.year, next.month + 1, 0).getUTCDate();
      setFocusDate(utcDate(next.year, next.month, Math.min(date.getUTCDate(), last)));
    }
  });
  document.addEventListener('focusin', event => { if (active && !active.popup.contains(event.target) && !active.anchor.contains(event.composedPath()[0])) close(false); });
  window.addEventListener('resize', () => {
    if (!active) return;
    const focused = document.activeElement, inPopup = active.popup.contains(focused);
    const day = inPopup && focused.closest('[data-calendar-day]');
    const month = inPopup && focused.closest('[data-month-offset]');
    const selector = !inPopup ? '' : day ? '' : focused.matches('[data-calendar-prev]') ? '[data-calendar-prev]' : focused.matches('[data-calendar-next]') ? '[data-calendar-next]' : month && focused.matches('[data-calendar-month]') ? '[data-calendar-month]' : month && focused.matches('[data-calendar-year]') ? '[data-calendar-year]' : '';
    if (day && window.innerWidth < 720) { const date = parseYmd(day.dataset.calendarDay); if (date) { active.year = date.getUTCFullYear(); active.month = date.getUTCMonth(); active.focusDate = toYmd(date); } }
    else if (month && window.innerWidth < 720 && Number(month.dataset.monthOffset) === 1) {
      const year = Number(month.querySelector('[data-calendar-year]').value), value = Number(month.querySelector('[data-calendar-month]').value);
      if (year >= 1 && year <= 9999 && value >= 0 && value <= 11) {
        const previous = parseYmd(active.focusDate);
        active.year = year; active.month = value;
        active.focusDate = focusDateForMonth(active.input, year, value, previous && previous.getUTCFullYear() === year && previous.getUTCMonth() === value ? previous.getUTCDate() : 1);
      }
    }
    if (window.innerWidth < 720) {
      const current = parseYmd(active.focusDate);
      if (!current || current.getUTCFullYear() !== active.year || current.getUTCMonth() !== active.month) {
        active.focusDate = focusDateForMonth(active.input, active.year, active.month, 1);
      }
    }
    const offset = month && window.innerWidth >= 720 ? month.dataset.monthOffset : '0';
    render(!!day);
    if (selector) (active.popup.querySelector(month ? `[data-month-offset="${offset}"] ${selector}` : selector) || active.popup.querySelector('[data-calendar-prev]'))?.focus();
  });
  window.addEventListener('scroll', positionPopup, true);
  mountCalendar = initialize; dismissCalendar = () => close(false);
}());


const modes=['Исполнители','Регистраторы','Документы по сроку'],dirs=['Все','Входящие','Исходящие'],periods=['Просроченные','Сегодня','Завтра','На дату'],reqs=['Все','Только в работе','Только закрытые'];
const $=q=>root.querySelector(q);
let mode=0, step=1, view='form';
const day=n=>new Date(Date.now()+10800000+n*86400000).toISOString().slice(0,10);
const fmt=d=>d.split('-').reverse().join('.');
const defaults=()=>({date:day(0),dir:0,period:0,queues:true,queueScope:0,requests:true,scope:0});
const drafts=modes.map(defaults),saved=[];
function choices(key,list){return '<div class="choices">'+list.map((name,i)=>'<button type="button" data-choice="'+key+'" data-i="'+i+'" aria-pressed="'+(drafts[mode][key]===i)+'">'+name+'</button>').join('')+'</div>'}
function dateName(d){return mode===2?(d.period===3?'Срок '+fmt(d.date):periods[d.period]):(mode?'Создание ':'Закрытие ')+fmt(d.date)}
function param(d){return dateName(d)+' · '+(d.dir?dirs[d.dir]:'Все направления')}
function scope(d){return d.requests?reqs[d.scope].toLowerCase():'не загружать'}
function loadOption(key,title,choice,options,help,off){
 const d=drafts[mode];
 return '<div class="block"><label class="row"><b style="font-weight:550;font-size:15px">'+title+'</b><span class="spacer"></span><input class="switch" type="checkbox" role="switch" data-key="'+key+'" '+(d[key]?'checked':'')+'></label>'+
 (d[key]?choices(choice,options):'')+'<p class="info">'+(d[key]?help[d[choice]]:off)+'</p></div>';
}
function render(){
 dismissCalendar();
 const d=drafts[mode],ex=mode===0,dl=mode===2,edit=!!saved[mode];

 document.getElementById('widgetStart').hidden=true;
 document.getElementById(widgetTabs[keys[mode]][1]).hidden=view!=='report';
 document.getElementById(widgetTabs[keys[mode]][2]).classList.toggle('awaiting-load',view!=='report');
 if(view==='report')return report(saved[mode]);
 panelStyle.textContent='';

 let body='<h1>'+modes[mode]+'</h1>';
 if(ex)body+='<div class="steps"><span class="active"><i>'+(step===1?'1':'✓')+'</i>Дата и направление</span><hr><span class="'+(step===2?'active':'')+'"><i>2</i>Состав загрузки</span></div>';
 if(step===1){
 body+='<div class="block"><label class="label" for="date">'+['Дата закрытия','Дата создания','Срок исполнения'][mode]+'</label>'+(dl?choices('period',periods):'');
 if(!dl||d.period===3)body+='<div class="row" style="margin-top:7px"><input id="date" class="inline-due-date" type="date" required min="2026-01-01" max="2027-12-31" value="'+d.date+'">'+(dl?'':'<button class="link" type="button" data-day="0">Сегодня</button><button class="link" type="button" data-day="-1">Вчера</button>')+'</div>';
 body+='</div><div class="block"><div class="label">Направление документов</div>'+choices('dir',dirs)+'<p class="info">'+(!d.dir?'Включая документы без указанного направления.':'Загрузим только '+dirs[d.dir].toLowerCase()+' документы.')+'</p></div>';
 }else{
 body+='<div class="sub row">'+(d.dir?dirs[d.dir]+' документы':'Документы всех направлений')+', закрытые '+fmt(d.date)+'<span class="spacer"></span><button class="link" type="button" data-act="back">Изменить</button></div>';
 body+=loadOption('queues','Документы в текущих очередях','queueScope',['Все','Только в работе','Только на удержании'],
 ['Добавим документы в работе и на удержании на момент загрузки.','Добавим документы, которые сейчас в работе.','Добавим документы, которые сейчас на удержании.'],'Из документов в отчёт войдут только закрытые за выбранную дату.');
 body+=loadOption('requests','Внутренние запросы','scope',reqs,
 ['В работе и на удержании сейчас, а также закрытые за '+fmt(d.date)+'.','Только текущие запросы в работе, без удержания.','Только запросы, закрытые за '+fmt(d.date)+'.'],'В отчёте будут только документы.');
 }
 body+='<footer>'+(step===2?'<button type="button" class="ghost" data-act="back">Назад</button>':'<button type="button" class="link" data-act="reset">По умолчанию</button>')+'<span class="spacer"></span>'+(edit?'<button type="button" class="ghost" data-act="cancel">Отмена</button>':'')+'<button type="submit" class="primary">'+(ex&&step===1?'Далее →':'Загрузить данные')+'</button></footer>';
 $('#screen').innerHTML='<section><form>'+body+'</form></section>';
 mountCalendar();
}

const keys=['executors','registrars','deadlines'];
const panelStyle=document.createElement('style');
document.head.append(panelStyle);
const baseStyle='#widgetStart,.filters-grid>.accent-date,.deadline-period,.deadline-tools>.pv-calendar-field{display:none!important}';
function report(d){
 const ex=mode===0;
 let style=baseStyle;
 if(ex){
  const flags=[[(d.queues&&d.queueScope!==2),d.requests&&d.scope!==2],[(d.queues&&d.queueScope!==1),d.requests&&d.scope===0],[true,d.requests&&d.scope!==1]];
  flags.forEach(([docs,requests],i)=>{
    const col='#exTable tr > :nth-child('+(i+2)+')';
    if(!docs&&!requests)style+=col+'{display:none!important}';
    else if(!docs||!requests)style+=col+' .metric-'+(!docs?'document':'request')+'{display:none!important}';
  });
  if(!d.requests)style+='#exTable [data-request-themes]{display:none!important}';
 }
 if(d.dir)style+='#'+['exWrapHeading','rgWrapHeading','alertHeadingFilter'][mode]+'{display:none!important}';
 panelStyle.textContent=style;
 $('#screen').innerHTML='<div class="report" style="padding:8px 12px;margin:6px 0"><div class="row"><h2>'+modes[mode]+'</h2><span class="chip">'+param(d)+'</span>'+(ex?'<span class="chip">Документы: '+['закрытые',(d.queues&&d.queueScope!==2)?'в работе':'',(d.queues&&d.queueScope!==1)?'на удержании':''].filter(Boolean).join(', ')+'</span><span class="chip">Запросы: '+scope(d)+'</span>':'')+'<span class="spacer"></span><button class="link" data-act="edit">Изменить параметры</button></div></div>';
}
function load(){
 const d=saved[mode]={...drafts[mode]};

 const key=keys[mode];
 const heading=['','INCOMING','OUTGOING'][d.dir];
 if(heading!==loadOptions[key]?.heading) {
   resetMultiSelect(['exWrapHeading','rgWrapHeading','alertHeadingFilter'][mode]);
   if(mode!==1)resetMultiSelect(mode===0?'alertHeadingFilter':'exWrapHeading');
   if(mode===2)deadlineAggregateSelection=null;
 }
 loadOptions[key]={heading,work:d.queues&&d.queueScope!==2,hold:d.queues&&d.queueScope!==1,
   closedRequests:d.requests&&d.scope!==1,activeRequests:d.requests&&d.scope!==2,heldRequests:d.requests&&d.scope===0};

 if(mode===2){
   
   document.getElementById('dueTargetDate').value=d.date;
 }else document.getElementById(mode?'rgDate':'exDate').value=d.date;
 startedWidgets.add(keys[mode]);
 view='report';render();
 if(mode===2)changeDeadlinePeriod(['overdue','today','tomorrow','custom'][d.period],true);
 else fetchWidgetData(keys[mode]);
}
root.addEventListener('submit',e=>{e.preventDefault();if(!mode&&step===1){step=2;render()}else load()});
root.addEventListener('input',e=>{if(e.target.id==='date')drafts[mode].date=e.target.value});
root.addEventListener('change',e=>{let k=e.target.dataset.key;if(k){drafts[mode][k]=e.target.checked;render();$('[data-key='+k+']').focus()}});
root.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.closest('.pv-calendar-field')||b.type==='submit'&&b.closest('form'))return;
 const a=b.dataset,d=drafts[mode];
 if(a.choice){d[a.choice]=Number(a.i);render();$('[data-choice="'+a.choice+'"][data-i="'+a.i+'"]').focus();return}
 if(a.day!==undefined)d.date=day(Number(a.day));
 switch(a.act){
 case 'back':step=1;break;
 case 'reset':drafts[mode]=defaults();break;
 case 'edit':view='form';step=1;break;
 case 'cancel':drafts[mode]={...saved[mode]};view='report';break;
 }
 render()
});

 return key=>{
   mode=keys.indexOf(key);
   if(saved[mode])drafts[mode]={...saved[mode]};
   view=saved[mode]?'report':'form';
   step=1;
   render();
 };

}


// The production UI enhancements are bundled for compatibility with existing updaters.
if (document.body && typeof document.body.querySelectorAll === "function") {

/* preview-calendar.js */
/* Preview-only calendar for the dashboard's single-date fields. */
(function () {
  'use strict';

  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const IDS = ['exDate', 'rgDate', 'dueTargetDate'];
  const DAY_MS = 86400000;
  const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
  const fullDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
  let active = null;

  function utcDate(year, month, day) {
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month, day);
    return date;
  }
  function toYmd(date) {
    const year = String(date.getUTCFullYear()).padStart(4, '0');
    return `${year}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }
  function parseYmd(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
    const [year, month, day] = value.split('-').map(Number);
    if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = utcDate(year, month - 1, day);
    return toYmd(date) === value ? date : null;
  }
  function addMonths(year, month, offset) {
    const date = utcDate(year, month + offset, 1);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
  }
  function dateEnabled(input, value) {
    return !!parseYmd(value) && (!input.min || value >= input.min) && (!input.max || value <= input.max);
  }
  function focusDateForMonth(input, year, month, day) {
    const last = utcDate(year, month + 1, 0).getUTCDate();
    let value = toYmd(utcDate(year, month, Math.min(Math.max(day || 1, 1), last)));
    const first = toYmd(utcDate(year, month, 1)), end = toYmd(utcDate(year, month, last));
    if (parseYmd(input.min) && value < input.min && input.min <= end) value = input.min;
    if (parseYmd(input.max) && value > input.max && input.max >= first) value = input.max;
    return value;
  }
  function displayDate(value) {
    const date = parseYmd(value);
    return date ? fullDate.format(date) : value;
  }
  function queryDay(value) {
    if (!active) return null;
    return active.popup.querySelector(`[data-calendar-day="${value}"]:not(.pv-calendar-outside)`) || active.popup.querySelector(`[data-calendar-day="${value}"]`);
  }
  function calendarMonthMarkup(year, month, offset) {
    const first = utcDate(year, month, 1);
    const mondayOffset = (first.getUTCDay() + 6) % 7;
    const gridStart = utcDate(year, month, 1 - mondayOffset);
    const selected = active.input.value;
    const today = moscowDate.format(new Date());
    const minYear = Math.max(1, Math.min(year - 100, Number((active.input.min || '').slice(0, 4)) || year));
    const maxYear = Math.min(9999, Math.max(year + 100, Number((active.input.max || '').slice(0, 4)) || year));
    let rows = '';
    for (let week = 0; week < 6; week++) {
      let days = '';
      for (let day = 0; day < 7; day++) {
        const date = new Date(gridStart.getTime() + (week * 7 + day) * DAY_MS);
        if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) { days += '<span role="gridcell" aria-disabled="true"></span>'; continue; }
        const value = toYmd(date), outside = date.getUTCMonth() !== month;
        const classes = ['pv-calendar-day', outside ? 'pv-calendar-outside' : '', day >= 5 ? 'pv-calendar-weekend' : '', value === today ? 'pv-calendar-today' : '', value === selected && !outside ? 'pv-calendar-selected' : ''].filter(Boolean).join(' ');
        days += `<button type="button" role="gridcell" class="${classes}" data-calendar-day="${value}" aria-label="${displayDate(value)}" aria-selected="${value === selected && !outside}"${value === today ? ' aria-current="date"' : ''} tabindex="${value === active.focusDate && !outside ? '0' : '-1'}"${dateEnabled(active.input, value) ? '' : ' disabled'}>${date.getUTCDate()}</button>`;
      }
      rows += `<div class="pv-calendar-row" role="row">${days}</div>`;
    }
    const months = MONTHS.map((name, index) => `<option value="${index}"${index === month ? ' selected' : ''}>${name}</option>`).join('');
    let years = '';
    for (let value = minYear; value <= maxYear; value++) years += `<option value="${value}"${value === year ? ' selected' : ''}>${value}</option>`;
    return `<section class="pv-calendar-month" data-month-offset="${offset}" aria-label="${MONTHS[month]} ${year}"><div class="pv-calendar-selects"><label class="pv-calendar-visually-hidden" for="pv-month-${offset}">Месяц</label><select id="pv-month-${offset}" data-calendar-month aria-label="Месяц ${offset + 1}">${months}</select><label class="pv-calendar-visually-hidden" for="pv-year-${offset}">Год</label><select id="pv-year-${offset}" data-calendar-year aria-label="Год ${offset + 1}">${years}</select></div><div role="grid" aria-label="${MONTHS[month]} ${year}"><div class="pv-calendar-row pv-calendar-weekdays" role="row">${WEEKDAYS.map(day => `<span role="columnheader">${day}</span>`).join('')}</div>${rows}</div></section>`;
  }
  function positionPopup() {
    if (!active) return;
    const rect = active.anchor.getBoundingClientRect(), popup = active.popup;
    const width = Math.min(window.innerWidth - 16, active.monthCount === 2 ? 568 : 292);
    popup.style.width = `${Math.max(0, width)}px`;
    const popupRect = popup.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popupRect.width - 8));
    const below = window.innerHeight - rect.bottom, above = rect.top;
    const top = below >= popupRect.height + 8 || below >= above
      ? Math.min(rect.bottom + 8, Math.max(8, window.innerHeight - popupRect.height - 8))
      : Math.max(8, rect.top - popupRect.height - 8);
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }
  function render(focusDay = false) {
    if (!active) return;
    const second = addMonths(active.year, active.month, 1);
    const count = window.innerWidth >= 720 && second.year <= 9999 ? 2 : 1;
    active.monthCount = count;
    active.popup.dataset.monthCount = String(count);
    const firstMonth = active.year === 1 && active.month === 0;
    const lastMonth = active.year === 9999 && active.month === 11;
    active.popup.innerHTML = `<div class="pv-calendar-navigation"><button type="button" class="pv-calendar-nav" data-calendar-prev aria-label="Предыдущий месяц"${firstMonth ? ' disabled' : ''}>‹</button><span class="pv-calendar-title">Выберите дату</span><button type="button" class="pv-calendar-nav" data-calendar-next aria-label="Следующий месяц"${lastMonth ? ' disabled' : ''}>›</button></div><div class="pv-calendar-months">${calendarMonthMarkup(active.year, active.month, 0)}${count === 2 ? calendarMonthMarkup(second.year, second.month, 1) : ''}</div>`;
    positionPopup();
    if (focusDay) {
      const day = queryDay(active.focusDate);
      const fallback = active.popup.querySelector('[data-calendar-prev]:not(:disabled)') || active.popup.querySelector('[data-calendar-next]:not(:disabled)') || active.popup.querySelector('[data-calendar-month]');
      (day && !day.disabled ? day : fallback)?.focus();
    }
  }
  function close(restoreFocus = false) {
    if (!active) return;
    const { button, popup, input } = active;
    button.setAttribute('aria-expanded', 'false');
    popup.remove();
    active = null;
    if (restoreFocus && button.isConnected && !input.hidden && !input.disabled) button.focus();
  }
  function open(input, button, anchor) {
    if (active && active.input === input) { close(true); return; }
    close(false);
    if (input.disabled || input.hidden) return;
    let current = parseYmd(input.value) || parseYmd(moscowDate.format(new Date()));
    if (input.min && toYmd(current) < input.min && parseYmd(input.min)) current = parseYmd(input.min);
    if (input.max && toYmd(current) > input.max && parseYmd(input.max)) current = parseYmd(input.max);
    const popup = document.createElement('div');
    popup.className = 'pv-calendar';
    popup.id = 'pv-calendar-popup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', button.getAttribute('aria-label') || 'Выбор даты');
    document.body.appendChild(popup);
    active = { input, button, anchor, popup, year: current.getUTCFullYear(), month: current.getUTCMonth(), focusDate: toYmd(current), monthCount: 1 };
    button.setAttribute('aria-expanded', 'true');
    render();
    const day = queryDay(active.focusDate);
    const fallback = popup.querySelector('[data-calendar-prev]:not(:disabled)') || popup.querySelector('[data-calendar-next]:not(:disabled)') || popup.querySelector('[data-calendar-month]');
    (day && !day.disabled ? day : fallback)?.focus();
  }
  function changeMonth(offset) {
    const next = addMonths(active.year, active.month, offset);
    if (next.year < 1 || next.year > 9999) return;
    active.year = next.year; active.month = next.month;
    const day = parseYmd(active.focusDate)?.getUTCDate() || 1;
    const last = utcDate(next.year, next.month + 1, 0).getUTCDate();
    active.focusDate = focusDateForMonth(active.input, next.year, next.month, Math.min(day, last));
    render();
    const nav = active.popup.querySelector(offset < 0 ? '[data-calendar-prev]' : '[data-calendar-next]');
    const other = active.popup.querySelector(offset < 0 ? '[data-calendar-next]' : '[data-calendar-prev]');
    const dayButton = queryDay(active.focusDate);
    (nav && !nav.disabled ? nav : other && !other.disabled ? other : dayButton && !dayButton.disabled ? dayButton : active.popup.querySelector('[data-calendar-month]'))?.focus();
  }
  function setFocusDate(date) {
    if (!active || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
    const value = toYmd(date);
    if (!dateEnabled(active.input, value)) return;
    const visible = [addMonths(active.year, active.month, 0), ...(active.monthCount === 2 ? [addMonths(active.year, active.month, 1)] : [])];
    if (!visible.some(month => month.year === date.getUTCFullYear() && month.month === date.getUTCMonth())) {
      active.year = date.getUTCFullYear(); active.month = date.getUTCMonth();
    }
    active.focusDate = value; render(true);
  }
  function choose(value) {
    if (!active || !dateEnabled(active.input, value)) return;
    const input = active.input, changed = input.value !== value;
    close(true);
    if (changed) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  function initialize() {
    for (const id of IDS) {
      const input = document.getElementById(id);
      if (!input || input.dataset.previewCalendar === 'ready') continue;
      input.dataset.previewCalendar = 'ready';
      const wrapper = document.createElement('span');
      wrapper.className = 'pv-calendar-field';
      input.before(wrapper); wrapper.appendChild(input);
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pv-calendar-trigger';
      const label = input.getAttribute('aria-label') || (input.labels && input.labels[0]?.textContent.trim()) || 'Дата';
      button.setAttribute('aria-label', `Открыть календарь: ${label}`);
      button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'pv-calendar-popup'); button.setAttribute('aria-expanded', 'false');
      button.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5.5" width="17" height="15" rx="3" stroke="currentColor" stroke-width="1.7"/><path d="M7.5 3.5v4M16.5 3.5v4M4 10h16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
      wrapper.appendChild(button);
      function syncState() { wrapper.hidden = input.hidden; button.disabled = input.disabled; if (active && active.input === input && (input.hidden || input.disabled)) close(false); }
      syncState();
      new MutationObserver(syncState).observe(input, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
      const widget = input.closest('[id^="widget"]');
      if (widget) new MutationObserver(() => {
        if (active && active.input === input && (widget.hidden || widget.getAttribute('aria-hidden') === 'true' || widget.style.display === 'none')) close(false);
      }).observe(widget, { attributes: true, attributeFilter: ['hidden', 'style', 'aria-hidden'] });
      button.addEventListener('click', () => open(input, button, wrapper));
      input.addEventListener('keydown', event => { if ((event.altKey && event.key === 'ArrowDown') || event.key === 'F4') { event.preventDefault(); open(input, button, wrapper); } });
      input.addEventListener('change', () => { if (!active || active.input !== input) return; const date = parseYmd(input.value); if (date) { active.year = date.getUTCFullYear(); active.month = date.getUTCMonth(); active.focusDate = toYmd(date); render(); } });
    }
  }
  document.addEventListener('click', event => {
    if (!active) return;
    const target = event.target;
    if (!active.popup.contains(target)) { if (!active.anchor.contains(target)) close(false); return; }
    const day = target.closest('[data-calendar-day]');
    if (day && !day.disabled) { choose(day.dataset.calendarDay); return; }
    if (target.closest('[data-calendar-prev]')) changeMonth(-1);
    else if (target.closest('[data-calendar-next]')) changeMonth(1);
  });
  document.addEventListener('change', event => {
    if (!active || !active.popup.contains(event.target)) return;
    const section = event.target.closest('[data-month-offset]');
    if (!section || !event.target.matches('[data-calendar-month], [data-calendar-year]')) return;
    const year = Number(section.querySelector('[data-calendar-year]').value), month = Number(section.querySelector('[data-calendar-month]').value);
    let next = addMonths(year, month, -Number(section.dataset.monthOffset));
    if (next.year < 1) next = { year, month };
    active.year = next.year; active.month = next.month;
    active.focusDate = focusDateForMonth(active.input, year, month, 1);
    const isMonth = event.target.matches('[data-calendar-month]'), offset = section.dataset.monthOffset;
    render();
    active.popup.querySelector(`[data-month-offset="${offset}"] ${isMonth ? '[data-calendar-month]' : '[data-calendar-year]'}`)?.focus();
  });
  document.addEventListener('keydown', event => {
    if (!active) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const day = event.target.closest('[data-calendar-day]');
    if (!day || !active.popup.contains(day)) return;
    const date = parseYmd(day.dataset.calendarDay);
    if (!date) return;
    const deltas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -((date.getUTCDay() + 6) % 7), End: 6 - ((date.getUTCDay() + 6) % 7) };
    if (Object.hasOwn(deltas, event.key)) { event.preventDefault(); setFocusDate(new Date(date.getTime() + deltas[event.key] * DAY_MS)); }
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      const next = addMonths(date.getUTCFullYear(), date.getUTCMonth(), (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1));
      if (next.year < 1 || next.year > 9999) return;
      const last = utcDate(next.year, next.month + 1, 0).getUTCDate();
      setFocusDate(utcDate(next.year, next.month, Math.min(date.getUTCDate(), last)));
    }
  });
  document.addEventListener('focusin', event => { if (active && !active.popup.contains(event.target) && !active.anchor.contains(event.target)) close(false); });
  window.addEventListener('resize', () => {
    if (!active) return;
    const focused = document.activeElement, inPopup = active.popup.contains(focused);
    const day = inPopup && focused.closest('[data-calendar-day]');
    const month = inPopup && focused.closest('[data-month-offset]');
    const selector = !inPopup ? '' : day ? '' : focused.matches('[data-calendar-prev]') ? '[data-calendar-prev]' : focused.matches('[data-calendar-next]') ? '[data-calendar-next]' : month && focused.matches('[data-calendar-month]') ? '[data-calendar-month]' : month && focused.matches('[data-calendar-year]') ? '[data-calendar-year]' : '';
    if (day && window.innerWidth < 720) { const date = parseYmd(day.dataset.calendarDay); if (date) { active.year = date.getUTCFullYear(); active.month = date.getUTCMonth(); active.focusDate = toYmd(date); } }
    else if (month && window.innerWidth < 720 && Number(month.dataset.monthOffset) === 1) {
      const year = Number(month.querySelector('[data-calendar-year]').value), value = Number(month.querySelector('[data-calendar-month]').value);
      if (year >= 1 && year <= 9999 && value >= 0 && value <= 11) {
        const previous = parseYmd(active.focusDate);
        active.year = year; active.month = value;
        active.focusDate = focusDateForMonth(active.input, year, value, previous && previous.getUTCFullYear() === year && previous.getUTCMonth() === value ? previous.getUTCDate() : 1);
      }
    }
    if (window.innerWidth < 720) {
      const current = parseYmd(active.focusDate);
      if (!current || current.getUTCFullYear() !== active.year || current.getUTCMonth() !== active.month) {
        active.focusDate = focusDateForMonth(active.input, active.year, active.month, 1);
      }
    }
    const offset = month && window.innerWidth >= 720 ? month.dataset.monthOffset : '0';
    render(!!day);
    if (selector) (active.popup.querySelector(month ? `[data-month-offset="${offset}"] ${selector}` : selector) || active.popup.querySelector('[data-calendar-prev]'))?.focus();
  });
  window.addEventListener('scroll', positionPopup, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
}());


/* preview-widget-ui.js */
/* Preview-only compact OBI select and table display preferences. */
(() => {
  'use strict';
  const selectSelector = '.deadline-settings-content select, #deadlineAggregateExpandLevel';
  const enhanced = new WeakSet();
  function enhanceSelect(select) {
    if (enhanced.has(select)) return;
    enhanced.add(select);
    const label = select.closest('label');
    const labelText = select.getAttribute('aria-label') || (label ? Array.from(label.childNodes).filter(node => node.nodeType === 3).map(node => node.textContent).join(' ').trim() : '') || 'Выбор';
    const wrap = document.createElement('span');
    wrap.className = 'obi-compact-select';
    const trigger = document.createElement('button');
    trigger.type = 'button'; trigger.className = 'obi-compact-select-trigger';
    trigger.setAttribute('aria-label', labelText); trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false');
    const value = document.createElement('span'); value.className = 'obi-compact-select-value';
    const arrow = document.createElement('span'); arrow.className = 'obi-compact-select-chevron'; arrow.setAttribute('aria-hidden', 'true');
    trigger.append(value, arrow);
    const list = document.createElement('span'); list.className = 'obi-compact-select-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', labelText); list.hidden = true;
    wrap.append(trigger, list); select.insertAdjacentElement('afterend', wrap);
    select.classList.add('obi-select-source'); select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
    function close(focus) {
      wrap.classList.remove('open'); list.hidden = true; trigger.setAttribute('aria-expanded', 'false');
      if (focus && trigger.isConnected && !trigger.disabled) trigger.focus();
    }
    function sync() {
      const option = select.options[select.selectedIndex];
      value.textContent = option ? option.textContent : 'Выберите значение';
      trigger.setAttribute('aria-label', labelText + ': ' + value.textContent);
      trigger.disabled = select.disabled;
      if (trigger.disabled) close(false);
      else if (document.activeElement === select) trigger.focus();
      if (!wrap.classList.contains('open')) return;
      list.replaceChildren();
      Array.from(select.options).forEach(item => {
        const choice = document.createElement('button'); choice.type = 'button'; choice.className = 'obi-compact-select-option';
        choice.setAttribute('role', 'option'); choice.setAttribute('aria-selected', String(item.selected)); choice.disabled = item.disabled;
        choice.tabIndex = -1; choice.textContent = item.textContent;
        choice.addEventListener('click', event => {
          event.preventDefault();
          select.value = item.value; close(false); select.dispatchEvent(new Event('change', { bubbles: true }));
          if (trigger.isConnected && !trigger.disabled && (document.activeElement === choice || document.activeElement === document.body)) trigger.focus();
        });
        list.append(choice);
      });
    }
    function open(focusOption) {
      document.querySelectorAll('.obi-compact-select.open').forEach(other => { if (other !== wrap) other.querySelector('.obi-compact-select-trigger')?.click(); });
      if (trigger.disabled) return;
      wrap.classList.add('open'); list.hidden = false; trigger.setAttribute('aria-expanded', 'true'); sync();
      if (focusOption) (list.querySelector('[aria-selected="true"]:not(:disabled)') || list.querySelector('button:not(:disabled)'))?.focus();
    }
    trigger.addEventListener('click', event => { event.preventDefault(); wrap.classList.contains('open') ? close(false) : open(false); });
    // A wrapping label must never invoke the hidden native select's popup.
    select.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (!trigger.disabled) open(false); });
    trigger.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); open(true); }
    });
    wrap.addEventListener('keydown', event => {
      if (event.key === 'Escape' && wrap.classList.contains('open')) { event.preventDefault(); event.stopPropagation(); close(true); return; }
      if (!wrap.classList.contains('open') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const choices = Array.from(list.querySelectorAll('button:not(:disabled)')); if (!choices.length) return;
      event.preventDefault(); event.stopPropagation();
      const index = choices.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : event.key === 'ArrowDown' ? Math.min(choices.length - 1, index + 1) : Math.max(0, index < 0 ? choices.length - 1 : index - 1);
      choices[next].focus();
    });
    select.addEventListener('focus', () => { if (!trigger.disabled) trigger.focus(); });
    select.addEventListener('change', sync);
    new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected', 'label'] });
    sync();
    if (document.activeElement === select && !trigger.disabled) trigger.focus();
  }
  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(selectSelector)) enhanceSelect(node);
    node.querySelectorAll(selectSelector).forEach(enhanceSelect);
  }
  scan(document.body);
  new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(scan))).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('click', event => {
    document.querySelectorAll('.obi-compact-select.open').forEach(wrap => {
      if (!wrap.contains(event.target)) wrap.querySelector('.obi-compact-select-trigger')?.click();
    });
    document.querySelectorAll('.widget-table-settings[open]').forEach(settings => {
      if (!settings.contains(event.target)) settings.open = false;
    });
  });

  const operatorInput = document.getElementById('opInputDeadline');
  const operatorWrap = document.getElementById('opWrapDeadline');
  if (operatorInput && operatorWrap) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    function updatePlaceholderFade() {
      if (!context || !operatorInput.clientWidth) { operatorWrap.dataset.placeholderClipped = 'false'; return; }
      const style = getComputedStyle(operatorInput);
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const available = operatorInput.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      operatorWrap.dataset.placeholderClipped = String(context.measureText(operatorInput.placeholder).width > available + 1);
    }
    operatorInput.addEventListener('input', updatePlaceholderFade);
    window.addEventListener('resize', updatePlaceholderFade);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(updatePlaceholderFade).observe(operatorInput);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(updatePlaceholderFade);
    updatePlaceholderFade();
  }

  const STATUS_KEY = 'o3_sed_show_person_status_v1';
  function readStatusSettings() {
    try { const data = JSON.parse(localStorage.getItem(STATUS_KEY) || '{}'); return data && typeof data === 'object' ? data : {}; }
    catch { return {}; }
  }
  for (const [mode, prefix] of [['executors', 'ex'], ['registrars', 'rg']]) {
    const toggle = document.getElementById(prefix + 'ShowStatuses');
    const table = document.getElementById(prefix + 'Table');
    const settings = document.getElementById(prefix + 'TableSettings');
    if (!toggle || !table || !settings) continue;
    function applyStatusVisibility(show) {
      const wasVisible = table.dataset.statusVisible === 'true';
      table.dataset.statusVisible = String(show);
      if (wasVisible === show) return;
      if (show) requestOperatorStatuses(mode);
      else activeOperatorStatusRequestIds[mode] = null;
    }
    function syncStatus() {
      toggle.checked = readStatusSettings()[mode] === true;
      applyStatusVisibility(toggle.checked);
    }
    toggle.addEventListener('change', event => {
      if (settings.tagName === 'DIALOG' && event.isTrusted) return;
      applyStatusVisibility(toggle.checked);
      try { const data = readStatusSettings(); data[mode] = toggle.checked; localStorage.setItem(STATUS_KEY, JSON.stringify(data)); } catch {}
    });
    if (settings.tagName !== 'DIALOG') settings.addEventListener('keydown', event => { if (event.key === 'Escape' && settings.open) { settings.open = false; settings.querySelector('summary')?.focus(); event.stopPropagation(); } });
    window.addEventListener('storage', event => { if (event.key === STATUS_KEY || event.key === null) syncStatus(); });
    syncStatus();
  }
})();

}
