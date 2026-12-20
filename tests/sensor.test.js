'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDevice, loadModule } = require('./device-fixture');

const client = {
  getRooms: async () => [{ nodeUuid: 'node', activeControl: true }],
  getNodeMeasurementLatest: async (tune, node, { type }) => ({ value: type === 'temperature_C' ? 0 : 95 }),
  getNodeStatuses: async () => [{ nodeUuid: 'node', battery: 0, maxBattery: 7, radioStatus: 3, maxRadioStatus: 4 }],
};

test('a failed first status read preserves Homey values until the next status turn', async () => {
  let requests = 0;
  const device = createDevice('sensor', {
    ...client,
    getNodeStatuses: async () => {
      if (++requests === 1) throw new Error('Connection failed');
      return client.getNodeStatuses();
    },
  });
  device.values.measure_battery = 80;
  device.values.measure_signal_strength = 50;
  await device.onInit();
  for (let turn = 1; turn <= 5; turn++) {
    await device.poll();
    assert.equal(device.values.measure_battery, 80);
    assert.equal(device.values.measure_signal_strength, 50);
  }
  assert.equal(requests, 1);
  assert.equal(device.errors.length, 1);
  await device.poll();
  assert.equal(requests, 2);
  assert.equal(device.values.measure_battery, 0);
  assert.equal(device.values.measure_signal_strength, 75);
});

test('indoor readings recover independently and invalid status cannot produce a percentage', async () => {
  const api = {
    ...client,
    getNodeMeasurementLatest: async (tune, node, { type }) => {
      if (type === 'temperature_C') throw Object.assign(new Error('204'), { code: 'NGENIC_NO_CONTENT' });
      return { value: 95 };
    },
    getNodeStatuses: async () => [{ nodeUuid: 'node', battery: 0, maxBattery: 0, radioStatus: 2, maxRadioStatus: 0 }],
  };
  const device = createDevice('sensor', api);
  await device.onInit();
  await device.poll();
  assert.equal(device.values.measure_temperature, null);
  assert.equal(device.values.measure_humidity, 95);
  assert.equal(device.values.measure_battery, null);
  assert.equal(device.values.measure_signal_strength, null);

  Object.assign(api, client);
  api.getNodeMeasurementLatest = async (tune, node, { type }) => ({ hasValue: type !== 'humidity_relative_percent', value: 0 });
  await device.poll();
  assert.equal(device.values.measure_temperature, 0);
  assert.equal(device.values.measure_humidity, null);
  assert.equal(device.values.measure_battery, null);
  assert.equal(device.values.measure_signal_strength, null);
  for (let turn = 3; turn <= 6; turn++) await device.poll();
  assert.equal(device.values.measure_battery, 0);
  assert.equal(device.values.measure_signal_strength, 75);
  assert.deepEqual(device.errors, []);
});

for (const driver of ['sensor', 'outdoor-sensor']) {
  test(`${driver} applies settings and Flow offsets immediately using only valid raw readings`, async () => {
    const App = loadModule('app.js', client);
    const app = new App();
    const actions = {};
    app.homey = { flow: { getActionCard: id => ({
      registerRunListener: run => { actions[id] = run; },
    }) } };
    app.registerSensorFlowCardActions();
    app.registerOutdoorSensorFlowCardActions();
    const setTemperature = actions[`set_${driver.replace('-', '_')}_temperature_offset`];
    let reads = 0;
    const device = createDevice(driver, {
      ...client,
      getNodeMeasurementLatest: async (tune, node, { type }) => {
        if (type === 'humidity_relative_percent') return { value: 95 };
        return ++reads === 1 ? { hasValue: false, value: 0 } : { value: 0 };
      },
    });
    await device.onInit();
    const manual = changes => device.onSettings({ changedKeys: Object.keys(changes), newSettings: changes });
    await manual({ temperature_offset: 1 });
    await device.poll();
    assert.equal(await setTemperature({ device, temperature_offset: 2 }), true);
    assert.equal(device.values.measure_temperature, null);
    await device.poll();
    assert.equal(device.values.measure_temperature, 2);
    await manual({ temperature_offset: -1 });
    assert.equal(device.values.measure_temperature, -1);
    assert.equal(await setTemperature({ device, temperature_offset: 9 }), true);
    assert.equal(device.values.measure_temperature, 5);
    if (driver === 'sensor') {
      await manual({ humidity_offset: -10 });
      assert.equal(device.values.measure_humidity, 85);
      assert.equal(await actions.set_sensor_humidity_offset({ device, humidity_offset: 8 }), true);
      assert.equal(device.values.measure_humidity, 100);
    }
    assert.equal(reads, 2);
    assert.deepEqual(device.errors, []);
  });
}
