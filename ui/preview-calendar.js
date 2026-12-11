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
