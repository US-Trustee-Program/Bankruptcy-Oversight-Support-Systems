import {
  formatAppointmentStatus,
  getDivisionCodes,
  TrusteeAppointment,
} from '@common/cams/trustee-appointments';
import {
  AppointmentChapterType,
  formatAppointmentType,
  formatChapterType,
} from '@common/cams/trustees';
import { UstpDivision, UstpOfficeDetails } from '@common/cams/offices';
import { TrusteeDigestAppointment, TrusteeDigestOfficeDistrict } from '@common/cams/notifications';
import DateHelper from '@common/date-helper';

const CHAPTER_ORDER: AppointmentChapterType[] = ['7', '11', '11-subchapter-v', '12', '13'];

/** The appointment fields the digest shows; both live appointments and history snapshots have them. */
export type DigestAppointmentFields = Pick<
  TrusteeAppointment,
  | 'chapter'
  | 'appointmentType'
  | 'courtId'
  | 'divisionCode'
  | 'divisionCodes'
  | 'courtName'
  | 'appointedDate'
  | 'status'
  | 'effectiveDate'
>;

/** One appointment as it stood at the end of the digest day, and what changed that day. */
export type DigestAppointmentDay = {
  endOfDay: DigestAppointmentFields;
  /**
   * The start-of-day value when a status, chapter, type, court or division change was made that
   * day; null when the appointment was added that day; absent when none of those changed.
   */
  startOfDay?: DigestAppointmentFields | null;
  /** Who made that day's changes, in order of first change. Empty when absent startOfDay. */
  changedBy: string[];
};

export type TrusteeOfficesAndChapters = {
  offices: TrusteeDigestOfficeDistrict[];
  chapters: AppointmentChapterType[];
  appointments: TrusteeDigestAppointment[];
  unmappedDivisionCodes: string[];
};

/**
 * CAMS-989 and CAMS-990: the appointments the digest shows (active at the end of the day, or
 * active at its start and changed that day), each described with its changes; the districts
 * they cover, each with its USTP office (labelled "Name (Region N)"); and their chapters.
 * Changed appointments come first. Division codes with no office are returned so the caller
 * can log them; their districts are listed with no office.
 */
export function deriveOfficesAndChapters(
  days: DigestAppointmentDay[],
  officesByDivision: Map<string, UstpOfficeDetails>,
): TrusteeOfficesAndChapters {
  const shown = days.filter(
    (day) => day.endOfDay.status === 'active' || day.startOfDay?.status === 'active',
  );

  const pairs = new Map<string, { office?: UstpOfficeDetails; district: string }>();
  const unmapped = new Set<string>();
  for (const { endOfDay } of shown) {
    for (const divisionCode of getDivisionCodes(endOfDay)) {
      const office = officesByDivision.get(divisionCode);
      if (!office) unmapped.add(divisionCode);
      const district = districtName(endOfDay, divisionCode, officesByDivision);
      pairs.set(`${office?.officeCode ?? ''}|${district}`, { office, district });
    }
  }

  const chapters = new Set(shown.map(({ endOfDay }) => endOfDay.chapter));

  return {
    offices: [...pairs.values()]
      .sort(compareOfficeDistrict)
      .map(({ office, district }) =>
        office
          ? { office: `${office.officeName} (Region ${office.regionId})`, district }
          : { district },
      ),
    chapters: CHAPTER_ORDER.filter((chapter) => chapters.has(chapter)),
    appointments: shown
      .map((day) => {
        const firstDivision = getDivisionCodes(day.endOfDay)[0];
        return {
          day,
          office: firstDivision ? officesByDivision.get(firstDivision) : undefined,
          district: districtName(day.endOfDay, firstDivision, officesByDivision),
        };
      })
      .sort(
        (a, b) =>
          Number(a.day.startOfDay === undefined) - Number(b.day.startOfDay === undefined) ||
          compareOfficeDistrict(a, b) ||
          CHAPTER_ORDER.indexOf(a.day.endOfDay.chapter) -
            CHAPTER_ORDER.indexOf(b.day.endOfDay.chapter),
      )
      .map(({ day }) => describeDay(day, officesByDivision)),
    unmappedDivisionCodes: [...unmapped],
  };
}

function describeDay(
  { endOfDay, startOfDay, changedBy }: DigestAppointmentDay,
  officesByDivision: Map<string, UstpOfficeDetails>,
): TrusteeDigestAppointment {
  const end = describeAppointment(endOfDay, officesByDivision);
  if (startOfDay === undefined) return end;
  if (startOfDay === null) {
    return {
      ...end,
      items: end.items.map((item) => ({ ...item, previous: '' })),
      changedBy,
      added: true,
    };
  }
  const start = describeAppointment(startOfDay, officesByDivision);
  return {
    ...end,
    items: end.items.map((item, index) =>
      item.current === start.items[index].current
        ? item
        : { ...item, previous: start.items[index].current },
    ),
    changedBy,
  };
}

function describeAppointment(
  appointment: DigestAppointmentFields,
  officesByDivision: Map<string, UstpOfficeDetails>,
): TrusteeDigestAppointment {
  const district = districtName(appointment, getDivisionCodes(appointment)[0], officesByDivision);
  // Sorted, so the same divisions in a different order read the same.
  const divisions = [...getDivisionCodes(appointment)]
    .sort()
    .map(
      (code) =>
        findDivision(officesByDivision.get(code), code)?.courtOffice.courtOfficeName ?? code,
    )
    .join(', ');
  const chapter = formatChapterType(appointment.chapter);
  return {
    district,
    divisions,
    chapter,
    items: [
      { label: 'District', current: district },
      { label: 'Division(s)', current: divisions },
      { label: 'Chapter', current: chapter },
      { label: 'Type', current: formatAppointmentType(appointment.appointmentType) },
      { label: 'Appt. Date', current: formatDay(appointment.appointedDate) },
      { label: 'Status', current: formatAppointmentStatus(appointment.status) },
      { label: 'Status Effective Date', current: formatDay(appointment.effectiveDate) },
    ],
    changedBy: [],
    added: false,
  };
}

/** MM/DD/YYYY from a YYYY-MM-DD date or a full ISO timestamp. */
function formatDay(isoDate: string): string {
  return DateHelper.formatDate(isoDate.slice(0, 10));
}

/** The district's name in the office data, else on the appointment, else its court id. */
function districtName(
  appointment: DigestAppointmentFields,
  divisionCode: string | undefined,
  officesByDivision: Map<string, UstpOfficeDetails>,
): string {
  const division = divisionCode
    ? findDivision(officesByDivision.get(divisionCode), divisionCode)
    : undefined;
  return division?.court.courtName ?? appointment.courtName ?? appointment.courtId;
}

function findDivision(
  office: UstpOfficeDetails | undefined,
  divisionCode: string,
): UstpDivision | undefined {
  return office?.groups
    .flatMap((group) => group.divisions)
    .find((division) => division.divisionCode === divisionCode);
}

/** Known offices by region then office name, then offices not known; then district. */
function compareOfficeDistrict(
  a: { office?: UstpOfficeDetails; district: string },
  b: { office?: UstpOfficeDetails; district: string },
): number {
  if (!a.office || !b.office) {
    return Number(!a.office) - Number(!b.office) || a.district.localeCompare(b.district);
  }
  return (
    Number(a.office.regionId) - Number(b.office.regionId) ||
    a.office.officeName.localeCompare(b.office.officeName) ||
    a.district.localeCompare(b.district)
  );
}
