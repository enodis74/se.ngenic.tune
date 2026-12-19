import type { Device } from 'homey';
import type NgenicTunesApp = require('../app');

export type TuneHomey = Device['homey'] & { app: NgenicTunesApp };
export type UpdateCallback = () => Promise<void>;

// Controller discovery can return undefined for a Tune without a controller.
export type TuneData = { id: string; controllerId: string | undefined };
export type NodeData = { id: string; tuneId: string };
export type OutdoorData = { id: string | undefined; tuneId: string };
export type PairingDevice<Data> = { name: string; data: Data };

export type TuneSettings = {
  control_on_spot_price: boolean;
  spot_price_factor_index: number;
};

export type OutdoorSettings = { temperature_offset: number };
export type SensorSettings = OutdoorSettings & {
  active_control: boolean;
  humidity_offset: number;
};

export type SettingsChange<Settings> = {
  oldSettings: Settings;
  newSettings: Settings;
  changedKeys: (keyof Settings)[];
};
