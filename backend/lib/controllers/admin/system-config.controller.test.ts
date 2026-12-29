import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { CamsRole } from '@common/cams/roles';
import { ForbiddenError } from '../../common-errors/forbidden-error';
import { BadRequestError } from '../../common-errors/bad-request';
import { SystemConfigController } from './system-config.controller';
import * as systemConfig from '../../use-cases/admin/system-config';

describe('SystemConfigController', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    context = await createMockApplicationContext();
    context.session.user.roles = [CamsRole.SuperUser];
  });

  test('rejects users who are not superusers', async () => {
    context.session.user.roles = [CamsRole.TrialAttorney];
    context.request = { method: 'GET', body: undefined } as never;

    await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  test('rejects a non-superuser PUT before reading the body', async () => {
    context.session.user.roles = [CamsRole.TrialAttorney];
    context.request = { method: 'PUT', body: undefined } as never;

    await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  test('answers 405 for a method other than GET or PUT', async () => {
    context.request = { method: 'DELETE', body: undefined } as never;

    const response = await new SystemConfigController().handleRequest(context);

    expect(response.statusCode).toBe(405);
  });

  test('GET returns the stored system configuration', async () => {
    vi.spyOn(systemConfig, 'getSystemConfigStatus').mockResolvedValue({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeEnvironmentLabel: null,
      dataflowFailureNoticeWebhookStatus: 'not-configured',
    });
    context.request = { method: 'GET', body: undefined } as never;

    const response = await new SystemConfigController().handleRequest(context);

    expect(response.body).toEqual({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeEnvironmentLabel: null,
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    });
  });

  test('PUT with no body is a bad request, not a server error', async () => {
    context.request = { method: 'PUT', body: undefined } as never;

    await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  test('PUT rejects a non-boolean toggle value', async () => {
    const update = vi.spyOn(systemConfig, 'updateSystemConfig');
    context.request = {
      method: 'PUT',
      body: { dataflowFailureNoticeEnabled: 'false', dataflowFailureNoticeWebhookUrl: '' },
    } as never;

    await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(update).not.toHaveBeenCalled();
  });

  test('PUT rejects a webhook URL that is not a string', async () => {
    const update = vi.spyOn(systemConfig, 'updateSystemConfig');
    context.request = {
      method: 'PUT',
      body: { dataflowFailureNoticeEnabled: true, dataflowFailureNoticeWebhookUrl: 42 },
    } as never;

    await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(update).not.toHaveBeenCalled();
  });

  test.each(['Production', 'prod', 'local host', ' staging'])(
    'PUT rejects the environment label %j, which is not on the fixed list',
    async (label) => {
      const update = vi.spyOn(systemConfig, 'updateSystemConfig');
      context.request = {
        method: 'PUT',
        body: {
          dataflowFailureNoticeEnabled: false,
          dataflowFailureNoticeWebhookUrl: '',
          dataflowFailureNoticeEnvironmentLabel: label,
        },
      } as never;

      await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
        BadRequestError,
      );
      expect(update).not.toHaveBeenCalled();
    },
  );

  test.each([
    ['missing', undefined],
    ['empty', ''],
  ])('PUT saves a %s environment label as null', async (_case, label) => {
    const update = vi.spyOn(systemConfig, 'updateSystemConfig').mockResolvedValue({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeEnvironmentLabel: null,
      dataflowFailureNoticeWebhookStatus: 'not-configured',
    });
    context.request = {
      method: 'PUT',
      body: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookUrl: '',
        dataflowFailureNoticeEnvironmentLabel: label,
      },
    } as never;

    await new SystemConfigController().handleRequest(context);

    expect(update).toHaveBeenCalledWith(context, {
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeEnvironmentLabel: null,
    });
  });

  test('GET offers localhost as the unset label when the request is on localhost', async () => {
    const status = vi.spyOn(systemConfig, 'getSystemConfigStatus').mockResolvedValue({} as never);
    context.request = {
      method: 'GET',
      body: undefined,
      headers: { host: 'localhost:7071' },
    } as never;

    await new SystemConfigController().handleRequest(context);

    expect(status).toHaveBeenCalledWith(context, 'localhost');
  });

  test('GET offers no default label when the request is not on localhost', async () => {
    const status = vi.spyOn(systemConfig, 'getSystemConfigStatus').mockResolvedValue({} as never);
    context.request = {
      method: 'GET',
      body: undefined,
      headers: { host: 'func-ustp-cams-staging-dataflows.azurewebsites.net' },
    } as never;

    await new SystemConfigController().handleRequest(context);

    expect(status).toHaveBeenCalledWith(context, null);
  });

  test('PUT saves the whole configuration and returns the status', async () => {
    const webhookUrl = 'https://hooks.slack.com/services/T000/B000/controller-test'; // pragma: allowlist secret
    const update = vi.spyOn(systemConfig, 'updateSystemConfig').mockResolvedValue({
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: webhookUrl,
      dataflowFailureNoticeEnvironmentLabel: null,
      dataflowFailureNoticeWebhookStatus: 'configured',
    });
    context.request = {
      method: 'PUT',
      body: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: webhookUrl,
        dataflowFailureNoticeEnvironmentLabel: null,
      },
    } as never;

    const response = await new SystemConfigController().handleRequest(context);

    expect(update).toHaveBeenCalledWith(context, {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: webhookUrl,
      dataflowFailureNoticeEnvironmentLabel: null,
    });
    expect(response.body).toEqual({
      data: {
        dataflowFailureNoticeEnabled: true,
        dataflowFailureNoticeWebhookUrl: webhookUrl,
        dataflowFailureNoticeEnvironmentLabel: null,
        dataflowFailureNoticeWebhookStatus: 'configured',
      },
    });
  });
});
