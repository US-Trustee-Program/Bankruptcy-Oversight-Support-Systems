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

export type TrusteeOfficesAndChapters = {
  offices: TrusteeDigestOfficeDistrict[];
  chapters: AppointmentChapterType[];
  appointments: TrusteeDigestAppointment[];
  unmappedDivisionCodes: string[];
};

/**
 * CAMS-989 and CAMS-990: the districts a trustee currently serves, each with its USTP office
 * (labelled "Name (Region N)"), the chapters, and each appointment, from active appointments only. Division codes
 * with no office are returned so the caller can log them; their districts are listed with no
 * office.
 */
export function deriveOfficesAndChapters(
  appointments: TrusteeAppointment[],
  officesByDivision: Map<string, UstpOfficeDetails>,
): TrusteeOfficesAndChapters {
  const active = appointments.filter((appointment) => appointment.status === 'active');

  const pairs = new Map<string, { office?: UstpOfficeDetails; district: string }>();
  const unmapped = new Set<string>();
  for (const appointment of active) {
    for (const divisionCode of getDivisionCodes(appointment)) {
      const office = officesByDivision.get(divisionCode);
      if (!office) unmapped.add(divisionCode);
      const district = districtName(appointment, divisionCode, officesByDivision);
      pairs.set(`${office?.officeCode ?? ''}|${district}`, { office, district });
    }
  }

  const chapters = new Set(active.map((appointment) => appointment.chapter));

  return {
    offices: [...pairs.values()]
      .sort(compareOfficeDistrict)
      .map(({ office, district }) =>
        office
          ? { office: `${office.officeName} (Region ${office.regionId})`, district }
          : { district },
      ),
    chapters: CHAPTER_ORDER.filter((chapter) => chapters.has(chapter)),
    appointments: active
      .map((appointment) => {
        const firstDivision = getDivisionCodes(appointment)[0];
        return {
          appointment,
          office: firstDivision ? officesByDivision.get(firstDivision) : undefined,
          district: districtName(appointment, firstDivision, officesByDivision),
        };
      })
      .sort(
        (a, b) =>
          compareOfficeDistrict(a, b) ||
          CHAPTER_ORDER.indexOf(a.appointment.chapter) -
            CHAPTER_ORDER.indexOf(b.appointment.chapter),
      )
      .map(({ appointment, district }) =>
        describeAppointment(appointment, district, officesByDivision),
      ),
    unmappedDivisionCodes: [...unmapped],
  };
}

function describeAppointment(
  appointment: TrusteeAppointment,
  district: string,
  officesByDivision: Map<string, UstpOfficeDetails>,
): TrusteeDigestAppointment {
  const divisions = getDivisionCodes(appointment)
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
  };
}

/** MM/DD/YYYY from a YYYY-MM-DD date or a full ISO timestamp. */
function formatDay(isoDate: string): string {
  return DateHelper.formatDate(isoDate.slice(0, 10));
}

/** The district's name in the office data, else on the appointment, else its court id. */
function districtName(
  appointment: TrusteeAppointment,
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
