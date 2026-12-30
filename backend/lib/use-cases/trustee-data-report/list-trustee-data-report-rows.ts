import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { BadRequestError } from '../../common-errors/bad-request';
import {
  TRUSTEE_APPOINTMENT_FIELDS,
  TRUSTEE_DATA_DIFFERENCE_KINDS,
  TRUSTEE_PROFILE_FIELDS,
  TrusteeDataDifferenceCategory,
  TrusteeDataDifferenceKind,
  TrusteeDataReportRows,
} from '@common/cams/trustee-data-report';

const MODULE_NAME = 'LIST-TRUSTEE-DATA-REPORT-ROWS';

/** The category as requested, before it is checked. */
type RowsQuery = { kind?: string; field?: string; statusMissing?: string };

const FIELDS_BY_KIND: Partial<Record<TrusteeDataDifferenceKind, readonly string[]>> = {
  field: TRUSTEE_PROFILE_FIELDS,
  'appointment-field': TRUSTEE_APPOINTMENT_FIELDS,
};

function badRequest(message: string): BadRequestError {
  return new BadRequestError(MODULE_NAME, { message });
}

function toCategory({ kind, field, statusMissing }: RowsQuery): TrusteeDataDifferenceCategory {
  if (!TRUSTEE_DATA_DIFFERENCE_KINDS.includes(kind as TrusteeDataDifferenceKind)) {
    throw badRequest(`Unknown kind: ${kind ?? '(none)'}.`);
  }
  const category: TrusteeDataDifferenceCategory = { kind: kind as TrusteeDataDifferenceKind };
  if (field !== undefined) {
    if (!FIELDS_BY_KIND[category.kind]?.includes(field)) {
      throw badRequest(`Rows of kind ${kind} have no field ${field}.`);
    }
    category.field = field as TrusteeDataDifferenceCategory['field'];
  }
  if (statusMissing !== undefined) {
    if (category.kind !== 'tod-only' || statusMissing !== 'true') {
      throw badRequest('statusMissing=true applies only to tod-only rows.');
    }
    category.statusMissing = true;
  }
  return category;
}

/**
 * One page of the latest completed run's rows in a category, sorted by trustee name. A drill-in
 * always shows the latest completed run, because older runs are removed when a new one completes.
 */
export async function listTrusteeDataReportRows(
  context: ApplicationContext,
  query: RowsQuery,
  page: { offset: number; limit: number },
): Promise<{ report: TrusteeDataReportRows; totalCount: number }> {
  const category = toCategory(query);
  const reportRepo = factory.getTrusteeDataReportRepository(context);
  const run = await reportRepo.readLatestCompletedRun();
  if (!run) return { report: { rows: [] }, totalCount: 0 };

  const { rows, totalCount } = await reportRepo.readDifferences(run.runId, category, page);
  const { runId, finishedAt, comparesFax } = run;
  return { report: { runId, finishedAt, comparesFax, rows }, totalCount };
}
