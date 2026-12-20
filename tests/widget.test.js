'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const Client = require('../.homeybuild/lib/NgenicTunesClient');
const { command, getState } = require('../.homeybuild/widgets/tune/api');
const { createDevice, loadModule } = require('./device-fixture');

const view = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../widgets/tune/public/widget.js'), 'utf8'), view);

test('seasonal backgrounds follow the local calendar including the December boundary', () => {
  assert.deepEqual(Array.from({ length: 12 }, (_, month) => view.season(month)), [
    'winter', 'winter', 'spring', 'spring', 'spring', 'summer',
    'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter',
  ]);
});

test('only signed HAN power indicates grid direction', () => {
  for (const [power, label] of [[3200, 'gridImport'], [-500, 'gridExport'], [0, 'netPower'], [null, 'netPower']]) {
    assert.equal(view.powerLabel({ kind: 'han', power }), label);
    assert.equal(view.powerLabel({ kind: 'opto', power }), 'power');
  }
});

test('phase bars require both readings and use the same main fuse scale', () => {
  for (const fuse of [undefined, null, 0, -16, '16']) assert.equal(view.phaseLoad(5, fuse), null);
  assert.equal(view.phaseLoad(null, 20), null);
  for (const [current, width, level] of [[0, 0, 'normal'], [10, 50, 'normal'], [16, 80, 'near'],
    [20, 100, 'near'], [22, 100, 'over']]) {
    assert.deepEqual({ ...view.phaseLoad(current, 20) }, { width, level });
  }
});

async function setup(t, pairSensor = true) {
  const calls = [];
  const rooms = [
    { nodeUuid: 'a', name: 'Kitchen', activeControl: false, targetTemperature: 18 },
    { nodeUuid: 'b', name: 'Office', activeControl: true, targetTemperature: 21 },
  ];
  const controlSettings = { controlOnSpotPrice: true, spotPriceFactorIndex: 50 };
  const setpointSchedules = [];
  const metadata = { rooms, controlSettings, setpointSchedules };
  const values = {
    process_value_C: 22, setpoint_value_C: 23, control_value_C: 19,
    power_kW: 1.5, produced_power_kW: 0.5, L1_current_A: 0, L2_current_A: 18.5,
  };
  const readings = { temperature_C: { c: 0, a: 20 }, humidity_relative_percent: { a: 36 } };
  t.mock.method(Client, 'sendHttpRequest', async (url, method, token, body, query) => {
    const path = url.slice(Client.API_URL.length);
    calls.push({ method, path, body });
    if (method === 'PUT') {
      if (path === '/house/rooms') rooms.splice(0, rooms.length, ...structuredClone(body));
      return;
    }
    if (path === '/house' || path === '/second') return metadata;
    if (path === '/house/rooms') return structuredClone(rooms);
    if (path === '/house/controlsettings') return { ...controlSettings };
    if (path.endsWith('/nodestatus')) return [
      { nodeUuid: 'c', battery: 0, maxBattery: 4 },
      { nodeUuid: 'a', battery: 3, maxBattery: 4, radioStatus: 0, maxRadioStatus: 2 },
      { nodeUuid: 'b', battery: 0, maxBattery: 4, radioStatus: 1, maxRadioStatus: 0 },
      { nodeUuid: 'han', radioStatus: 3, maxRadioStatus: 4 },
      { nodeUuid: 'opto', battery: 3, maxBattery: 4, radioStatus: 1, maxRadioStatus: 2 },
    ];
    if (path.endsWith('/measurements/latest')) {
      const nodes = path.startsWith('/second/') ? { a: 16 } : readings[query.type];
      return Object.entries(nodes).map(([uuid, value]) => ({ uuid, measurementType: query.type, measurement: { value } }));
    }
    if (path.endsWith('/latest')) return { value: path.startsWith('/second/') ? 16 : values[query.type] };
    if (query?.from) {
      const totals = query.type === 'energy_kWH' ? { day: 1.5, month: 120, year: 420 } : { day: 0, year: 11 };
      return [{ value: totals[query.from] }];
    }
    throw new Error('Unexpected request: ' + path);
  });

  const App = loadModule('app.js', Client);
  const app = new App();
  const actions = {};
  const devices = {};
  let autocomplete, tick, track;
  app.log = () => {};
  app.homey = {
    app, settings: { get: () => 'fake', on() {} },
    drivers: { getDriver: id => ({ getDevices: () => devices[id] ?? [] }) },
    flow: { getActionCard: id => ({ registerRunListener(fn) { actions[id] = fn; } }) },
    dashboards: { getWidget: id => {
      assert.equal(id, 'tune');
      return { registerSettingAutocompleteListener(key, fn) {
        assert.equal(key, 'system');
        autocomplete = fn;
      } };
    } },
    setInterval(fn, ms) { if (ms === 45000) track = fn; },
    setTimeout(fn) { tick = fn; return fn; },
    clearTimeout() { tick = undefined; },
  };
  await app.onInit();
  Object.assign(app.timeSupport, {
    inPlanningPeriod: () => false,
    getStartOfDayInUTC: () => 'day', getStartOfMonthInUTC: () => 'month', getStartOfYearInUTC: () => 'year',
  });
  async function add(driver, data, name) {
    const device = createDevice(driver, Client, { app, data, name });
    await device.onInit();
    (devices[driver] ??= []).push(device);
    return device;
  }
  const tune = await add('tune', { id: 'house', controllerId: 'c' }, 'House');
  const sensor = pairSensor && await add('sensor', { id: 'a', tuneId: 'house' }, 'Kitchen');
  const context = system => ({ homey: app.homey, query: { system } });
  const state = (id = 'house') => getState(context(id));
  const run = body => command({ ...context('house'), body });
  return {
    actions, add, autocomplete, calls, metadata, readings, rooms, run, sensor, setpointSchedules, state,
    tick: () => tick?.(), track, tune, values,
  };
}

