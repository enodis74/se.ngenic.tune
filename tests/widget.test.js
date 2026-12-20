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

async function setup(t) {
  const calls = [];
  const rooms = [
    { nodeUuid: 'a', name: 'Kitchen', activeControl: false, targetTemperature: 18 },
    { nodeUuid: 'b', name: 'Office', activeControl: true, targetTemperature: 21 },
  ];
  const controlSettings = { controlOnSpotPrice: true, spotPriceFactorIndex: 50 };
  const setpointSchedules = [];
  const values = { process_value_C: 22, setpoint_value_C: 23, control_value_C: 19, humidity_relative_percent: 36 };
  t.mock.method(Client, 'sendHttpRequest', async (url, method, token, body, query) => {
    const path = url.slice(Client.API_URL.length);
    calls.push({ method, path, body });
    if (method === 'PUT') {
      if (path === '/house/rooms') rooms.splice(0, rooms.length, ...structuredClone(body));
      return;
    }
    if (path === '/house' || path === '/second') return { rooms, controlSettings, setpointSchedules };
    if (path === '/house/rooms') return structuredClone(rooms);
    if (path.endsWith('/nodestatus')) return [{ nodeUuid: 'c', battery: 0, maxBattery: 4 }];
    if (path.endsWith('/measurements/latest')) return [
      { uuid: 'c', measurementType: query.type, measurement: { value: 0 } },
      { uuid: 'a', measurementType: query.type, measurement: { value: 20 } },
    ];
    if (path.endsWith('/latest')) return { value: path.startsWith('/second/') ? 16 : values[query.type] };
    throw new Error('Unexpected request: ' + path);
  });

  const App = loadModule('app.js', Client);
  const app = new App();
  const actions = {};
  let autocomplete, tick;
  app.log = () => {};
  app.homey = {
    app, settings: { get: () => 'fake', on() {} },
    flow: { getActionCard: id => ({ registerRunListener(fn) { actions[id] = fn; } }) },
    dashboards: { getWidget: id => {
      assert.equal(id, 'tune');
      return { registerSettingAutocompleteListener(key, fn) {
        assert.equal(key, 'system');
        autocomplete = fn;
      } };
    } },
    setInterval() {},
    setTimeout(fn) { tick = fn; return fn; },
    clearTimeout() { tick = undefined; },
  };
  await app.onInit();
  app.timeSupport.inPlanningPeriod = () => false;
  async function add(driver, data, name) {
    const device = createDevice(driver, Client, { app, data, name });
    await device.onInit();
    return device;
  }
  const tune = await add('tune', { id: 'house', controllerId: 'c' }, 'House');
  const sensor = await add('sensor', { id: 'a', tuneId: 'house' }, 'Kitchen');
  const context = system => ({ homey: app.homey, query: { system } });
  const state = (id = 'house') => getState(context(id));
  const run = body => command({ ...context('house'), body });
  return { actions, add, autocomplete, calls, rooms, run, sensor, setpointSchedules, state, tick: () => tick?.(), tune };
}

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
  assert.equal(calls.splice(0).length, 7 + 6);
  const views = await Promise.all([state(), state('second'), state()]);
  assert.deepEqual(views.map(view => view.indoor), [22, 16, 22]);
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
  const latest = Client.getNodeMeasurementLatest;
  const failure = t.mock.method(Client, 'getNodeMeasurementLatest', async (system, node, query) => {
    if (query.type === 'humidity_relative_percent') throw new Error('offline');
    return latest(system, node, query);
  });
  await tick();
  const partial = await state();
  assert.equal(sensor.errors.length, 1);
  assert.equal(view.hasData(partial), true);
  assert.equal(partial.updatedAt, null);
  assert.equal(partial.stale, true);
  assert.deepEqual([partial.indoor, partial.target, partial.outdoor], [22, 21, 0]);
  assert.deepEqual([partial.rooms[0].temperature, partial.rooms[0].humidity], [20, null]);

  failure.mock.restore();
  await tick();
  const recovered = await state();
  assert.ok(Number.isFinite(recovered.updatedAt));
  assert.equal(recovered.rooms[0].humidity, 36);
  assert.equal(recovered.stale, false);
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
  await run({ action: 'room', value: true, room: 'a' });
  assert.equal(sensor.getSetting('active_control'), true);
  assert.deepEqual(calls.at(-1).body, expected.map(r => ({ ...r, activeControl: true })));
  const view = await run({ action: 'room', value: false, room: 'b' });
  assert.equal(view.rooms[1].active, false);
  calls.length = 0;
  await run({ action: 'price', value: false });
  await run({ action: 'factor', value: 75 });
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
