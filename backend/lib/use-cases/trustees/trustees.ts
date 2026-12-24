import { ApplicationContext } from '../../adapters/types/basic';
import {
  TrusteesRepository,
  TrusteeStaffRepository,
  TrusteeAppointmentsRepository,
  BankruptcySoftwareRepository,
} from '../gateways.types';
import { getCamsUserReference } from '@common/cams/session';
import { CamsUserReference } from '@common/cams/users';
import { getCamsErrorWithStack } from '../../common-errors/error-utilities';
import { isCamsError } from '../../common-errors/cams-error';
import factory from '../../factory';
import { ValidationSpec, validateObject, flatten, ValidatorResult } from '@common/cams/validation';
import { BadRequestError } from '../../common-errors/bad-request';
import {
  AppointmentStatus,
  PublicContactSnapshot,
  Trustee,
  TrusteeHistory,
  TrusteeInput,
  TrusteeListItem,
  TrusteeContact,
  ZoomInfo,
} from '@common/cams/trustees';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { CourtsUseCase } from '../courts/courts';
import { CourtDivisionDetails } from '@common/cams/courts';
import { TrusteesSearchPredicate } from '@common/api/search';
import {
  trusteeFirstName,
  trusteeLastName,
  trusteeMiddleName,
  publicContactSpec,
  zoomInfoSpec,
  trusteeContactSpec,
} from '@common/cams/trustees-validators';
import { createAuditRecord } from '@common/cams/auditable';
import { normalizeForUndefined } from '@common/normalization';
import V from '@common/cams/validators';
import {
  normalizePublicContact,
  normalizePublicPhones,
  sortTypedPhoneNumbers,
} from '@common/cams/contact';
import { BankruptcySoftwareProfile } from '@common/cams/bankruptcy-software';
import {
  TrusteeChangeComparison,
  TrusteeChangeField,
  TrusteeChangeSet,
} from '@common/cams/notifications';
import { ApiToDataflowsGateway } from '../gateways.types';
import { enqueueTrusteeChangeNotification } from '../notifications/enqueue-trustee-change-notification';
import { NOTIFICATION_SEND_FAILURE_TAG } from '../notifications/notification-alert-tag';
import {
  formatAddress,
  formatPhone,
  getPublicPhoneItems,
  ZOOM_ITEMS,
} from '../notifications/trustee-change-formatting';

const MODULE_NAME = 'TRUSTEES-USE-CASE';

const trusteeSpec: ValidationSpec<TrusteeInput> = {
  firstName: [trusteeFirstName],
  lastName: [trusteeLastName],
  middleName: [trusteeMiddleName],
  public: [V.optional(V.spec(publicContactSpec))],
  internal: [V.optional(V.spec(trusteeContactSpec))],
  banks: [V.optional(V.arrayOf(V.length(1, 100)))],
  softwareId: [V.optional(V.length(1, 50))],
  zoomInfo: [V.optional(V.nullable(V.spec(zoomInfoSpec)))],
};

export class TrusteesUseCase {
  private readonly trusteesRepository: TrusteesRepository;
  private readonly trusteeStaffRepository: TrusteeStaffRepository;
  private readonly trusteeAppointmentsRepository: TrusteeAppointmentsRepository;
  private readonly softwareRepository: BankruptcySoftwareRepository;
  private readonly courtsUseCase: CourtsUseCase;
  private readonly apiToDataflowsGateway: ApiToDataflowsGateway;

  constructor(context: ApplicationContext) {
    this.trusteesRepository = factory.getTrusteesRepository(context);
    this.trusteeStaffRepository = factory.getTrusteeStaffRepository(context);
    this.trusteeAppointmentsRepository = factory.getTrusteeAppointmentsRepository(context);
    this.softwareRepository = factory.getBankruptcySoftwareRepository(context);
    this.courtsUseCase = new CourtsUseCase();
    this.apiToDataflowsGateway = factory.getApiToDataflowsGateway(context);
  }

  private static readonly INACTIVE_STATUSES: AppointmentStatus[] = [
    'inactive',
    'voluntarily-suspended',
    'involuntarily-suspended',
    'deceased',
    'resigned',
    'terminated',
    'removed',
  ];

