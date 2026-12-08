import { getDivisionCodes, TrusteeAppointment } from '@common/cams/trustee-appointments';
import { AppointmentChapterType } from '@common/cams/trustees';
import { UstpOfficeDetails } from '@common/cams/offices';

const CHAPTER_ORDER: AppointmentChapterType[] = ['7', '11', '11-subchapter-v', '12', '13'];

export type TrusteeOfficesAndChapters = {
  offices: string[];
  chapters: AppointmentChapterType[];
  unmappedDivisionCodes: string[];
};

/**
 * CAMS-989: the USTP offices (labelled "Name (Region N)") and chapters a trustee currently
 * serves, from active appointments only. Division codes with no office are returned so the
 * caller can log them.
 */
export function deriveOfficesAndChapters(
  appointments: TrusteeAppointment[],
  officesByDivision: Map<string, UstpOfficeDetails>,
): TrusteeOfficesAndChapters {
  const active = appointments.filter((appointment) => appointment.status === 'active');

  const offices = new Map<string, UstpOfficeDetails>();
  const unmapped = new Set<string>();
  for (const divisionCode of active.flatMap(getDivisionCodes)) {
    const office = officesByDivision.get(divisionCode);
    if (office) {
      offices.set(office.officeCode, office);
    } else {
      unmapped.add(divisionCode);
    }
  }

  const chapters = new Set(active.map((appointment) => appointment.chapter));

  return {
    offices: [...offices.values()]
      .sort(
        (a, b) =>
          Number(a.regionId) - Number(b.regionId) || a.officeName.localeCompare(b.officeName),
      )
      .map((office) => `${office.officeName} (Region ${office.regionId})`),
    chapters: CHAPTER_ORDER.filter((chapter) => chapters.has(chapter)),
    unmappedDivisionCodes: [...unmapped],
  };
}
