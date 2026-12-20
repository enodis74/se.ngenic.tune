import type { ClimateDevice, ClimateSystem } from '../../lib/ClimateSystem';
import type { TuneHomey } from '../../lib/devices';
import type TuneDevice = require('../../drivers/tune/device');
import Client = require('../../lib/NgenicTunesClient');

type Request = { homey: TuneHomey; query: { system?: string } };

function reading(device: ClimateDevice | undefined, capability: string): number | null {
  const value = device?.getCapabilityValue(capability);
  return Number.isFinite(value) ? value : null;
}

function status(device?: ClimateDevice) {
  return { battery: reading(device, 'measure_battery'), signal: reading(device, 'measure_signal_strength') };
}

function targetOptions(tune: TuneDevice) {
  const { min, max, step }: { min: number; max: number; step: number } =
    tune.getCapabilityOptions('target_temperature');
  return { min, max, step };
}

// Only absolute schedule times can be compared reliably across time zones.
function nextStart(system: ClimateSystem) {
  let next: number | null = null;
  const now = Date.now();
  for (const { startTime } of system.metadata?.schedules ?? []) {
    if (!/(Z|[+-]\d\d:\d\d)$/.test(startTime)) continue;
    const time = Date.parse(startTime);
    if (time > now && (next === null || time < next)) next = time;
  }
  return next;
}

export async function getState({ homey, query }: Request) {
  const system = homey.app.climateSystems.get(query.system ?? '');
  const tune = system?.tune;
  if (!system || !tune) return null;

  const devices = Array.from(system.devices);
  const outdoor = devices.find(d => d.climateType === 'outdoor');
  const sensors = new Map(devices.filter(d => d.climateType === 'sensor').map(d => [d.getData().id, d]));
  const { updatedAt, failed, metadata } = system;
  const planning = tune.getCapabilityValue('in_planning');
  return {
    updatedAt,
    stale: failed || (updatedAt !== null && Date.now() - updatedAt > 2 * homey.app.climateRotation),
    indoor: reading(tune, 'measure_temperature'),
    target: reading(tune, 'target_temperature'),
    ...targetOptions(tune),
    outdoor: outdoor ? reading(outdoor, 'measure_temperature') : reading(tune, 'measure_temperature.outside'),
    control: reading(tune, 'measure_temperature.control'),
    setpoint: reading(tune, 'measure_temperature.setpoint'),
    ...status(tune),
    priceEnabled: tune.getSetting('control_on_spot_price') ?? null,
    factor: tune.getSetting('spot_price_factor_index') ?? null,
    planning: metadata?.schedules && typeof planning === 'boolean' ? planning : null,
    nextPlan: nextStart(system),
    rooms: (metadata?.rooms ?? []).map(room => {
      const sensor = sensors.get(room.nodeUuid);
      return {
        id: room.nodeUuid, name: room.name || sensor?.getName(), paired: !!sensor,
        active: sensor ? sensor.getSetting('active_control') : room.activeControl,
        temperature: reading(sensor, 'measure_temperature'),
        humidity: reading(sensor, 'measure_humidity'),
        ...status(sensor),
      };
    }),
  };
}

export async function command(request: Request & { body: Record<string, unknown> }) {
  const { homey, query, body } = request;
  const system = homey.app.climateSystems.get(query.system ?? '');
  const tune = system?.tune;
  if (!system || !tune) throw new Error('Tune unavailable');
  const { action, value } = body;
  try {
    if (Client.isRateLimited()) throw new Error();
    if (action === 'refresh') {
      await system.poll();
      if (system.failed) throw new Error();
    } else if (action === 'target' && typeof value === 'number') {
      const { min, max, step } = targetOptions(tune);
      if (value < min || value > max || !Number.isInteger((value - min) / step)) throw new Error();
      await Client.setTargetTemperature(system.id, value);
      await tune.setCapabilityValue('target_temperature', value);
    } else if (action === 'room' && typeof value === 'boolean' && typeof body.room === 'string') {
      const room = system.metadata?.rooms.find(r => r.nodeUuid === body.room);
      if (!room) throw new Error();
      await Client.setActiveControl(system.id, room.nodeUuid, value);
      room.activeControl = value;
      const sensor = Array.from(system.devices).find(d => d.climateType === 'sensor' && d.getData().id === room.nodeUuid);
      if (sensor?.climateType === 'sensor') await sensor.setSettings({ active_control: value });
    } else if (action === 'price' && typeof value === 'boolean') {
      await tune.setSpotPriceEnabled(value);
    } else if (action === 'factor' && typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100) {
      await tune.setSpotPriceFactor(value);
    } else {
      throw new Error();
    }
  } catch {
    // Only expose a safe error to the dashboard, even for failed HTTP requests.
    throw new Error('Tune command failed');
  }
  return getState(request);
}
