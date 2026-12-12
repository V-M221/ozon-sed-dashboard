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