test('HAN snapshots follow Track polling independently of climate and energy totals', async t => {
  const { add, calls, metadata, state, tick, track, values } = await setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  metadata.buildingInfo = { mainFuseSize: 16 };
  await tick();
  const climate = await state();
  assert.deepEqual(climate.tracks, []);
  assert.equal(climate.mainFuseSize, 16);
  assert.equal(calls.splice(0).length, 7);
  now += 1000;
  await add('track-han', { id: 'han', tuneId: 'house' }, 'Grid');
  const [initial] = (await state()).tracks;
  assert.deepEqual(initial, {
    id: 'han', name: 'Grid', kind: 'han', power: 1000, signal: 75, currents: [0, 18.5, null],
    imported: [1.5, 120, 420], exported: [0, null, 11], updatedAt: now, energyUpdatedAt: now,
  });
  assert.equal(calls.splice(0).length, 14);
  for (const [production, watts] of [[2, -500], [1.5, 0], [null, null]]) {
    values.produced_power_kW = production;
    now += 45000;
    await track();
    const snapshot = await state();
    assert.equal(snapshot.updatedAt, climate.updatedAt);
    assert.deepEqual(snapshot.tracks, [{ ...initial, power: watts, updatedAt: now }]);
    assert.equal(calls.splice(0).length, 5);
  }
});

