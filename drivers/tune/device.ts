import { Device } from 'homey';
import type { ClimatePoll } from '../../lib/ClimateSystem';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import { addMissingCapabilities, updateNodeStatus } from '../../lib/deviceCapabilities';
import type { TuneData, TuneHomey, SettingsChange, TuneSettings } from '../../lib/devices';
import type { ControlSettings } from '../../lib/ngenic';

class MyTuneDevice extends Device {
  declare homey: TuneHomey;
  declare getData: () => TuneData;
  declare getSetting: <K extends keyof TuneSettings>(key: K) => TuneSettings[K];
  declare setSettings: (settings: Partial<TuneSettings>) => Promise<void>;
  readonly climateType = 'tune';
  // A command can confirm one field before the first Tune metadata read.
  spotPrice: Partial<ControlSettings> = {};

  async updateState(poll: ClimatePoll) {
    try {
      const { controllerId } = this.getData();
      const { rooms, controlSettings, schedules } = await poll.metadata();
      if (!controlSettings) throw new Error('Missing Tune control settings');
      this.spotPrice = controlSettings;
      await this.setSettings({'control_on_spot_price': controlSettings.controlOnSpotPrice});
      await this.setSettings({'spot_price_factor_index': controlSettings.spotPriceFactorIndex});

      const active = rooms.find(room => room.activeControl === true);
      if (!active) throw new Error('No room with active control found');
      await this.setCapabilityValue('target_temperature', active.targetTemperature);

      await this.setCapabilityValue('measure_temperature.setpoint', await poll.setpoint(controllerId));
      await this.setCapabilityValue('measure_temperature', await poll.process(controllerId));
      await this.setCapabilityValue('measure_temperature.outside', await poll.temperature(controllerId));
      await this.setCapabilityValue('measure_temperature.control', await poll.control(controllerId));
      await updateNodeStatus(this, poll.status(controllerId));

      if (schedules) {
        const planning = schedules.some(schedule =>
          this.homey.app.timeSupport.inPlanningPeriod(schedule.startTime, schedule.endTime));
        await this.setCapabilityValue('in_planning', planning);
      }

      // Refresh all rooms even when no indoor sensor is paired separately.
      await poll.humidity();

      this.log('updateState completed');
      return true;
    }
    catch (error) {
      this.error('Error:', error);
      return false;
    }
  }

  async setSpotPriceEnabled(enabled: boolean) {
    await NgenicTunesClient.setControlSettings(this.getData().id, { controlOnSpotPrice: enabled });
    this.spotPrice.controlOnSpotPrice = enabled;
    await this.setSettings({ control_on_spot_price: enabled });
  }

  async setSpotPriceFactor(factor: number) {
    await NgenicTunesClient.setControlSettings(this.getData().id, { spotPriceFactorIndex: factor });
    this.spotPrice.spotPriceFactorIndex = factor;
    await this.setSettings({ spot_price_factor_index: factor });
  }

  async onInit() {
    this.log('Tune device has been initialized');
    await addMissingCapabilities(this);
    this.homey.app.registerClimateDevice(this);

    this.registerCapabilityListener('target_temperature', async (value: number) => {
      try {
        await NgenicTunesClient.setTargetTemperature(this.getData().id, value);
      } catch {
        throw new Error('Could not set the Ngenic target temperature.');
      }
    });
  }

  async onAdded() {
    this.log('Tune device has been added');
  }

  async onSettings({ newSettings, changedKeys }: SettingsChange<TuneSettings>) {
    const controlSettings = await NgenicTunesClient.getControlSettings(this.getData().id);

    if (changedKeys.includes('control_on_spot_price')) {
      controlSettings.controlOnSpotPrice = newSettings.control_on_spot_price;
    }

    if (changedKeys.includes('spot_price_factor_index')) {
      controlSettings.spotPriceFactorIndex = newSettings.spot_price_factor_index;
    }

    await NgenicTunesClient.setControlSettings(this.getData().id, controlSettings);
    this.spotPrice.controlOnSpotPrice = controlSettings.controlOnSpotPrice;
    this.spotPrice.spotPriceFactorIndex = controlSettings.spotPriceFactorIndex;
  }

  async onRenamed(name: string) {
    this.log('Tune device was renamed');
  }

  async onDeleted() {
    this.log('Tune device has been deleted');
    this.homey.app.unregisterClimateDevice(this);
  }
}

export = MyTuneDevice;
