export function getTenantDayBoundsUtc(timezone: string, now: Date = new Date()): {
  startOfDay: Date;
  endOfDay: Date;
} {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US-u-ca-gregory", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US-u-ca-gregory", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }

  const partsFor = (date: Date) => {
    const parts = formatter.formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value);
    return {
      year: value("year"),
      month: value("month"),
      day: value("day"),
      hour: value("hour"),
      minute: value("minute"),
      second: value("second"),
    };
  };
  const currentLocal = partsFor(now);
  const localMidnightToUtc = (year: number, month: number, day: number): Date => {
    const desiredLocalAsUtc = Date.UTC(year, month - 1, day);
    let candidate = desiredLocalAsUtc;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const observed = partsFor(new Date(candidate));
      const observedLocalAsUtc = Date.UTC(
        observed.year,
        observed.month - 1,
        observed.day,
        observed.hour,
        observed.minute,
        observed.second
      );
      const adjustment = desiredLocalAsUtc - observedLocalAsUtc;
      candidate += adjustment;
      if (adjustment === 0) break;
    }
    return new Date(candidate);
  };

  const startOfDay = localMidnightToUtc(
    currentLocal.year,
    currentLocal.month,
    currentLocal.day
  );
  const nextLocalDay = new Date(
    Date.UTC(currentLocal.year, currentLocal.month - 1, currentLocal.day + 1)
  );
  const nextStartOfDay = localMidnightToUtc(
    nextLocalDay.getUTCFullYear(),
    nextLocalDay.getUTCMonth() + 1,
    nextLocalDay.getUTCDate()
  );
  return { startOfDay, endOfDay: new Date(nextStartOfDay.getTime() - 1) };
}