test('Opto omits phase and export data and each Tune lists only its own Tracks', async t => {
  const { add, calls, state } = await setup(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await add('track-opto', { id: 'opto', tuneId: 'house' }, 'Heat');
  assert.deepEqual((await state()).tracks, [{
    id: 'opto', name: 'Heat', kind: 'opto', power: 1500, imported: [1.5, 120, 420],
    signal: 50, battery: 75, updatedAt: now, energyUpdatedAt: now,
  }]);
  await add('track-han', { id: 'han', tuneId: 'house' });
  await add('tune', { id: 'second', controllerId: 'c' });
  await add('track-opto', { id: 'remote', tuneId: 'second' });
  assert.equal(calls.splice(0).length, 6 + 14 + 6);
  assert.deepEqual(Object.fromEntries((await state()).tracks.map(d => [d.id, d.power])), { han: 1000, opto: 1500 });
  assert.deepEqual((await state('second')).tracks.map(d => d.id), ['remote']);
  assert.equal(calls.length, 0);
});

test('absent and invalid main fuse ratings stay unavailable without extra requests', async t => {
  const { calls, metadata, state, tick } = await setup(t);
  await tick();
  assert.equal((await state()).mainFuseSize, null);
  for (const mainFuseSize of [0, -16, '16']) {
    metadata.buildingInfo = { mainFuseSize };
    await tick();
    assert.equal((await state()).mainFuseSize, null);
  }
  assert.equal(calls.length, 7 + 3 * 6);
});

test('widget selection and cached reads stay local across multiple systems and removal', async t => {
  const { add, autocomplete, calls, state, tick, tune, sensor, run } = await setup(t);
  const second = await add('tune', { id: 'second', controllerId: 'c' }, 'Cabin');
  assert.equal((await autocomplete('cab', {}))[0].id, 'second');
  assert.equal(await state(''), null);
  assert.equal(await state('unknown'), null);
  assert.equal((await state()).updatedAt, null);
  assert.equal(calls.length, 0);
  await tick();
  await tick();
  assert.equal(calls.splice(0).length, 7 + 7);
  const views = await Promise.all([state(), state('second'), state()]);
  assert.deepEqual(views.map(view => view.indoor), [22, 16, 22]);
  assert.deepEqual(views.map(view => view.rooms[0].temperature), [20, 16, 20]);
  assert.deepEqual(views.map(view => view.rooms[0].humidity), [36, 16, 36]);
  await tune.onDeleted();
  assert.equal(await state(), null);
  await assert.rejects(run({ action: 'refresh' }));
  assert.equal((await autocomplete('', {})).length, 1);
  await sensor.onDeleted();
  await second.onDeleted();
  await tick();
  assert.equal(await state('second'), null);
  assert.equal(calls.length, 0);
});

test('a failed initial humidity read leaves Tune and sensor readings visible without a success time', async t => {
  const { sensor, state, tick } = await setup(t);
  assert.equal(view.hasData(await state()), false);
  const latest = Client.getLatestMeasurements;
  const failure = t.mock.method(Client, 'getLatestMeasurements', async (system, type) => {
    if (type === 'humidity_relative_percent') throw new Error('offline');
    return latest(system, type);
  });
  await tick();
  const partial = await state();
  assert.equal(sensor.errors.length, 1);
  assert.equal(view.hasData(partial), true);
  assert.equal(partial.updatedAt, null);
  assert.equal(partial.stale, true);
  assert.deepEqual([partial.priceEnabled, partial.factor], [true, 50]);
  assert.deepEqual([partial.indoor, partial.target, partial.outdoor], [22, 21, 0]);
  assert.deepEqual([partial.rooms[0].temperature, partial.rooms[0].humidity], [20, null]);

  failure.mock.restore();
  await tick();
  const recovered = await state();
  assert.ok(Number.isFinite(recovered.updatedAt));
  assert.equal(recovered.rooms[0].humidity, 36);
  assert.equal(recovered.stale, false);
});

test('room snapshots switch between raw and published readings as sensors are paired and removed', async t => {
  const { add, calls, readings, rooms, state, tick } = await setup(t, false);
  rooms.push({ nodeUuid: 'd', name: 'Hall', activeControl: true });
  readings.temperature_C.b = 0;
  readings.humidity_relative_percent.b = 0;
  readings.temperature_C.d = 19;
  await tick();
  assert.equal(calls.splice(0).length, 7);
  const raw = (await state()).rooms;
  assert.deepEqual(raw, [
    { id: 'a', name: 'Kitchen', paired: false, active: false, temperature: 20, humidity: 36, battery: 75, signal: 0 },
    { id: 'b', name: 'Office', paired: false, active: true, temperature: 0, humidity: 0, battery: 0, signal: null },
    { id: 'd', name: 'Hall', paired: false, active: true, temperature: 19, humidity: null, battery: null, signal: null },
  ]);
  const a = await add('sensor', { id: 'a', tuneId: 'house' });
  await a.setSettings({ temperature_offset: 1.5, humidity_offset: -2 });
  const pending = (await state()).rooms[0];
  assert.equal(pending.paired, true);
  assert.deepEqual([pending.temperature, pending.humidity], [null, null]);
  assert.equal(calls.length, 0);
  await tick();
  assert.equal(calls.splice(0).length, 7);
  const adjusted = { ...raw[0], paired: true, temperature: 21.5, humidity: 34 };
  for (let i = 0; i < 50; i++) {
    assert.deepEqual((await state()).rooms, [adjusted, raw[1], raw[2]]);
  }
  assert.equal(calls.length, 0);

  await add('sensor', { id: 'b', tuneId: 'house' });
  await add('sensor', { id: 'd', tuneId: 'house' });
  await tick();
  assert.equal(calls.splice(0).length, 7);
  const paired = [adjusted, { ...raw[1], paired: true }, { ...raw[2], paired: true }];
  assert.deepEqual((await state()).rooms, paired);
  await a.onDeleted();
  assert.deepEqual((await state()).rooms, [raw[0], paired[1], paired[2]]);
  assert.equal(calls.length, 0);
});

test('pairing an inactive room keeps its confirmed participation across settings, Flows and removal', async t => {
  const { actions, add, calls, state, tick } = await setup(t, false);
  await tick();
  calls.length = 0;
  const sensor = await add('sensor', { id: 'a', tuneId: 'house' });
  await sensor.setSettings({ active_control: true }); // Homey pairing default
  const active = async () => (await state()).rooms[0].active;
  assert.equal(await active(), false);
  assert.equal(calls.length, 0);

  assert.equal(await actions.activate_sensor({ device: sensor }), true);
  assert.equal(await active(), true);
  await sensor.onSettings({ changedKeys: ['active_control'], newSettings: { active_control: false } });
  await sensor.setSettings({ active_control: false });
  assert.equal(await active(), false);
  assert.equal(await actions.activate_sensor({ device: sensor }), true);
  await sensor.onDeleted();
  assert.equal(await active(), true);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'PUT', 'GET', 'PUT', 'GET', 'PUT']);
});

