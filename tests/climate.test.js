'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const Client = require('../.homeybuild/lib/NgenicTunesClient');
const { climateRotationMs, trackRequestsPerHour } = require('../.homeybuild/lib/polling');
const { createDevice, loadModule } = require('./device-fixture');

const temperature = 'temperature_C';
const humidity = 'humidity_relative_percent';
const row = (uuid, measurementType, value) => ({
  uuid, measurementType, measurement: { value, hasValue: true, time: '2025-01-01T10:00Z' },
});
const tuneRequests = [
  '/house', '/house/measurements/c/latest?setpoint_value_C', '/house/measurements/c/latest?process_value_C',
  '/house/measurements/latest?temperature_C', '/house/measurements/c/latest?control_value_C',
  '/house/nodestatus', '/house/measurements/latest?humidity_relative_percent',
];

async function installation(t) {
  const calls = [];
  let now = Date.UTC(2025, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const rooms = [
    { nodeUuid: 'a', name: 'Room A', activeControl: false, targetTemperature: 18, extra: true },
    { nodeUuid: 'b', name: 'Room B', activeControl: true, targetTemperature: 21 },
  ];
  const readings = {
    [temperature]: [row('c', temperature, 0), row('b', temperature, 22), row('a', temperature, 20)],
    [humidity]: [row('b', humidity, 45), row('a', humidity, 0)],
  };
  const statuses = ['b', 'c', 'a', 'other'].map((nodeUuid, i) =>
    ({ nodeUuid, battery: i, maxBattery: 4, radioStatus: 1, maxRadioStatus: 2, extra: true }));
  t.mock.method(Client, 'sendHttpRequest', async (url, method, token, body, query) => {
    assert.equal(method, 'GET');
    const path = url.slice(Client.API_URL.length);
    const type = query?.type;
    calls.push(path + (type ? '?' + type : '') + (query?.from ? '&from=' + query.from : ''));
    if (path === '/house' || path === '/second') return {
      rooms, name: 'House',
      controlSettings: { controlOnSpotPrice: true, spotPriceFactorIndex: 2, extra: true },
      setpointSchedules: [{ startTime: 'start', endTime: 'end', extra: true }],
    };
    if (path === '/house/rooms') return rooms;
    if (path.endsWith('/nodestatus')) return statuses;
    if (path.endsWith('/measurements/latest')) {
      if (readings[type] instanceof Error) throw readings[type];
      return readings[type];
    }
    if (path === '/second/measurements/c/latest') return { value: -7 };
    if (path.endsWith('/latest')) return { value: 12, time: '2025-01-01T09:55Z' };
    if (query?.from) return [{ value: 5 }];
    throw new Error('Unexpected request: ' + path);
  });

  const App = loadModule('app.js', Client);
  const app = new App();
  const timers = new Map();
  const intervals = new Map();
  app.log = () => {};
  app.error = (...args) => assert.fail(args.join(' '));
  app.homey = {
    settings: { get: () => 'fake', on() {} },
    flow: { getActionCard: () => ({ registerRunListener() {} }) },
    setInterval: (fn, ms) => intervals.set(ms, fn),
    setTimeout: (fn, delay) => { timers.set(fn, delay); return fn; },
    clearTimeout: fn => timers.delete(fn),
  };
  await app.onInit();
  Object.assign(app.timeSupport, {
    getStartOfDayInUTC: () => 'day', getStartOfMonthInUTC: () => 'month', getStartOfYearInUTC: () => 'year',
  });
  app.timeSupport.inPlanningPeriod = (start, end) => start === 'start' && end === 'end';
  async function add(driver, id, tuneId = 'house') {
    const data = driver === 'tune' ? { id: tuneId, controllerId: id } : { id, tuneId };
    const device = createDevice(driver, Client, { app, data });
    await device.onInit();
    return device;
  }
  const delay = () => timers.values().next().value;
  async function climate() {
    if (!timers.size) return;
    assert.equal(timers.size, 1);
    const [fn, ms] = timers.entries().next().value;
    timers.delete(fn);
    now += ms;
    await fn();
  }
  async function startup() {
    for (let i = 0; i < app.climateSystems.size; i++) await climate();
  }
  return { app, add, calls, rooms, readings, statuses, startup, delay, climate, track: intervals.get(45000) };
}

test('rotation rounds the complete cost upward and accounts for the shared Track rotation', () => {
  assert.equal(climateRotationMs([], 0), 0);
  assert.equal(climateRotationMs([1, 1], 0), 120000);
  assert.equal(climateRotationMs([5.2], 0), 60000);
  assert.equal(climateRotationMs([6.2, 6.2], 0), 150000);
  for (const [han, opto, hourly] of [[0, 0, 0], [1, 0, 436], [0, 1, 100], [1, 1, 268], [2, 0, 436]]) {
    const track = trackRequestsPerHour(han, opto);
    assert.equal(track, hourly);
    assert.equal(climateRotationMs([6.2], track), 90000);
  }
});

test('registration changes the interval only when the shared request cost requires it', async t => {
  const { app, add, calls, rooms, delay, climate } = await installation(t);
  const tune = await add('tune', 'c');
  await add('outdoor-sensor', 'c');
  const system = app.climateSystems.get('house');
  assert.equal(system.requestsPerUpdate, 6.2);
  assert.equal(delay(), 1000);
  await climate();
  assert.equal(calls.splice(0).length, 7);
  assert.equal(delay(), 90000);

  const sensors = [await add('sensor', 'a')];
  assert.equal(delay(), 90000);
  await climate();
  assert.equal(sensors[0].values.measure_battery, 50);
  assert.equal(calls.splice(0).length, 7);
  for (let i = 1; i < 10; i++) {
    const id = 'room' + i;
    rooms.push({ nodeUuid: id, activeControl: false, targetTemperature: 21 });
    sensors.push(await add('sensor', id));
  }
  assert.equal(system.requestsPerUpdate, 6.2);
  assert.equal(delay(), 90000);
  await climate();
  assert.equal(calls.length, 7);
  for (const sensor of sensors) {
    assert.deepEqual(sensor.errors, []);
    await sensor.onDeleted();
  }
  assert.equal(delay(), 90000);
  await tune.onDeleted();
  assert.equal(delay(), 60000);
});

test('Tune alone follows the room list using two aggregate reads and the shared status cadence', async t => {
  const { app, add, calls, rooms, readings, statuses, delay, climate } = await installation(t);
  const tune = await add('tune', 'c');
  const system = app.climateSystems.get('house');
  assert.equal(system.requestsPerUpdate, 6.2);
  readings[temperature].push(row('other', temperature, 99));
  readings[humidity].push(row('other', humidity, 99));
  await climate();
  assert.equal(delay(), 90000);
  assert.deepEqual(calls.splice(0), tuneRequests);
  assert.equal(system.devices.size, 1);
  assert.deepEqual([...system.temperatures.keys()].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...system.humidities.keys()].sort(), ['a', 'b']);
  assert.deepEqual([...system.statuses.keys()].sort(), ['a', 'b', 'c']);
  assert.equal(system.humidities.get('a').value, 0);
  assert.equal(system.temperatures.get('b').value, 22);

  rooms.push({ nodeUuid: 'd', activeControl: false });
  readings[temperature] = [row('d', temperature, 0), row('a', temperature, 17)];
  readings[temperature][1].measurement.hasValue = false;
  readings[humidity] = Object.assign(new Error('204'), { code: 'NGENIC_NO_CONTENT' });
  statuses.shift(); // Room B disappears from the next status response.
  for (let turn = 2; turn <= 6; turn++) {
    await climate();
    assert.equal(calls.includes('/house/nodestatus'), turn === 6);
    assert.equal(calls.splice(0).length, turn === 6 ? 7 : 6);
    assert.equal(system.statuses.has('b'), turn < 6);
  }
  assert.equal(system.temperatures.get('d').value, 0);
  assert.equal(system.temperatures.get('a').value, null);
  assert.equal(system.temperatures.get('b').value, null);
  assert.equal(system.humidities.get('a').value, null);
  assert.deepEqual(tune.errors, []);
});

