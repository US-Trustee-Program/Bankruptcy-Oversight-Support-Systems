const EASTERN_TIME_ZONE = 'America/New_York';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** One Eastern calendar day as a UTC range: start inclusive, end exclusive. */
export type EasternDayWindow = {
  day: string; // YYYY-MM-DD
  start: string; // ISO 8601 UTC
  end: string; // ISO 8601 UTC
};

const easternParts = new Intl.DateTimeFormat('en-US', {
  timeZone: EASTERN_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function wallClockInEastern(instantMs: number) {
  const parts = Object.fromEntries(
    easternParts.formatToParts(new Date(instantMs)).map((part) => [part.type, part.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    // The Eastern wall-clock time read as if it were UTC.
    asUtcMs: Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    ),
  };
}

function offsetMs(instantMs: number): number {
  return wallClockInEastern(instantMs).asUtcMs - Math.floor(instantMs / 1000) * 1000;
}

/** The UTC instant of midnight Eastern at the start of the given YYYY-MM-DD. */
function easternMidnight(day: string): number {
  const midnightAsUtc = Date.parse(`${day}T00:00:00.000Z`);
  // 00:00 UTC on `day` is the previous Eastern evening. US clock changes happen at 02:00 local,
  // never between that evening and midnight, so its offset is the one in force at midnight.
  return midnightAsUtc - offsetMs(midnightAsUtc);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function toWindow(day: string): EasternDayWindow {
  return {
    day,
    start: new Date(easternMidnight(day)).toISOString(),
    end: new Date(easternMidnight(addDays(day, 1))).toISOString(),
  };
}

/**
 * The complete Eastern calendar days after lastProcessedDay, up to the latest day complete at
 * `now`, oldest first. With no lastProcessedDay, only the latest complete day (never a backfill).
 */
export function getOwedEasternDays(
  lastProcessedDay: string | undefined,
  now: Date,
): EasternDayWindow[] {
  const latestCompleteDay = addDays(wallClockInEastern(now.getTime()).day, -1);
  if (!lastProcessedDay) return [toWindow(latestCompleteDay)];

  const windows: EasternDayWindow[] = [];
  for (let day = addDays(lastProcessedDay, 1); day <= latestCompleteDay; day = addDays(day, 1)) {
    windows.push(toWindow(day));
  }
  return windows;
}
