import { Device } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import { readMeasurement, updateTemperature } from '../../lib/deviceCapabilities';
import type { OutdoorData, TuneHomey, UpdateCallback, SettingsChange, OutdoorSettings } from '../../lib/devices';

class MyOutdoorSensorDevice extends Device {
  declare homey: TuneHomey;
  declare getData: () => OutdoorData;
  declare setSettings: (settings: Partial<OutdoorSettings>) => Promise<void>;
  declare getSetting: <K extends keyof OutdoorSettings>(key: K) => OutdoorSettings[K];
  rawTemperature?: number | null;
  private updateStateCallback?: UpdateCallback;

  async updateState() {
    try {
      const { tuneId, id } = this.getData();
      this.rawTemperature = await readMeasurement(NgenicTunesClient.getNodeTemperature(tuneId, id));
      await updateTemperature(this, this.getSetting('temperature_offset'));
    }
    catch (error) {
      this.error('Error:', error);
    }

    this.log('updateState completed');
  }

  async onInit() {
    this.log('Outdoor Sensor device has been initialized');

    await this.updateState().catch(error => this.error('Error:', error));
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerUpdateCallback(this.updateStateCallback);
  }

  async onAdded() {
    this.log('Outdoor Sensor device has been added');
  }

  async onSettings({ newSettings, changedKeys }: SettingsChange<OutdoorSettings>) {
    if (changedKeys.includes('temperature_offset')) {
      await updateTemperature(this, newSettings.temperature_offset);
    }
  }

  async onRenamed(name: string) {
    this.log('Outdoor Sensor device was renamed');
  }

  async onDeleted() {
    this.log('Outdoor Sensor device has been deleted');
    this.homey.app.unregisterUpdateCallback(this.updateStateCallback);
  }
}

export = MyOutdoorSensorDevice;
