import { vi, beforeEach, afterEach, describe, test, expect } from 'vitest';
import { ApplicationContext } from './adapters/types/basic';
import { createMockApplicationContext } from './testing/testing-utilities';
import { UNSUPPORTED_AUTHENTICATION_PROVIDER } from './common-errors/server-config-error';
import { AcmsGatewayImpl } from './adapters/gateways/acms/acms.gateway';
import { ApiToDataflowsGatewayImpl } from './adapters/gateways/api-to-dataflows/api-to-dataflows.gateway';
import { AtsGatewayImpl } from './adapters/gateways/ats/ats.gateway';
import { MockAtsGateway } from './adapters/gateways/ats/ats.mock.gateway';
import { CasesLocalGateway } from './adapters/gateways/cases.local.gateway';
import { DnsDomainVerificationGateway } from './adapters/gateways/dns/dns-domain-verification.gateway';
import CasesDxtrGateway from './adapters/gateways/dxtr/cases.dxtr.gateway';
import OfficesDxtrGateway from './adapters/gateways/dxtr/offices.dxtr.gateway';
import DxtrOrdersGateway from './adapters/gateways/dxtr/orders.dxtr.gateway';
import { ArchivedCasesMongoRepository } from './adapters/gateways/mongo/archived-cases.mongo.repository';
import { BankruptcySoftwareMongoRepository } from './adapters/gateways/mongo/bankruptcy-software.mongo.repository';
import { BanksMongoRepository } from './adapters/gateways/mongo/banks.mongo.repository';
import { CaseAssignmentMongoRepository } from './adapters/gateways/mongo/case-assignment.mongo.repository';
import { CaseNotesMongoRepository } from './adapters/gateways/mongo/case-notes.mongo.repository';
import { CasesMongoRepository } from './adapters/gateways/mongo/cases.mongo.repository';
import ConsolidationOrdersMongoRepository from './adapters/gateways/mongo/consolidations.mongo.repository';
import { EmailNotificationArchiveMongoRepository } from './adapters/gateways/mongo/email-notification-archive.mongo.repository';
import { ListsMongoRepository } from './adapters/gateways/mongo/lists.mongo.repository';
import { NotificationRoutingMongoRepository } from './adapters/gateways/mongo/notification-routing.mongo.repository';
import { OfficeAssigneeMongoRepository } from './adapters/gateways/mongo/office-assignee.mongo.repository';
import { OfficesMongoRepository } from './adapters/gateways/mongo/offices.mongo.repository';
import { OrdersMongoRepository } from './adapters/gateways/mongo/orders.mongo.repository';
import { RoleAssignmentAuditMongoRepository } from './adapters/gateways/mongo/role-assignment-audit.mongo.repository';
import { RuntimeStateMongoRepository } from './adapters/gateways/mongo/runtime-state.mongo.repository';
import { TrusteeAppointmentVerificationMongoRepository } from './adapters/gateways/mongo/trustee-appointment-verification.mongo.repository';
import { TrusteeAppointmentsMongoRepository } from './adapters/gateways/mongo/trustee-appointments.mongo.repository';
import { TrusteeCaseAppointmentsMongoRepository } from './adapters/gateways/mongo/trustee-case-appointments.mongo.repository';
import { TrusteeDataReportMongoRepository } from './adapters/gateways/mongo/trustee-data-report.mongo.repository';
import { TrusteeMatchVerificationMongoRepository } from './adapters/gateways/mongo/trustee-match-verification.mongo.repository';
import { TrusteeNotesMongoRepository } from './adapters/gateways/mongo/trustee-notes.mongo.repository';
import { TrusteeProfessionalIdsMongoRepository } from './adapters/gateways/mongo/trustee-professional-ids.mongo.repository';
import { TrusteeStaffMongoRepository } from './adapters/gateways/mongo/trustee-staff.mongo.repository';
import { TrusteeUpcomingKeyDatesMongoRepository } from './adapters/gateways/mongo/trustee-upcoming-key-dates.mongo.repository';
import { TrusteeVariationMongoRepository } from './adapters/gateways/mongo/trustee-variation.mongo.repository';
import { TrusteesMongoRepository } from './adapters/gateways/mongo/trustees.mongo.repository';
import { UserGroupsMongoRepository } from './adapters/gateways/mongo/user-groups.mongo.repository';
import { UserRoleAssignmentMongoRepository } from './adapters/gateways/mongo/user-role-assignment.mongo.repository';
import { UserSessionCacheMongoRepository } from './adapters/gateways/mongo/user-session-cache.mongo.repository';
import { AcsNotificationGateway } from './adapters/gateways/notifications/acs-notification.gateway';
import { SlackWebhookFailureNoticeGateway } from './adapters/gateways/notifications/slack-webhook.gateway';
import OktaGateway from './adapters/gateways/okta/okta-gateway';
import OktaUserGroupGateway from './adapters/gateways/okta/okta-user-group-gateway';
import { AzureBlobObjectStorageGateway } from './adapters/gateways/storage/azure-blob-object-storage.gateway';
import { AzureFailureQueueGateway } from './adapters/gateways/storage/azure-failure-queue.gateway';
import LocalStorageGateway from './adapters/gateways/storage/local-storage-gateway';
import { LoggerImpl } from './adapters/services/logger.service';
import { AppInsightsObservability, NoOpObservability } from './adapters/services/observability';
import factory from './factory';
import OktaHumble from './humble-objects/okta-humble';
import { MockFailureNoticeGateway } from './testing/mock-gateways/mock-failure-notice.gateway';
import { MockFailureQueueGateway } from './testing/mock-gateways/mock-failure-queue.gateway';
import { MockMongoRepository } from './testing/mock-gateways/mock-mongo.repository';
import { MockNotificationGateway } from './testing/mock-gateways/mock-notification.gateway';
import MockOpenIdConnectGateway from './testing/mock-gateways/mock-oauth2-gateway';
import { MockObjectStorageGateway } from './testing/mock-gateways/mock-object-storage.gateway';
import MockUserGroupGateway from './testing/mock-gateways/mock-user-group-gateway';
import { MockUserSessionUseCase } from './testing/mock-gateways/mock-user-session-use-case';
import { MockOfficesGateway } from './testing/mock-gateways/mock.offices.gateway';
import { MockOrdersGateway } from './testing/mock-gateways/mock.orders.gateway';
import { CaseDocketUseCase } from './use-cases/case-docket/case-docket';
import { UserSessionUseCase } from './use-cases/user-session/user-session';
import { QueueServiceClient } from '@azure/storage-queue';

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function cloneContext(
  base: ApplicationContext,
  authOverrides?: Partial<typeof base.config.authConfig>,
  userGroupOverrides?: Partial<typeof base.config.userGroupGatewayConfig>,
): ApplicationContext {
  const config = Object.assign(Object.create(Object.getPrototypeOf(base.config)), base.config);
  if (authOverrides) config.authConfig = { ...base.config.authConfig, ...authOverrides };
  if (userGroupOverrides)
    config.userGroupGatewayConfig = {
      ...base.config.userGroupGatewayConfig,
      ...userGroupOverrides,
    };
  return { ...base, config };
}

