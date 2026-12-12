// Browser fallback shim for Chrome Extension APIs when running outside a Chrome Extension context (e.g., AI Studio preview)
(function () {
  if (typeof window.chrome !== 'undefined' && window.chrome.runtime && window.chrome.runtime.onMessage && window.chrome.tabs) {
    return;
  }

  const listeners = [];

  const pendingMessages = new Map();

  function previewProgress(mode,requestId,total,status) {
    for (const stage of ['page','marks','people',...(mode==='registrars'?['results']:[])]) {
      emitRuntimeMessage({type:'DOCUMENT_PROGRESS',payload:{mode,requestId,status,stage,page:1,total,count:stage==='page'?0:total}},requestId,!status);
    }
  }

  function emitRuntimeMessage(msg, requestId, dated = false) {
    const p=msg.payload;
    const o=loadOptions[msg.type==='DUE_DATE_RESULT'?'deadlines':p?.mode||'executors'];
    if(o&&p){
      const docs=items=>o.heading?items.filter(i=>i.heading===o.heading):items;
      if(msg.type==='LIVE_RESULT')p.items=docs(p.items);
      if(msg.type==='DUE_DATE_RESULT')p.dueTodayDocs=docs(p.dueTodayDocs);
      if(msg.type==='EXECUTOR_SECTION_PROGRESS')p.docs=(p.status==='ASSIGNED'?o.work:o.hold)?docs(p.docs):[];
      if(msg.type==='CLOSED_INTERNAL_REQUESTS_RESULT'&&!o.closedRequests)p.closedInternalRequests=[];
      if(msg.type==='EXECUTOR_WORKLOAD_RESULT'){
        p.assignedDocs=o.work?docs(p.assignedDocs):[];
        p.onHoldDocs=o.hold?docs(p.onHoldDocs):[];
        if(!o.activeRequests)p.internalRequestsInWork=[];
        if(!o.heldRequests)p.internalRequestsOnHold=[];
      }
    }
    const timer = setTimeout(() => {
      pendingMessages.delete(timer);
      listeners.forEach((fn) => {
        try {
          fn(msg, {}, () => {});
        } catch (err) {
          console.error('[chrome-mock] listener error:', err);
        }
      });
    }, msg.type==='DOCUMENT_PROGRESS' ? (msg.payload.status?950:0)+({page:180,marks:480,people:670,results:870})[msg.payload.stage] :
    ({LIVE_RESULT:msg.payload?.mode==='registrars'?1200:900,DUE_DATE_RESULT:1100,CLOSED_INTERNAL_REQUESTS_RESULT:2200,EXECUTOR_WORKLOAD_RESULT:2450,
      EXECUTOR_SECTION_PROGRESS:msg.payload?.status === 'ASSIGNED' ? 1750 : 1950})[msg.type] || 30);
    if (requestId != null) pendingMessages.set(timer, { requestId, dated });
  }

  const MOCK_OPERATORS = [
    { id: 101, fullName: 'Тестовый сотрудник 1', upn: 'operator1@example.invalid', groupName: 'Группа Входящей Корреспонденции', currentStatus: 'ONLINE', statusSetAt: new Date(Date.now() - 42 * 60000).toISOString() },
    { id: 102, fullName: 'Тестовый сотрудник 2', upn: 'operator2@example.invalid', groupName: 'Группа Входящей Корреспонденции', currentStatus: 'POSTPROCESSING', statusSetAt: new Date(Date.now() - 14 * 60000).toISOString() },
    { id: 103, fullName: 'Тестовый сотрудник 3', upn: 'operator3@example.invalid', groupName: 'Группа Запросов Госорганов', currentStatus: 'ONLINE', statusSetAt: new Date(Date.now() - 95 * 60000).toISOString() },
    { id: 104, fullName: 'Тестовый сотрудник 4', upn: 'operator4@example.invalid', groupName: 'Группа Запросов Госорганов', currentStatus: 'BREAK', statusSetAt: new Date(Date.now() - 8 * 60000).toISOString() },
    { id: 105, fullName: 'Тестовый сотрудник 5', upn: 'operator5@example.invalid', groupName: 'Группа Договорного Сопровождения', currentStatus: 'ONLINE', statusSetAt: new Date(Date.now() - 125 * 60000).toISOString() },
    { id: 106, fullName: 'Тестовый сотрудник 6', upn: 'operator6@example.invalid', groupName: 'Группа Регистрации СЭД', currentStatus: 'ONLINE', statusSetAt: new Date(Date.now() - 60 * 60000).toISOString() }
  ];

  const DOC_TYPES = [
    'Запрос государственного органа',
    'Входящее письмо ЦБ РФ',
    'Судебный приказ / Исполнительный лист',
    'Договор возмездного оказания услуг',
    'Официальный ответ клиенту',
    'Внутренняя служебная записка'
  ];

  const ENTITIES = ['ОБ', 'ОФК', 'ОЗОН-БАНК', 'ЕКОМ'];
  const QUEUES = ['СЭД · Общая очередь', 'СЭД · Госорганы VIP', 'СЭД · ЦБ и Регуляторы', 'СЭД · Договоры'];
  const MARKS_POOL = ['Срочно', 'Контроль ЦБ', 'ЭДО', 'Повторный', 'Бумажный оригинал'];

  function buildSampleDocs(dateYMD, count, statusOverride, deadlineYMD) {
    const docs = [];
    const baseDate = dateYMD || new Date().toISOString().slice(0, 10);

    for (let i = 0; i < count; i++) {
      const op = MOCK_OPERATORS[i % MOCK_OPERATORS.length];
      const creator = MOCK_OPERATORS[(i + 2) % MOCK_OPERATORS.length];
      const ent = ENTITIES[i % ENTITIES.length];
      const docType = DOC_TYPES[i % DOC_TYPES.length];
      const queueName = QUEUES[i % QUEUES.length];
      const heading = i % 3 === 0 ? 'OUTGOING' : 'INCOMING';
      const hour = 8 + (i % 11);
      const min = (i * 7) % 60;
      const timeStr = `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00+03:00`;
      const isoAt = `${baseDate}T${timeStr}`;
      const dlDate = deadlineYMD || baseDate;
      const deadlineIso = `${dlDate}T18:00:00+03:00`;

      const marks = [];
      if (i % 2 === 0) marks.push({ name: MARKS_POOL[i % MARKS_POOL.length] });
      if (i % 5 === 0) marks.push({ name: MARKS_POOL[(i + 1) % MARKS_POOL.length] });

      const status = statusOverride || 'CLOSED';
      const unassigned = status !== 'CLOSED' && i % 4 === 0;

      docs.push({
        id: `doc-${baseDate}-${status}-${i + 1}`,
        documentName: `${ent}-${10400 + i}`,
        documentTypeName: docType,
        heading,
        createdAt: isoAt,
        updatedAt: isoAt,
        deadline: deadlineIso,
        correspondent: {
          fullName: i % 2 === 0 ? 'ФНС России (Межрегиональная инспекция)' : 'Банк России (Департамент надзора)'
        },
        ticket: {
          id: 90000 + i + (status === 'CLOSED' ? 0 : status === 'ASSIGNED' ? 1000 : status === 'CREATED' ? 2000 : Number(baseDate.replace(/-/g, '')) * 100),
          status,
          closedAt: status === 'CLOSED' ? isoAt : null,
          creator: creator.upn,
          operator: unassigned ? null : { id: op.id, upn: op.upn },
          queue: { name: queueName }
        },
        ticketMarks: marks,
        operatorInfo: unassigned
          ? { operatorId: null, fullName: '', groupId: '', groupName: 'Без группы', currentStatus: 'UNKNOWN_STATUS', statusSetAt: null }
          : {
              operatorId: op.id,
              fullName: op.fullName,
              groupId: String(op.id),
              groupName: op.groupName,
              currentStatus: op.currentStatus,
              statusSetAt: op.statusSetAt
            },
        creatorInfo: {
          operatorId: creator.id,
          fullName: creator.fullName,
          groupId: String(creator.id),
          groupName: creator.groupName,
          currentStatus: creator.currentStatus,
          statusSetAt: creator.statusSetAt
        }
      });
    }
    return docs;
  }

  function buildInternalRequests(day, count, status, firstId) {
    return buildSampleDocs(day, count, status).map((doc, index) => {
      const id = firstId + index;
      return {
        ...doc, id: String(id), isInternalRequest: true, internalRequestId: String(id),
        categoryName: ['СЭД: закрытый тикет.распечатка', 'Обращения', 'Обращения'][index % 3],
        documentName: '', themeName: ['Согласование', 'Регистрация'][index % 2],
        internalRequestClosedAt: doc.ticket.closedAt,
        ticket: { ...doc.ticket, id, origin: 'CHANNEL_INTERNAL_REQUEST' }
      };
    });
  }

  let cachedOverdue = null;
  let cachedDueToday = null;
  let cachedAssigned = null;

  function handleInjectorMessage(msg) {
    if (!msg || msg.target !== 'INJECTOR') return;
    const { type, payload = {} } = msg;

    if (type === 'STOP_DATE' || type === 'STOP_FETCH') {
      for (const [timer, pending] of pendingMessages) {
        if (pending.requestId === payload.requestId && (type === 'STOP_FETCH' || pending.dated)) {
          clearTimeout(timer);
          pendingMessages.delete(timer);
        }
      }
      return;
    }

    if (type === 'FETCH_DATE') {
      const mode = payload.mode || 'executors';
      const dateYMD = payload.dateYMD || new Date().toISOString().slice(0, 10);

      if (payload.includeDay !== false) {
        emitRuntimeMessage({
          type: 'LIVE_LOG',
          payload: {
            time: new Date().toLocaleTimeString('ru-RU', { hour12: false }) + '.000',
            level: 'info',
            message: `[Preview Mock] Загрузка данных виджета [${mode}] за ${dateYMD}`,
            details: null
          }
        }, payload.requestId, true);

        const items = buildSampleDocs(dateYMD, mode === 'registrars' ? 32 : 40, mode === 'registrars' ? 'ASSIGNED' : 'CLOSED');
        previewProgress(mode,payload.requestId,items.length);
        if (mode === 'registrars') {
          const results = ['Направлен исходящий документ - ЭЗП', 'Передан на исполнение', ''];
          items.forEach((doc, index) => { doc.resultName = results[index % results.length]; });
        }

        emitRuntimeMessage({
          type: 'LIVE_RESULT',
          payload: {
            mode,
            requestId: payload.requestId, targetDate: dateYMD,
            fetchedAt: new Date().toISOString(),
            totalScanned: items.length,
            items
          }
        }, payload.requestId, true);
        if (mode === 'executors') {
          emitRuntimeMessage({
            type: 'CLOSED_INTERNAL_REQUESTS_RESULT',
            payload: { requestId: payload.requestId, closedInternalRequests: buildInternalRequests(dateYMD, 4, 'CLOSED', 95000), error: '' }
          }, payload.requestId, true);
        }
      }
      if (mode === 'executors' && payload.includeQueues !== false) {
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
        cachedAssigned = cachedAssigned || buildSampleDocs(today, 9, 'ASSIGNED', today);
        previewProgress(mode,payload.requestId,cachedAssigned.length,'ASSIGNED');
        for (const status of ['ASSIGNED','ON_HOLD']) emitRuntimeMessage({
          type:'EXECUTOR_SECTION_PROGRESS',payload:{requestId:payload.requestId,status,state:'done',docs:status==='ASSIGNED'?cachedAssigned:[],fetchedAtIso:new Date().toISOString()}
        },payload.requestId);
        emitRuntimeMessage({
          type: 'EXECUTOR_WORKLOAD_RESULT',
          payload: {
            requestId: payload.requestId, assignedDocs: cachedAssigned, onHoldDocs: [],
            internalRequestsInWork: buildInternalRequests(today, 3, 'ASSIGNED', 95100),
            internalRequestsOnHold: buildInternalRequests(today, 2, 'ON_HOLD', 95200),
            fetchedAtIso: new Date().toISOString(), error: ''
          }
        }, payload.requestId);
      }
      return;
    }

    if (type === 'FETCH_DUE_DATE') {
      const dueDateYMD = payload.dueDateYMD || new Date().toISOString().slice(0, 10);
      if (payload.overdue) cachedOverdue = buildSampleDocs(dueDateYMD, 6, 'CREATED', dueDateYMD);
      else cachedDueToday = buildSampleDocs(dueDateYMD, 8, 'ACKNOWLEDGED', dueDateYMD);
      previewProgress('deadlines',payload.requestId,(payload.overdue?cachedOverdue:cachedDueToday).length);
      emitRuntimeMessage({
        type: 'DUE_DATE_RESULT',
        payload: {
          requestId: payload.requestId, dueDateYMD,
          dueTodayDocs: payload.overdue ? cachedOverdue : cachedDueToday
        }
      }, payload.requestId, true);
      return;
    }

    if (type === 'SEARCH_OPERATORS') {
      const q = String(payload.query || '').trim().toLowerCase();
      const items = MOCK_OPERATORS.filter(
        (op) => !q || op.fullName.toLowerCase().includes(q) || op.upn.toLowerCase().includes(q)
      ).map((op) => ({ id: op.id, fullName: op.fullName, upn: op.upn }));

      emitRuntimeMessage({
        type: 'SEARCH_OPERATORS_RESULT',
        payload: {
          section: payload.section,
          query: payload.query,
          items
        }
      });
      return;
    }

    if (type === 'ASSIGN_TICKETS') {
      const { section, alertIds = [], operator } = payload;
      const matchedOp = MOCK_OPERATORS.find((o) => o.id === Number(operator && operator.id)) || MOCK_OPERATORS[0];
      emitRuntimeMessage({
        type: 'ASSIGN_TICKETS_RESULT',
        payload: {
          section,
          operator,
          operatorInfo: {
            operatorId: matchedOp.id,
            fullName: matchedOp.fullName,
            groupId: String(matchedOp.id),
            groupName: matchedOp.groupName,
            currentStatus: matchedOp.currentStatus,
            statusSetAt: matchedOp.statusSetAt
          },
          succeededAlertIds: alertIds,
          failedItems: []
        }
      });
    }
  }

  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  if (origFetch) {
    window.fetch = async function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('chatzone.o3t.ru/api/v4/posts')) {
        await new Promise((r) => setTimeout(r, 150));
        return new Response(JSON.stringify({ id: 'mock_post_' + Date.now(), status: 'OK' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return origFetch(input, init);
    };
  }

  window.chrome = {
    runtime: {
      getManifest: () => ({ version: '3.1.25', name: 'Ozon Банк · СЭД Онлайн-Дашборд' }),
      getURL: (path) => path,
      reload: () => window.location.reload(),
      onMessage: {
        addListener: (fn) => {
          if (typeof fn === 'function') listeners.push(fn);
        }
      },
      sendMessage: async () => ({ ok: true })
    },
    cookies: {
      get: async () => ({ name: 'MMCSRF', value: 'demo' })
    },
    tabs: {
      query: async () => new URLSearchParams(location.search).get("sed") === "missing" ? [] : [{ id: 1, url: 'https://crm.bank.ozon.ru/sed' }],
      sendMessage: async (tabId, messagePayload) => {
        handleInjectorMessage(messagePayload);
        return { ok: true };
      },
      create: ({ url }) => {
        if (url) window.location.href = url;
      }
    },
    scripting: {
      executeScript: async () => [{}]
    },
    sidePanel: {
      setPanelBehavior: async () => {}
    }
  };
})();
