import { vi } from 'vitest';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { TrusteeDataReportController } from './trustee-data-report.controller';
import * as StartUseCase from '../../use-cases/trustee-data-report/start-trustee-data-report';
import * as GetLatestUseCase from '../../use-cases/trustee-data-report/get-latest-trustee-data-report';
import * as ListRowsUseCase from '../../use-cases/trustee-data-report/list-trustee-data-report-rows';
import { BadRequestError } from '../../common-errors/bad-request';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { CamsHttpMethod } from '../../adapters/types/http';
import { ForbiddenError } from '../../common-errors/forbidden-error';
import { ConflictError } from '../../common-errors/conflict-error';
import HttpStatusCodes from '@common/api/http-status-codes';
import { TrusteeDataDifference, TrusteeDataReportRun } from '@common/cams/trustee-data-report';
import { ApplicationContext } from '../../adapters/types/basic';

const QUEUED_RUN: TrusteeDataReportRun = {
  runId: 'run-1',
  status: 'queued',
  startedBy: { id: 'user-1', name: 'Test SuperUser' },
  queuedAt: '2026-11-17T10:00:00.000Z',
};

describe('Trustee Data Report Controller tests', () => {
  let controller: TrusteeDataReportController;

  async function contextFor(
    method: CamsHttpMethod,
    roles: CamsRoleType[],
  ): Promise<ApplicationContext> {
    const context = await createMockApplicationContext();
    context.session.user.roles = roles;
    context.request.method = method;
    return context;
  }

  beforeEach(() => {
    controller = new TrusteeDataReportController();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each<CamsHttpMethod>(['GET', 'POST'])(
    'should reject %s when the user is not a SuperUser',
    async (method) => {
      const start = vi.spyOn(StartUseCase, 'startTrusteeDataReport');
      const getLatest = vi.spyOn(GetLatestUseCase, 'getLatestTrusteeDataReport');
      const context = await contextFor(method, [CamsRole.TrialAttorney]);

      await expect(controller.handleRequest(context)).rejects.toThrow(
        new ForbiddenError(expect.anything()),
      );
      expect(start).not.toHaveBeenCalled();
      expect(getLatest).not.toHaveBeenCalled();
    },
  );

  test('should start a run on POST and return it with 201', async () => {
    const start = vi.spyOn(StartUseCase, 'startTrusteeDataReport').mockResolvedValue(QUEUED_RUN);
    const context = await contextFor('POST', [CamsRole.SuperUser]);

    const response = await controller.handleRequest(context);

    expect(start).toHaveBeenCalledWith(context);
    expect(response.statusCode).toBe(HttpStatusCodes.CREATED);
    expect(response.body).toEqual({ data: QUEUED_RUN });
  });

  test('should return 409 on POST while another run is active', async () => {
    vi.spyOn(StartUseCase, 'startTrusteeDataReport').mockRejectedValue(
      new ConflictError('TEST', { message: 'A trustee data report is already running.' }),
    );
    const context = await contextFor('POST', [CamsRole.SuperUser]);

    await expect(controller.handleRequest(context)).rejects.toThrow(
      expect.objectContaining({ status: HttpStatusCodes.CONFLICT }),
    );
  });

  test('should return the active and latest completed runs on GET', async () => {
    const latest = { latestCompletedRun: { ...QUEUED_RUN, status: 'completed' as const } };
    const getLatest = vi
      .spyOn(GetLatestUseCase, 'getLatestTrusteeDataReport')
      .mockResolvedValue(latest);
    const context = await contextFor('GET', [CamsRole.SuperUser]);

    const response = await controller.handleRequest(context);

    expect(getLatest).toHaveBeenCalledWith(context);
    expect(response.statusCode).toBe(HttpStatusCodes.OK);
    expect(response.body).toEqual({ data: latest });
  });

  test('should reject unsupported methods', async () => {
    const context = await contextFor('PUT', [CamsRole.SuperUser]);

    await expect(controller.handleRequest(context)).rejects.toThrow(
      expect.objectContaining({
        status: HttpStatusCodes.BAD_REQUEST,
        message: 'Unsupported HTTP Method',
      }),
    );
  });

  describe('differences', () => {
    const PHONE_ROW: TrusteeDataDifference = {
      kind: 'field',
      camsTrusteeId: 'trustee-1',
      todIds: ['1'],
      trusteeName: 'Ann Able',
      field: 'phone',
      camsValue: '555-010-0101',
      todValue: '555-010-0199',
    };

    async function differencesContext(
      query: Record<string, string>,
      roles: CamsRoleType[] = [CamsRole.SuperUser],
      method: CamsHttpMethod = 'GET',
    ) {
      const context = await contextFor(method, roles);
      context.request.params = { resource: 'differences' };
      context.request.query = query;
      return context;
    }

    test('should return a page of rows with pagination on GET', async () => {
      const report = { runId: 'run-1', finishedAt: '2026-11-30T10:05:00.000Z', rows: [PHONE_ROW] };
      const list = vi
        .spyOn(ListRowsUseCase, 'listTrusteeDataReportRows')
        .mockResolvedValue({ report, totalCount: 30 });
      const context = await differencesContext({
        kind: 'field',
        field: 'phone',
        offset: '25',
        limit: '25',
      });

      const response = await controller.handleRequest(context);

      expect(list).toHaveBeenCalledWith(
        context,
        { kind: 'field', field: 'phone', statusMissing: undefined },
        { offset: 25, limit: 25 },
      );
      expect(response.statusCode).toBe(HttpStatusCodes.OK);
      expect(response.body).toEqual({
        meta: { self: context.request.url },
        pagination: { count: 1, totalCount: 30, currentPage: 2, totalPages: 2, limit: 25 },
        data: report,
      });
    });

    test('should read the first 25 rows when no page is given', async () => {
      const list = vi
        .spyOn(ListRowsUseCase, 'listTrusteeDataReportRows')
        .mockResolvedValue({ report: { rows: [] }, totalCount: 0 });

      await controller.handleRequest(
        await differencesContext({ kind: 'tod-only', statusMissing: 'true' }),
      );

      expect(list).toHaveBeenCalledWith(
        expect.anything(),
        { kind: 'tod-only', field: undefined, statusMissing: 'true' },
        { offset: 0, limit: 25 },
      );
    });

    test.each([
      ['a negative offset', { offset: '-5', limit: '10' }, { offset: 0, limit: 10 }],
      ['a zero limit', { offset: '5', limit: '0' }, { offset: 5, limit: 25 }],
      ['values that are not numbers', { offset: 'x', limit: 'y' }, { offset: 0, limit: 25 }],
    ])('should use the default page for %s', async (_, page, expected) => {
      const list = vi
        .spyOn(ListRowsUseCase, 'listTrusteeDataReportRows')
        .mockResolvedValue({ report: { rows: [] }, totalCount: 0 });

      await controller.handleRequest(await differencesContext({ kind: 'cams-only', ...page }));

      expect(list).toHaveBeenCalledWith(expect.anything(), expect.anything(), expected);
    });

    test('should return 400 for a category the use case rejects', async () => {
      vi.spyOn(ListRowsUseCase, 'listTrusteeDataReportRows').mockRejectedValue(
        new BadRequestError('TEST', { message: 'Unknown kind: everything.' }),
      );

      await expect(
        controller.handleRequest(await differencesContext({ kind: 'everything' })),
      ).rejects.toThrow(expect.objectContaining({ status: HttpStatusCodes.BAD_REQUEST }));
    });

    test('should reject a user who is not a SuperUser', async () => {
      const list = vi.spyOn(ListRowsUseCase, 'listTrusteeDataReportRows');

      await expect(
        controller.handleRequest(
          await differencesContext({ kind: 'field' }, [CamsRole.TrialAttorney]),
        ),
      ).rejects.toThrow(new ForbiddenError(expect.anything()));
      expect(list).not.toHaveBeenCalled();
    });

    test('should reject POST to the differences', async () => {
      const start = vi.spyOn(StartUseCase, 'startTrusteeDataReport');

      await expect(
        controller.handleRequest(await differencesContext({}, [CamsRole.SuperUser], 'POST')),
      ).rejects.toThrow(expect.objectContaining({ status: HttpStatusCodes.BAD_REQUEST }));
      expect(start).not.toHaveBeenCalled();
    });

    test('should return 404 for an unknown resource', async () => {
      const context = await contextFor('GET', [CamsRole.SuperUser]);
      context.request.params = { resource: 'everything' };

      await expect(controller.handleRequest(context)).rejects.toThrow(
        expect.objectContaining({ status: HttpStatusCodes.NOT_FOUND }),
      );
    });
  });
});
