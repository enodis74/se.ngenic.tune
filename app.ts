import { App } from 'homey';
import NgenicTunesClient = require('./lib/NgenicTunesClient');
import CircularList = require('./lib/CircularList');
import TimeSupport = require('./lib/TimeSupport');
import { updateTemperature, updateHumidity } from './lib/deviceCapabilities';
import type { UpdateCallback } from './lib/devices';
import type SensorDevice = require('./drivers/sensor/device');
import type OutdoorDevice = require('./drivers/outdoor-sensor/device');
import type TuneDevice = require('./drivers/tune/device');

type TemperatureOffset = { device: SensorDevice | OutdoorDevice; temperature_offset: number };
type HumidityOffset = { device: SensorDevice; humidity_offset: number };
type SpotPriceFactor = { device: TuneDevice; factor_index: number };

class NgenicTunesApp extends App {
  private declare deviceList: CircularList;
  private declare trackList: CircularList;
  private interval?: NodeJS.Timeout;
  declare timeSupport: TimeSupport;

  static UPDATE_INTERVAL = 60000; // Call a device "updateState" every minute
  static TRACK_UPDATE_INTERVAL = 45000; // Call a track device "updateState" every 45 seconds

  async onInit() {
    this.log('Ngenic Tune has been initialized');
    this.deviceList = new CircularList();
    this.trackList = new CircularList();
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

    /**
     * Set up an interval to call the next updateState callback in the deviceList
     */
    this.interval = this.homey.setInterval(async () => {
      const nextUpdate = this.deviceList.next();
      if (nextUpdate != null) {
        try {
          await nextUpdate(); // Execute the callback
        } catch (error) {
          this.error('Error during updateState callback execution:', error);
        }
      }
    }, NgenicTunesApp.UPDATE_INTERVAL);

    /**
     * Set up an interval to call the next updateState callback in the trackList
     */
    this.interval = this.homey.setInterval(async () => {
      const nextUpdate = this.trackList.next();
      if (nextUpdate != null) {
        try {
          await nextUpdate(); // Execute the callback
        } catch (error) {
          this.error('Error during updateState callback execution:', error);
        }
      }
    }, NgenicTunesApp.TRACK_UPDATE_INTERVAL);
  }

  registerUpdateCallback(callback: UpdateCallback) {
    if (typeof callback === 'function') {
      this.deviceList.add(callback);
    } else {
      this.error('Error: Callback is not a function');
    }
  }

  unregisterUpdateCallback(callback: UpdateCallback | undefined) {
    if (typeof callback === 'function') {
      this.deviceList.remove(callback);
    } else {
      this.error('Error: Callback is not a function');
    }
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