test('adding Tune to paired sensors shows only confirmed spot price settings', async t => {
  const { actions, add, calls, metadata, state, tick, tune } = await setup(t);
  await tune.onDeleted();
  await tick(); // The sensor-only turn provides rooms without Tune control settings.
  calls.length = 0;
  const added = await add('tune', tune.getData());
  await added.setSettings({ control_on_spot_price: true, spot_price_factor_index: 50 });
  const price = async () => {
    const snapshot = await state();
    assert.ok(view.hasData(snapshot));
    return [snapshot.priceEnabled, snapshot.factor];
  };
  assert.deepEqual(await price(), [null, null]);
  assert.equal(calls.length, 0);
  assert.equal(await actions.deactivate_control_on_spot_price({ device: added }), true);
  assert.deepEqual(await price(), [false, null]);
  assert.deepEqual(calls.splice(0).map(c => c.method), ['PUT']);

  Object.assign(metadata.controlSettings, { controlOnSpotPrice: false, spotPriceFactorIndex: 15 });
  await tick();
  assert.deepEqual(await price(), [false, 15]);
  assert.equal(calls.splice(0).length, 7);
  await added.onSettings({ changedKeys: ['spot_price_factor_index'], newSettings: { spot_price_factor_index: 0 } });
  await added.setSettings({ spot_price_factor_index: 0 });
  assert.deepEqual(await price(), [false, 0]);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'PUT']);
});

test('widget uses published offsets, preserves zero and leaves absent readings unavailable', async t => {
  const { add, sensor, state, tick, calls } = await setup(t);
  const outdoor = await add('outdoor-sensor', { id: 'c', tuneId: 'house' });
  await outdoor.setSettings({ temperature_offset: -2 });
  await sensor.setSettings({ temperature_offset: 1.5, humidity_offset: -2 });
  await tick();
  const view = await state();
  assert.deepEqual([view.indoor, view.target, view.control, view.setpoint, view.outdoor], [22, 21, 19, 23, -2]);
  assert.deepEqual([view.min, view.max, view.step], [12, 25, 0.5]);
  assert.deepEqual([view.battery, view.signal, view.planning, view.nextPlan], [0, null, false, null]);
  const [paired, unpaired] = view.rooms;
  assert.deepEqual([paired.name, paired.temperature, paired.humidity, paired.active], ['Kitchen', 21.5, 34, false]);
  assert.deepEqual([unpaired.name, unpaired.temperature, unpaired.humidity, unpaired.active], ['Office', null, null, true]);
  await outdoor.onDeleted();
  assert.equal((await state()).outdoor, 0);
  assert.equal(calls.length, 7);
});

test('widget next planning time excludes past starts and ambiguous local timestamps', async t => {
  const { setpointSchedules, state, tick } = await setup(t);
  t.mock.method(Date, 'now', () => Date.UTC(2025, 0, 1));
  for (const startTime of ['2024-12-31T12:00Z', '2025-01-02T10:00', '2025-01-04T12:00Z', '2025-01-03T10:00+01:00']) {
    setpointSchedules.push({ startTime, endTime: startTime.slice(0, 10) + 'T13:00Z' });
  }
  await tick();
  assert.equal((await state()).nextPlan, Date.UTC(2025, 0, 3, 9));
});

