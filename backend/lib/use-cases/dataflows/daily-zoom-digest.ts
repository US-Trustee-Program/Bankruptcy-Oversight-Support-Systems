import {
  TrusteeChangeDigest,
  TrusteeChangeSet,
  TrusteeDigestItem,
} from '@common/cams/notifications';
import {
  PublicContactSnapshot,
  Trustee,
  TrusteeAppointmentHistory,
  TrusteeDigestHistory,
  TrusteeNameHistory,
  TrusteePublicContactHistory,
  TrusteeZoomInfoHistory,
  ZoomInfo,
} from '@common/cams/trustees';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';
import { DailyZoomDigestState, RuntimeStateRepository } from '../gateways.types';
import {
  TrusteeChangeNotificationSummary,
  TrusteeChangeNotificationUseCase,
} from '../notifications/trustee-change-notification';
import { NOTIFICATION_SEND_FAILURE_TAG } from '../notifications/notification-alert-tag';
import { addDays, EasternDayWindow, getOwedEasternDays } from '@common/eastern-day-windows';
import { mapDivisionCodeToUstpOffice, UstpOfficeDetails } from '@common/cams/offices';
import { getDivisionCodes, TrusteeAppointment } from '@common/cams/trustee-appointments';
import {
  DigestAppointmentDay,
  DigestAppointmentFields,
  deriveOfficesAndChapters,
} from './daily-zoom-digest-offices';
import {
  buildTrusteeProfileLink,
  formatAddress,
  getPublicPhoneItems,
  ZOOM_ITEMS,
} from '../notifications/trustee-change-formatting';

const MODULE_NAME = 'DAILY-ZOOM-DIGEST';
const STATE_TYPE = 'DAILY_ZOOM_DIGEST_STATE';

export type DailyZoomDigestSummary = {
  daysProcessed: string[];
  sent: number;
  failed: number;
};

