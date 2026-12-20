'use strict';

function season(month) {
  if (month < 2 || month === 11) return 'winter';
  if (month < 5) return 'spring';
  if (month < 8) return 'summer';
  return 'autumn';
}

// A room or controller reading can be available before the first complete turn.
function hasData(state) {
  return !!state && (state.rooms.length > 0 ||
    [state.indoor, state.target, state.outdoor, state.control, state.setpoint, state.battery, state.signal].some(Number.isFinite));
}

function onHomeyReady(Homey) {
  Homey.ready();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => start(Homey), { once: true });
  } else start(Homey);
}

function start(Homey) {
  const el = id => document.getElementById(id);
  const t = key => Homey.__('widget.' + key);
  const locale = t('locale');
  const degrees = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
  const temp = n => Number.isFinite(n) ? degrees.format(n) + '°' : '—';
  const pct = n => Number.isFinite(n) ? percent.format(n / 100) : '—';
  const pages = Array.from(document.querySelectorAll('section'));
  const dots = Array.from(document.querySelectorAll('nav button'));
  const system = Homey.getSettings().system?.id;
  const query = '?system=' + encodeURIComponent(system);
  let page = 0;
  let state;
  let pending = false;
  let disconnected = false;

  document.documentElement.lang = locale;
  document.querySelectorAll('[data-i18n]').forEach(node => { node.textContent = t(node.dataset.i18n); });
  document.querySelectorAll('[data-label]').forEach(node => node.setAttribute('aria-label', t(node.dataset.label)));

  function showPage(index) {
    page = Math.max(0, Math.min(index, pages.length - 1));
    document.body.dataset.page = page;
    const visible = hasData(state);
    pages.forEach((section, i) => { section.hidden = i !== page || !visible; });
    el('empty').hidden = visible;
    dots.forEach((dot, i) => {
      if (i === page) dot.setAttribute('aria-current', 'page');
      else dot.removeAttribute('aria-current');
    });
  }

  dots.forEach((dot, i) => { dot.onclick = () => showPage(i); });
  el('badge').onclick = () => showPage(2);
  document.addEventListener('keydown', event => {
    if (event.target === el('factor') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    showPage(page + (event.key === 'ArrowLeft' ? -1 : 1));
    dots[page].focus();
  });
  let origin;
  document.addEventListener('touchstart', event => {
    origin = event.target === el('factor') ? null : event.touches[0];
  }, { passive: true });
  document.addEventListener('touchend', event => {
    if (!origin) return;
    const dx = event.changedTouches[0].clientX - origin.clientX;
    const dy = event.changedTouches[0].clientY - origin.clientY;
    if (Math.abs(dx) > Math.max(36, Math.abs(dy) * 1.4)) showPage(page + (dx < 0 ? 1 : -1));
  }, { passive: true });

  function renderRooms(rooms) {
    const list = el('roomList');
    const rows = el('sensorRows');
    rows.replaceChildren();
    if (!rooms.length) list.textContent = t('noRooms');
    else if (!list.children.length) list.textContent = '';
    while (list.children.length > rooms.length) list.lastElementChild.remove();
    rooms.forEach((room, i) => {
      if (!list.children[i]) list.append(el('roomRow').content.cloneNode(true));
      const row = list.children[i];
      const name = room.name || t('room') + ' ' + (i + 1);
      row.querySelector('.name').textContent = name;
      row.querySelector('strong').textContent = temp(room.temperature);
      row.querySelector('.humidity span').textContent = pct(room.humidity);
      row.querySelector('.humidity').setAttribute('aria-label', t('humidity') + ' ' + pct(room.humidity));
      const button = row.querySelector('button');
      button.setAttribute('aria-label', name + ', ' + t('regulation'));
      button.setAttribute('aria-checked', String(room.active));
      button.disabled = typeof room.active !== 'boolean' || !room.id;
      button.onclick = () => send('room', !room.active, room.id);
      if (room.paired) {
        const tr = rows.insertRow();
        for (const text of [name, pct(room.battery), pct(room.signal)]) tr.insertCell().textContent = text;
      }
    });
    el('sensors').hidden = !rows.children.length;
  }

  function render() {
    const background = season(new Date().getMonth());
    document.body.dataset.season = background;
    document.body.style.setProperty('--photo', 'url("backgrounds/' + background + '.jpg")');
    showPage(page);
    const stale = disconnected || state?.stale;
    el('empty').textContent = t(!system ? 'choose' : state === null || stale ? 'unavailable' : 'waiting');
    el('stamp').classList.toggle('stale', !!stale);
    el('stamp').textContent = state?.updatedAt
      ? t(stale ? 'stale' : 'updated') + ' ' + clock.format(state.updatedAt) : '—';
    el('refresh').disabled = !state;
    if (!el('empty').hidden) return;

    for (const id of ['indoor', 'target', 'outdoor', 'control', 'setpoint']) el(id).textContent = temp(state[id]);
    el('minus').disabled = !Number.isFinite(state.target) || state.target <= state.min;
    el('plus').disabled = !Number.isFinite(state.target) || state.target >= state.max;
    el('planned').toggleAttribute('hidden', state.planning !== true);
    el('badge').classList.toggle('on', state.priceEnabled === true);
    el('priceState').textContent = t(state.priceEnabled == null ? 'price' : state.priceEnabled ? 'priceOn' : 'priceOff');
    renderRooms(state.rooms);

    el('enabled').hidden = typeof state.priceEnabled !== 'boolean';
    el('unknownPrice').hidden = !el('enabled').hidden;
    el('enabled').setAttribute('aria-checked', String(state.priceEnabled === true));
    el('factor').hidden = !Number.isFinite(state.factor);
    el('factor').value = state.factor;
    el('percent').textContent = pct(state.factor);
    el('planning').textContent = state.planning == null ? '—' : t(state.planning ? 'active' : 'inactive');
    el('nextPlan').textContent = state.nextPlan
      ? [t('next'), date.format(state.nextPlan), clock.format(state.nextPlan)].join(' ') : '';

    for (const id of ['battery', 'signal']) {
      el(id).textContent = pct(state[id]);
      el(id + 'Bar').style.width = (state[id] ?? 0) + '%';
    }
  }

  async function send(action, value, room) {
    if (pending) return;
    pending = true;
    el('error').hidden = true;
    document.body.setAttribute('aria-busy', 'true');
    el('stamp').textContent = t(action === 'refresh' ? 'refreshing' : 'saving');
    try {
      state = await Homey.api('POST', '/command' + query, { action, value, room });
      disconnected = false;
    } catch {
      if (action === 'refresh') disconnected = true;
      el('error').textContent = t(action === 'refresh' ? 'refreshError' : 'commandError');
      el('error').hidden = false;
    } finally {
      pending = false;
      document.body.removeAttribute('aria-busy');
      render();
    }
  }

  function adjust(direction) {
    const { target, min, max, step } = state;
    const current = (target - min) / step;
    const index = direction > 0 ? Math.floor(current) + 1 : Math.ceil(current) - 1;
    send('target', Math.max(min, Math.min(max, min + index * step)));
  }
  el('minus').onclick = () => adjust(-1);
  el('plus').onclick = () => adjust(1);
  el('enabled').onclick = () => send('price', !state.priceEnabled);
  el('factor').oninput = event => { el('percent').textContent = pct(event.target.valueAsNumber); };
  el('factor').onchange = event => send('factor', event.target.valueAsNumber);
  el('refresh').onclick = () => send('refresh');
  el('error').onclick = () => { el('error').hidden = true; };
  el('sensors').ontoggle = event => {
    if (event.target.open) event.target.scrollIntoView({ block: 'start' });
  };

  // Read only the app's in-memory snapshot while the dashboard is visible.
  async function read() {
    if (document.hidden || pending || el('factor').matches(':active')) return;
    try {
      state = await Homey.api('GET', '/state' + query);
      disconnected = false;
    } catch {
      disconnected = true;
    }
    render();
  }

  render();
  if (!system) return;
  read();
  setInterval(read, 30000);
  document.addEventListener('visibilitychange', read);
}
