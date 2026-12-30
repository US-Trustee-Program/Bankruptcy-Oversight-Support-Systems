import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../common-errors/not-found-error';
import { BadRequestError } from '../../common-errors/bad-request';
import { SystemConfigState } from '../gateways.types';
import {
  clearDataflowFailureNoticeFailure,
  getSystemConfig,
  getSystemConfigStatus,
  recordDataflowFailureNoticeFailure,
  updateSystemConfig,
} from './system-config';

const LAST_FAILURE_KEY = 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE';
const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/system-config-test'; // pragma: allowlist secret

describe('system config use case', () => {
  let context: ApplicationContext;
  let store: Map<string, SystemConfigState>;

  beforeEach(async () => {
    context = await createMockApplicationContext();
    store = new Map();
    vi.spyOn(MockMongoRepository.prototype, 'read').mockImplementation(async (documentType) => {
      const state = store.get(documentType as string);
      if (!state) throw new NotFoundError('system config');
      return state as never;
    });
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockImplementation(async (state) => {
      store.set((state as SystemConfigState).documentType, state as SystemConfigState);
      return state as never;
    });
    vi.spyOn(MockMongoRepository.prototype, 'delete').mockImplementation(async (documentType) => {
      store.delete(documentType as string);
    });
  });

  test('includes the last failed notice while one is recorded', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    } as never);

    await expect(getSystemConfigStatus(context)).resolves.toMatchObject({
      dataflowFailureNoticeLastFailure: {
        failedAt: '2026-12-10T00:00:00.000Z',
        reason: 'http-refused, HTTP 500',
      },
    });
  });

  test('clears the recorded failure when the webhook URL changes', async () => {
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    } as never);

    const status = await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(status).not.toHaveProperty('dataflowFailureNoticeLastFailure');
    expect(store.has(LAST_FAILURE_KEY)).toBe(false);
  });

  test('keeps the recorded failure when only the notice setting changes', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });
    store.set(LAST_FAILURE_KEY, {
      documentType: LAST_FAILURE_KEY,
      failedAt: '2026-12-10T00:00:00.000Z',
      reason: 'http-refused, HTTP 500',
    } as never);

    const status = await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(status).toHaveProperty(
      'dataflowFailureNoticeLastFailure.reason',
      'http-refused, HTTP 500',
    );
    expect(store.has(LAST_FAILURE_KEY)).toBe(true);
  });

  test('defaults to disabled with no webhook URL when no configuration is stored', async () => {
    await expect(getSystemConfig(context)).resolves.toEqual({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeEnvironmentLabel: null,
    });
  });

  test('reports not-configured when no webhook URL is stored', async () => {
    await expect(getSystemConfigStatus(context)).resolves.toEqual({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeEnvironmentLabel: null,
      dataflowFailureNoticeWebhookStatus: 'not-configured',
    });
  });

  test('returns the stored notice setting rather than the default', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    await expect(getSystemConfigStatus(context)).resolves.toMatchObject({
      dataflowFailureNoticeEnabled: true,
    });
  });

  test('reports no label when none is stored', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
    } as never);

    await expect(getSystemConfigStatus(context)).resolves.toMatchObject({
      dataflowFailureNoticeEnvironmentLabel: null,
    });
  });

  test('reports the stored environment label', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: 'staging',
    });

    await expect(getSystemConfigStatus(context)).resolves.toMatchObject({
      dataflowFailureNoticeEnvironmentLabel: 'staging',
    });
  });

  test('reports invalid-url for a stored URL that is not a Slack webhook', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeWebhookUrl: 'https://example.com/hook',
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    await expect(getSystemConfigStatus(context)).resolves.toMatchObject({
      dataflowFailureNoticeWebhookStatus: 'invalid-url',
    });
  });

  test('records who saved the configuration and when', async () => {
    await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(store.get('SYSTEM_CONFIG')).toMatchObject({
      updatedBy: { id: context.session.user.id, name: context.session.user.name },
      updatedOn: expect.any(String),
    });
  });

  test('logs who changed the webhook without logging the URL', async () => {
    const info = vi.spyOn(context.logger, 'info');

    await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    const message = info.mock.calls.map((call) => String(call[1])).join('\n');
    expect(message).toContain(context.session.user.id);
    expect(message).not.toContain(WEBHOOK_URL);
  });

  test('returns the stored webhook URL and its status', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    await expect(getSystemConfigStatus(context)).resolves.toEqual({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
      dataflowFailureNoticeWebhookStatus: 'configured',
    });
  });

  test('saves the whole configuration and returns its status', async () => {
    const saved = await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(saved).toEqual({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
      dataflowFailureNoticeWebhookStatus: 'configured',
    });
    expect(store.get('SYSTEM_CONFIG')).toEqual({
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      updatedBy: { id: context.session.user.id, name: context.session.user.name },
      updatedOn: expect.any(String),
    });
  });

  test('saves the environment label and returns it', async () => {
    const saved = await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: 'staging',
    });

    expect(saved.dataflowFailureNoticeEnvironmentLabel).toBe('staging');
    expect(store.get('SYSTEM_CONFIG')?.dataflowFailureNoticeEnvironmentLabel).toBe('staging');
  });

  test('trims the webhook URL before storing it', async () => {
    await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: `  ${WEBHOOK_URL}  `,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(store.get('SYSTEM_CONFIG')?.dataflowFailureNoticeWebhookUrl).toBe(WEBHOOK_URL);
  });

  test('clears the webhook URL when saved empty', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    const saved = await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(saved.dataflowFailureNoticeWebhookStatus).toBe('not-configured');
    expect(store.get('SYSTEM_CONFIG')?.dataflowFailureNoticeWebhookUrl).toBe('');
  });

  test('rejects turning notices on without a webhook URL and stores nothing', async () => {
    store.set('SYSTEM_CONFIG', {
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    await expect(
      updateSystemConfig(context, {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: '  ',
        dataflowFailureNoticeEnvironmentLabel: null,
      }),
    ).rejects.toThrow(BadRequestError);

    expect(store.get('SYSTEM_CONFIG')).toEqual({
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });
  });

  test.each([
    ['not https', 'http://hooks.slack.com/services/T000/B000/tok'],
    ['a lookalike host', 'https://evilhooks.slack.com/services/T000/B000/tok'],
    ['not a URL', 'hooks.slack.com/services/T000'],
  ])('rejects a webhook URL that is %s and stores nothing', async (_label, badUrl) => {
    await expect(
      updateSystemConfig(context, {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: badUrl,
        dataflowFailureNoticeEnvironmentLabel: null,
      }),
    ).rejects.toThrow(BadRequestError);

    expect(store.has('SYSTEM_CONFIG')).toBe(false);
  });

  test('never logs the webhook URL', async () => {
    const info = vi.spyOn(context.logger, 'info');

    await updateSystemConfig(context, {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: WEBHOOK_URL,
      dataflowFailureNoticeEnvironmentLabel: null,
    });

    expect(JSON.stringify(info.mock.calls)).not.toContain(WEBHOOK_URL);
  });

  test('fails the status read when the stored configuration cannot be read', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValueOnce(new Error('db down'));

    await expect(getSystemConfigStatus(context)).rejects.toThrow('db down');
  });

  test('logs and does not throw when a failed notice cannot be recorded', async () => {
    const error = vi.spyOn(context.logger, 'error');
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockRejectedValueOnce(new Error('db down'));

    await expect(
      recordDataflowFailureNoticeFailure(context, 'send', 'http-refused, HTTP 500'),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });

  test('logs and does not throw when the recorded failure cannot be cleared', async () => {
    const error = vi.spyOn(context.logger, 'error');
    vi.spyOn(MockMongoRepository.prototype, 'delete').mockRejectedValueOnce(new Error('db down'));

    await expect(clearDataflowFailureNoticeFailure(context)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });
});
