'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Load the real device or app with only the Homey methods used by these tests.
function loadModule(file, client) {
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', '.homeybuild', file), 'utf8'), {
    module: mod,
    exports: mod.exports,
    Date,
    require(name) {
      if (name === 'homey') return { Device: class {}, App: class {} };
      if (name.endsWith('/NgenicTunesClient')) return client;
      if (name.endsWith('/TimeSupport')) return class {};
      if (name === './lib/ClimateSystem') return loadModule('lib/ClimateSystem.js', client);
      if (name.endsWith('/polling')) return require('../.homeybuild/lib/polling');
      if (name.endsWith('/deviceCapabilities')) return require('../.homeybuild/lib/deviceCapabilities');
      if (name === './lib/CircularList') return require('../.homeybuild/lib/CircularList');
      throw new Error(`Unexpected module: ${name}`);
    },
  }, { filename: file });
  return mod.exports;
}

function createDevice(driverId, client, options = {}) {
  const Device = loadModule(`drivers/${driverId}/device.js`, client);
  const device = new Device();
  const manifest = require(`../drivers/${driverId}/driver.compose.json`);
  const capabilities = new Set(options.capabilities ?? manifest.capabilities);
  device.driver = { manifest };
  device.added = [];
  device.hasCapability = id => capabilities.has(id);
  device.addCapability = async id => {
    assert.ok(!capabilities.has(id), `Duplicate capability: ${id}`);
    device.added.push(id);
    capabilities.add(id);
  };
  device.values = {};
  device.getCapabilityValue = id => device.values[id] ?? null;
  device.getCapabilityOptions = id => manifest.capabilitiesOptions?.[id];
  device.setCapabilityValue = async (id, value) => {
    assert.ok(capabilities.has(id), `Unknown capability: ${id}`);
    device.values[id] = value;
  };
  device.listeners = {};
  device.registerCapabilityListener = (id, callback) => { device.listeners[id] = callback; };
  device.getName = () => options.name ?? driverId;
  device.getData = () => options.data ?? (driverId === 'tune'
    ? { id: 'tune', controllerId: 'controller' } : { id: 'node', tuneId: 'tune' });
  const settings = { temperature_offset: 0, humidity_offset: 0 };
  device.getSetting = key => settings[key];
  device.setSettings = async changes => { Object.assign(settings, changes); };
  device.log = () => {};
  device.errors = [];
  device.error = (...args) => device.errors.push(args);
  device.homey = { app: options.app ?? {
    registerClimateDevice(device) {
      const { ClimateSystem } = loadModule('lib/ClimateSystem.js', client);
      const system = new ClimateSystem('tune');
      system.addDevice(device);
      device.poll = system.poll;
    },
    registerTrackUpdateCallback() {},
    timeSupport: {
      inPlanningPeriod: () => false,
      getStartOfDayInUTC: () => 'day',
      getStartOfMonthInUTC: () => 'month',
      getStartOfYearInUTC: () => 'year',
    },
  } };
  return device;
}

module.exports = { createDevice, loadModule };