test('outdoor polling still matches rooms from the last successful Tune metadata on a failed turn', async t => {
  const { app, add, readings, climate } = await installation(t);
  const outside = await add('outdoor-sensor', 'c');
  await add('tune', 'c');
  await climate();
  const system = app.climateSystems.get('house');
  const updatedAt = system.updatedAt;
  assert.equal(system.temperatures.get('a').value, 20);
  t.mock.method(Client, 'getTune', async () => { throw new Error('offline'); });
  readings[temperature] = [row('c', temperature, -2), row('a', temperature, 19)];
  await climate();
  assert.equal(system.failed, true);
  assert.equal(system.updatedAt, updatedAt);
  assert.equal(outside.values.measure_temperature, -2);
  assert.equal(system.temperatures.get('a').value, 19);
  assert.equal(system.humidities.get('a').value, 0);
});

test('two full systems start 75 seconds apart and keep separate status turns', async t => {
  const { add, calls, delay, climate } = await installation(t);
  for (const id of ['house', 'second']) {
    await add('tune', 'c', id);
    await add('sensor', 'a', id);
  }
  assert.equal(delay(), 1000);
  for (const [id, count] of [['house', 7], ['second', 7], ['house', 6], ['second', 6]]) {
    await climate();
    assert.equal(delay(), 75000);
    assert.ok(calls.every(path => path.startsWith('/' + id)));
    assert.equal(calls.splice(0).length, count);
  }
});

