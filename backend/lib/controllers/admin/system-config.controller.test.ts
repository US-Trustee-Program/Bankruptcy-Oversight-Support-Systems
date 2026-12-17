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

  test('GET returns the stored system configuration', async () => {
    vi.spyOn(systemConfig, 'getSystemConfigStatus').mockResolvedValue({
      dataflowFailureNoticeEnabled: false,
      dataflowFailureNoticeWebhookStatus: 'not-configured',
    });
    context.request = { method: 'GET', body: undefined } as never;

    const response = await new SystemConfigController().handleRequest(context);

    expect(response.body).toEqual({
      data: {
        dataflowFailureNoticeEnabled: false,
        dataflowFailureNoticeWebhookStatus: 'not-configured',
      },
    });
  });

  test('PUT rejects a non-boolean toggle value', async () => {
    const set = vi.spyOn(systemConfig, 'setDataflowFailureNoticeEnabled');
    context.request = {
      method: 'PUT',
      body: { dataflowFailureNoticeEnabled: 'false' },
    } as never;

    await expect(new SystemConfigController().handleRequest(context)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(set).not.toHaveBeenCalled();
  });

  test('PUT stores a boolean toggle value', async () => {
    const set = vi
      .spyOn(systemConfig, 'setDataflowFailureNoticeEnabled')
      .mockResolvedValue({ dataflowFailureNoticeEnabled: true });
    context.request = {
      method: 'PUT',
      body: { dataflowFailureNoticeEnabled: true },
    } as never;

    const response = await new SystemConfigController().handleRequest(context);

    expect(set).toHaveBeenCalledWith(context, true);
    expect(response.body).toEqual({ data: { dataflowFailureNoticeEnabled: true } });
  });
});
