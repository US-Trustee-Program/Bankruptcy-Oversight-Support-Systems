import { CasesInterface } from './use-cases/cases/cases.interface';
import { ApplicationContext } from './adapters/types/basic';
import { CasesLocalGateway } from './adapters/gateways/cases.local.gateway';
import CasesDxtrGateway from './adapters/gateways/dxtr/cases.dxtr.gateway';
import { CaseDocketUseCase } from './use-cases/case-docket/case-docket';
import { DxtrCaseDocketGateway } from './adapters/gateways/dxtr/case-docket.dxtr.gateway';
import { MockCaseDocketGateway } from './adapters/gateways/dxtr/case-docket.mock.gateway';
import {
  AcmsGateway,
  ArchivedCasesRepository,
  AtsGateway,
  CaseAssignmentRepository,
  CaseNotesRepository,
  CasesRepository,
  CasesSyncState,
  ConsolidationOrdersRepository,
  ListsRepository,
  OfficeAssigneesRepository,
  OfficesRepository,
  OfficeStaffSyncState,
  OrdersGateway,
  OrdersRepository,
  OrderSyncState,
  PhoneticBackfillState,
  CaseAppointmentDateBackfillState,
  RuntimeState,
  RuntimeStateRepository,
  TrusteeCaseAppointmentsRepository,
  TrusteeAppointmentsRepository,
  TrusteeStaffRepository,
  TrusteeNotesMetricsState,
  TrusteeNotesRepository,
  TrusteeProfessionalIdsRepository,
  TrusteeVariationRepository,
  TrusteesRepository,
  UserGroupsRepository,
  UserSessionCacheRepository,
} from './use-cases/gateways.types';
import DxtrOrdersGateway from './adapters/gateways/dxtr/orders.dxtr.gateway';
import { OfficesGateway } from './use-cases/offices/offices.types';
import OfficesDxtrGateway from './adapters/gateways/dxtr/offices.dxtr.gateway';
import {
  Initializer,
  OpenIdConnectGateway,
  UserGroupGateway,
  UserGroupGatewayConfig,
} from './adapters/types/authorization';
import OktaGateway from './adapters/gateways/okta/okta-gateway';
import { MockUserSessionUseCase } from './testing/mock-gateways/mock-user-session-use-case';
import MockOpenIdConnectGateway from './testing/mock-gateways/mock-oauth2-gateway';
import { StorageGateway } from './adapters/types/storage';
import LocalStorageGateway from './adapters/gateways/storage/local-storage-gateway';
import { MockOrdersGateway } from './testing/mock-gateways/mock.orders.gateway';
import { MockOfficesGateway } from './testing/mock-gateways/mock.offices.gateway';
import OktaUserGroupGateway from './adapters/gateways/okta/okta-user-group-gateway';
import { UserSessionUseCase } from './use-cases/user-session/user-session';
import { OfficesMongoRepository } from './adapters/gateways/mongo/offices.mongo.repository';
import { CaseAssignmentMongoRepository } from './adapters/gateways/mongo/case-assignment.mongo.repository';
import { OrdersMongoRepository } from './adapters/gateways/mongo/orders.mongo.repository';
import { CasesMongoRepository } from './adapters/gateways/mongo/cases.mongo.repository';
import ConsolidationOrdersMongoRepository from './adapters/gateways/mongo/consolidations.mongo.repository';
import { ArchivedCasesMongoRepository } from './adapters/gateways/mongo/archived-cases.mongo.repository';
import { MockMongoRepository } from './testing/mock-gateways/mock-mongo.repository';
import { MockFailureQueueGateway } from './testing/mock-gateways/mock-failure-queue.gateway';
import { MockObjectStorageGateway } from './testing/mock-gateways/mock-object-storage.gateway';
import { MockFailureNoticeGateway } from './testing/mock-gateways/mock-failure-notice.gateway';
import { RuntimeStateMongoRepository } from './adapters/gateways/mongo/runtime-state.mongo.repository';
import { UserSessionCacheMongoRepository } from './adapters/gateways/mongo/user-session-cache.mongo.repository';
import { AcmsGatewayImpl } from './adapters/gateways/acms/acms.gateway';
import { AtsGatewayImpl } from './adapters/gateways/ats/ats.gateway';
import { MockAtsGateway } from './adapters/gateways/ats/ats.mock.gateway';
import { deferRelease } from './deferrable/defer-release';
import { CaseNotesMongoRepository } from './adapters/gateways/mongo/case-notes.mongo.repository';
import { TrusteeNotesMongoRepository } from './adapters/gateways/mongo/trustee-notes.mongo.repository';
import MockUserGroupGateway from './testing/mock-gateways/mock-user-group-gateway';
import { getCamsErrorWithStack } from './common-errors/error-utilities';
import { OfficeAssigneeMongoRepository } from './adapters/gateways/mongo/office-assignee.mongo.repository';
import { TrusteesMongoRepository } from './adapters/gateways/mongo/trustees.mongo.repository';
import { TrusteeAppointmentsMongoRepository } from './adapters/gateways/mongo/trustee-appointments.mongo.repository';
import { TrusteeCaseAppointmentsMongoRepository } from './adapters/gateways/mongo/trustee-case-appointments.mongo.repository';
import { TrusteeStaffMongoRepository } from './adapters/gateways/mongo/trustee-staff.mongo.repository';
import { TrusteeMatchVerificationMongoRepository } from './adapters/gateways/mongo/trustee-match-verification.mongo.repository';
import { TrusteeAppointmentVerificationMongoRepository } from './adapters/gateways/mongo/trustee-appointment-verification.mongo.repository';
import { TrusteeUpcomingKeyDatesMongoRepository } from './adapters/gateways/mongo/trustee-upcoming-key-dates.mongo.repository';
import { TrusteeProfessionalIdsMongoRepository } from './adapters/gateways/mongo/trustee-professional-ids.mongo.repository';
import { TrusteeVariationMongoRepository } from './adapters/gateways/mongo/trustee-variation.mongo.repository';
import { ListsMongoRepository } from './adapters/gateways/mongo/lists.mongo.repository';
import { BanksMongoRepository } from './adapters/gateways/mongo/banks.mongo.repository';
import { BankruptcySoftwareMongoRepository } from './adapters/gateways/mongo/bankruptcy-software.mongo.repository';
import { UserGroupsMongoRepository } from './adapters/gateways/mongo/user-groups.mongo.repository';
import {
  ServerConfigError,
  UNSUPPORTED_AUTHENTICATION_PROVIDER,
} from './common-errors/server-config-error';
import {
  ApiToDataflowsGateway,
  BanksRepository,
  RoleAssignmentAuditRepository,
  UserRoleAssignmentRepository,
  BankruptcySoftwareRepository,
  DomainVerificationGateway,
  EmailBounceQueryGateway,
  TrusteeNotificationLogGateway,
  EmailNotificationArchiveRepository,
  NotificationGateway,
  TrusteeDataReportRepository,
  NotificationRoutingRepository,
  ObjectStorageGateway,
  FailureQueueGateway,
  FailureNoticeGateway,
  ObservabilityGateway,
  TrusteeMatchVerificationRepository,
  TrusteeAppointmentVerificationRepository,
  TrusteeUpcomingKeyDatesRepository,
} from './use-cases/gateways.types';
import { ApiToDataflowsGatewayImpl } from './adapters/gateways/api-to-dataflows/api-to-dataflows.gateway';
import { AzureBlobObjectStorageGateway } from './adapters/gateways/storage/azure-blob-object-storage.gateway';
import { AzureFailureQueueGateway } from './adapters/gateways/storage/azure-failure-queue.gateway';
import { SlackWebhookFailureNoticeGateway } from './adapters/gateways/notifications/slack-webhook.gateway';
import { NotificationRoutingMongoRepository } from './adapters/gateways/mongo/notification-routing.mongo.repository';
import { EmailNotificationArchiveMongoRepository } from './adapters/gateways/mongo/email-notification-archive.mongo.repository';
import { TrusteeDataReportMongoRepository } from './adapters/gateways/mongo/trustee-data-report.mongo.repository';
import { MockNotificationGateway } from './testing/mock-gateways/mock-notification.gateway';
import { AcsNotificationGateway } from './adapters/gateways/notifications/acs-notification.gateway';
import { DnsDomainVerificationGateway } from './adapters/gateways/dns/dns-domain-verification.gateway';
import { AcsBounceQueryGateway } from './adapters/gateways/monitor/acs-bounce-query.gateway';
import { AppTracesTrusteeNotificationLogGateway } from './adapters/gateways/monitor/trustee-notification-log.gateway';
import { MockTrusteeNotificationLogGateway } from './testing/mock-gateways/mock-trustee-notification-log.gateway';
import { EmailClient } from '@azure/communication-email';
import { AppInsightsObservability, NoOpObservability } from './adapters/services/observability';
import { LoggerImpl } from './adapters/services/logger.service';
import { UserRoleAssignmentMongoRepository } from './adapters/gateways/mongo/user-role-assignment.mongo.repository';
import { RoleAssignmentAuditMongoRepository } from './adapters/gateways/mongo/role-assignment-audit.mongo.repository';