describe('Factory real implementations (DATABASE_MOCK=false)', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    factory.resetCachedInstances();

    context = await createMockApplicationContext({
      env: {
        CAMS_LOGIN_PROVIDER: 'okta',
        DATABASE_MOCK: 'false',
        COSMOS_ENDPOINT: 'https://cosmos-ustp-cams-dev.documents.azure.us:443/',
        CAMS_USER_GROUP_GATEWAY_CONFIG:
          'url=https://fake.url|clientId=mock|keyId=mock|privateKey={"foo": "bar"}}',
      },
    });
  });

  test.each([
    ['getCasesGateway', () => CasesDxtrGateway],
    ['getCaseDocketUseCase', () => CaseDocketUseCase],
    ['getOrdersGateway', () => DxtrOrdersGateway],
    ['getOfficesGateway', () => OfficesDxtrGateway],
    ['getCaseNotesRepository', () => CaseNotesMongoRepository],
    ['getTrusteeNotesRepository', () => TrusteeNotesMongoRepository],
    ['getOrdersRepository', () => OrdersMongoRepository],
    ['getConsolidationOrdersRepository', () => ConsolidationOrdersMongoRepository],
    ['getArchivedCasesRepository', () => ArchivedCasesMongoRepository],
    ['getUserSessionCacheRepository', () => UserSessionCacheMongoRepository],
    ['getRuntimeStateRepository', () => RuntimeStateMongoRepository],
    ['getOrderSyncStateRepo', () => RuntimeStateMongoRepository],
    ['getOfficeStaffSyncStateRepo', () => RuntimeStateMongoRepository],
    ['getCasesSyncStateRepo', () => RuntimeStateMongoRepository],
    ['getPhoneticBackfillStateRepo', () => RuntimeStateMongoRepository],
    ['getCaseAppointmentDateBackfillStateRepo', () => RuntimeStateMongoRepository],
    ['getTrusteeNotesMetricsSyncStateRepo', () => RuntimeStateMongoRepository],
    ['getOfficeAssigneesRepository', () => OfficeAssigneeMongoRepository],
    ['getUserGroupsRepository', () => UserGroupsMongoRepository],
    ['getTrusteesRepository', () => TrusteesMongoRepository],
    ['getTrusteeAppointmentsRepository', () => TrusteeAppointmentsMongoRepository],
    ['getTrusteeStaffRepository', () => TrusteeStaffMongoRepository],
    ['getListsGateway', () => ListsMongoRepository],
    ['getTrusteeUpcomingKeyDatesRepository', () => TrusteeUpcomingKeyDatesMongoRepository],
    ['getTrusteeMatchVerificationRepository', () => TrusteeMatchVerificationMongoRepository],
    [
      'getTrusteeAppointmentVerificationRepository',
      () => TrusteeAppointmentVerificationMongoRepository,
    ],
    ['getTrusteeProfessionalIdsRepository', () => TrusteeProfessionalIdsMongoRepository],
    ['getUserRoleAssignmentRepository', () => UserRoleAssignmentMongoRepository],
    ['getRoleAssignmentAuditRepository', () => RoleAssignmentAuditMongoRepository],
    ['getEmailNotificationArchiveRepository', () => EmailNotificationArchiveMongoRepository],
    ['getTrusteeDataReportRepository', () => TrusteeDataReportMongoRepository],
    ['getTrusteeVariationRepository', () => TrusteeVariationMongoRepository],
    ['getObjectStorageGateway', () => AzureBlobObjectStorageGateway],
    ['getAcmsGateway', () => AcmsGatewayImpl],
    ['getAtsGateway', () => AtsGatewayImpl],
    ['getApiToDataflowsGateway', () => ApiToDataflowsGatewayImpl],
    ['getBanksRepository', () => BanksMongoRepository],
    ['getBankruptcySoftwareRepository', () => BankruptcySoftwareMongoRepository],
    ['getTrusteeCaseAppointmentsRepository', () => TrusteeCaseAppointmentsMongoRepository],
    ['getNotificationRoutingRepository', () => NotificationRoutingMongoRepository],
    ['getAssignmentRepository', () => CaseAssignmentMongoRepository],
    ['getCasesRepository', () => CasesMongoRepository],
  ] as const)('%s', (method, getExpectedType) => {
    expect(factory[method](context)).toBeInstanceOf(getExpectedType());
  });

  test('getStorageGateway returns the local storage gateway', () => {
    expect(factory.getStorageGateway(context)).toBe(LocalStorageGateway);
  });

  test('getDomainVerificationGateway returns a DNS gateway and reuses it', () => {
    const gateway = factory.getDomainVerificationGateway();
    expect(gateway).toBeInstanceOf(DnsDomainVerificationGateway);
    expect(factory.getDomainVerificationGateway()).toBe(gateway);
  });

  test.each([
    'getCasesGateway',
    'getOrdersGateway',
    'getOrdersRepository',
    'getCasesRepository',
    'getStorageGateway',
    'getObjectStorageGateway',
    'getAcmsGateway',
    'getAtsGateway',
    'getOrderSyncStateRepo',
  ] as const)('%s returns the same instance on repeated calls', (method) => {
    expect(factory[method](context)).toBe(factory[method](context));
  });

  describe('getNotificationGateway', () => {
    const originalConnectionString = process.env.ACS_EMAIL_CONNECTION_STRING;
    const originalSenderAddress = process.env.ACS_EMAIL_SENDER_ADDRESS;

    afterEach(() => {
      restoreEnv('ACS_EMAIL_CONNECTION_STRING', originalConnectionString);
      restoreEnv('ACS_EMAIL_SENDER_ADDRESS', originalSenderAddress);
    });

    test('returns an AcsNotificationGateway when ACS env vars are configured', () => {
      process.env.ACS_EMAIL_CONNECTION_STRING = 'endpoint=https://fake;accesskey=fake';
      process.env.ACS_EMAIL_SENDER_ADDRESS = 'noreply@example.com';

      expect(factory.getNotificationGateway(context)).toBeInstanceOf(AcsNotificationGateway);
    });

    test('throws when ACS env vars are missing', () => {
      delete process.env.ACS_EMAIL_CONNECTION_STRING;
      delete process.env.ACS_EMAIL_SENDER_ADDRESS;

      expect(() => factory.getNotificationGateway(context)).toThrow(
        'ACS_EMAIL_CONNECTION_STRING and ACS_EMAIL_SENDER_ADDRESS must be configured.',
      );
    });

    test('returns a new instance on each call so each invocation gets the correct logger', () => {
      process.env.ACS_EMAIL_CONNECTION_STRING = 'endpoint=https://fake;accesskey=fake';
      process.env.ACS_EMAIL_SENDER_ADDRESS = 'noreply@example.com';

      const first = factory.getNotificationGateway(context);
      const second = factory.getNotificationGateway(context);
      expect(first).toBeInstanceOf(AcsNotificationGateway);
      expect(second).toBeInstanceOf(AcsNotificationGateway);
      expect(first).not.toBe(second);
    });

    test('resetNotificationGateway makes the next call read the environment again', () => {
      process.env.ACS_EMAIL_CONNECTION_STRING = 'endpoint=https://fake;accesskey=fake';
      process.env.ACS_EMAIL_SENDER_ADDRESS = 'noreply@example.com';
      factory.getNotificationGateway(context);

      factory.resetNotificationGateway();
      delete process.env.ACS_EMAIL_CONNECTION_STRING;
      delete process.env.ACS_EMAIL_SENDER_ADDRESS;

      expect(() => factory.getNotificationGateway(context)).toThrow(
        'ACS_EMAIL_CONNECTION_STRING and ACS_EMAIL_SENDER_ADDRESS must be configured.',
      );
    });
  });

  describe('getFailureNoticeGateway', () => {
    const webhookUrl = 'https://hooks.slack.com/services/T000/B000/factory-test-token'; // pragma: allowlist secret
    const withDbMock = (dbMock: boolean): ApplicationContext =>
      ({
        ...context,
        config: {
          ...context.config,
          get: (key: string) => (key === 'dbMock' ? dbMock : context.config.get(key as never)),
        },
      }) as never;

    test('returns a SlackWebhookFailureNoticeGateway when the database is live', async () => {
      expect(factory.getFailureNoticeGateway(withDbMock(false), webhookUrl)).toBeInstanceOf(
        SlackWebhookFailureNoticeGateway,
      );
    });

    test('sends notices to the webhook URL it is given', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));

      await factory.getFailureNoticeGateway(withDbMock(false), webhookUrl).send('notice text');

      expect(String(fetchSpy.mock.calls[0][0])).toBe(webhookUrl);
    });

    test('returns MockFailureNoticeGateway when dbMock is set, so nothing is posted', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));

      const gateway = factory.getFailureNoticeGateway(withDbMock(true), webhookUrl);

      expect(gateway).toBeInstanceOf(MockFailureNoticeGateway);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  test('getEmailBounceQueryGateway returns a new instance on each call so each invocation gets the correct logger', () => {
    const first = factory.getEmailBounceQueryGateway(context);
    const second = factory.getEmailBounceQueryGateway(context);
    expect(first).not.toBe(second);
  });

  test('getTrusteeNotificationLogGateway returns a new instance on each call so each invocation gets the correct logger', () => {
    const first = factory.getTrusteeNotificationLogGateway(context);
    const second = factory.getTrusteeNotificationLogGateway(context);
    expect(first).not.toBe(second);
  });

  test('getOfficesRepository returns OfficesMongoRepository for okta provider', () => {
    expect(
      factory.getOfficesRepository(cloneContext(context, { provider: 'okta' })),
    ).toBeInstanceOf(OfficesMongoRepository);
  });

  test('getAuthorizationGateway returns OktaGateway for okta provider', () => {
    expect(factory.getAuthorizationGateway(cloneContext(context, { provider: 'okta' }))).toEqual(
      OktaGateway,
    );
  });

  test('getUserSessionUseCase returns UserSessionUseCase for okta provider', () => {
    expect(
      factory.getUserSessionUseCase(cloneContext(context, { provider: 'okta' })),
    ).toBeInstanceOf(UserSessionUseCase);
  });
});

