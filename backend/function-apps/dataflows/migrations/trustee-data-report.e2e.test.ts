import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InvocationContext } from '@azure/functions';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import { buildQueueName } from '../dataflows-common';
import factory from '../../../lib/factory';
import { TrusteeDataReportRunState } from '../../../lib/use-cases/gateways.types';
import { TrusteeDataReportPageMessage } from '@common/cams/dataflow-events';
import TrusteeDataReportLock from '../../../lib/use-cases/trustee-data-report/trustee-data-report-lock';
import { MockMongoRepository } from '../../../lib/testing/mock-gateways/mock-mongo.repository';
import { handlePage, handleStart } from './trustee-data-report';
import { TrusteeDataReportController } from '../../../lib/controllers/admin/trustee-data-report.controller';
import { CamsRole } from '@common/cams/roles';

// With dbMock=true: the real handlers, use case, in-memory repositories and MockAtsGateway,
// chained the way the page queue chains them. The queued run and its lock are seeded rather than
// created by the start use case, and the queue transport is simulated; the integration harness
// covers the real start. Data: lib/testing/mock-gateways/mock-trustee-data-report.fixtures.ts.

const PAGE_QUEUE_NAME = buildQueueName('TRUSTEE-DATA-REPORT', 'page');

function pageOutput(
  invocationContext: InvocationContext,
): TrusteeDataReportPageMessage | undefined {
  const outputs = invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>;
  for (const [binding, value] of outputs) {
    if (binding.queueName === PAGE_QUEUE_NAME) return value as TrusteeDataReportPageMessage;
  }
  return undefined;
}