let casesGateway: CasesInterface | undefined;
let ordersGateway: OrdersGateway | undefined;
let storageGateway: StorageGateway | undefined;
let objectStorageGateway: ObjectStorageGateway | undefined;
let failureQueueGateway: FailureQueueGateway | undefined;
let acmsGateway: AcmsGateway | undefined;
let atsGateway: AtsGateway | undefined;
let idpApiGateway:
  (UserGroupGateway & Initializer<UserGroupGatewayConfig | ApplicationContext>) | null | undefined;
let notificationEmailClient: EmailClient | undefined;
let notificationSenderAddress: string | undefined;
let domainVerificationGateway: DomainVerificationGateway | undefined;
let observabilityGateway: ObservabilityGateway | undefined;

let orderSyncStateRepo: RuntimeStateRepository<OrderSyncState> | undefined;
let casesSyncStateRepo: RuntimeStateRepository<CasesSyncState> | undefined;
let officeStaffSyncStateRepo: RuntimeStateRepository<OfficeStaffSyncState> | undefined;
let phoneticBackfillStateRepo: RuntimeStateRepository<PhoneticBackfillState> | undefined;
let caseAppointmentDateBackfillStateRepo:
  RuntimeStateRepository<CaseAppointmentDateBackfillState> | undefined;
