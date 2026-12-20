'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDevice } = require('./device-fixture');

async function noContent() {
  throw Object.assign(new Error('HTTP 204'), { code: 'NGENIC_NO_CONTENT' });
}

const client = {
  getNodePower: async () => ({ value: 1.5 }),
  getNodeProducedPower: async () => ({ value: 0.5 }),
  getNodeCurrentL1: async () => ({ value: 3 }),
  getNodeCurrentL2: async () => ({ value: 0 }),
  getNodeCurrentL3: async () => ({ value: 4 }),
  getNodeStatus: async () => ({ battery: 0, maxBattery: 0, radioStatus: 2, maxRadioStatus: 4 }),
  getNodeImportedEnergy: async () => [{ value: 12 }, { value: 99 }],
  getNodeExportedEnergy: async () => [{ value: 0 }],
};

test('HAN missing production and phase readings leave other phases and energy available', async () => {
  const api = {
    ...client,
    getNodeProducedPower: noContent,
    getNodeCurrentL1: async () => ({ hasValue: false, value: 0 }),
    getNodeImportedEnergy: async () => [],
  };
  const device = createDevice('track-han', api);
  await device.updateState();
  assert.equal(device.values.measure_power, null);
  assert.equal(device.values['measure_current.L1'], null);
  assert.equal(device.values['measure_current.L2'], 0);
  assert.equal(device.values['measure_current.L3'], 4);
  assert.equal(device.values['meter_power.imported'], null);
  assert.equal(device.values['meter_power.exported_this_year'], 0);

  Object.assign(api, client);
  await device.updateState();
  assert.equal(device.values.measure_power, 1000);
  assert.equal(device.values['measure_current.L1'], 3);
  assert.equal(device.errors.length, 0);
});

test('Opto keeps a raw zero battery reading when power and energy intervals are missing', async () => {
  const device = createDevice('track-opto', {
    ...client,
    getNodePower: noContent,
    getNodeImportedEnergy: async (tune, node, from) => {
      if (from === 'day') return noContent();
      if (from === 'month') return [{ hasValue: false, value: 0 }];
      if (from === 'year') return [{ value: 9 }];
      return client.getNodeImportedEnergy();
    },
  });
  await device.updateState();
  assert.equal(device.values.measure_power, null);
  assert.equal(device.values.measure_battery, 0);
  assert.equal(device.values.measure_signal_strength, 50);
  assert.equal(device.values['meter_power.imported'], 12);
  assert.equal(device.values['meter_power.imported_since_midnight'], null);
  assert.equal(device.values['meter_power.imported_this_month'], null);
  assert.equal(device.values['meter_power.imported_this_year'], 9);
  assert.equal(device.errors.length, 0);
});

test('Opto scales battery only when the maximum is positive', async () => {
  for (const [maxBattery, expected] of [[0, 3], [undefined, 3], [4, 75]]) {
    const device = createDevice('track-opto', {
      ...client,
      getNodeStatus: async () => ({ battery: 3, maxBattery }),
    });
    await device.updateState();
    assert.equal(device.values.measure_battery, expected);
  }
});

for (const [driver, fastCost, fullCost] of [['track-han', 5, 14], ['track-opto', 1, 6]]) {
  test(`${driver} upgrades legacy capabilities and keeps slow reads every 20 polls after failure`, async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const capabilities = ['measure_power'];
    if (driver === 'track-han') capabilities.push('measure_current.L1', 'measure_current.L2', 'measure_current.L3');
    let requests = 0;
    const api = {};
    for (const [name, read] of Object.entries(client)) {
      api[name] = async (...args) => {
        requests++;
        if (requests === fullCost) throw new Error('Failed final energy read');
        return read(...args);
      };
    }
    const device = createDevice(driver, api, { capabilities });
    await device.onInit();
    for (const id of device.driver.manifest.capabilities) assert.ok(device.hasCapability(id), id);
    assert.equal(device.errors.length, 1);
    assert.equal(requests, fullCost);
    assert.equal(device.updatedAt, null);
    assert.equal(device.energyUpdatedAt, null);

    for (let i = 0; i < 19; i++) await device.updateState();
    assert.equal(requests, fullCost + 19 * fastCost);
    assert.equal(device.updatedAt, now);
    assert.equal(device.energyUpdatedAt, null);
    now += 45000;
    await device.updateState();
    assert.equal(requests, 2 * fullCost + 19 * fastCost);
    assert.equal(device.errors.length, 1);
    assert.equal(device.values['meter_power.imported_this_year'], 12);
    assert.equal(device.updatedAt, now);
    assert.equal(device.energyUpdatedAt, now);

    api.getNodePower = async () => { throw new Error('offline'); };
    const lastSuccess = now;
    now += 45000;
    await device.updateState();
    assert.equal(device.errors.length, 2);
    assert.equal(device.updatedAt, lastSuccess);
    assert.equal(device.energyUpdatedAt, lastSuccess);
  });
}
