// The minute window is confirmed. The hourly figure is a planning assumption.
export const API_MINUTE_LIMIT = 40;
export const ASSUMED_API_HOURLY_LIMIT = 1_000;
export const MAX_CONTINUOUS_REQUESTS_PER_HOUR = 800;
export const MAX_CLIMATE_REQUESTS_PER_HOUR = 320;
export const MIN_CLIMATE_INTERVAL_MS = 60_000;
export const CLIMATE_INTERVAL_STEP_MS = 30_000;
export const CLIMATE_STATUS_EVERY = 5;
export const TRACK_INTERVAL_MS = 45_000;
export const TRACK_EXTRAS_EVERY = 20;

const HOUR_MS = 3_600_000;

export function trackRequestsPerHour(han: number, opto: number) {
  if (!han && !opto) return 0;
  // One global Track turn. HAN reads 5 plus 9 extras, Opto 1 plus 5 extras.
  const cost = han * (5 + 9 / TRACK_EXTRAS_EVERY) + opto * (1 + 5 / TRACK_EXTRAS_EVERY);
  return HOUR_MS / TRACK_INTERVAL_MS * cost / (han + opto);
}

export function climateRotationMs(costs: number[], trackPerHour: number) {
  const budget = Math.min(MAX_CLIMATE_REQUESTS_PER_HOUR, MAX_CONTINUOUS_REQUESTS_PER_HOUR - trackPerHour);
  const requests = costs.reduce((sum, cost) => sum + cost, 0);
  const duration = Math.max(costs.length * MIN_CLIMATE_INTERVAL_MS, HOUR_MS * requests / budget);
  return Math.ceil(duration / CLIMATE_INTERVAL_STEP_MS) * CLIMATE_INTERVAL_STEP_MS;
}