let trusteeNotesMetricsSyncStateRepo: RuntimeStateRepository<TrusteeNotesMetricsState> | undefined;

let mockOrdersRepository: MockMongoRepository | undefined;
let mockConsolidationsRepository: MockMongoRepository | undefined;
let mockCasesRepository: MockMongoRepository | undefined;
let mockUserSessionCacheRepository: MockMongoRepository | undefined;

const getUserGroupsRepository = (context: ApplicationContext): UserGroupsRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = UserGroupsMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getCasesGateway = (context: ApplicationContext): CasesInterface => {
  if (!casesGateway) {
    if (context.config.get('dbMock')) {
      casesGateway = new CasesLocalGateway();
    } else {
      casesGateway = new CasesDxtrGateway(context);
    }
  }
  return casesGateway;
};

const getAssignmentRepository = (context: ApplicationContext): CaseAssignmentRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = CaseAssignmentMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getCaseNotesRepository = (context: ApplicationContext): CaseNotesRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = CaseNotesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getBanksRepository = (context: ApplicationContext): BanksRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = BanksMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getUserRoleAssignmentRepository = (
  context: ApplicationContext,
): UserRoleAssignmentRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = UserRoleAssignmentMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getRoleAssignmentAuditRepository = (
  context: ApplicationContext,
): RoleAssignmentAuditRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = RoleAssignmentAuditMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getBankruptcySoftwareRepository = (
  context: ApplicationContext,
): BankruptcySoftwareRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = BankruptcySoftwareMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeNotesRepository = (context: ApplicationContext): TrusteeNotesRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeNotesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getCaseDocketUseCase = (context: ApplicationContext): CaseDocketUseCase => {
  const gateway = context.config.get('dbMock')
    ? new MockCaseDocketGateway()
    : new DxtrCaseDocketGateway(context);
  return new CaseDocketUseCase(gateway);
};

