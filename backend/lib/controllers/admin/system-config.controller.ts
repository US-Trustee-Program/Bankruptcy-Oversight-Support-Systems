import { ApplicationContext } from '../../adapters/types/basic';
import { CamsController } from '../controller';
import { CamsHttpResponseInit, httpSuccess } from '../../adapters/utils/http-response';
import { CamsRole } from '@common/cams/roles';
import { ForbiddenError } from '../../common-errors/forbidden-error';
import { BadRequestError } from '../../common-errors/bad-request';
import { getCamsError } from '../../common-errors/error-utilities';
import HttpStatusCodes from '@common/api/http-status-codes';
import {
  DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS,
  DataflowFailureNoticeEnvironmentLabel,
  isDataflowFailureNoticeEnvironmentLabel,
  SystemConfig,
  SystemConfigStatus,
} from '@common/cams/system-config';
import { getSystemConfigStatus, updateSystemConfig } from '../../use-cases/admin/system-config';

const MODULE_NAME = 'SYSTEM-CONFIG-CONTROLLER';
const INVALID_ENABLED = 'dataflowFailureNoticeEnabled must be a boolean';
const INVALID_WEBHOOK_URL = 'dataflowFailureNoticeWebhookUrl must be a string';
const INVALID_ENVIRONMENT_LABEL = `dataflowFailureNoticeEnvironmentLabel must be null or one of ${DATAFLOW_FAILURE_NOTICE_ENVIRONMENT_LABELS.join(', ')}`;
const LOCALHOST_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export class SystemConfigController implements CamsController {
  public async handleRequest(
    context: ApplicationContext,
  ): Promise<CamsHttpResponseInit<SystemConfigStatus | undefined>> {
    try {
      if (!context.session.user.roles.includes(CamsRole.SuperUser)) {
        throw new ForbiddenError(MODULE_NAME);
      }

      if (context.request.method === 'GET') {
        const config = await getSystemConfigStatus(
          context,
          isLocalhostRequest(context.request.headers?.host) ? 'localhost' : null,
        );
        return httpSuccess({ statusCode: HttpStatusCodes.OK, body: { data: config } });
      }

      if (context.request.method === 'PUT') {
        const update = parseUpdate(context.request.body);
        const config = await updateSystemConfig(context, update);
        return httpSuccess({ statusCode: HttpStatusCodes.OK, body: { data: config } });
      }

      return httpSuccess({
        statusCode: HttpStatusCodes.METHOD_NOT_ALLOWED,
      }) as CamsHttpResponseInit;
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }
}

function parseUpdate(body: unknown): SystemConfig {
  const input = (body ?? {}) as Partial<Record<keyof SystemConfig, unknown>>;
  if (typeof input.dataflowFailureNoticeEnabled !== 'boolean') {
    throw new BadRequestError(MODULE_NAME, { message: INVALID_ENABLED });
  }
  if (typeof input.dataflowFailureNoticeWebhookUrl !== 'string') {
    throw new BadRequestError(MODULE_NAME, { message: INVALID_WEBHOOK_URL });
  }
  return {
    dataflowFailureNoticeEnabled: input.dataflowFailureNoticeEnabled,
    dataflowFailureNoticeWebhookUrl: input.dataflowFailureNoticeWebhookUrl,
    dataflowFailureNoticeEnvironmentLabel: parseEnvironmentLabel(
      input.dataflowFailureNoticeEnvironmentLabel,
    ),
  };
}

function parseEnvironmentLabel(value: unknown): DataflowFailureNoticeEnvironmentLabel | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (!isDataflowFailureNoticeEnvironmentLabel(value)) {
    throw new BadRequestError(MODULE_NAME, { message: INVALID_ENVIRONMENT_LABEL });
  }
  return value;
}

function isLocalhostRequest(host: string | undefined): boolean {
  return LOCALHOST_HOST.test(host ?? '');
}