  private getStatusFilterValues(status: string | undefined): AppointmentStatus[] | null {
    if (!status || status === 'all') return null;
    if (status === 'active') return ['active'];
    return [...TrusteesUseCase.INACTIVE_STATUSES];
  }

  private findCourtName(courts: CourtDivisionDetails[], courtId: string): string | undefined {
    return courts.find((c) => c.courtId === courtId)?.courtName;
  }

  private findCourtDivisionName(
    courts: CourtDivisionDetails[],
    divisionCode: string | undefined,
  ): string | undefined {
    if (!divisionCode) return undefined;
    return courts.find((c) => c.courtDivisionCode === divisionCode)?.courtDivisionName;
  }

  private checkValidation(validatorResult: ValidatorResult) {
    if (!validatorResult.valid) {
      const validationErrors = flatten(validatorResult.reasonMap || {});
      const collectedErrors = 'Trustee validation failed: ' + validationErrors.join('. ') + '.';
      throw new BadRequestError(MODULE_NAME, { message: collectedErrors });
    }
  }

  async createTrustee(context: ApplicationContext, input: TrusteeInput): Promise<Trustee> {
    try {
      const trustee = withCurrentPublicShape(input);
      this.checkValidation(validateObject(trusteeSpec, trustee));
      // Prepare trustee for creation with audit fields
      const userReference = getCamsUserReference(context.session.user);
      const trusteeForCreation: TrusteeInput = {
        ...trustee,
      };

      const createdTrustee = await this.trusteesRepository.createTrustee(
        trusteeForCreation,
        userReference,
      );

      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          {
            documentType: 'AUDIT_NAME',
            trusteeId: createdTrustee.trusteeId,
            before: undefined,
            after: createdTrustee.name,
          },
          userReference,
        ),
      );

      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          {
            documentType: 'AUDIT_PUBLIC_CONTACT',
            trusteeId: createdTrustee.trusteeId,
            before: undefined,
            after: createdTrustee.public,
          },
          userReference,
        ),
      );

      // TODO: 12/17/25 We are only using the trusteeId on the front end after creation, so we only need to return the trusteeId, not the full trustee record.
      return createdTrustee;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        camsStackInfo: { module: MODULE_NAME, message: 'Failed to create trustee.' },
      });
    }
  }

  async listTrustees(
    context: ApplicationContext,
    predicate?: TrusteesSearchPredicate,
  ): Promise<TrusteeListItem[]> {
    try {
      const status = predicate?.status;
      const requestedStatuses = this.getStatusFilterValues(status);

      const [allTrustees, courts, filteredTrusteeIds] = await Promise.all([
        this.trusteesRepository.listTrustees(),
        this.courtsUseCase.getCourts(context),
        requestedStatuses
          ? this.trusteeAppointmentsRepository.getTrusteeIdsByStatuses(requestedStatuses)
          : Promise.resolve(null),
      ]);

      const trustees =
        filteredTrusteeIds === null
          ? allTrustees
          : (() => {
              const idSet = new Set(filteredTrusteeIds);
              return allTrustees.filter((t) => idSet.has(t.trusteeId));
            })();

      const trusteeIds = trustees.map((t) => t.trusteeId);
      const allAppointments =
        await this.trusteeAppointmentsRepository.getAppointmentsByTrusteeIds(trusteeIds);

      const filteredAppointmentsByStatus =
        requestedStatuses === null
          ? allAppointments
          : allAppointments.filter((appt) => requestedStatuses.includes(appt.status));

      const enrichedAppointments = filteredAppointmentsByStatus.map((appt) => ({
        ...appt,
        courtName: this.findCourtName(courts, appt.courtId),
        courtDivisionName: this.findCourtDivisionName(courts, appt.divisionCode),
      }));

      const appointmentsByTrusteeId = new Map<string, TrusteeAppointment[]>();
      for (const appt of enrichedAppointments) {
        const existing = appointmentsByTrusteeId.get(appt.trusteeId) ?? [];
        existing.push(appt);
        appointmentsByTrusteeId.set(appt.trusteeId, existing);
      }

      const listItems: TrusteeListItem[] = trustees.map((trustee) => ({
        ...trustee,
        appointments: appointmentsByTrusteeId.get(trustee.trusteeId) ?? [],
      }));

      listItems.sort((a, b) => {
        const lastCmp = (a.lastName ?? '').localeCompare(b.lastName ?? '', undefined, {
          sensitivity: 'base',
        });
        if (lastCmp !== 0) return lastCmp;
        return (a.firstName ?? '').localeCompare(b.firstName ?? '', undefined, {
          sensitivity: 'base',
        });
      });

      context.logger.info(MODULE_NAME, `Retrieved ${listItems.length} trustees`);
      return listItems;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        camsStackInfo: { module: MODULE_NAME, message: 'Failed to retrieve trustees list.' },
      });
    }
  }

  async listTrusteeHistory(
    context: ApplicationContext,
    trusteeId: string,
  ): Promise<TrusteeHistory[]> {
    try {
      const history = await this.trusteesRepository.listTrusteeHistory(trusteeId);

      context.logger.info(
        MODULE_NAME,
        `Retrieved ${history.length} trustee histories for trustee ${trusteeId}`,
      );
      return history;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        camsStackInfo: {
          module: MODULE_NAME,
          message: `Failed to retrieve history for trustee with ID ${trusteeId}.`,
        },
      });
    }
  }

  async getTrustee(context: ApplicationContext, trusteeId: string): Promise<Trustee> {
    try {
      // Retrieve individual trustee from repository
      const trustee = await this.trusteesRepository.read(trusteeId);

      // Fetch and populate staff array
      const staff = await this.trusteeStaffRepository.getTrusteeStaff(trusteeId);
      trustee.staff = staff;

      context.logger.info(MODULE_NAME, `Retrieved trustee ${trusteeId} with ${staff.length} staff`);
      return trustee;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        camsStackInfo: {
          module: MODULE_NAME,
          message: `Failed to retrieve trustee with ID ${trusteeId}.`,
        },
      });
    }
  }

  async updateTrustee(
    context: ApplicationContext,
    trusteeId: string,
    input: Partial<TrusteeInput>,
    actingUser?: CamsUserReference,
  ): Promise<Trustee> {
    try {
      const trustee = withCurrentPublicShape(input);
      const existingTrustee = await this.trusteesRepository.read(trusteeId);
      const userReference = actingUser ?? getCamsUserReference(context.session.user);

      const patchedTrustee = patchTrustee(existingTrustee, trustee, [
        'trusteeId',
        'id',
        'createdBy',
        'createdOn',
        'updatedBy',
        'updatedOn',
      ]);

      // Only what is being saved is validated, so a trustee stored without an Office number can still
      // be saved when public contact is not part of the change.
      const dynamicSpec: Record<string, unknown> = {};
      for (const key of Object.keys(trustee) as Array<keyof TrusteeInput>) {
        if (trusteeSpec[key]) {
          dynamicSpec[key as string] = trusteeSpec[key];
        }
      }

      this.checkValidation(
        validateObject(dynamicSpec as ValidationSpec<TrusteeInput>, patchedTrustee),
      );

      const software = await this.loadAndValidateSoftware(
        trustee.softwareId,
        patchedTrustee.banks,
        patchedTrustee.softwareId,
      );

      const updatedTrustee = await this.trusteesRepository.updateTrustee(
        trusteeId,
        patchedTrustee,
        userReference,
      );

      const changeSet = await this.recordAuditHistory(
        context,
        trusteeId,
        existingTrustee,
        updatedTrustee,
        userReference,
        software,
      );

      // With the daily digest on, Zoom changes are emailed once a day by the
      // daily-zoom-digest dataflow (CAMS-989) instead of on every save. The API reads this flag
      // with the user's LaunchDarkly context and the dataflow with the anonymous one, so the flag
      // must stay a global on/off: a targeting rule would make the two disagree, leaving some
      // Zoom changes with no email and others with two.
      if (context.featureFlags['daily-zoom-change-email']) {
        changeSet.fields = changeSet.fields.filter((field) => field.category !== 'zoom-341');
      }

      if (changeSet.fields.length > 0) {
        await this.dispatchChangeNotification(context, changeSet, trusteeId);
      }

      return updatedTrustee;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        camsStackInfo: {
          module: MODULE_NAME,
          message: `Failed to update trustee with ID ${trusteeId}.`,
        },
      });
    }
  }

  private async loadAndValidateSoftware(
    incomingSoftwareId: string | undefined | null,
    banks: string[] | undefined,
    effectiveSoftwareId: string | undefined,
  ): Promise<BankruptcySoftwareProfile | undefined> {
    if (!incomingSoftwareId && (!banks || banks.length === 0)) return undefined;

    if (banks && banks.length > 0 && !effectiveSoftwareId) {
      throw new BadRequestError(MODULE_NAME, {
        message: 'A software vendor must be assigned before adding banks.',
      });
    }

    const softwareId = incomingSoftwareId || effectiveSoftwareId;
    if (!softwareId) return undefined;

    let software: BankruptcySoftwareProfile;
    try {
      software = await this.softwareRepository.findSoftwareById(softwareId);
    } catch (error) {
      if (isCamsError(error) && error.status === 404) {
        throw new BadRequestError(MODULE_NAME, {
          message: `Software with ID '${softwareId}' does not exist.`,
        });
      }
      throw error;
    }

    if (banks && banks.length > 0) {
      const validBankIds = new Set(
        (software.associatedBanks ?? []).filter((b) => b.status === 'active').map((b) => b.bankId),
      );
      const invalidBanks = banks.filter((id) => !validBankIds.has(id));
      if (invalidBanks.length > 0) {
        throw new BadRequestError(MODULE_NAME, {
          message: `Banks [${invalidBanks.join(', ')}] are not active and associated with the selected software.`,
        });
      }
    }

    return software;
  }

  private async recordAuditHistory(
    context: ApplicationContext,
    trusteeId: string,
    before: Trustee,
    after: Trustee,
    userReference: ReturnType<typeof getCamsUserReference>,
    software: BankruptcySoftwareProfile | undefined,
  ): Promise<TrusteeChangeSet> {
    const fields: TrusteeChangeField[] = [];

    if (before.name !== after.name) {
      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          { documentType: 'AUDIT_NAME', trusteeId, before: before.name, after: after.name },
          userReference,
        ),
      );
      fields.push({
        label: 'Name',
        comparisons: [{ before: before.name ?? '', after: after.name ?? '' }],
        category: 'profile',
        section: 'appointment',
      });
      const trace = context.observability.startTrace(context.invocationId);
      const isMigrated = !!(after.legacy?.truIds && after.legacy.truIds.length > 0);
      context.observability.completeTrace(
        trace,
        'Trustee Name Edited',
        {
          success: true,
          properties: { isMigrated: String(isMigrated) },
          measurements: {},
        },
        undefined,
        context.logger,
      );
    }

    const publicChanged = formatContactInfo(before.public) !== formatContactInfo(after.public);
    if (publicChanged) {
      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          {
            documentType: 'AUDIT_PUBLIC_CONTACT',
            trusteeId,
            before: before.public,
            after: after.public,
          },
          userReference,
        ),
      );
      const publicField = getContactField(
        'Public Contact',
        before.public,
        after.public,
        !!context.featureFlags['trustee-public-office-fax'],
      );
      if (publicField) fields.push(publicField);
    }

    const beforeInternalNorm = normalizeForUndefined(before.internal);
    const afterInternalNorm = normalizeForUndefined(after.internal);
    const internalChanged =
      formatInternalContactInfo(beforeInternalNorm) !==
      formatInternalContactInfo(afterInternalNorm);
    if (internalChanged) {
      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          {
            documentType: 'AUDIT_INTERNAL_CONTACT',
            trusteeId,
            before: beforeInternalNorm,
            after: afterInternalNorm,
          },
          userReference,
        ),
      );
    }

    this.trackPhoneNumbersAdded(
      context,
      before.internal?.phones?.length ?? 0,
      after.internal?.phones?.length ?? 0,
      'internal',
    );

    const bankNames = this.buildBankNameMap(software, after.softwareId || before.softwareId);
    const beforeNames = before.banks?.map((id) => bankNames.get(id) ?? id);
    const afterNames = after.banks?.map((id) => bankNames.get(id) ?? id);
    const beforeBanks = (beforeNames ?? []).join(', ');
    const afterBanks = (afterNames ?? []).join(', ');
    if (beforeBanks !== afterBanks) {
      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          { documentType: 'AUDIT_BANKS', trusteeId, before: beforeNames, after: afterNames },
          userReference,
        ),
      );
    }

    if (before.softwareId !== after.softwareId) {
      const beforeName = before.softwareId
        ? await this.resolveSoftwareName(before.softwareId)
        : undefined;
      const afterName = after.softwareId ? (software?.name ?? after.softwareId) : undefined;
      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          { documentType: 'AUDIT_SOFTWARE', trusteeId, before: beforeName, after: afterName },
          userReference,
        ),
      );
    }

    const zoomField = getZoomField(before.zoomInfo, after.zoomInfo);
    if (zoomField) {
      await this.trusteesRepository.createTrusteeHistory(
        createAuditRecord(
          {
            documentType: 'AUDIT_ZOOM_INFO',
            trusteeId,
            before: before.zoomInfo,
            after: after.zoomInfo,
          },
          userReference,
        ),
      );
      fields.push(zoomField);
    }

    return {
      trusteeId,
      trusteeName: after.name,
      fields,
    };
  }

  private trackPhoneNumbersAdded(
    context: ApplicationContext,
    phoneCountBefore: number,
    phoneCountAfter: number,
    contactType: 'internal' | 'staff',
  ): void {
    const phonesAdded = phoneCountAfter - phoneCountBefore;
    for (let i = 0; i < phonesAdded; i++) {
      const trace = context.observability.startTrace(context.invocationId);
      context.observability.completeTrace(
        trace,
        'Phone Number Added',
        { success: true, properties: { contactType }, measurements: {} },
        undefined,
        context.logger,
      );
    }
  }

  private async resolveChapters(trusteeId: string): Promise<TrusteeChangeSet['chapters']> {
    const appointments = await this.trusteeAppointmentsRepository.getAppointmentsByTrusteeIds([
      trusteeId,
    ]);
    if (appointments.length === 0) return undefined;

    return Array.from(new Set(appointments.map((appointment) => appointment.chapter)));
  }

  private async dispatchChangeNotification(
    context: ApplicationContext,
    changeSet: TrusteeChangeSet,
    trusteeId: string,
  ): Promise<void> {
    try {
      changeSet.chapters = await this.resolveChapters(trusteeId);
      await enqueueTrusteeChangeNotification(
        context,
        this.apiToDataflowsGateway,
        changeSet,
        trusteeId,
      );
    } catch (originalError) {
      context.logger.error(
        MODULE_NAME,
        `${NOTIFICATION_SEND_FAILURE_TAG} Failed to prepare or enqueue trustee change notification.`,
        originalError,
      );
    }
  }

  private buildBankNameMap(
    software: BankruptcySoftwareProfile | undefined,
    softwareId: string | undefined,
  ): Map<string, string> {
    if (!software || !softwareId) return new Map();
    const nameMap = new Map<string, string>();
    for (const bank of software.associatedBanks ?? []) {
      nameMap.set(bank.bankId, bank.bankName);
    }
    return nameMap;
  }

  private async resolveSoftwareName(softwareId: string): Promise<string> {
    try {
      const software = await this.softwareRepository.findSoftwareById(softwareId);
      return software.name;
    } catch (error) {
      if (isCamsError(error) && error.status === 404) {
        return softwareId;
      }
      throw error;
    }
  }
}

