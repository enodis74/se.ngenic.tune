'use strict';

const Homey = require('homey');

const NgenicTunesClient = require('../../lib/NgenicTunesClient');
const { readMeasurement, updateTemperature } = require('../../lib/deviceCapabilities');

module.exports = class MyOutdoorSensorDevice extends Homey.Device {
  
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

  /**
   * onInit is called when the device is initialized.
   */
  async onInit() {
    this.log('Outdoor Sensor device has been initialized');

    await this.updateState().catch(error => this.error('Error:', error));
    this.updateStateCallback = this.updateState.bind(this);
    this.homey.app.registerUpdateCallback(this.updateStateCallback);
  }

  /**
   * onAdded is called when the user adds the device, called just after pairing.
   */
  async onAdded() {
    this.log('Outdoor Sensor device has been added');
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
    if (changedKeys.includes('temperature_offset')) {
      await updateTemperature(this, newSettings.temperature_offset);
    }
  }

  /**
   * onRenamed is called when the user updates the device's name.
   * This method can be used this to synchronise the name to the device.
   * @param {string} name The new name
   */
  async onRenamed(name) {
    this.log('Outdoor Sensor device was renamed');
  }

  /**
   * onDeleted is called when the user deleted the device.
   */
  async onDeleted() {
    this.log('Outdoor Sensor device has been deleted');
    this.homey.app.unregisterUpdateCallback(this.updateStateCallback);
  }
};
