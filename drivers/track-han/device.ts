import { Device } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import { TRACK_EXTRAS_EVERY } from '../../lib/polling';
import { addMissingCapabilities, readMeasurement, updateNodeStatus, energyPeriods } from '../../lib/deviceCapabilities';
import type { NodeData, TuneHomey, UpdateCallback } from '../../lib/devices';

class MyTrackHanDevice extends Device {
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
      const produced = await readMeasurement(NgenicTunesClient.getNodeProducedPower(tuneId, id));
      const netWatts = power === null || produced === null ? null : power * 1000 - produced * 1000;
      await this.setCapabilityValue('measure_power', netWatts);

      await this.setCapabilityValue('measure_current.L1', await readMeasurement(NgenicTunesClient.getNodeCurrentL1(tuneId, id)));
      await this.setCapabilityValue('measure_current.L2', await readMeasurement(NgenicTunesClient.getNodeCurrentL2(tuneId, id)));
      await this.setCapabilityValue('measure_current.L3', await readMeasurement(NgenicTunesClient.getNodeCurrentL3(tuneId, id)));

      if (updateExtras) {
        await updateNodeStatus(this, NgenicTunesClient.getNodeStatus(tuneId, id));

        const end = new Date().toISOString();
        for (const [suffix, start] of energyPeriods(this.homey.app.timeSupport)) {
          const imported = await readMeasurement(NgenicTunesClient.getNodeImportedEnergy(tuneId, id, start, end));
          await this.setCapabilityValue('meter_power.imported' + suffix, imported);

          const exported = await readMeasurement(NgenicTunesClient.getNodeExportedEnergy(tuneId, id, start, end));
          await this.setCapabilityValue('meter_power.exported' + suffix, exported);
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
    this.log('Track HAN device has been initialized');
    await addMissingCapabilities(this);
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerTrackUpdateCallback(this.updateStateCallback, 'han');

    await this.updateState().catch(error => this.error('Error:', error));
  }

  async onAdded() {
    this.log('Track HAN device has been added');
  }

  async onSettings() {
    this.log('Track HAN device settings where changed');
  }

  async onRenamed(name: string) {
    this.log('Track HAN device was renamed');
  }

  async onDeleted() {
    this.log('Track HAN device has been deleted');
    this.homey.app.unregisterTrackUpdateCallback(this.updateStateCallback, 'han');
  }
}

export = MyTrackHanDevice;
