'use strict';

const Homey = require('homey');
const NgenicTunesClient = require('../../lib/NgenicTunesClient');
const { addMissingCapabilities, readMeasurement, updateNodeStatus, energyPeriods } = require('../../lib/deviceCapabilities');

module.exports = class MyTrackOptoDevice extends Homey.Device {

  /*
   * TRACK_OPTO_EXTRA_DATA_UPDATE_INTERVAL is used to update
   * non-realtime critical capabilities such as signal strength
   * and imported energy. This data is updated every 20th
   * call to updateState, giving an update frequency of once every
   * 15 minutes for systems with maximum one Track device. If more Track
   * devices are installed all capabilities will be reported more seldom.
   * 
   * This is to avoid flooding the Ngenic API with requests.
   */
  static TRACK_OPTO_EXTRA_DATA_UPDATE_INTERVAL = 20;

  updateCounter = 0;

  async updateState() {
    // Count polling turns even if a request or a capability update fails.
    const updateExtras = this.updateCounter % MyTrackOptoDevice.TRACK_OPTO_EXTRA_DATA_UPDATE_INTERVAL === 0;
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
    }
    catch (error) {
      this.error('Error:', error);
    }

    this.log('updateState completed');
  }

  /**
   * onInit is called when the device is initialized.
   */
  async onInit() {
    this.log('Track Opto device has been initialized');
    await addMissingCapabilities(this);
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerTrackUpdateCallback(this.updateStateCallback);

    await this.updateState().catch(error => this.error('Error:', error));
  }

  /**
   * onAdded is called when the user adds the device, called just after pairing.
   */
  async onAdded() {
    this.log('Track Opto device has been added');
  }

  /**
   * onSettings is called when the user updates the device's settings.
   * @param {object} event the onSettings event data
   * @param {object} event.oldSettings The old settings object
   * @param {object} event.newSettings The new settings object
   * @param {string[]} event.changedKeys An array of keys changed since the previous version
   * @returns {Promise<string|void>} return a custom message that will be displayed
   */
  async onSettings({ oldSettings, newSettings, changedKeys }) {
    this.log('Track Opto device settings where changed');
  }

  /**
   * onRenamed is called when the user updates the device's name.
   * This method can be used this to synchronise the name to the device.
   * @param {string} name The new name
   */
  async onRenamed(name) {
    this.log('Track Opto device was renamed');
  }

  /**
   * onDeleted is called when the user deleted the device.
   */
  async onDeleted() {
    this.log('Track Opto device has been deleted');
    this.homey.app.unregisterTrackUpdateCallback(this.updateStateCallback);
  }

};
