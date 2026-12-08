import {
  TrusteeChangeComparison,
  TrusteeChangeDigest,
  TrusteeChangeSet,
  TrusteeDigestItem,
} from '@common/cams/notifications';
import { Trustee, TrusteeZoomInfoHistory, ZoomInfo } from '@common/cams/trustees';
import { ContactInformation } from '@common/cams/contact';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { DailyZoomDigestState, RuntimeStateRepository } from '../gateways.types';
import { TrusteeChangeNotificationUseCase } from '../notifications/trustee-change-notification';
import { NOTIFICATION_SEND_FAILURE_TAG } from '../notifications/notification-alert-tag';
import { addDays, EasternDayWindow, getOwedEasternDays } from '@common/eastern-day-windows';
import { mapDivisionCodeToUstpOffice, UstpOfficeDetails } from '@common/cams/offices';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { deriveOfficesAndChapters } from './daily-zoom-digest-offices';

const MODULE_NAME = 'DAILY-ZOOM-DIGEST';
const STATE_TYPE = 'DAILY_ZOOM_DIGEST_STATE';

const ZOOM_ITEMS: { key: keyof ZoomInfo; label: string }[] = [
  { key: 'link', label: 'Link' },
  { key: 'phone', label: 'Phone' },
  { key: 'meetingId', label: 'Meeting ID' },
  { key: 'passcode', label: 'Passcode' },
  { key: 'accountEmail', label: 'Account Email' },
];

export type DailyZoomDigestSummary = {
  daysProcessed: string[];
  sent: number;
  failed: number;
};

/**
 * CAMS-989: one email per trustee per Eastern calendar day in which the trustee's Zoom
 * information changed, showing the whole current Zoom and public contact entry. Each run
 * handles every complete Eastern day not yet processed, oldest first, so re-fires and late
 * starts neither skip nor repeat a day.
 */
export class DailyZoomDigestUseCase {
  async run(context: ApplicationContext, now: Date = new Date()): Promise<DailyZoomDigestSummary> {
    const summary: DailyZoomDigestSummary = { daysProcessed: [], sent: 0, failed: 0 };
    const stateRepo = factory.getRuntimeStateRepository<DailyZoomDigestState>(context);
    const state = await readState(stateRepo);
    const owedDays = getOwedEasternDays(state?.lastProcessedDay, now);
    if (owedDays.length === 0) return summary;

    if (!context.featureFlags['daily-zoom-change-email']) {
      // The per-save email covers these days; record them so a later turn-on does not backfill.
      await saveDayComplete(stateRepo, owedDays[owedDays.length - 1].day);
      context.logger.info(MODULE_NAME, 'Daily Zoom digest is off; no emails sent.');
      return summary;
    }

    // Read before any send or state change: a digest is never sent without its offices.
    const offices = await factory.getOfficesGateway(context).getOffices(context);
    const officesByDivision = mapDivisionCodeToUstpOffice(offices);

    if (!state?.lastProcessedDay) {
      // First run: pin the starting point so a run that dies partway resumes the same day.
      await saveDayComplete(stateRepo, addDays(owedDays[0].day, -1));
    }

    let alreadySent = state?.sentTrusteeIds ?? [];
    for (const window of owedDays) {
      const outcome = await this.processDay(
        context,
        stateRepo,
        window,
        alreadySent,
        officesByDivision,
      );
      summary.sent += outcome.sent;
      summary.failed += outcome.failed;
      if (outcome.failed > 0) break; // Retry the unsent trustees before any later day.

      await saveDayComplete(stateRepo, window.day);
      summary.daysProcessed.push(window.day);
      alreadySent = [];
    }
    return summary;
  }

  private async processDay(
    context: ApplicationContext,
    stateRepo: RuntimeStateRepository<DailyZoomDigestState>,
    window: EasternDayWindow,
    alreadySent: string[],
    officesByDivision: Map<string, UstpOfficeDetails>,
  ): Promise<{ sent: number; failed: number }> {
    const trusteesRepo = factory.getTrusteesRepository(context);
    const notifier = new TrusteeChangeNotificationUseCase(context);

    const history = await trusteesRepo.listZoomHistoryBetween(window.start, window.end);
    const historyByTrustee = groupByTrustee(history);
    const sentIds = [...alreadySent];
    const pendingIds = [...historyByTrustee.keys()].filter((id) => !sentIds.includes(id));
    if (pendingIds.length === 0) return { sent: 0, failed: 0 };

    const trustees = await trusteesRepo.findTrusteesByIds(pendingIds);
    const trusteesById = new Map(trustees.map((trustee) => [trustee.trusteeId, trustee]));
    const appointments = await factory
      .getTrusteeAppointmentsRepository(context)
      .getAppointmentsByTrusteeIds(pendingIds);
    const appointmentsByTrustee = groupAppointmentsByTrustee(appointments);

    let sent = 0;
    let failed = 0;
    for (const trusteeId of pendingIds) {
      const trustee = trusteesById.get(trusteeId);
      if (!trustee) {
        context.logger.warn(
          MODULE_NAME,
          `Trustee ${trusteeId} has Zoom history on ${window.day} but no longer exists; skipped.`,
        );
        continue;
      }

      const zoom = buildZoomItems(historyByTrustee.get(trusteeId)!);
      if (!zoom.some((item) => item.previous !== undefined)) {
        context.logger.info(
          MODULE_NAME,
          `Trustee ${trusteeId}'s Zoom changes on ${window.day} cancel out; no email sent.`,
        );
        continue;
      }

      const { offices, chapters, unmappedDivisionCodes } = deriveOfficesAndChapters(
        appointmentsByTrustee.get(trusteeId) ?? [],
        officesByDivision,
      );
      for (const divisionCode of unmappedDivisionCodes) {
        context.logger.warn(
          MODULE_NAME,
          `Trustee ${trusteeId} has an active appointment in division ${divisionCode}, which maps to no USTP office.`,
        );
      }

      const changeSet = buildDigestChangeSet(trustee, zoom, {
        day: window.day,
        offices,
        chapters,
      });
      const result = await notifier.notify(context, changeSet);
      // Only a connection failure can succeed on retry. 'skipped' (no mailing list) and 'send'
      // (the email service rejected the recipient, already forwarded to the admin) cannot, and
      // retrying them would resend to every recipient who already got the email.
      const sendFailures = result.failures.filter((failure) => failure.reason === 'connection');
      if (sendFailures.length > 0) {
        failed++;
        context.logger.error(
          MODULE_NAME,
          `${NOTIFICATION_SEND_FAILURE_TAG} Daily Zoom digest for trustee ${trusteeId} on ${window.day} failed; it will be retried on the next run.`,
          sendFailures,
        );
        continue;
      }

      sentIds.push(trusteeId);
      await stateRepo.setField(STATE_TYPE, 'sentTrusteeIds', sentIds);
      sent++;
    }
    return { sent, failed };
  }
}

