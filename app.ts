import { App } from 'homey';
import NgenicTunesClient = require('./lib/NgenicTunesClient');
import CircularList = require('./lib/CircularList');
import { ClimateSystem, type ClimateDevice } from './lib/ClimateSystem';
import TimeSupport = require('./lib/TimeSupport');
import { updateTemperature, updateHumidity } from './lib/deviceCapabilities';
import type { UpdateCallback } from './lib/devices';
import type SensorDevice = require('./drivers/sensor/device');
import type OutdoorDevice = require('./drivers/outdoor-sensor/device');
import type TuneDevice = require('./drivers/tune/device');

type TemperatureOffset = { device: SensorDevice | OutdoorDevice; temperature_offset: number };
type HumidityOffset = { device: SensorDevice; humidity_offset: number };
type SpotPriceFactor = { device: TuneDevice; factor_index: number };

function systemId(device: ClimateDevice) {
  return device.climateType === 'tune' ? device.getData().id : device.getData().tuneId;
}

class NgenicTunesApp extends App {
  readonly climateSystems = new Map<string, ClimateSystem>();
  private readonly climateList = new CircularList();
  private readonly trackList = new CircularList();
  declare timeSupport: TimeSupport;

  static CLIMATE_UPDATE_INTERVAL = 120000;
  static TRACK_UPDATE_INTERVAL = 45000;

  async onInit() {
    this.log('Ngenic Tune has been initialized');
    this.timeSupport = new TimeSupport(this.homey);
    NgenicTunesClient.setAccessToken(this.homey.settings.get('accessToken'));

    this.homey.settings.on('set', (key: string) => {
      this.log(`Setting changed: ${key}`);

      if (key === 'accessToken') {
        this.log('Access token changed');
        NgenicTunesClient.setAccessToken(this.homey.settings.get('accessToken'));
      }
    });

    this.registerSensorFlowCardActions();
    this.registerOutdoorSensorFlowCardActions();
    this.registerTuneFlowCardActions();

    this.homey.setInterval(() => this.updateNext(this.climateList), NgenicTunesApp.CLIMATE_UPDATE_INTERVAL);
    this.homey.setInterval(() => this.updateNext(this.trackList), NgenicTunesApp.TRACK_UPDATE_INTERVAL);
  }

  private async updateNext(list: CircularList) {
    const next = list.next();
    if (!next) return;
    try {
      await next();
    } catch (error) {
      this.error('Error during updateState callback execution:', error);
    }
  }

  registerClimateDevice(device: ClimateDevice) {
    const id = systemId(device);
    let system = this.climateSystems.get(id);
    if (!system) {
      system = new ClimateSystem(id);
      this.climateSystems.set(id, system);
      this.climateList.add(system.poll);
    }
    system.devices.add(device);

    // Let devices initialized together share their first set of requests.
    if (!system.initialUpdate) {
      system.initialUpdate = this.homey.setTimeout(async () => {
        system.initialUpdate = undefined;
        await system.poll();
      }, 1000);
    }
  }

  unregisterClimateDevice(device: ClimateDevice) {
    const id = systemId(device);
    const system = this.climateSystems.get(id);
    if (!system) return;
    system.devices.delete(device);
    if (system.devices.size) return;
    if (system.initialUpdate) this.homey.clearTimeout(system.initialUpdate);
    this.climateList.remove(system.poll);
    this.climateSystems.delete(id);
  }

  registerTrackUpdateCallback(callback: UpdateCallback) {
    if (typeof callback === 'function') {
      this.trackList.add(callback);
    } else {
      this.error('Error: Callback is not a function');
    }
  }

  unregisterTrackUpdateCallback(callback: UpdateCallback | undefined) {
    if (typeof callback === 'function') {
      this.trackList.remove(callback);
    } else {
      this.error('Error: Callback is not a function');
    }
  }

  registerOutdoorSensorFlowCardActions() {
    this.homey.flow.getActionCard('set_outdoor_sensor_temperature_offset').registerRunListener(async (args: TemperatureOffset) => {
      try {
        const value = Number(args.temperature_offset);
        if (!Number.isFinite(value)) return false;
        const offset = Math.max(-5, Math.min(5, value));
        await args.device.setSettings({ 'temperature_offset': offset });
        await updateTemperature(args.device, offset);
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });
  }

  // Ngenic requires at least one active room sensor.
  registerSensorFlowCardActions() {
    this.homey.flow.getActionCard('activate_sensor').registerRunListener(async (args: { device: SensorDevice }) => {
      try {
        await NgenicTunesClient.setActiveControl(args.device.getData().tuneId, args.device.getData().id, true);
        await args.device.setSettings({ 'active_control': true });
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('deactivate_sensor').registerRunListener(async (args: { device: SensorDevice }) => {
      try {
        await NgenicTunesClient.setActiveControl(args.device.getData().tuneId, args.device.getData().id, false);
        await args.device.setSettings({ 'active_control': false });
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('set_sensor_temperature_offset').registerRunListener(async (args: TemperatureOffset) => {
      try {
        const value = Number(args.temperature_offset);
        if (!Number.isFinite(value)) return false;
        const offset = Math.max(-5, Math.min(5, value));
        await args.device.setSettings({ 'temperature_offset': offset });
        await updateTemperature(args.device, offset);
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('set_sensor_humidity_offset').registerRunListener(async (args: HumidityOffset) => {
      try {
        const value = Number(args.humidity_offset);
        if (!Number.isFinite(value)) return false;
        const offset = Math.max(-20, Math.min(20, Math.round(value)));
        await args.device.setSettings({ 'humidity_offset': offset });
        await updateHumidity(args.device, offset);
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });
  }

  registerTuneFlowCardActions() {
    this.homey.flow.getActionCard('activate_control_on_spot_price').registerRunListener(async (args: { device: TuneDevice }) => {
      try {
        await NgenicTunesClient.setControlSettings(args.device.getData().id, { 'controlOnSpotPrice': true });
        await args.device.setSettings({ 'control_on_spot_price': true });
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('deactivate_control_on_spot_price').registerRunListener(async (args: { device: TuneDevice }) => {
      try {
        await NgenicTunesClient.setControlSettings(args.device.getData().id, { 'controlOnSpotPrice': false });
        await args.device.setSettings({ 'control_on_spot_price': false });
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('set_spot_price_factor_index').registerRunListener(async (args: SpotPriceFactor) => {
      try {
        await NgenicTunesClient.setControlSettings(args.device.getData().id, { 'spotPriceFactorIndex': args.factor_index });
        await args.device.setSettings({ 'spot_price_factor_index': args.factor_index });
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });
  }
}

export = NgenicTunesApp;
