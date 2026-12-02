import { ApplicationContext } from '../../adapters/types/basic';
import { CamsController } from '../controller';
import { CamsHttpResponseInit, httpSuccess } from '../../adapters/utils/http-response';
import { CamsRole } from '@common/cams/roles';
import HttpStatusCodes from '@common/api/http-status-codes';
import { DEFAULT_SEARCH_LIMIT, DEFAULT_SEARCH_OFFSET } from '@common/api/search';
import { ForbiddenError } from '../../common-errors/forbidden-error';
import { BadRequestError } from '../../common-errors/bad-request';
import { NotFoundError } from '../../common-errors/not-found-error';
import { getCamsError } from '../../common-errors/error-utilities';
import { calculatePagination } from '../pagination';
import { startTrusteeDataReport } from '../../use-cases/trustee-data-report/start-trustee-data-report';
import { getLatestTrusteeDataReport } from '../../use-cases/trustee-data-report/get-latest-trustee-data-report';
import { listTrusteeDataReportRows } from '../../use-cases/trustee-data-report/list-trustee-data-report-rows';

const MODULE_NAME = 'TRUSTEE-DATA-REPORT-CONTROLLER';
const UNSUPPORTED_HTTP_METHOD = 'Unsupported HTTP Method';
const DIFFERENCES_RESOURCE = 'differences';

function parseOrDefault(
  value: string | undefined,
  isValid: (n: number) => boolean,
  fallback: number,
) {
  const parsed = parseInt(value ?? '');
  return Number.isFinite(parsed) && isValid(parsed) ? parsed : fallback;
}

export class TrusteeDataReportController implements CamsController {
  public async handleRequest(
    context: ApplicationContext,
  ): Promise<CamsHttpResponseInit<object | undefined>> {
    try {
      if (!context.session.user.roles.includes(CamsRole.SuperUser)) {
        throw new ForbiddenError(MODULE_NAME);
      }

      const resource = context.request.params?.resource;
      if (resource === DIFFERENCES_RESOURCE) return await this.handleDifferences(context);
      if (resource) throw new NotFoundError(MODULE_NAME);

      switch (context.request.method) {
        case 'POST': {
          const data = await startTrusteeDataReport(context);
          return httpSuccess({ statusCode: HttpStatusCodes.CREATED, body: { data } });
        }
        case 'GET': {
          const data = await getLatestTrusteeDataReport(context);
          return httpSuccess({ statusCode: HttpStatusCodes.OK, body: { data } });
        }
        default:
          throw new BadRequestError(MODULE_NAME, { message: UNSUPPORTED_HTTP_METHOD });
      }
    } catch (originalError) {
      throw getCamsError(originalError, MODULE_NAME);
    }
  }

  /** GET dev-tools/trustee-data-report/differences?kind=&field=&statusMissing=&offset=&limit= */
  private async handleDifferences(
    context: ApplicationContext,
  ): Promise<CamsHttpResponseInit<object>> {
    if (context.request.method !== 'GET') {
      throw new BadRequestError(MODULE_NAME, { message: UNSUPPORTED_HTTP_METHOD });
    }
    const { kind, field, statusMissing, offset, limit } = context.request.query as Record<
      string,
      string | undefined
    >;
    const page = {
      offset: parseOrDefault(offset, (n) => n >= 0, DEFAULT_SEARCH_OFFSET),
      limit: parseOrDefault(limit, (n) => n > 0, DEFAULT_SEARCH_LIMIT),
    };
    const { report, totalCount } = await listTrusteeDataReportRows(
      context,
      { kind, field, statusMissing },
      page,
    );
    return httpSuccess({
      statusCode: HttpStatusCodes.OK,
      body: {
        meta: { self: context.request.url },
        pagination: calculatePagination(report.rows.length, totalCount, page.limit, page.offset),
        data: report,
      },
    });
  }
}
