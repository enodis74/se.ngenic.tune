'use strict';

function season(month) {
  if (month < 2 || month === 11) return 'winter';
  if (month < 5) return 'spring';
  if (month < 8) return 'summer';
  return 'autumn';
}

// A room or controller reading can be available before the first complete turn.
function hasData(state) {
  return !!state && (state.rooms.length > 0 || state.tracks?.length > 0 ||
    [state.indoor, state.target, state.outdoor, state.control, state.setpoint, state.battery, state.signal].some(Number.isFinite));
}

function phaseLoad(current, fuse) {
  if (!Number.isFinite(current) || !Number.isFinite(fuse) || fuse <= 0) return null;
  const load = Math.abs(current) / fuse;
  return { width: Math.min(100, load * 100), level: load > 1 ? 'over' : load >= 0.8 ? 'near' : 'normal' };
}

function powerLabel(track) {
  if (track.kind === 'opto') return 'power';
  if (track.power > 0) return 'gridImport';
  if (track.power < 0) return 'gridExport';
  return 'netPower';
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
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const amount = (n, unit = '') => Number.isFinite(n) ? number.format(n) + unit : '—';
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
  const temp = n => Number.isFinite(n) ? degrees.format(n) + '°' : '—';
  const pct = n => Number.isFinite(n) ? percent.format(n / 100) : '—';
  const pager = document.querySelector('main');
  const pages = Array.from(pager.querySelectorAll('section'));
  const dots = Array.from(document.querySelectorAll('nav button'));
  const system = Homey.getSettings().system?.id;
  const query = '?system=' + encodeURIComponent(system);
  let page = 0;
  let state;
  let track;
  let pending = false;
  let disconnected = false;

  document.documentElement.lang = locale;
  document.querySelectorAll('[data-i18n]').forEach(node => { node.textContent = t(node.dataset.i18n); });
  document.querySelectorAll('[data-label]').forEach(node => node.setAttribute('aria-label', t(node.dataset.label)));

  function renderPage(index) {
    const count = track ? pages.length : pages.length - 1;
    page = Math.max(0, Math.min(index, count - 1));
    document.body.dataset.page = page;
    pages.forEach((section, i) => { section.inert = i !== page; });
    dots.forEach((dot, i) => {
      if (i === page) dot.setAttribute('aria-current', 'page');
      else dot.removeAttribute('aria-current');
    });
    const energy = pages[page].id === 'energy';
    const updatedAt = energy ? track.updatedAt : state?.updatedAt;
    const stale = disconnected || (!energy && state?.stale);
    el('stamp').classList.toggle('stale', !!stale);
    el('stamp').textContent = updatedAt ? t(stale ? 'stale' : 'updated') + ' ' + clock.format(updatedAt) : '—';
    el('refresh').setAttribute('aria-label', t(energy ? 'readTrack' : 'refresh'));
  }

  function showPage(index) {
    pager.scrollTo({ left: index * pager.clientWidth });
  }

  // Keep the footer on the current page until the browser finishes snapping.
  const scrollEvent = 'onscrollend' in pager ? 'scrollend' : 'scroll';
  pager.addEventListener(scrollEvent, () => {
    const width = pager.clientWidth;
    const index = Math.round(pager.scrollLeft / width);
    if (index !== page && Math.abs(pager.scrollLeft - index * width) < 1) renderPage(index);
  });

  dots.forEach((dot, i) => { dot.onclick = () => showPage(i); });
  el('badge').onclick = () => showPage(2);
  document.addEventListener('keydown', event => {
    if (event.target.matches('input, select') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const next = page + (event.key === 'ArrowLeft' ? -1 : 1);
    if (!dots[next] || dots[next].hidden) return;
    showPage(next);
    dots[next].focus();
  });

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
      const tr = rows.insertRow();
      for (const text of [name, pct(room.battery), pct(room.signal)]) tr.insertCell().textContent = text;
    });
    el('sensors').hidden = !rows.children.length;
  }

  function renderEnergy() {
    const select = el('trackSelect');
    const tracks = state?.tracks ?? [];
    track = tracks.find(item => item.id === select.value) ?? tracks[0];
    el('energyDot').hidden = el('powerSummary').hidden = !track;
    el('climate').classList.toggle('withPower', !!track);
    if (!track) return;

    const han = track.kind === 'han';
    const model = item => item.kind === 'han' ? 'HAN' : 'Opto';
    el('energy').classList.toggle('opto', !han);
    el('trackName').textContent = 'Track ' + model(track);
    el('trackName').hidden = tracks.length > 1;
    select.hidden = tracks.length === 1;
    // Paired meters of the same model can share the Tune's default name.
    select.replaceChildren(...tracks.map((item, i) => new Option(
      (i + 1) + '. ' + model(item) + ' · ' + item.name, item.id,
    )));
    select.value = track.id;
    el('direction').textContent = t(powerLabel(track));
    el('power').textContent = el('climatePower').textContent = amount(track.power, ' W');

    el('phases').hidden = !han;
    if (han) {
      el('fuse').textContent = amount(state.mainFuseSize, ' A');
      document.querySelectorAll('.phase').forEach((row, i) => {
        const current = track.currents[i];
        const load = phaseLoad(current, state.mainFuseSize);
        row.querySelector('strong').textContent = amount(current, ' A');
        row.querySelector('.track').hidden = !load;
        if (load) {
          const bar = row.querySelector('.track div');
          bar.style.width = load.width + '%';
          bar.dataset.level = load.level;
        }
      });
    }

    el('totalsTime').textContent = track.energyUpdatedAt ? clock.format(track.energyUpdatedAt) : '—';
    document.querySelectorAll('#totals tbody tr').forEach((row, i) => {
      row.cells[1].textContent = amount(track.imported[i]);
      row.cells[2].textContent = amount(track.exported?.[i]);
    });
    el('trackBattery').hidden = han;
    for (const [id, value] of [['trackBattery', track.battery], ['trackSignal', track.signal]]) {
      el(id).querySelector('strong').textContent = pct(value);
      el(id).querySelector('.track div').style.width = (value ?? 0) + '%';
    }
  }

  function render() {
    const background = season(new Date().getMonth());
    document.body.dataset.season = background;
    document.body.style.setProperty('--photo', 'url("backgrounds/' + background + '.jpg")');
    renderEnergy();
    const visible = hasData(state);
    el('empty').hidden = visible;
    pages.forEach(section => { section.hidden = !visible || (section.id === 'energy' && !track); });
    renderPage(visible ? page : 0);
    const stale = disconnected || state?.stale;
    el('empty').textContent = t(!system ? 'choose' : state === null || stale ? 'unavailable' : 'waiting');
    el('refresh').disabled = !state;
    if (!visible) return;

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
  el('trackSelect').onchange = render;
  el('refresh').onclick = () => pages[page].id === 'energy' ? read() : send('refresh');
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