async function readState(
  stateRepo: RuntimeStateRepository<DailyZoomDigestState>,
): Promise<DailyZoomDigestState | undefined> {
  try {
    return await stateRepo.read(STATE_TYPE);
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw error;
  }
}

async function saveDayComplete(
  stateRepo: RuntimeStateRepository<DailyZoomDigestState>,
  day: string,
): Promise<void> {
  await stateRepo.upsert({ documentType: STATE_TYPE, lastProcessedDay: day, sentTrusteeIds: [] });
}

function groupByTrustee(history: TrusteeZoomInfoHistory[]): Map<string, TrusteeZoomInfoHistory[]> {
  const grouped = new Map<string, TrusteeZoomInfoHistory[]>();
  for (const record of history) {
    grouped.set(record.trusteeId, [...(grouped.get(record.trusteeId) ?? []), record]);
  }
  for (const records of grouped.values()) {
    records.sort((a, b) => a.updatedOn.localeCompare(b.updatedOn));
  }
  return grouped;
}

function groupAppointmentsByTrustee(
  appointments: TrusteeAppointment[],
): Map<string, TrusteeAppointment[]> {
  const grouped = new Map<string, TrusteeAppointment[]>();
  for (const appointment of appointments) {
    grouped.set(appointment.trusteeId, [
      ...(grouped.get(appointment.trusteeId) ?? []),
      appointment,
    ]);
  }
  return grouped;
}

/**
 * Zoom items as they stood at the end of the day, from that day's history (oldest first), so a
 * later edit is left to the next day's email. An item changed only if it ended the day at a
 * different value than it started, so changes that cancel out are not reported.
 */
function buildZoomItems(dayHistory: TrusteeZoomInfoHistory[]): TrusteeDigestItem[] {
  return ZOOM_ITEMS.map(({ key, label }) => {
    const startOfDay = dayHistory[0].before?.[key] ?? '';
    const endOfDay = dayHistory[dayHistory.length - 1].after?.[key] ?? '';
    const item: TrusteeDigestItem = { label, current: endOfDay };
    if (startOfDay !== endOfDay) item.previous = startOfDay;
    return item;
  });
}

function formatAddress(address: ContactInformation['address']): string {
  const cityStateZip = [address.city, `${address.state} ${address.zipCode}`.trim()]
    .filter(Boolean)
    .join(', ');
  return [address.address1, address.address2, address.address3, cityStateZip]
    .filter(Boolean)
    .join(', ');
}

function formatPhone(phone: ContactInformation['phone']): string {
  if (!phone?.number) return '';
  return phone.extension ? `${phone.number} ext. ${phone.extension}` : phone.number;
}

function buildPublicContactItems(trustee: Trustee): TrusteeDigestItem[] {
  const contact = trustee.public;
  return [
    { label: 'Name', current: trustee.name },
    { label: 'Company', current: contact.companyName ?? '' },
    { label: 'Address', current: formatAddress(contact.address) },
    { label: 'Phone', current: formatPhone(contact.phone) },
    { label: 'Email', current: contact.email ?? '' },
    { label: 'Website', current: contact.website ?? '' },
  ];
}

function buildDigestChangeSet(
  trustee: Trustee,
  zoom: TrusteeDigestItem[],
  digestContext: Pick<TrusteeChangeDigest, 'day' | 'offices' | 'chapters'>,
): TrusteeChangeSet {
  const comparisons: TrusteeChangeComparison[] = zoom
    .filter((item) => item.previous !== undefined)
    .map((item) => ({ propertyName: item.label, before: item.previous!, after: item.current }));

  const changeSet: TrusteeChangeSet = {
    trusteeId: trustee.trusteeId,
    trusteeName: trustee.name,
    // The Zoom field routes the email to the 341 Meeting Oversight list; the digest is what renders.
    fields: [{ label: 'Zoom Info', comparisons, category: 'zoom-341', section: 'meeting' }],
    digest: { ...digestContext, zoom, publicContact: buildPublicContactItems(trustee) },
  };
  const frontendUrl = process.env.CAMS_FRONTEND_URL?.replace(/\/+$/, '');
  if (frontendUrl && /^https?:\/\//i.test(frontendUrl)) {
    changeSet.profileLink = `${frontendUrl}/trustees/${trustee.trusteeId}`;
  }
  return changeSet;
}