test('widget commands validate the shared target, room participation and spot price settings', async t => {
  const { actions, calls, rooms, run, sensor, state, tick, tune } = await setup(t);
  await tick();
  const updated = (await state()).updatedAt;
  calls.length = 0;
  for (const body of [{ action: 'target', value: 26 }, { action: 'target', value: 21.2 },
    { action: 'factor', value: 101 }, { action: 'room', value: true, room: 'missing' }]) {
    await assert.rejects(run(body));
  }
  assert.equal(calls.length, 0);
  await assert.rejects(run({ action: 'room', value: false, room: 'b' }));
  assert.deepEqual(calls.splice(0).map(c => c.method), ['GET']);
  const expected = rooms.map(r => ({ ...r, targetTemperature: 22.5 }));
  assert.equal((await run({ action: 'target', value: 22.5 })).target, 22.5);
  assert.deepEqual(calls.splice(0), [
    { method: 'GET', path: '/house/rooms', body: undefined },
    { method: 'PUT', path: '/house/rooms', body: expected },
  ]);
  const activated = await run({ action: 'room', value: true, room: 'a' });
  assert.equal(activated.rooms[0].active, true);
  assert.equal(sensor.getSetting('active_control'), true);
  assert.deepEqual(calls.at(-1).body, expected.map(r => ({ ...r, activeControl: true })));
  const view = await run({ action: 'room', value: false, room: 'b' });
  assert.equal(view.rooms[1].active, false);
  calls.length = 0;
  assert.equal((await run({ action: 'price', value: false })).priceEnabled, false);
  assert.equal((await run({ action: 'factor', value: 75 })).factor, 75);
  assert.deepEqual(structuredClone(calls), [
    { method: 'PUT', path: '/house/controlsettings', body: { controlOnSpotPrice: false } },
    { method: 'PUT', path: '/house/controlsettings', body: { spotPriceFactorIndex: 75 } },
  ]);
  assert.equal(tune.getSetting('control_on_spot_price'), false);
  assert.equal(tune.getSetting('spot_price_factor_index'), 75);
  assert.equal(await actions.activate_control_on_spot_price({ device: tune }), true);
  assert.equal(await actions.set_spot_price_factor_index({ device: tune, factor_index: 0 }), true);
  assert.equal((await state()).priceEnabled, true);
  assert.equal((await state()).factor, 0);
  assert.equal((await state()).updatedAt, updated);
  // The room can have disappeared from Ngenic since the snapshot.
  rooms.pop();
  calls.length = 0;
  await assert.rejects(run({ action: 'room', value: true, room: 'b' }));
  assert.deepEqual(calls.map(c => c.method), ['GET']);
  assert.equal((await state()).rooms[1].active, false);
  Client.sendHttpRequest.mock.mockImplementation(async () => { throw new Error('offline'); });
  await assert.rejects(run({ action: 'target', value: 23 }));
  assert.equal((await state()).target, 22.5);
});

test('manual refresh shares the poll, honors cooldown and preserves the last successful timestamp', async t => {
  const { calls, run, state, tick } = await setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await tick();
  assert.equal(calls.splice(0).length, 7);
  assert.equal((await state()).stale, false);
  now += 181_000; // More than two 90-second rotations.
  assert.equal((await state()).stale, true);
  const refreshed = await run({ action: 'refresh' });
  assert.equal(refreshed.updatedAt, now);
  assert.equal(refreshed.stale, false);
  assert.equal(calls.splice(0).length, 6);
  await Promise.all([tick(), run({ action: 'refresh' })]);
  assert.equal(calls.splice(0).length, 6);
  now += 1000;
  const cooldown = t.mock.method(Client, 'isRateLimited', () => true);
  await assert.rejects(run({ action: 'refresh' }));
  assert.equal(calls.length, 0);
  cooldown.mock.restore();
  Client.sendHttpRequest.mock.mockImplementation(async () => { throw new Error('offline'); });
  await assert.rejects(run({ action: 'refresh' }));
  const failed = await state();
  assert.equal(failed.updatedAt, refreshed.updatedAt);
  assert.equal(failed.stale, true);
});
