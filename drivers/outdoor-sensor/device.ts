import { Device } from 'homey';
import type { ClimatePoll } from '../../lib/ClimateSystem';
import { updateTemperature } from '../../lib/deviceCapabilities';
import type { OutdoorData, TuneHomey, SettingsChange, OutdoorSettings } from '../../lib/devices';

class MyOutdoorSensorDevice extends Device {
  declare homey: TuneHomey;
  declare getData: () => OutdoorData;
  declare setSettings: (settings: Partial<OutdoorSettings>) => Promise<void>;
  declare getSetting: <K extends keyof OutdoorSettings>(key: K) => OutdoorSettings[K];
  rawTemperature?: number | null;
  readonly climateType = 'outdoor';

  async updateState(poll: ClimatePoll) {
    try {
      const { id } = this.getData();
      this.rawTemperature = await poll.temperature(id);
      await updateTemperature(this, this.getSetting('temperature_offset'));
    }
    catch (error) {
      this.error('Error:', error);
      return false;
    }

    this.log('updateState completed');
    return true;
  }

  async onInit() {
    this.log('Outdoor Sensor device has been initialized');

    this.homey.app.registerClimateDevice(this);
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
    this.homey.app.unregisterClimateDevice(this);
  }
}

export = MyOutdoorSensorDevice;
