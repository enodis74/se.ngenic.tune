'use strict';

const Homey = require('homey');

const NgenicTunesClient = require('../../lib/NgenicTunesClient');
const { readMeasurement, updateNodeStatus, updateTemperature, updateHumidity } = require('../../lib/deviceCapabilities');

module.exports = class MySensorDevice extends Homey.Device {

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

  /**
   * onInit is called when the device is initialized.
   */
  async onInit() {
    this.log('Sensor device has been initialized');
    this.log('Tune ID:', this.getData().tuneId);
    this.log('Node ID:', this.getData().id);

    await this.updateState().catch(error => this.error('Error:', error));
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerUpdateCallback(this.updateStateCallback);
  }

  /**
   * onAdded is called when the user adds the device, called just after pairing.
   */
  async onAdded() {
    this.log('Sensor device has been added');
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

  /**
   * onRenamed is called when the user updates the device's name.
   * This method can be used this to synchronise the name to the device.
   * @param {string} name The new name
   */
  async onRenamed(name) {
    this.log('Sensor device was renamed');
  }

  /**
   * onDeleted is called when the user deleted the device.
   */
  async onDeleted() {
    this.log('Sensor device has been deleted');
    this.homey.app.unregisterUpdateCallback(this.updateStateCallback);
  }
};