describe('Factory mock implementations (DATABASE_MOCK=true)', () => {
  let context: ApplicationContext;
  beforeEach(async () => {
    factory.resetCachedInstances();

    context = await createMockApplicationContext();
  });

  test('getTrusteeNotificationLogGateway holds no email records', async () => {
    const gateway = factory.getTrusteeNotificationLogGateway(context);
    expect(await gateway.findEarliestRecordTime('workspace', '2026-09-07')).toBeUndefined();
    expect(await gateway.findNotificationRecords('workspace', ['trustee-1'], '2026-09-07')).toEqual(
      [],
    );
  });

  test.each([
    ['getCasesGateway', () => CasesLocalGateway],
    ['getCaseDocketUseCase', () => CaseDocketUseCase],
    ['getOrdersGateway', () => MockOrdersGateway],
    ['getOfficesGateway', () => MockOfficesGateway],
    ['getAssignmentRepository', () => MockMongoRepository],
    ['getCaseNotesRepository', () => MockMongoRepository],
    ['getTrusteeNotesRepository', () => MockMongoRepository],
    ['getOrdersRepository', () => MockMongoRepository],
    ['getConsolidationOrdersRepository', () => MockMongoRepository],
    ['getCasesRepository', () => MockMongoRepository],
    ['getArchivedCasesRepository', () => MockMongoRepository],
    ['getUserSessionCacheRepository', () => MockMongoRepository],
    ['getRuntimeStateRepository', () => MockMongoRepository],
    ['getOrderSyncStateRepo', () => MockMongoRepository],
    ['getOfficeStaffSyncStateRepo', () => MockMongoRepository],
    ['getCasesSyncStateRepo', () => MockMongoRepository],
    ['getPhoneticBackfillStateRepo', () => MockMongoRepository],
    ['getCaseAppointmentDateBackfillStateRepo', () => MockMongoRepository],
    ['getTrusteeNotesMetricsSyncStateRepo', () => MockMongoRepository],
    ['getOfficeAssigneesRepository', () => MockMongoRepository],
    ['getUserGroupsRepository', () => MockMongoRepository],
    ['getTrusteesRepository', () => MockMongoRepository],
    ['getTrusteeAppointmentsRepository', () => MockMongoRepository],
    ['getTrusteeStaffRepository', () => MockMongoRepository],
    ['getListsGateway', () => MockMongoRepository],
    ['getTrusteeUpcomingKeyDatesRepository', () => MockMongoRepository],
    ['getTrusteeMatchVerificationRepository', () => MockMongoRepository],
    ['getTrusteeAppointmentVerificationRepository', () => MockMongoRepository],
    ['getTrusteeProfessionalIdsRepository', () => MockMongoRepository],
    ['getUserRoleAssignmentRepository', () => MockMongoRepository],
    ['getRoleAssignmentAuditRepository', () => MockMongoRepository],
    ['getEmailNotificationArchiveRepository', () => MockMongoRepository],
    ['getTrusteeDataReportRepository', () => MockMongoRepository],
    ['getTrusteeVariationRepository', () => MockMongoRepository],
    ['getObjectStorageGateway', () => MockObjectStorageGateway],
    ['getAcmsGateway', () => AcmsGatewayImpl],
    ['getAtsGateway', () => MockAtsGateway],
    ['getApiToDataflowsGateway', () => ApiToDataflowsGatewayImpl],
    ['getBanksRepository', () => MockMongoRepository],
    ['getBankruptcySoftwareRepository', () => MockMongoRepository],
    ['getTrusteeCaseAppointmentsRepository', () => MockMongoRepository],
    ['getNotificationRoutingRepository', () => MockMongoRepository],
  ] as const)('%s', (method, getExpectedType) => {
    expect(factory[method](context)).toBeInstanceOf(getExpectedType());
  });

  test('getFailureQueueGateway reads the queues with the AzureWebJobsDataflowsStorage connection string when the database is live', async () => {
    const connectionString =
      'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=dGVzdGtleQ==;EndpointSuffix=core.windows.net';
    vi.stubEnv('AzureWebJobsDataflowsStorage', connectionString);
    try {
      factory.resetCachedInstances();
      const liveContext = {
        ...context,
        config: {
          ...context.config,
          get: (key: string) => (key === 'dbMock' ? false : context.config.get(key as never)),
        },
      } as never;
      const fromConnectionString = vi
        .spyOn(QueueServiceClient, 'fromConnectionString')
        .mockReturnValue({
          listQueues: async function* () {
            yield { name: 'sync-cases-dlq' };
          },
        } as never);

      const gateway = factory.getFailureQueueGateway(liveContext);

      expect(gateway).toBeInstanceOf(AzureFailureQueueGateway);
      await expect(gateway.listQueues()).resolves.toEqual(['sync-cases-dlq']);
      expect(fromConnectionString).toHaveBeenCalledWith(connectionString);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('getFailureQueueGateway returns MockFailureQueueGateway when dbMock is set', async () => {
    expect(factory.getFailureQueueGateway(context)).toBeInstanceOf(MockFailureQueueGateway);
  });

  test('getNotificationGateway returns MockNotificationGateway for mock provider', async () => {
    expect(factory.getNotificationGateway(context)).toBeInstanceOf(MockNotificationGateway);
  });

  test('getOfficesRepository returns MockMongoRepository for mock provider', () => {
    expect(
      factory.getOfficesRepository(cloneContext(context, { provider: 'mock' })),
    ).toBeInstanceOf(MockMongoRepository);
  });

  test('getAuthorizationGateway returns MockOpenIdConnectGateway for mock provider', () => {
    expect(factory.getAuthorizationGateway(cloneContext(context, { provider: 'mock' }))).toEqual(
      MockOpenIdConnectGateway,
    );
  });

  test('getAuthorizationGateway returns null for unknown provider', () => {
    expect(
      factory.getAuthorizationGateway(cloneContext(context, { provider: 'unknown' })),
    ).toBeNull();
  });

  test('getUserSessionUseCase returns MockUserSessionUseCase for mock provider', () => {
    expect(
      factory.getUserSessionUseCase(cloneContext(context, { provider: 'mock' })),
    ).toBeInstanceOf(MockUserSessionUseCase);
  });

  describe('getUserGroupGateway', () => {
    function makeOktaUserGroupContext(base: ApplicationContext): ApplicationContext {
      return cloneContext(
        base,
        { provider: 'okta' },
        {
          provider: 'okta',
          clientId: 'mock',
          keyId: 'mock',
          url: 'https://fake.url',
          privateKey: '{}',
        },
      );
    }

    beforeEach(async () => {
      factory.resetCachedInstances();
    });

    test('returns OktaUserGroupGateway for okta provider', async () => {
      const ctx = makeOktaUserGroupContext(context);
      vi.spyOn(OktaHumble.prototype, 'init').mockImplementation(vi.fn());
      expect(await factory.getUserGroupGateway(ctx)).toBeInstanceOf(OktaUserGroupGateway);
    });

    test('reuses the cached okta gateway instance on repeated calls without re-initializing', async () => {
      const ctx = makeOktaUserGroupContext(context);
      const initSpy = vi.spyOn(OktaHumble.prototype, 'init').mockImplementation(vi.fn());

      const first = await factory.getUserGroupGateway(ctx);
      const second = await factory.getUserGroupGateway(ctx);

      expect(second).toBe(first);
      expect(initSpy).toHaveBeenCalledTimes(1);
    });

    test('returns MockUserGroupGateway for mock provider', async () => {
      const ctx = cloneContext(context, { provider: 'mock' }, { provider: 'mock' });
      expect(await factory.getUserGroupGateway(ctx)).toBeInstanceOf(MockUserGroupGateway);
    });

    test('throws when init fails', async () => {
      const ctx = makeOktaUserGroupContext(context);
      vi.spyOn(OktaUserGroupGateway.prototype, 'init').mockRejectedValue(new Error('init failed'));
      await expect(factory.getUserGroupGateway(ctx)).rejects.toMatchObject({
        camsStack: [
          expect.objectContaining({
            message: 'Identity provider API Gateway failed to initialize.',
          }),
        ],
      });
    });

    test('throws for unsupported provider', async () => {
      await expect(
        factory.getUserGroupGateway(cloneContext(context, { provider: 'unsupported' })),
      ).rejects.toThrow(UNSUPPORTED_AUTHENTICATION_PROVIDER);
    });
  });
});

describe('Factory getObservability', () => {
  const originalDatabaseMock = process.env.DATABASE_MOCK;

  beforeEach(async () => {
    factory.resetCachedInstances();
  });

  afterEach(() => {
    restoreEnv('DATABASE_MOCK', originalDatabaseMock);
  });

  test('returns an ObservabilityGateway with startTrace and completeTrace', () => {
    const observability = factory.getObservability();
    expect(typeof observability.startTrace).toBe('function');
    expect(typeof observability.completeTrace).toBe('function');
  });

  test('returns the same instance on repeated calls (process singleton)', () => {
    expect(factory.getObservability()).toBe(factory.getObservability());
  });

  test('accepts an optional logger without an application context', async () => {
    const logger = new LoggerImpl('invocation-id');
    expect(factory.getObservability(logger)).toBeDefined();
  });

  test('resolves the no-op implementation when DATABASE_MOCK is true', () => {
    process.env.DATABASE_MOCK = 'true';
    expect(factory.getObservability()).toBeInstanceOf(NoOpObservability);
  });

  test('resolves the real AppInsights implementation when DATABASE_MOCK is false', () => {
    process.env.DATABASE_MOCK = 'false';
    expect(factory.getObservability()).toBeInstanceOf(AppInsightsObservability);
  });
});
