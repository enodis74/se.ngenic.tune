import { Device } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import { TRACK_EXTRAS_EVERY } from '../../lib/polling';
import { addMissingCapabilities, readMeasurement, updateNodeStatus, energyPeriods } from '../../lib/deviceCapabilities';
import type { NodeData, TuneHomey, UpdateCallback } from '../../lib/devices';

class MyTrackOptoDevice extends Device {
  declare homey: TuneHomey;
  declare getData: () => NodeData;
  private updateStateCallback?: UpdateCallback;

  updateCounter = 0;
  updatedAt: number | null = null;
  energyUpdatedAt: number | null = null;

  async updateState() {
    // Count polling turns even if a request or a capability update fails.
    const updateExtras = this.updateCounter % TRACK_EXTRAS_EVERY === 0;
    this.updateCounter++;

    try {
      const { tuneId, id } = this.getData();
      const power = await readMeasurement(NgenicTunesClient.getNodePower(tuneId, id));
      await this.setCapabilityValue('measure_power', power === null ? null : power * 1000);

      if (updateExtras) {
        await updateNodeStatus(this, NgenicTunesClient.getNodeStatus(tuneId, id), { rawBatteryFallback: true });

        const end = new Date().toISOString();
        for (const [suffix, start] of energyPeriods(this.homey.app.timeSupport)) {
          const imported = await readMeasurement(NgenicTunesClient.getNodeImportedEnergy(tuneId, id, start, end));
          await this.setCapabilityValue('meter_power.imported' + suffix, imported);
        }
      }
      this.updatedAt = Date.now();
      if (updateExtras) this.energyUpdatedAt = this.updatedAt;
    }
    catch (error) {
      this.error('Error:', error);
    }

    this.log('updateState completed');
  }

  async onInit() {
    this.log('Track Opto device has been initialized');
    await addMissingCapabilities(this);
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerTrackUpdateCallback(this.updateStateCallback, 'opto');

    await this.updateState().catch(error => this.error('Error:', error));
  }

  async onAdded() {
    this.log('Track Opto device has been added');
  }

  async onSettings() {
    this.log('Track Opto device settings where changed');
  }

  async onRenamed(name: string) {
    this.log('Track Opto device was renamed');
  }

  async onDeleted() {
    this.log('Track Opto device has been deleted');
    this.homey.app.unregisterTrackUpdateCallback(this.updateStateCallback, 'opto');
  }
}

export = MyTrackOptoDevice;
