import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../common-errors/not-found-error';
import { SystemConfigState } from '../gateways.types';
import factory from '../../factory';
import { SlackWebhookFailureNoticeGateway } from '../../adapters/gateways/notifications/slack-webhook.gateway';
import {
  getSystemConfig,
  getSystemConfigStatus,
  setDataflowFailureNoticeEnabled,
} from './system-config';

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
  });

  test('defaults the dataflow failure notice to enabled when no configuration is stored', async () => {
    await expect(getSystemConfig(context)).resolves.toEqual({ dataflowFailureNoticeEnabled: true });
  });

  test('reports the Slack webhook status alongside the setting', async () => {
    vi.spyOn(factory, 'getFailureNoticeGateway').mockReturnValue(
      new SlackWebhookFailureNoticeGateway(undefined),
    );

    await expect(getSystemConfigStatus(context)).resolves.toEqual({
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookStatus: 'not-configured',
    });
  });

  test('stores and returns the dataflow failure notice setting', async () => {
    const saved = await setDataflowFailureNoticeEnabled(context, false);

    expect(saved).toEqual({ dataflowFailureNoticeEnabled: false });
    expect(store.get('SYSTEM_CONFIG')).toEqual({
      documentType: 'SYSTEM_CONFIG',
      dataflowFailureNoticeEnabled: false,
    });
    await expect(getSystemConfig(context)).resolves.toEqual({
      dataflowFailureNoticeEnabled: false,
    });
  });
});