describe('trustee-data-report dataflow with dbMock', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(DataflowTelemetry, 'completeDataflowTrace').mockReturnValue(undefined);
    // createMockApplicationContext itself uses ApplicationContextCreator, so build one context
    // up front and give each invocation a copy that writes to its own outputs.
    const baseContext = await createMockApplicationContext();
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockImplementation(
      async ({ invocationContext }) => ({
        ...baseContext,
        extraOutputs: invocationContext.extraOutputs,
      }),
    );
  });

  test('should run a seeded queued run to completion and report every kind of difference', async () => {
    const context = await createMockApplicationContext();
    expect(context.config.get('dbMock')).toBe(true);
    const runId = `e2e-${Date.now()}`;
    const recordPage = vi.spyOn(MockMongoRepository.prototype, 'replacePageResults');
    // A CAMS user changed the phone that differs from TOD; nothing else has history.
    vi.spyOn(MockMongoRepository.prototype, 'listTrusteeHistoryForTrustees').mockResolvedValue([
      {
        id: 'e2e-phone-edit',
        documentType: 'AUDIT_PUBLIC_CONTACT',
        trusteeId: 'mock-tdr-changed-phone',
        before: {
          address: {
            address1: '1 Old St',
            city: 'Dayton',
            state: 'OH',
            zipCode: '45402',
            countryCode: 'US',
          },
          phone: { number: '555-010-0002' },
        },
        after: {
          address: {
            address1: '1 Old St',
            city: 'Dayton',
            state: 'OH',
            zipCode: '45402',
            countryCode: 'US',
          },
          phone: { number: '555-010-0199' },
        },
        updatedBy: { id: 'alex', name: 'Alex Admin' },
        updatedOn: '2026-06-01T10:00:00.000Z',
      },
    ]);

    // Seed what the start use case does: create the queued run and claim the lock.
    await factory.getTrusteeDataReportRepository(context).upsertRun({
      runId,
      status: 'queued',
      startedBy: { id: 'user-1', name: 'Test SuperUser' },
      queuedAt: new Date().toISOString(),
    });
    await factory.getRuntimeStateRepository<TrusteeDataReportRunState>(context).upsert({
      documentType: 'TRUSTEE_DATA_REPORT_RUN',
      runId,
      startedAt: new Date().toISOString(),
    });

    const invoke = () =>
      ({
        invocationId: 'e2e',
        extraOutputs: new Map(),
        log: vi.fn(),
      }) as unknown as InvocationContext;

    let invocation = invoke();
    await handleStart({ runId }, invocation);
    let next = pageOutput(invocation);
    let pages = 0;
    // Bounded, so a run that never finishes fails the page-count check instead of hanging.
    while (next && pages < 10) {
      invocation = invoke();
      await handlePage(next, invocation);
      next = pageOutput(invocation);
      pages++;
    }

    const run = await factory.getTrusteeDataReportRepository(context).readRun(runId);
    expect(pages).toBe(2); // One page of the 6 mock TOD trustees, then the empty page.
    expect(run).toEqual(
      expect.objectContaining({
        status: 'completed',
        summary: expect.objectContaining({
          trusteesCompared: 3,
          todOnly: 2,
          camsOnly: 2,
          fieldDifferences: 1,
          fieldDifferencesByField: expect.objectContaining({ phone: 1 }),
          appointmentsTodOnly: 1,
          appointmentsCamsOnly: 1,
          appointmentFieldDifferences: 1,
          appointmentFieldDifferencesByField: { status: 0, appointedDate: 1, effectiveDate: 0 },
          appointmentsDivisionsNarrowed: 1,
          // The other mock rows of the 3 compared trustees have no serving state.
          todAppointmentsNotTranslated: 8,
          changedOrCreatedInCams: 1,
          // The two CAMS-only trustees on the finalize page and three appointment rows on the page.
          differedSinceLoad: 5,
        }),
      }),
    );
    expect(await TrusteeDataReportLock.activeRunId(context)).toBeNull();

    const notTranslated = recordPage.mock.calls
      .flatMap(([, , differences]) => differences)
      .filter((row) => row.kind === 'tod-appointment-not-translated');
    expect(notTranslated).toHaveLength(8);
    // One row the mock override file skips; the rest the cleanser rejects.
    expect(notTranslated).toContainEqual(
      expect.objectContaining({
        camsTrusteeId: 'mock-tdr-unchanged',
        todIds: ['1'],
        todAppointment: { district: '02', state: undefined, chapter: '12CBC', status: '1' },
        reason: 'Skipped by the override file',
      }),
    );
    expect(
      notTranslated.filter((row) => row.reason !== 'Skipped by the override file'),
    ).toHaveLength(7);

    // The drill-in read: the field differences for phone are the seeded phone difference.
    context.session.user.roles = [CamsRole.SuperUser];
    context.request.method = 'GET';
    context.request.params = { resource: 'differences' };
    context.request.query = { kind: 'field', field: 'phone' };
    const response = await new TrusteeDataReportController().handleRequest(context);
    expect(response.body).toEqual(
      expect.objectContaining({
        pagination: expect.objectContaining({ count: 1, totalCount: 1, limit: 25 }),
        data: {
          runId,
          finishedAt: run?.finishedAt,
          comparesFax: true,
          rows: [
            expect.objectContaining({
              kind: 'field',
              field: 'phone',
              camsTrusteeId: 'mock-tdr-changed-phone',
              todIds: ['2'],
              camsValue: '555-010-0199',
              cause: {
                type: 'changed-in-cams',
                updatedBy: 'Alex Admin',
                updatedOn: '2026-06-01T10:00:00.000Z',
              },
            }),
          ],
        },
      }),
    );

    // Paging by trustee name: the 2 CAMS-only trustees, one per page.
    const names: string[] = [];
    for (const offset of ['0', '1']) {
      context.request.query = { kind: 'cams-only', offset, limit: '1' };
      const page = await new TrusteeDataReportController().handleRequest(context);
      const body = page.body as {
        pagination: { count: number; totalCount: number };
        data: { rows: { trusteeName: string }[] };
      };
      expect(body.pagination).toEqual(expect.objectContaining({ count: 1, totalCount: 2 }));
      names.push(...body.data.rows.map((row) => row.trusteeName));
    }
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(new Set(names).size).toBe(2);
  });
});
