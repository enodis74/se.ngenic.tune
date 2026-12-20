import Client = require('./NgenicTunesClient');
import { measurementValue, optionalData } from './deviceCapabilities';
import { CLIMATE_STATUS_EVERY } from './polling';
import type { ControlSettings, Measurement, NodeStatus, Room, SetpointSchedule } from './ngenic';
import type TuneDevice = require('../drivers/tune/device');
import type SensorDevice = require('../drivers/sensor/device');
import type OutdoorDevice = require('../drivers/outdoor-sensor/device');

export type ClimateDevice = TuneDevice | SensorDevice | OutdoorDevice;
export type ClimatePoll = ReturnType<ClimateSystem['createPoll']>;

type Metadata = {
  rooms: Room[];
  mainFuseSize: number | null;
  controlSettings?: ControlSettings;
  schedules?: SetpointSchedule[];
};

function reading(data: Measurement | null | undefined) {
  return { value: measurementValue(data), time: data?.time };
}

type Reading = ReturnType<typeof reading>;

export class ClimateSystem {
  readonly devices = new Set<ClimateDevice>();
  private statusTurn = 0;
  metadata?: Metadata;
  temperatures = new Map<string, Reading>();
  humidities = new Map<string, Reading>();
  statuses = new Map<string, NodeStatus>();
  setpoint?: Reading;
  process?: Reading;
  control?: Reading;
  private currentPoll?: Promise<void>;
  updatedAt: number | null = null;
  failed = false;

  get tune() {
    return Array.from(this.devices).find(device => device.climateType === 'tune');
  }

  constructor(readonly id: string) {}

  private async readMetadata(hasTune: boolean) {
    const tune = hasTune ? await Client.getTune(this.id) : undefined;
    const rooms = tune ? tune.rooms : await Client.getRooms(this.id);
    const settings = tune?.controlSettings;
    const fuse = tune?.buildingInfo?.mainFuseSize;
    this.metadata = {
      mainFuseSize: typeof fuse === 'number' && Number.isFinite(fuse) && fuse > 0 ? fuse : null,
      rooms: rooms.map(({ nodeUuid, name, activeControl, targetTemperature }) =>
        ({ nodeUuid, name, activeControl, targetTemperature })),
      controlSettings: settings && {
        controlOnSpotPrice: settings.controlOnSpotPrice,
        spotPriceFactorIndex: settings.spotPriceFactorIndex,
      },
      schedules: tune?.setpointSchedules?.map(({ startTime, endTime }) => ({ startTime, endTime })),
    };
    return this.metadata;
  }

  private async readNodes(type: 'temperature_C' | 'humidity_relative_percent', ids: Set<string>, hasTune: boolean) {
    const values = new Map<string, Reading>();
    if (hasTune || ids.size > 1) {
      const rows = await optionalData(Client.getLatestMeasurements(this.id, type));
      for (const id of ids) values.set(id, reading(null));
      for (const row of rows ?? []) {
        if (row.measurementType === type && ids.has(row.uuid)) values.set(row.uuid, reading(row.measurement));
      }
    } else {
      const [id] = ids;
      if (id) values.set(id, reading(await optionalData(Client.getNodeMeasurementLatest(this.id, id, { type }))));
    }
    return values;
  }

  private async readStatuses(ids: Set<string>) {
    const rows = await optionalData(Client.getNodeStatuses(this.id));
    const statuses = new Map<string, NodeStatus>();
    for (const { nodeUuid, battery, maxBattery, radioStatus, maxRadioStatus } of rows ?? []) {
      if (ids.has(nodeUuid)) statuses.set(nodeUuid, { nodeUuid, battery, maxBattery, radioStatus, maxRadioStatus });
    }
    this.statuses = statuses;
    return statuses;
  }

  addDevice(device: ClimateDevice) {
    this.devices.add(device);
    if (device.climateType === 'tune') this.updatedAt = null;
    if (device.climateType !== 'outdoor') this.statusTurn = 0;
  }