/**
 * CAMS-989 and CAMS-990: one email per trustee per Eastern calendar day in which the trustee's
 * name, public contact information or Zoom information changed, showing the whole name, public
 * contact and Zoom entry as it stood at the end of that day. Each run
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

    const history = await trusteesRepo.listDigestHistoryBetween(window.start, window.end);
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
    // Edits made after the day show what each unchanged group held when the day ended. Read
    // them after the live data and up to now, so an edit made during the run is in both.
    const laterHistory = await trusteesRepo.listDigestHistoryBetween(
      window.end,
      new Date().toISOString(),
    );
    const laterHistoryByTrustee = groupByTrustee(laterHistory);

    let sent = 0;
    let failed = 0;
    for (const trusteeId of pendingIds) {
      const trustee = trusteesById.get(trusteeId);
      if (!trustee) {
        context.logger.warn(
          MODULE_NAME,
          `Trustee ${trusteeId} has name, public contact, Zoom or appointment history on ${window.day} but no longer exists; skipped.`,
        );
        continue;
      }

      let changeSet: TrusteeChangeSet | undefined;
      try {
        changeSet = this.buildChangeSet(
          context,
          trustee,
          historyByTrustee.get(trusteeId)!,
          laterHistoryByTrustee.get(trusteeId) ?? [],
          appointmentsByTrustee.get(trusteeId) ?? [],
          window.day,
          officesByDivision,
        );
      } catch (error) {
        // A record that cannot be built fails the same way on every retry, so it is skipped
        // with an alert rather than holding this day and every later day.
        context.logger.error(
          MODULE_NAME,
          `${NOTIFICATION_SEND_FAILURE_TAG} Daily Zoom digest for trustee ${trusteeId} on ${window.day} could not be built; skipped.`,
          error,
        );
        continue;
      }
      if (!changeSet) continue;

      let result: TrusteeChangeNotificationSummary;
      try {
        result = await notifier.notify(context, changeSet);
      } catch (error) {
        failed++;
        context.logger.error(
          MODULE_NAME,
          `${NOTIFICATION_SEND_FAILURE_TAG} Daily Zoom digest for trustee ${trusteeId} on ${window.day} could not be sent; it will be retried on the next run.`,
          error,
        );
        continue;
      }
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

  /** The trustee's digest, or undefined when the day's changes cancel out. */
  private buildChangeSet(
    context: ApplicationContext,
    trustee: Trustee,
    dayHistory: TrusteeDigestHistory[],
    laterHistory: TrusteeDigestHistory[],
    appointments: TrusteeAppointment[],
    day: string,
    officesByDivision: Map<string, UstpOfficeDetails>,
  ): TrusteeChangeSet | undefined {
    const { trusteeId } = trustee;
    const zoomHistory = ofType(dayHistory, 'AUDIT_ZOOM_INFO');
    const zoom = zoomHistory.length
      ? buildZoomItems(zoomHistory)
      : buildUnchangedZoomItems(
          endOfDayValue(ofType(laterHistory, 'AUDIT_ZOOM_INFO'), trustee.zoomInfo),
        );
    const publicContact = buildPublicContactItems(
      trustee,
      { day: ofType(dayHistory, 'AUDIT_NAME'), later: ofType(laterHistory, 'AUDIT_NAME') },
      {
        day: ofType(dayHistory, 'AUDIT_PUBLIC_CONTACT'),
        later: ofType(laterHistory, 'AUDIT_PUBLIC_CONTACT'),
      },
      !!context.featureFlags['trustee-public-office-fax'],
    );
    const {
      offices,
      chapters,
      appointments: appointmentBlocks,
      unmappedDivisionCodes,
    } = deriveOfficesAndChapters(
      buildAppointmentDays(
        appointments,
        ofType(dayHistory, 'AUDIT_APPOINTMENT'),
        ofType(laterHistory, 'AUDIT_APPOINTMENT'),
      ),
      officesByDivision,
    );
    const appointmentItems = appointmentBlocks.flatMap((block) => block.items);
    if (![...publicContact, ...zoom, ...appointmentItems].some(isChanged)) {
      context.logger.info(
        MODULE_NAME,
        `Trustee ${trusteeId}'s changes on ${day} cancel out or are not emailed; no email sent.`,
      );
      return undefined;
    }

    for (const divisionCode of unmappedDivisionCodes) {
      context.logger.warn(
        MODULE_NAME,
        `Trustee ${trusteeId} has an active appointment in division ${divisionCode}, which maps to no USTP office.`,
      );
    }

    const publicContactHistory = dayHistory.filter(
      (record) =>
        record.documentType === 'AUDIT_NAME' || record.documentType === 'AUDIT_PUBLIC_CONTACT',
    );
    return buildDigestChangeSet(trustee, {
      day,
      offices,
      chapters,
      zoom,
      publicContact,
      appointments: appointmentBlocks,
      zoomChangedBy: zoom.some(isChanged) ? changedBy(zoomHistory) : [],
      publicContactChangedBy: publicContact.some(isChanged) ? changedBy(publicContactHistory) : [],
    });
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

function groupByTrustee(history: TrusteeDigestHistory[]): Map<string, TrusteeDigestHistory[]> {
  const grouped = new Map<string, TrusteeDigestHistory[]>();
  for (const record of history) {
    grouped.set(record.trusteeId, [...(grouped.get(record.trusteeId) ?? []), record]);
  }
  for (const records of grouped.values()) {
    records.sort((a, b) => a.updatedOn.localeCompare(b.updatedOn));
  }
  return grouped;
}

/** The trustee's day history (oldest first) of one kind, still oldest first. */
function ofType<T extends TrusteeDigestHistory['documentType']>(
  dayHistory: TrusteeDigestHistory[],
  documentType: T,
): Extract<TrusteeDigestHistory, { documentType: T }>[] {
  return dayHistory.filter(
    (record): record is Extract<TrusteeDigestHistory, { documentType: T }> =>
      record.documentType === documentType,
  );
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
    return dayItem(label, startOfDay, endOfDay);
  });
}

/** Zoom items with no history that day: their end-of-day values, none marked changed. */
function buildUnchangedZoomItems(zoomInfo: ZoomInfo | undefined): TrusteeDigestItem[] {
  return ZOOM_ITEMS.map(({ key, label }) => ({ label, current: zoomInfo?.[key] ?? '' }));
}

/**
 * The end-of-day value of a group with no history that day: the value its first later change
 * (oldest first) replaced, or the live value if it has not changed since.
 */
function endOfDayValue<T>(laterHistory: { before?: T }[], live: T): T | undefined {
  return laterHistory.length ? laterHistory[0].before : live;
}

type GroupHistory<T> = { day: T[]; later: T[] };

function getPublicContactItems(officeFaxEnabled: boolean): {
  label: string;
  format: (contact: Partial<PublicContactSnapshot>) => string;
}[] {
  return [
    { label: 'Company', format: (contact) => contact.companyName ?? '' },
    { label: 'Address', format: (contact) => formatAddress(contact) },
    ...getPublicPhoneItems(officeFaxEnabled),
    { label: 'Email', format: (contact) => contact.email ?? '' },
    { label: 'Website', format: (contact) => contact.website ?? '' },
  ];
}