test('multiple Track devices get a separate startup minute without changing the climate rotation', async t => {
  const { add, calls, delay, climate, track } = await installation(t);
  await add('tune', 'c');
  await add('sensor', 'a');
  await add('track-han', 'han1');
  const second = await add('track-han', 'han2');
  assert.equal(delay(), 61000);
  await track();
  assert.equal(calls.splice(0).length, 33);
  await climate();
  assert.equal(calls.length, 7);
  assert.equal(delay(), 90000);
  await second.onDeleted();
  assert.equal(delay(), 90000);
});

test('one complete system shares seven requests, projects metadata and publishes independent readings', async t => {
  const { app, add, calls, startup, climate } = await installation(t);
  const tune = await add('tune', 'c');
  const a = await add('sensor', 'a');
  const b = await add('sensor', 'b');
  const outside = await add('outdoor-sensor', 'c');
  await outside.setSettings({ temperature_offset: -2 });
  await a.setSettings({ temperature_offset: 1, humidity_offset: 3 });
  await startup();
  assert.deepEqual(calls.splice(0), tuneRequests);
  assert.equal(tune.values.target_temperature, 21);
  assert.equal(tune.values.in_planning, true);
  assert.equal(tune.getSetting('spot_price_factor_index'), 2);
  assert.equal(a.getSetting('active_control'), false);
  assert.equal(b.getSetting('active_control'), true);
  assert.equal(tune.values['measure_temperature.outside'], 0);
  assert.equal(outside.values.measure_temperature, -2);
  assert.equal(a.values.measure_temperature, 21);
  assert.equal(b.values.measure_temperature, 22);
  assert.equal(a.values.measure_humidity, 3);
  assert.equal(b.values.measure_humidity, 45);
  assert.equal(a.values.measure_battery, 50);
  assert.equal(b.values.measure_battery, 0);
  const system = app.climateSystems.get('house');
  assert.equal(system.temperatures.get('c').time, '2025-01-01T10:00Z');
  assert.equal(system.process.time, '2025-01-01T09:55Z');
  assert.equal(system.metadata.rooms[0].name, 'Room A');
  assert.equal(system.metadata.rooms[0].extra, undefined);
  assert.equal(system.metadata.controlSettings.extra, undefined);
  assert.equal(system.metadata.schedules[0].extra, undefined);
  assert.equal(system.statuses.get('a').extra, undefined);
  assert.equal(system.statuses.has('other'), false);
  const regular = tuneRequests.filter(path => !path.endsWith('/nodestatus'));
  for (let turn = 2; turn <= 11; turn++) {
    await climate();
    assert.deepEqual(calls.splice(0), turn === 6 || turn === 11 ? tuneRequests : regular);
    assert.equal(a.values.measure_battery, 50);
    assert.equal(b.values.measure_battery, 0);
    assert.equal(tune.values.measure_signal_strength, 50);
  }
  for (const device of [tune, a, b, outside]) assert.deepEqual(device.errors, []);
});