const getOrdersGateway = (context: ApplicationContext): OrdersGateway => {
  if (!ordersGateway) {
    if (context.config.get('dbMock')) {
      ordersGateway = new MockOrdersGateway();
    } else {
      ordersGateway = new DxtrOrdersGateway(context);
    }
  }
  return ordersGateway;
};

const getOfficesGateway = (context: ApplicationContext): OfficesGateway => {
  if (context.config.get('dbMock')) {
    return new MockOfficesGateway();
  } else {
    return new OfficesDxtrGateway(context);
  }
};

const getOfficesRepository = (context: ApplicationContext): OfficesRepository => {
  if (context.config.authConfig.provider === 'mock') {
    return MockMongoRepository.getInstance(context);
  }
  const repo = OfficesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getOrdersRepository = (context: ApplicationContext): OrdersRepository => {
  if (context.config.get('dbMock')) {
    if (!mockOrdersRepository) {
      mockOrdersRepository = MockMongoRepository.getInstance(context);
    }
    return mockOrdersRepository;
  } else {
    const repo = OrdersMongoRepository.getInstance(context);
    deferRelease(repo, context);
    return repo;
  }
};

const getConsolidationOrdersRepository = (
  context: ApplicationContext,
): ConsolidationOrdersRepository => {
  if (context.config.get('dbMock')) {
    if (!mockConsolidationsRepository) {
      mockConsolidationsRepository = MockMongoRepository.getInstance(context);
    }
    return mockConsolidationsRepository;
  } else {
    const repo = ConsolidationOrdersMongoRepository.getInstance(context);
    deferRelease(repo, context);
    return repo;
  }
};

const getCasesRepository = (context: ApplicationContext): CasesRepository => {
  if (context.config.get('dbMock')) {
    if (!mockCasesRepository) {
      mockCasesRepository = MockMongoRepository.getInstance(context);
    }
    return mockCasesRepository;
  }
  const repo = CasesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getArchivedCasesRepository = (context: ApplicationContext): ArchivedCasesRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = ArchivedCasesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getRuntimeStateRepository = <T extends RuntimeState>(
  context: ApplicationContext,
): RuntimeStateRepository<T> => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  return new RuntimeStateMongoRepository<T>(context);
};

const getOrderSyncStateRepo = (
  context: ApplicationContext,
): RuntimeStateRepository<OrderSyncState> => {
  if (!orderSyncStateRepo) {
    orderSyncStateRepo = getRuntimeStateRepository<OrderSyncState>(context);
  }
  return orderSyncStateRepo;
};

const getOfficeStaffSyncStateRepo = (
  context: ApplicationContext,
): RuntimeStateRepository<OfficeStaffSyncState> => {
  if (!officeStaffSyncStateRepo) {
    officeStaffSyncStateRepo = getRuntimeStateRepository<OfficeStaffSyncState>(context);
  }
  return officeStaffSyncStateRepo;
};

const getCasesSyncStateRepo = (
  context: ApplicationContext,
): RuntimeStateRepository<CasesSyncState> => {
  if (!casesSyncStateRepo) {
    context.logger.info('FACTORY', 'Creating new cases sync state repo.');
    casesSyncStateRepo = getRuntimeStateRepository<CasesSyncState>(context);
  }
  context.logger.info('FACTORY', 'Returning cases sync state repo.');
  return casesSyncStateRepo;
};

const getPhoneticBackfillStateRepo = (
  context: ApplicationContext,
): RuntimeStateRepository<PhoneticBackfillState> => {
  if (!phoneticBackfillStateRepo) {
    phoneticBackfillStateRepo = getRuntimeStateRepository<PhoneticBackfillState>(context);
  }
  return phoneticBackfillStateRepo;
};

const getCaseAppointmentDateBackfillStateRepo = (
  context: ApplicationContext,
): RuntimeStateRepository<CaseAppointmentDateBackfillState> => {
  if (!caseAppointmentDateBackfillStateRepo) {
    caseAppointmentDateBackfillStateRepo =
      getRuntimeStateRepository<CaseAppointmentDateBackfillState>(context);
  }
  return caseAppointmentDateBackfillStateRepo;
};

const getTrusteeNotesMetricsSyncStateRepo = (
  context: ApplicationContext,
): RuntimeStateRepository<TrusteeNotesMetricsState> => {
  if (!trusteeNotesMetricsSyncStateRepo) {
    trusteeNotesMetricsSyncStateRepo = getRuntimeStateRepository<TrusteeNotesMetricsState>(context);
  }
  return trusteeNotesMetricsSyncStateRepo;
};

const getAuthorizationGateway = (context: ApplicationContext): OpenIdConnectGateway => {
  if (context.config.authConfig.provider === 'okta') {
    return OktaGateway;
  }
  if (context.config.authConfig.provider === 'mock') {
    return MockOpenIdConnectGateway;
  }
  return null;
};

const getUserSessionUseCase = (context: ApplicationContext) => {
  if (context.config.authConfig.provider === 'mock') {
    return new MockUserSessionUseCase();
  }
  const repo = new UserSessionUseCase(context);
  deferRelease(repo, context);
  return repo;
};

const getUserSessionCacheRepository = (context: ApplicationContext): UserSessionCacheRepository => {
  if (context.config.get('dbMock')) {
    if (!mockUserSessionCacheRepository) {
      mockUserSessionCacheRepository = MockMongoRepository.getInstance(context);
    }
    return mockUserSessionCacheRepository;
  }
  const repo = UserSessionCacheMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getStorageGateway = (_context: ApplicationContext): StorageGateway => {
  if (!storageGateway) {
    storageGateway = LocalStorageGateway;
  }
  return storageGateway;
};

const getObjectStorageGateway = (context: ApplicationContext): ObjectStorageGateway => {
  if (!objectStorageGateway) {
    objectStorageGateway = context.config.get('dbMock')
      ? new MockObjectStorageGateway()
      : new AzureBlobObjectStorageGateway();
  }
  return objectStorageGateway;
};

const getFailureQueueGateway = (context: ApplicationContext): FailureQueueGateway => {
  if (!failureQueueGateway) {
    failureQueueGateway = context.config.get('dbMock')
      ? new MockFailureQueueGateway()
      : new AzureFailureQueueGateway(process.env.AzureWebJobsDataflowsStorage);
  }
  return failureQueueGateway;
};

const getFailureNoticeGateway = (
  context: ApplicationContext,
  webhookUrl: string | undefined,
): FailureNoticeGateway =>
  context.config.get('dbMock')
    ? new MockFailureNoticeGateway()
    : new SlackWebhookFailureNoticeGateway(webhookUrl);

const getUserGroupGateway = async (context: ApplicationContext): Promise<UserGroupGateway> => {
  if (context.config.authConfig.provider === 'mock') {
    return new MockUserGroupGateway();
  } else {
    if (!idpApiGateway) {
      try {
        if (context.config.authConfig.provider === 'okta') {
          idpApiGateway = new OktaUserGroupGateway();
          await idpApiGateway.init(context.config.userGroupGatewayConfig);
        } else {
          throw new ServerConfigError('FACTORY', {
            message: UNSUPPORTED_AUTHENTICATION_PROVIDER,
          });
        }
      } catch (originalError) {
        idpApiGateway = null;
        throw getCamsErrorWithStack(originalError, 'FACTORY', {
          camsStackInfo: {
            module: 'FACTORY',
            message: 'Identity provider API Gateway failed to initialize.',
          },
        });
      }
    }
    return idpApiGateway;
  }
};

const getAcmsGateway = (context: ApplicationContext): AcmsGateway => {
  if (!acmsGateway) {
    acmsGateway = new AcmsGatewayImpl(context);
  }
  return acmsGateway;
};

const getAtsGateway = (context: ApplicationContext): AtsGateway => {
  if (!atsGateway) {
    if (context.config.get('dbMock')) {
      atsGateway = MockAtsGateway.getInstance();
    } else {
      atsGateway = new AtsGatewayImpl(context);
    }
  }
  return atsGateway;
};

const getOfficeAssigneesRepository = (context: ApplicationContext): OfficeAssigneesRepository => {
  if (context.config.dbMock === true) {
    return MockMongoRepository.getInstance(context);
  }
  const repo = OfficeAssigneeMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteesRepository = (context: ApplicationContext): TrusteesRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeAppointmentsRepository = (
  context: ApplicationContext,
): TrusteeAppointmentsRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeAppointmentsMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeCaseAppointmentsRepository = (
  context: ApplicationContext,
): TrusteeCaseAppointmentsRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeCaseAppointmentsMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeStaffRepository = (context: ApplicationContext): TrusteeStaffRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeStaffMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getListsGateway = (context: ApplicationContext): ListsRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = ListsMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getNotificationRoutingRepository = (
  context: ApplicationContext,
): NotificationRoutingRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = NotificationRoutingMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getDomainVerificationGateway = (): DomainVerificationGateway => {
  if (!domainVerificationGateway) {
    domainVerificationGateway = new DnsDomainVerificationGateway();
  }
  return domainVerificationGateway;
};

const getEmailBounceQueryGateway = (context: ApplicationContext): EmailBounceQueryGateway => {
  // Do not cache: the logger closes over InvocationContext and becomes stale after
  // the first invocation completes, silently dropping logs in subsequent invocations.
  return new AcsBounceQueryGateway(undefined, context.logger);
};

const getTrusteeNotificationLogGateway = (
  context: ApplicationContext,
): TrusteeNotificationLogGateway => {
  if (context.config.get('dbMock')) {
    return new MockTrusteeNotificationLogGateway();
  }
  // Do not cache, for the same reason as getEmailBounceQueryGateway.
  return new AppTracesTrusteeNotificationLogGateway(undefined, context.logger);
};

const getEmailNotificationArchiveRepository = (
  context: ApplicationContext,
): EmailNotificationArchiveRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = EmailNotificationArchiveMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeDataReportRepository = (
  context: ApplicationContext,
): TrusteeDataReportRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeDataReportMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getNotificationGateway = (context: ApplicationContext): NotificationGateway => {
  if (context.config.get('dbMock')) {
    return MockNotificationGateway.getInstance();
  }
  if (!notificationEmailClient) {
    const connectionString = process.env.ACS_EMAIL_CONNECTION_STRING;
    const senderAddress = process.env.ACS_EMAIL_SENDER_ADDRESS;
    if (!connectionString || !senderAddress) {
      throw new Error(
        'ACS_EMAIL_CONNECTION_STRING and ACS_EMAIL_SENDER_ADDRESS must be configured.',
      );
    }
    notificationEmailClient = new EmailClient(connectionString);
    notificationSenderAddress = senderAddress;
  }
  // Create a new gateway per invocation so each gets the current invocation-scoped logger.
  // The EmailClient is cached but the wrapper is not — the logger closes over InvocationContext
  // and becomes stale after the first invocation completes, silently dropping logs.
  return new AcsNotificationGateway(
    notificationEmailClient,
    notificationSenderAddress!,
    context.logger,
  );
};

const resetNotificationGateway = () => {
  notificationEmailClient = undefined;
  notificationSenderAddress = undefined;
};

const resetCachedInstances = () => {
  casesGateway = undefined;
  ordersGateway = undefined;
  storageGateway = undefined;
  objectStorageGateway = undefined;
  failureQueueGateway = undefined;
  acmsGateway = undefined;
  atsGateway = undefined;
  idpApiGateway = undefined;
  domainVerificationGateway = undefined;
  observabilityGateway = undefined;
  orderSyncStateRepo = undefined;
  casesSyncStateRepo = undefined;
  officeStaffSyncStateRepo = undefined;
  phoneticBackfillStateRepo = undefined;
  caseAppointmentDateBackfillStateRepo = undefined;
  trusteeNotesMetricsSyncStateRepo = undefined;
  mockOrdersRepository = undefined;
  mockConsolidationsRepository = undefined;
  mockCasesRepository = undefined;
  mockUserSessionCacheRepository = undefined;
  resetNotificationGateway();
};

const getTrusteeUpcomingKeyDatesRepository = (
  context: ApplicationContext,
): TrusteeUpcomingKeyDatesRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeUpcomingKeyDatesMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeMatchVerificationRepository = (
  context: ApplicationContext,
): TrusteeMatchVerificationRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeMatchVerificationMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeAppointmentVerificationRepository = (
  context: ApplicationContext,
): TrusteeAppointmentVerificationRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeAppointmentVerificationMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getApiToDataflowsGateway = (_context: ApplicationContext): ApiToDataflowsGateway => {
  return new ApiToDataflowsGatewayImpl();
};

/**
 * getObservability
 *
 * The single sanctioned construction point for the ObservabilityGateway. Every
 * factory consumer in a process shares this one instance; the standalone
 * express/BDD dev harness is never deployed and constructs its own.
 *
 * Takes an optional logger rather than an ApplicationContext: some dataflow
 * handlers must start a trace before (or independently of) context creation so a
 * trace survives a failed context build. The logger wires call-time diagnostics
 * into the real implementation without forcing a fake context across the fence.
 */
const getObservability = (logger?: LoggerImpl): ObservabilityGateway => {
  if (!observabilityGateway) {
    observabilityGateway =
      process.env.DATABASE_MOCK?.toLowerCase() === 'true'
        ? new NoOpObservability()
        : new AppInsightsObservability(logger);
  }
  return observabilityGateway;
};

const getTrusteeProfessionalIdsRepository = (
  context: ApplicationContext,
): TrusteeProfessionalIdsRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeProfessionalIdsMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const getTrusteeVariationRepository = (context: ApplicationContext): TrusteeVariationRepository => {
  if (context.config.get('dbMock')) {
    return new MockMongoRepository();
  }
  const repo = TrusteeVariationMongoRepository.getInstance(context);
  deferRelease(repo, context);
  return repo;
};

const factory = {
  getAcmsGateway,
  getAtsGateway,
  getCasesGateway,
  getAssignmentRepository,
  getBanksRepository,
  getBankruptcySoftwareRepository,
  getUserRoleAssignmentRepository,
  getRoleAssignmentAuditRepository,
  getCaseNotesRepository,
  getCaseDocketUseCase,
  getOrdersGateway,
  getOfficeAssigneesRepository,
  getOfficesGateway,
  getOfficesRepository,
  getOrdersRepository,
  getConsolidationOrdersRepository,
  getCasesRepository,
  getArchivedCasesRepository,
  getRuntimeStateRepository,
  getOrderSyncStateRepo,
  getOfficeStaffSyncStateRepo,
  getCasesSyncStateRepo,
  getPhoneticBackfillStateRepo,
  getCaseAppointmentDateBackfillStateRepo,
  getTrusteeNotesMetricsSyncStateRepo,
  getAuthorizationGateway,
  getUserSessionUseCase,
  getUserSessionCacheRepository,
  getStorageGateway,
  getObjectStorageGateway,
  getFailureQueueGateway,
  getFailureNoticeGateway,
  getUserGroupGateway,
  getTrusteesRepository,
  getTrusteeCaseAppointmentsRepository,
  getTrusteeAppointmentsRepository,
  getTrusteeStaffRepository,
  getTrusteeNotesRepository,
  getTrusteeUpcomingKeyDatesRepository,
  getTrusteeMatchVerificationRepository,
  getTrusteeAppointmentVerificationRepository,
  getTrusteeProfessionalIdsRepository,
  getTrusteeVariationRepository,
  getListsGateway,
  getNotificationRoutingRepository,
  getNotificationGateway,
  getDomainVerificationGateway,
  getEmailBounceQueryGateway,
  getTrusteeNotificationLogGateway,
  getEmailNotificationArchiveRepository,
  getTrusteeDataReportRepository,
  resetNotificationGateway,
  resetCachedInstances,
  getUserGroupsRepository,
  getApiToDataflowsGateway,
  getObservability,
};

export default factory;
