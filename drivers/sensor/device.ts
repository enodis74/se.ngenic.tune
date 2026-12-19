import { Device } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import { readMeasurement, updateNodeStatus, updateTemperature, updateHumidity } from '../../lib/deviceCapabilities';
import type { NodeData, TuneHomey, UpdateCallback, SettingsChange, SensorSettings } from '../../lib/devices';

class MySensorDevice extends Device {
  declare homey: TuneHomey;
  declare getData: () => NodeData;
  declare setSettings: (settings: Partial<SensorSettings>) => Promise<void>;
  declare getSetting: <K extends keyof SensorSettings>(key: K) => SensorSettings[K];
  rawTemperature?: number | null;
  rawHumidity?: number | null;
  private updateStateCallback?: UpdateCallback;

  async updateState() {
    try {
      const { tuneId, id } = this.getData();
      const activeControl = await NgenicTunesClient.getActiveControl(tuneId, id);
      await this.setSettings({'active_control': activeControl});

      this.rawTemperature = await readMeasurement(NgenicTunesClient.getNodeTemperature(tuneId, id));
      await updateTemperature(this, this.getSetting('temperature_offset'));

      this.rawHumidity = await readMeasurement(NgenicTunesClient.getNodeHumidity(tuneId, id));
      await updateHumidity(this, this.getSetting('humidity_offset'));

      await updateNodeStatus(this, NgenicTunesClient.getNodeStatus(tuneId, id));

      this.log('updateState completed');
    }
    catch (error) {
      this.error('Error:', error);
    }
  }

  async onInit() {
    this.log('Sensor device has been initialized');
    this.log('Tune ID:', this.getData().tuneId);
    this.log('Node ID:', this.getData().id);

    await this.updateState().catch(error => this.error('Error:', error));
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerUpdateCallback(this.updateStateCallback);
  }

  async onAdded() {
    this.log('Sensor device has been added');
  }

  async onSettings({ newSettings, changedKeys }: SettingsChange<SensorSettings>) {
    if (changedKeys.includes('active_control')) {
      await NgenicTunesClient.setActiveControl(this.getData().tuneId, this.getData().id, newSettings.active_control);
    }

    if (changedKeys.includes('temperature_offset')) {
      await updateTemperature(this, newSettings.temperature_offset);
    }

    if (changedKeys.includes('humidity_offset')) {
      await updateHumidity(this, newSettings.humidity_offset);
    }
  }

  async onRenamed(name: string) {
    this.log('Sensor device was renamed');
  }

  async onDeleted() {
    this.log('Sensor device has been deleted');
    this.homey.app.unregisterUpdateCallback(this.updateStateCallback);
  }
}

export = MySensorDevice;
