import { ApplicationContext } from '../../adapters/types/basic';
import { CamsController } from '../controller';
import { CamsHttpResponseInit, httpSuccess } from '../../adapters/utils/http-response';
import { CamsRole } from '@common/cams/roles';
import { ForbiddenError } from '../../common-errors/forbidden-error';
import { BadRequestError } from '../../common-errors/bad-request';
import { getCamsError } from '../../common-errors/error-utilities';
import HttpStatusCodes from '@common/api/http-status-codes';
import { SystemConfig, SystemConfigStatus } from '@common/cams/system-config';
import {
  getSystemConfigStatus,
  setDataflowFailureNoticeEnabled,
} from '../../use-cases/admin/system-config';

const MODULE_NAME = 'SYSTEM-CONFIG-CONTROLLER';
const INVALID_REQUEST = 'dataflowFailureNoticeEnabled must be a boolean';

export class SystemConfigController implements CamsController {
  public async handleRequest(
    context: ApplicationContext,
  ): Promise<CamsHttpResponseInit<SystemConfig | SystemConfigStatus | undefined>> {
    try {
      if (!context.session.user.roles.includes(CamsRole.SuperUser)) {
        throw new ForbiddenError(MODULE_NAME);
      }

      if (context.request.method === 'GET') {
        const config = await getSystemConfigStatus(context);
        return httpSuccess({ statusCode: HttpStatusCodes.OK, body: { data: config } });
      }

      if (context.request.method === 'PUT') {
        const body = (context.request.body ?? {}) as { dataflowFailureNoticeEnabled?: unknown };
        if (typeof body.dataflowFailureNoticeEnabled !== 'boolean') {
          throw new BadRequestError(MODULE_NAME, { message: INVALID_REQUEST });
        }
        const config = await setDataflowFailureNoticeEnabled(
          context,
          body.dataflowFailureNoticeEnabled,
        );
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
