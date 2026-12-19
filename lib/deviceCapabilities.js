'use strict';

// Homey keeps the capability list from the time a device was paired.
async function addMissingCapabilities(device) {
  for (const id of device.driver.manifest.capabilities) {
    if (!device.hasCapability(id)) await device.addCapability(id);
  }
}

async function optionalData(request) {
  try {
    return await request;
  } catch (error) {
    if (error.code !== 'NGENIC_NO_CONTENT') throw error;
    return null;
  }
}

async function readMeasurement(request) {
  const data = await optionalData(request);
  // Track energy queries use the first period of the requested interval.
  const measurement = Array.isArray(data) ? data[0] : data;
  return measurement?.hasValue !== false && Number.isFinite(measurement?.value)
    ? measurement.value : null;
}

function percentage(value, maximum) {
  if (!Number.isFinite(maximum) || maximum <= 0 ||
      !Number.isFinite(value) || value < 0 || value > maximum) return null;
  return value / maximum * 100;
}

async function updateNodeStatus(device, request, { rawBatteryFallback = false } = {}) {
  const status = await optionalData(request);
  if (device.hasCapability('measure_battery')) {
    const battery = rawBatteryFallback && !(status?.maxBattery > 0)
      ? status?.battery ?? null
      : percentage(status?.battery, status?.maxBattery);
    await device.setCapabilityValue('measure_battery', battery);
  }
  await device.setCapabilityValue('measure_signal_strength', percentage(status?.radioStatus, status?.maxRadioStatus));
}

function updateTemperature(device, offset) {
  const raw = device.rawTemperature;
  if (raw === undefined) return;
  return device.setCapabilityValue('measure_temperature', raw === null ? null : raw + offset);
}

function updateHumidity(device, offset) {
  const raw = device.rawHumidity;
  if (raw === undefined) return;
  const adjusted = raw === null ? null : Math.min(100, Math.max(0, raw + offset));
  return device.setCapabilityValue('measure_humidity', adjusted);
}

function energyPeriods(timeSupport) {
  return [
    ['', new Date(0).toISOString()],
    ['_since_midnight', timeSupport.getStartOfDayInUTC()],
    ['_this_month', timeSupport.getStartOfMonthInUTC()],
    ['_this_year', timeSupport.getStartOfYearInUTC()],
  ];
}

module.exports = {
  addMissingCapabilities, readMeasurement, updateNodeStatus, updateTemperature, updateHumidity, energyPeriods,
};