/**
 * A page opened before CAMS-997 was released still sends the public number as one untyped `phone`.
 * It is saved as the Office number.
 */
function withCurrentPublicShape<T extends Partial<TrusteeInput>>(trustee: T): T {
  if (!trustee.public) return trustee;
  return { ...trustee, public: normalizePublicContact(trustee.public) };
}

function patchTrustee(
  current: Readonly<Trustee>,
  patch: Readonly<Partial<Trustee>>,
  immutable: (keyof Trustee)[],
): Trustee {
  const copy = {
    ...current,
  };
  for (const key of Object.keys(patch)) {
    if (immutable.includes(key as keyof Trustee)) {
      // ignore immutable keys from the patch
      continue;
    }
    if (patch[key] === null || patch[key] === undefined) {
      // delete the key so it is absent rather than null/undefined
      delete copy[key];
    } else if (
      typeof patch[key] === 'object' &&
      patch[key] !== null &&
      !Array.isArray(patch[key])
    ) {
      // handle nested objects recursively
      const patchedNestedObj = patchNestedObject(patch[key] as Record<string, unknown>);

      if (patchedNestedObj === undefined || Object.keys(patchedNestedObj).length === 0) {
        // delete the key so it is absent rather than undefined/null
        delete copy[key];
      } else {
        copy[key] = patchedNestedObj as Trustee[keyof Trustee];
      }
    } else {
      copy[key] = patch[key as keyof Trustee];
    }
  }
  return copy;
}