/**
 * Name first, then the public contact card. A group with history that day (oldest first) shows
 * its end-of-day value and, if different, its value before the day's first change, as Zoom
 * items do. A group with no history that day shows its end-of-day value, unchanged.
 */
function buildPublicContactItems(
  trustee: Trustee,
  name: GroupHistory<TrusteeNameHistory>,
  contact: GroupHistory<TrusteePublicContactHistory>,
  officeFaxEnabled: boolean,
): TrusteeDigestItem[] {
  const nameItem = name.day.length
    ? dayItem('Name', name.day[0].before ?? '', name.day[name.day.length - 1].after ?? '')
    : { label: 'Name', current: endOfDayValue(name.later, trustee.name) ?? '' };

  // The live card is used as is: a trustee always has one.
  const unchangedContact = contact.later.length ? (contact.later[0].before ?? {}) : trustee.public;
  const contactItems = getPublicContactItems(officeFaxEnabled).map(({ label, format }) =>
    contact.day.length
      ? dayItem(
          label,
          format(contact.day[0].before ?? {}),
          format(contact.day[contact.day.length - 1].after ?? {}),
        )
      : { label, current: format(unchangedContact) },
  );
  return [nameItem, ...contactItems];
}

/** The fields whose change sends the email (Jon Harcey, 2026-12-14); dates alone do not. */
function appointmentTriggerKey(appointment: DigestAppointmentFields): string {
  return JSON.stringify([
    appointment.status,
    appointment.chapter,
    appointment.appointmentType,
    appointment.courtId,
    // Divisions are a set, as the appointment editor compares them; their order is not a change.
    [...getDivisionCodes(appointment)].sort(),
  ]);
}

/**
 * Each appointment as it stood at the end of the day, with its start-of-day value when a
 * trigger field changed that day. An appointment with no history that day ends the day as its
 * first later change found it, or as it is now; one created after the day is left out.
 */
function buildAppointmentDays(
  live: TrusteeAppointment[],
  dayHistory: TrusteeAppointmentHistory[],
  laterHistory: TrusteeAppointmentHistory[],
): DigestAppointmentDay[] {
  const ids = new Set([
    ...live.map((appointment) => appointment.id),
    ...dayHistory.map((record) => record.appointmentId),
  ]);
  const days: DigestAppointmentDay[] = [];
  for (const id of ids) {
    const records = dayHistory.filter((record) => record.appointmentId === id);
    if (records.length) {
      const startOfDay = records[0].before;
      const endOfDay = records[records.length - 1].after;
      if (!endOfDay) continue;
      const triggered =
        !startOfDay || appointmentTriggerKey(startOfDay) !== appointmentTriggerKey(endOfDay);
      days.push(
        triggered
          ? { endOfDay, startOfDay: startOfDay ?? null, changedBy: changedBy(records) }
          : { endOfDay, changedBy: [] },
      );
      continue;
    }
    const later = laterHistory.filter((record) => record.appointmentId === id);
    const endOfDay = later.length ? later[0].before : live.find((appt) => appt.id === id);
    if (endOfDay) days.push({ endOfDay, changedBy: [] });
  }
  return days;
}

function isChanged(item: TrusteeDigestItem): boolean {
  return item.previous !== undefined;
}

/** The names of the people who made a section's changes (oldest first), each person once. */
function changedBy(sectionHistory: TrusteeDigestHistory[]): string[] {
  const names = new Map<string, string>();
  for (const { updatedBy } of sectionHistory) {
    if (!names.has(updatedBy.id)) names.set(updatedBy.id, updatedBy.name);
  }
  return [...names.values()];
}

function dayItem(label: string, startOfDay: string, endOfDay: string): TrusteeDigestItem {
  const item: TrusteeDigestItem = { label, current: endOfDay };
  if (startOfDay !== endOfDay) item.previous = startOfDay;
  return item;
}

function buildDigestChangeSet(trustee: Trustee, digest: TrusteeChangeDigest): TrusteeChangeSet {
  const changeSet: TrusteeChangeSet = {
    trusteeId: trustee.trusteeId,
    trusteeName: trustee.name,
    // A digest always goes to the 341 Meeting Oversight list and renders only `digest`.
    fields: [],
    digest,
  };
  const profileLink = buildTrusteeProfileLink(trustee.trusteeId);
  if (profileLink) changeSet.profileLink = profileLink;
  return changeSet;
}
