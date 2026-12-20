// Only fields read or updated by the app are described here. Room and control
// updates preserve the other fields returned by Ngenic.
export type TuneSummary = { tuneUuid: string; tuneName: string };

export type TuneNode = {
  uuid: string;
  type: number;
  device: { type: number };
};

export type Room = {
  name: string;
  nodeUuid: string;
  activeControl: boolean;
  targetTemperature: number;
};

export type Tune = {
  uuid: string;
  name: string;
  buildingInfo?: { mainFuseSize?: number | null } | null;
  gateway: { children: TuneNode[] };
  rooms: Room[];
  controlSettings: ControlSettings;
  setpointSchedules: SetpointSchedule[];
};

export type Measurement = {
  hasValue?: boolean;
  value?: number | null;
  time?: string;
};

export type NodeMeasurement = {
  uuid: string;
  measurementType: string;
  measurement: Measurement | null;
};

export type NodeStatus = {
  nodeUuid: string;
  battery?: number | null;
  maxBattery?: number | null;
  radioStatus?: number | null;
  maxRadioStatus?: number | null;
};

export type ControlSettings = {
  controlOnSpotPrice: boolean;
  spotPriceFactorIndex: number;
};

export type SetpointSchedule = { startTime: string; endTime: string };

export type NoContentError = Error & { code: 'NGENIC_NO_CONTENT'; status: number };

export function isNoContent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'NGENIC_NO_CONTENT';
}