function patchNestedObject(obj: Record<string, unknown>): Record<string, unknown> | undefined {
  const result: Record<string, unknown> = {};
  let hasValidProperties = false;

  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) {
      // skip null/undefined properties - they should be removed
      continue;
    } else if (typeof value === 'object' && !Array.isArray(value)) {
      // recursively handle nested objects
      const patchedNested = patchNestedObject(value as Record<string, unknown>);
      if (patchedNested !== undefined && Object.keys(patchedNested).length > 0) {
        result[key] = patchedNested;
        hasValidProperties = true;
      }
      // if patchedNested is undefined or empty, the property is omitted
    } else {
      // keep non-null, non-object values
      result[key] = value;
      hasValidProperties = true;
    }
  }

  return hasValidProperties ? result : undefined;
}

function formatInternalContactInfo(contact: TrusteeContact | undefined): string {
  if (!contact) return '';
  return JSON.stringify({
    email: contact.email ?? '',
    phones: (contact.phones ?? [])
      .map((p) => `${p.type}:${p.number}${p.extension ? 'x' + p.extension : ''}`)
      .sort(),
    address: formatAddress(contact),
  });
}

function getContactField(
  label: string,
  before: Partial<PublicContactSnapshot> | undefined,
  after: Partial<PublicContactSnapshot> | undefined,
  officeFaxEnabled: boolean,
): TrusteeChangeField | undefined {
  const b = before ?? {};
  const a = after ?? {};

  const candidates: TrusteeChangeComparison[] = [
    { propertyName: 'Company', before: b.companyName ?? '', after: a.companyName ?? '' },
    { propertyName: 'Email', before: b.email ?? '', after: a.email ?? '' },
    ...getPublicPhoneItems(officeFaxEnabled).map(({ label: propertyName, format }) => ({
      propertyName,
      before: format(b),
      after: format(a),
    })),
    { propertyName: 'Website', before: b.website ?? '', after: a.website ?? '' },
    { propertyName: 'Address', before: formatAddress(b), after: formatAddress(a) },
  ];

  const comparisons = candidates.filter((c) => c.before !== c.after);
  if (!comparisons.length) return undefined;

  return { label, comparisons, category: 'profile', section: 'appointment' };
}

function formatContactInfo(contact: Partial<PublicContactSnapshot> | undefined): string {
  if (!contact) return '';
  return JSON.stringify({
    companyName: contact.companyName ?? '',
    email: contact.email ?? '',
    phones: sortTypedPhoneNumbers(normalizePublicPhones(contact)).map(
      (phone) => `${phone.type}:${formatPhone(phone)}`,
    ),
    website: contact.website ?? '',
    address: formatAddress(contact),
  });
}

function getZoomField(
  before: ZoomInfo | undefined,
  after: ZoomInfo | undefined,
): TrusteeChangeField | undefined {
  const empty: ZoomInfo = { link: '', phone: '', meetingId: '', passcode: '' };
  const b = before ?? empty;
  const a = after ?? empty;

  const candidates: TrusteeChangeComparison[] = ZOOM_ITEMS.map(({ key, label }) => ({
    propertyName: label,
    before: b[key] ?? '',
    after: a[key] ?? '',
  }));

  const comparisons = candidates.filter((c) => c.before !== c.after);
  if (!comparisons.length) return undefined;

  return { label: 'Zoom Info', comparisons, category: 'zoom-341', section: 'meeting' };
}
