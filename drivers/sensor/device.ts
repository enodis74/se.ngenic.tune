import { Device } from 'homey';
import type { ClimatePoll } from '../../lib/ClimateSystem';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import { updateNodeStatus, updateTemperature, updateHumidity } from '../../lib/deviceCapabilities';
import type { NodeData, TuneHomey, SettingsChange, SensorSettings } from '../../lib/devices';

class MySensorDevice extends Device {
  declare homey: TuneHomey;
  declare getData: () => NodeData;
  declare setSettings: (settings: Partial<SensorSettings>) => Promise<void>;
  declare getSetting: <K extends keyof SensorSettings>(key: K) => SensorSettings[K];
  rawTemperature?: number | null;
  rawHumidity?: number | null;
  readonly climateType = 'sensor';

  async updateState(poll: ClimatePoll) {
    try {
      const { id } = this.getData();
      const { rooms } = await poll.metadata();
      const room = rooms.find(room => room.nodeUuid === id);
      if (!room) throw new Error('No room with node ID found');
      await this.setSettings({'active_control': room.activeControl});

      this.rawTemperature = await poll.temperature(id);
      await updateTemperature(this, this.getSetting('temperature_offset'));

      this.rawHumidity = await poll.humidity(id);
      await updateHumidity(this, this.getSetting('humidity_offset'));

      await updateNodeStatus(this, poll.status(id));

      this.log('updateState completed');
      return true;
    }
    catch (error) {
      this.error('Error:', error);
      return false;
    }
  }

  async onInit() {
    this.log('Sensor device has been initialized');

    this.homey.app.registerClimateDevice(this);
  }

  async onAdded() {
    this.log('Sensor device has been added');
  }

  async setActiveControl(active: boolean) {
    const { tuneId, id } = this.getData();
    await NgenicTunesClient.setActiveControl(tuneId, id, active);
    const room = this.homey.app.climateSystems.get(tuneId)?.metadata?.rooms.find(r => r.nodeUuid === id);
    if (room) room.activeControl = active;
  }

  async onSettings({ newSettings, changedKeys }: SettingsChange<SensorSettings>) {
    if (changedKeys.includes('active_control')) {
      await this.setActiveControl(newSettings.active_control);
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
    this.homey.app.unregisterClimateDevice(this);
  }
}

export = MySensorDevice;