test('missing, mismatched and invalid aggregate rows clear independently without individual retries', async t => {
  const { add, readings, calls, startup, climate } = await installation(t);
  const a = await add('sensor', 'a');
  const b = await add('sensor', 'b');
  await startup();
  const expected = ['/house/rooms', '/house/measurements/latest?temperature_C',
    '/house/measurements/latest?humidity_relative_percent', '/house/nodestatus'];
  assert.deepEqual(calls.splice(0), expected);
  const regular = expected.slice(0, -1);
  assert.equal(a.values.measure_temperature, 20);
  assert.equal(b.values.measure_temperature, 22);
  readings[temperature] = [row('gateway', temperature, 99), row('a', humidity, 77), row('b', temperature, 0)];
  readings[humidity] = [row('a', humidity, 0), row('b', humidity, 'invalid')];
  readings[humidity][0].measurement.hasValue = false;
  await climate();
  assert.equal(a.values.measure_temperature, null);
  assert.equal(b.values.measure_temperature, 0);
  assert.equal(a.values.measure_humidity, null);
  assert.equal(b.values.measure_humidity, null);
  assert.deepEqual(calls.splice(0), regular);

  readings[temperature] = Object.assign(new Error('204'), { code: 'NGENIC_NO_CONTENT' });
  readings[humidity] = [row('a', humidity, 0), row('b', humidity, 30)];
  await climate();
  assert.equal(b.values.measure_temperature, null);
  assert.equal(a.values.measure_humidity, 0);
  assert.equal(b.values.measure_humidity, 30);
  assert.deepEqual(calls, regular);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('shared communication failure preserves readings and a later poll recovers', async t => {
  const { add, readings, calls, startup, climate } = await installation(t);
  const a = await add('sensor', 'a');
  const b = await add('sensor', 'b');
  await startup();
  calls.length = 0;
  readings[temperature] = new Error('Connection failed');
  await climate();
  assert.equal(a.values.measure_temperature, 20);
  assert.equal(b.values.measure_temperature, 22);
  assert.equal(a.errors.length, 1);
  assert.equal(b.errors.length, 1);
  assert.deepEqual(calls, ['/house/rooms', '/house/measurements/latest?temperature_C']);
  readings[temperature] = [row('a', temperature, 0), row('b', temperature, 23)];
  await climate();
  assert.equal(a.values.measure_temperature, 0);
  assert.equal(b.values.measure_temperature, 23);
});

test('rotation isolates systems, shrinks requests on removal and stops at zero devices', async t => {
  const { app, add, calls, startup, delay, climate, track } = await installation(t);
  assert.equal(delay(), undefined);
  await climate();
  await track();
  assert.deepEqual(calls, []);
  const outside = await add('outdoor-sensor', 'c');
  const tune = await add('tune', 'c');
  const a = await add('sensor', 'a');
  const second = await add('outdoor-sensor', 'c', 'second');
  await startup();
  assert.equal(calls.length, 8);
  assert.ok(calls.includes('/house/measurements/latest?humidity_relative_percent'));
  const system = app.climateSystems.get('house');
  assert.equal(system.temperatures.get('b').value, 22);
  assert.equal(outside.values.measure_temperature, 0);
  assert.equal(second.values.measure_temperature, -7);
  calls.length = 0;
  await a.onDeleted();
  await climate();
  assert.equal(calls.length, 6);
  assert.ok(calls.includes('/house/measurements/latest?temperature_C'));
  assert.ok(calls.includes('/house/measurements/latest?humidity_relative_percent'));
  assert.equal(tune.values['measure_temperature.outside'], outside.values.measure_temperature);
  assert.equal(system.humidities.get('a').value, 0);
  assert.equal(system.humidities.get('b').value, 45);
  calls.length = 0;
  await climate();
  assert.deepEqual(calls.splice(0), ['/second/measurements/c/latest?temperature_C']);
  await tune.onDeleted();
  await climate();
  assert.deepEqual(calls.splice(0), ['/house/measurements/c/latest?temperature_C']);
  assert.equal(system.metadata, undefined);
  assert.equal(system.humidities.size, 0);
  assert.equal(system.control, undefined);
  assert.equal(system.statuses.size, 0);
  await outside.onDeleted();
  await second.onDeleted();
  const removed = await add('sensor', 'b');
  await removed.onDeleted();
  await startup();
  await climate();
  await track();
  assert.equal(app.climateSystems.size, 0);
  assert.equal(delay(), undefined);
  assert.deepEqual(calls, []);
});

test('Track keeps its own 45-second rotation and energy request sequence', async t => {
  const { add, calls, startup, climate, track } = await installation(t);
  const periods = [new Date(0).toISOString(), 'day', 'month', 'year'];
  const hanFast = ['power_kW', 'produced_power_kW', 'L1_current_A', 'L2_current_A', 'L3_current_A']
    .map(type => '/house/measurements/han/latest?' + type);
  const optoFast = ['/house/measurements/opto/latest?power_kW'];
  await add('track-han', 'han');
  await add('track-opto', 'opto');
  await startup();
  await climate();
  assert.deepEqual(calls.splice(0), [
    ...hanFast, '/house/nodestatus',
    ...periods.flatMap(from => ['/house/measurements/han?energy_kWH&from=' + from,
      '/house/measurements/han?produced_energy_kWH&from=' + from]),
    ...optoFast, '/house/nodestatus',
    ...periods.map(from => '/house/measurements/opto?energy_kWH&from=' + from),
  ]);
  await track();
  assert.deepEqual(calls.splice(0), hanFast);
  await track();
  assert.deepEqual(calls, optoFast);
});
