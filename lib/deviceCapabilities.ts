import type { Device } from 'homey';
import type TimeSupport = require('./TimeSupport');
import { isNoContent, type Measurement, type NodeStatus } from './ngenic';

// Homey keeps the capability list from the time a device was paired.
export async function addMissingCapabilities(device: Device) {
  const capabilities: string[] = device.driver.manifest.capabilities;
  for (const id of capabilities) {
    if (!device.hasCapability(id)) await device.addCapability(id);
  }
}

export async function optionalData<T>(request: Promise<T>) {
  try {
    return await request;
  } catch (error) {
    if (!isNoContent(error)) throw error;
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return Number.isFinite(value);
}

export function measurementValue(measurement: Measurement | null | undefined) {
  const value = measurement?.value;
  return measurement?.hasValue !== false && isFiniteNumber(value) ? value : null;
}

export async function readMeasurement(request: Promise<Measurement | Measurement[] | null>) {
  const data = await optionalData(request);
  // Track energy queries use the first period of the requested interval.
  return measurementValue(Array.isArray(data) ? data[0] : data);
}

export function percentage(value: number | null | undefined, maximum: number | null | undefined) {
  if (!isFiniteNumber(maximum) || maximum <= 0 ||
      !isFiniteNumber(value) || value < 0 || value > maximum) return null;
  return value / maximum * 100;
}

export async function updateNodeStatus(
  device: Device, request: Promise<NodeStatus | undefined> | undefined, { rawBatteryFallback = false } = {},
) {
  // No scheduled read and no cached status. Leave the published values alone.
  if (!request) return;
  const status = await optionalData(request);
  if (device.hasCapability('measure_battery')) {
    // Track Opto uses the raw battery value when there is no positive maximum.
    const maxBattery = status?.maxBattery ?? 0;
    const battery = rawBatteryFallback && !(maxBattery > 0)
      ? status?.battery ?? null
      : percentage(status?.battery, maxBattery);
    await device.setCapabilityValue('measure_battery', battery);
  }
  await device.setCapabilityValue('measure_signal_strength', percentage(status?.radioStatus, status?.maxRadioStatus));
}

export function updateTemperature(device: Device & { rawTemperature?: number | null }, offset: number) {
  const raw = device.rawTemperature;
  if (raw === undefined) return;
  return device.setCapabilityValue('measure_temperature', raw === null ? null : raw + offset);
}

export function updateHumidity(device: Device & { rawHumidity?: number | null }, offset: number) {
  const raw = device.rawHumidity;
  if (raw === undefined) return;
  const adjusted = raw === null ? null : Math.min(100, Math.max(0, raw + offset));
  return device.setCapabilityValue('measure_humidity', adjusted);
}

export function energyPeriods(timeSupport: TimeSupport): [string, string | null][] {
  return [
    ['', new Date(0).toISOString()],
    ['_since_midnight', timeSupport.getStartOfDayInUTC()],
    ['_this_month', timeSupport.getStartOfMonthInUTC()],
    ['_this_year', timeSupport.getStartOfYearInUTC()],
  ];
}