  private requiredNodes() {
    const temperatureNodes = new Set<string>();
    const indoorNodes = new Set<string>();
    const statusNodes = new Set<string>();
    let hasTune = false;
    let hasController = false;
    for (const device of this.devices) {
      const id = device.climateType === 'tune' ? device.getData().controllerId : device.getData().id;
      if (device.climateType === 'tune') {
        hasTune = true;
        hasController = !!id;
      }
      if (!id) continue;
      temperatureNodes.add(id);
      if (device.climateType === 'sensor') indoorNodes.add(id);
      if (device.climateType !== 'outdoor') statusNodes.add(id);
    }
    return { hasTune, hasController, temperatureNodes, indoorNodes, statusNodes };
  }

  get requestsPerUpdate() {
    const { hasTune, hasController, temperatureNodes, indoorNodes } = this.requiredNodes();
    // A Tune covers its rooms even before the first metadata response.
    const rooms = hasTune || indoorNodes.size > 0;
    const temperature = hasTune || temperatureNodes.size ? 1 : 0;
    const metadataAndHumidity = rooms ? 2 : 0;
    const status = rooms ? 1 / CLIMATE_STATUS_EVERY : 0;
    return temperature + metadataAndHumidity + status + (hasController ? 3 : 0);
  }

  // Share each request (including failures) only within this pass. Device updates
  // keep their own error boundaries, so a failed controller read need not stop sensors.
  createPoll() {
    const { hasTune, temperatureNodes, indoorNodes, statusNodes } = this.requiredNodes();
    const statusDue = this.statusTurn++ % CLIMATE_STATUS_EVERY === 0;

    // Drop readings that no remaining device will refresh.
    if (!hasTune) {
      this.setpoint = this.process = this.control = undefined;
      if (!indoorNodes.size) {
        this.metadata = undefined;
        this.humidities.clear();
        this.statuses.clear();
      }
    }

    // Use the latest room list, including when only the outdoor read succeeds.
    const withRooms = (nodes: Set<string>) => {
      if (!hasTune || !this.metadata) return nodes;
      return new Set([...nodes, ...this.metadata.rooms.map(room => room.nodeUuid)]);
    };
    let metadata: Promise<Metadata> | undefined;
    let temperature: Promise<Map<string, Reading>> | undefined;
    let humidity: Promise<Map<string, Reading>> | undefined;
    let statuses: Promise<Map<string, NodeStatus>> | undefined;
    return {
      metadata: () => metadata ??= this.readMetadata(hasTune),
      temperature: async (id: string | undefined) => {
        if (!id && !hasTune) return null;
        temperature ??= this.readNodes('temperature_C', withRooms(temperatureNodes), hasTune);
        this.temperatures = await temperature;
        return id ? this.temperatures.get(id)?.value ?? null : null;
      },
      humidity: async (id?: string) => {
        humidity ??= this.readNodes('humidity_relative_percent', withRooms(indoorNodes), hasTune);
        this.humidities = await humidity;
        return id ? this.humidities.get(id)?.value ?? null : null;
      },
      status: (id: string | undefined) => {
        if (!statusDue) {
          const cached = id ? this.statuses.get(id) : undefined;
          return cached && Promise.resolve(cached);
        }
        statuses ??= this.readStatuses(withRooms(statusNodes));
        return statuses.then(rows => id ? rows.get(id) : undefined);
      },
      setpoint: async (id: string | undefined) => {
        this.setpoint = reading(id ? await optionalData(Client.getNodeSetpoint(this.id, id)) : null);
        return this.setpoint.value;
      },
      process: async (id: string | undefined) => {
        this.process = reading(id ? await optionalData(Client.getNodeProcessValue(this.id, id)) : null);
        return this.process.value;
      },
      control: async (id: string | undefined) => {
        this.control = reading(id ? await optionalData(Client.getNodeControlValue(this.id, id)) : null);
        return this.control.value;
      },
    };
  }

  // An explicit refresh can join a scheduled turn without issuing a second set of reads.
  poll = () => this.currentPoll ??= this.update().finally(() => { this.currentPoll = undefined; });

  private async update() {
    const poll = this.createPoll();
    // Resolve the room list before an outdoor sensor can start the shared temperature read.
    const tune = this.tune;
    let failed = tune ? !await tune.updateState(poll) : false;
    for (const device of this.devices) {
      if (device === tune) continue;
      if (!await device.updateState(poll)) failed = true;
    }
    this.failed = failed;
    if (!failed) this.updatedAt = Date.now();
  }
}
