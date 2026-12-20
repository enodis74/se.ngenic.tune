import type { Device } from 'homey';
import { DateTime } from 'luxon';

class TimeSupport {
  private static instance?: TimeSupport;

  constructor(private readonly homey: Device['homey']) {
    if (!TimeSupport.instance) TimeSupport.instance = this;
    return TimeSupport.instance;
  }

  getStartOfDayInUTC() {
    const localNow = DateTime.now().setZone(this.homey.clock.getTimezone());
    const localMidnight = localNow.startOf('day');
    const localMidnightUTC = localMidnight.toUTC().toISO();

    return localMidnightUTC;
  }

  getStartOfMonthInUTC() {
    const localNow = DateTime.now().setZone(this.homey.clock.getTimezone());
    const localMonth = localNow.startOf('month');
    const localMonthUTC = localMonth.toUTC().toISO();

    return localMonthUTC;
  }

  getStartOfYearInUTC() {
    const localNow = DateTime.now().setZone(this.homey.clock.getTimezone());
    const localYear = localNow.startOf('year');
    const localYearUTC = localYear.toUTC().toISO();

    return localYearUTC;
  }

  inPlanningPeriod(startDate: string, endDate: string) {
    const localNow = DateTime.now();
    const inPlanning = localNow >= DateTime.fromISO(startDate) && localNow <= DateTime.fromISO(endDate);

    return inPlanning;
  }
}

export = TimeSupport;
