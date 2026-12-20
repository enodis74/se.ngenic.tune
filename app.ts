import { App } from 'homey';
import NgenicTunesClient = require('./lib/NgenicTunesClient');
import CircularList = require('./lib/CircularList');
import { ClimateSystem, type ClimateDevice } from './lib/ClimateSystem';
import { climateRotationMs, trackRequestsPerHour, TRACK_INTERVAL_MS } from './lib/polling';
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
  climateRotation = 0;
  private readonly climateList = new CircularList();
  private readonly trackList = new CircularList();
  private readonly tracks = { han: 0, opto: 0 };
  private climateTimer?: NodeJS.Timeout;
  private lastClimateStart?: number;
  declare timeSupport: TimeSupport;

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

    this.homey.dashboards?.getWidget('tune').registerSettingAutocompleteListener('system', query => {
      const choices = [];
      for (const system of this.climateSystems.values()) {
        const name = system.tune?.getName();
        if (name?.toLowerCase().includes(query.toLowerCase())) choices.push({ id: system.id, name });
      }
      return choices;
    });

    this.homey.setInterval(() => this.updateNext(this.trackList), TRACK_INTERVAL_MS);
  }

  private async updateNext(list: CircularList) {
    if (NgenicTunesClient.isRateLimited()) return;
    const next = list.next();
    if (!next) return;
    try {
      await next();
    } catch (error) {
      this.error('Error during updateState callback execution:', error);
    }
  }

  private scheduleClimate() {
    if (this.climateTimer) this.homey.clearTimeout(this.climateTimer);
    const costs = Array.from(this.climateSystems.values(), system => system.requestsPerUpdate);
    if (!costs.length) {
      this.climateTimer = undefined;
      this.lastClimateStart = undefined;
      return;
    }

    const trackCost = trackRequestsPerHour(this.tracks.han, this.tracks.opto);
    this.climateRotation = climateRotationMs(costs, trackCost);
    const spacing = Math.ceil(this.climateRotation / costs.length);
    const tick = () => {
      this.lastClimateStart = Date.now();
      this.climateTimer = this.homey.setTimeout(tick, spacing);
      return this.updateNext(this.climateList);
    };
    // Track devices read their full energy history on startup. Give multiple
    // Tracks their own first minute before starting the staggered climate turns.
    const initialDelay = this.tracks.han + this.tracks.opto > 1 ? 61_000 : 1000;
    const delay = this.lastClimateStart === undefined
      ? initialDelay
      : Math.max(0, this.lastClimateStart + spacing - Date.now());
    this.climateTimer = this.homey.setTimeout(tick, delay);
  }

  registerClimateDevice(device: ClimateDevice) {
    const id = systemId(device);
    let system = this.climateSystems.get(id);
    if (!system) {
      system = new ClimateSystem(id);
      this.climateSystems.set(id, system);
      this.climateList.add(system.poll);
    }
    system.addDevice(device);
    this.scheduleClimate();
  }

  unregisterClimateDevice(device: ClimateDevice) {
    const id = systemId(device);
    const system = this.climateSystems.get(id);
    if (!system) return;
    system.devices.delete(device);
    if (!system.devices.size) {
      this.climateList.remove(system.poll);
      this.climateSystems.delete(id);
    }
    this.scheduleClimate();
  }

  registerTrackUpdateCallback(callback: UpdateCallback, type: 'han' | 'opto') {
    if (typeof callback === 'function') {
      this.trackList.add(callback);
      this.tracks[type]++;
      this.scheduleClimate();
    } else {
      this.error('Error: Callback is not a function');
    }
  }

  unregisterTrackUpdateCallback(callback: UpdateCallback | undefined, type: 'han' | 'opto') {
    if (typeof callback === 'function') {
      this.trackList.remove(callback);
      this.tracks[type]--;
      this.scheduleClimate();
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
        await args.device.setSpotPriceEnabled(true);
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('deactivate_control_on_spot_price').registerRunListener(async (args: { device: TuneDevice }) => {
      try {
        await args.device.setSpotPriceEnabled(false);
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });

    this.homey.flow.getActionCard('set_spot_price_factor_index').registerRunListener(async (args: SpotPriceFactor) => {
      try {
        await args.device.setSpotPriceFactor(args.factor_index);
        return true;
      } catch (error) {
        this.error('Error:', error);
        return false;
      }
    });
  }
}

export = NgenicTunesApp;
