import './TrusteeDataReportDifferences.scss';
import { ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Api2 from '@/lib/models/api2';
import Alert, { UswdsAlertStyle } from '@/lib/components/uswds/Alert';
import { LoadingSpinner } from '@/lib/components/LoadingSpinner';
import { Pagination } from '@/lib/components/uswds/Pagination';
import Select from '@/lib/components/uswds/Select';
import { BackLink } from '@/lib/components/cams/BackLink/BackLink';
import { NewTabLink } from '@/lib/components/cams/NewTabLink/NewTabLink';
import {
  CamsTable,
  CamsTableBody,
  CamsTableCell,
  CamsTableHeader,
  CamsTableHeaderCell,
  CamsTableRow,
} from '@/lib/components/cams/CamsTable';
import { formatDate, formatDateTime } from '@/lib/utils/datetime';
import { Pagination as PaginationModel } from '@common/api/pagination';
import { DEFAULT_SEARCH_LIMIT, SearchPredicate } from '@common/api/search';
import { formatAppointmentType } from '@common/cams/trustees';
import {
  TrusteeAppointmentField,
  TrusteeDataDifference,
  TrusteeDataDifferenceKind,
  TrusteeDataReportRows,
  TrusteeDataReportRun,
  TrusteeProfileField,
} from '@common/cams/trustee-data-report';
import {
  APPOINTMENT_FIELD_LABELS,
  EMAIL_OUTCOME_LABELS,
  EMAIL_OUTCOME_NOT_AVAILABLE,
  FIELD_LABELS,
  describeCount,
  fieldFilterOptions,
  findCount,
} from './trustee-data-report-categories';

type Column = {
  header: string;
  value: (row: TrusteeDataDifference) => ReactNode;
  /** Gets twice the room of the other columns. */
  wide?: boolean;
};
const WIDE = 'trustee-data-report-differences__wide';

const trustee: Column = {
  header: 'Trustee',
  value: ({ camsTrusteeId, trusteeName }) =>
    camsTrusteeId ? (
      <NewTabLink to={`/trustees/${camsTrusteeId}`} label={trusteeName} />
    ) : (
      trusteeName
    ),
};
const todIds: Column = { header: 'TOD ID', value: (row) => row.todIds.join(', ') };
/** A merged trustee's field rows also name the linked record CAMS was compared with. */
const comparedTodIds: Column = {
  header: todIds.header,
  value: ({ todIds, comparedTodId }) =>
    todIds.length > 1 && comparedTodId
      ? `${todIds.join(', ')} (compared with ${comparedTodId})`
      : todIds.join(', '),
};
/** Shows each line of a value (an address's lines) on its own line. */
const lines = (value: string | undefined) =>
  value?.split('\n').map((line) => <div key={line}>{line}</div>);
const camsValue: Column = { header: 'CAMS value', value: (row) => lines(row.camsValue) };
const todValue: Column = { header: 'TOD value', value: (row) => lines(row.todValue) };
const profileField: Column = {
  header: 'Field',
  value: (row) => FIELD_LABELS[row.field as TrusteeProfileField],
};
const appointmentField: Column = {
  header: 'Field',
  value: (row) => APPOINTMENT_FIELD_LABELS[row.field as TrusteeAppointmentField],
};
const disagreeingFields: Column = {
  header: 'Fields',
  value: (row) => row.disagreeingFields?.map((field) => FIELD_LABELS[field]).join(', '),
};
const valuesByTodRecord: Column = {
  header: 'Values by TOD record',
  wide: true,
  value: ({ disagreeingFields, todRecords }) =>
    todRecords?.map(({ todId, values }) => (
      <div key={todId} className="trustee-data-report-differences__tod-record">
        <strong>TOD {todId}</strong>
        <dl>
          {disagreeingFields?.map((field) => (
            <div key={field}>
              <dt>{FIELD_LABELS[field]}:</dt>
              <dd>{lines(values[field]) ?? '(none)'}</dd>
            </div>
          ))}
        </dl>
      </div>
    )),
};
const NOT_RECORDED = 'Not recorded';
const cause: Column = {
  header: 'Cause',
  value: ({ cause }) => {
    switch (cause?.type) {
      case 'changed-in-cams':
        return `Changed in CAMS by ${cause.updatedBy} on ${formatDate(cause.updatedOn)}`;
      case 'created-in-cams':
        return `Created in CAMS by ${cause.updatedBy} on ${formatDate(cause.updatedOn)}`;
      case 'since-load':
        return 'Differed since load';
      default:
        // A run saved before causes were recorded.
        return NOT_RECORDED;
    }
  },
};
const emailOutcome: Column = {
  header: 'Email to Office of Oversight',
  value: ({ cause, emailOutcome }) => {
    if (emailOutcome) return EMAIL_OUTCOME_LABELS[emailOutcome];
    if (cause?.type === 'changed-in-cams' || cause?.type === 'created-in-cams') {
      return EMAIL_OUTCOME_NOT_AVAILABLE;
    }
    return '';
  },
};
const appointment: Column[] = [
  {
    header: 'District',
    value: ({ appointment }) => appointment?.courtName ?? appointment?.courtId,
  },
  { header: 'Chapter', value: ({ appointment }) => appointment?.chapter },
  {
    header: 'Appointment type',
    value: ({ appointment }) => appointment && formatAppointmentType(appointment.appointmentType),
  },
];

/** The columns that carry something for each kind of row. */
const COLUMNS: Record<TrusteeDataDifferenceKind, Column[]> = {
  'tod-only': [trustee, todIds],
  'cams-only': [trustee, todIds, cause, emailOutcome],
  // Profile values include addresses, whose lines need the room to wrap less.
  field: [
    trustee,
    comparedTodIds,
    profileField,
    { ...camsValue, wide: true },
    { ...todValue, wide: true },
    cause,
    emailOutcome,
  ],
  'appointment-tod-only': [trustee, todIds, ...appointment],
  'appointment-cams-only': [trustee, todIds, ...appointment, cause, emailOutcome],
  'appointment-field': [
    trustee,
    todIds,
    ...appointment,
    appointmentField,
    camsValue,
    todValue,
    cause,
    emailOutcome,
  ],
  'appointment-divisions-narrowed': [
    trustee,
    todIds,
    ...appointment,
    { header: 'Divisions in CAMS', value: (row) => row.camsValue },
    { header: 'Divisions in TOD', value: (row) => row.todValue },
    cause,
    emailOutcome,
  ],
  'tod-appointment-not-translated': [
    trustee,
    todIds,
    { header: 'District', value: (row) => row.todAppointment?.district },
    { header: 'State', value: (row) => row.todAppointment?.state },
    { header: 'Chapter', value: (row) => row.todAppointment?.chapter },
    { header: 'Status', value: (row) => row.todAppointment?.status },
    { header: 'Reason', value: (row) => row.reason },
  ],
  'tod-records-disagree': [trustee, todIds, disagreeingFields, valuesByTodRecord],
};

const BACK = (
  <BackLink
    to="/admin/trustee-data-report"
    label="Back to Trustee Data Report"
    testId="trustee-data-report-differences-back"
  />
);

/**
 * The rows behind one count on the Trustee Data Report tab, from the latest completed run. The
 * URL holds the category and page, so it can be shared and reloaded.
 */
export function TrusteeDataReportDifferences() {
  const [searchParams, setSearchParams] = useSearchParams();
  const reportCount = findCount(searchParams);
  // An entry of the constant REPORT_COUNTS, so the same object from render to render.
  const category = reportCount?.category;
  const offset = Math.max(0, parseInt(searchParams.get('offset') ?? '0') || 0);

  const [report, setReport] = useState<TrusteeDataReportRows | null>(null);
  const [pagination, setPagination] = useState<PaginationModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(!!category);
  // Only for the Field filter's counts; the list works without it.
  const [latestRun, setLatestRun] = useState<TrusteeDataReportRun | undefined>();

  const hasFieldFilter = !!category && fieldFilterOptions(category.kind).length > 0;
  useEffect(() => {
    if (!hasFieldFilter) return;
    // A late answer is harmless: counts show only when the run matches the rows' run.
    Api2.getTrusteeDataReport()
      .then((response) => setLatestRun(response.data.latestCompletedRun))
      .catch(() => {
        // The filter lists fields without counts.
      });
  }, [hasFieldFilter]);

  useEffect(() => {
    if (!category) return;
    let isCancelled = false;
    setIsLoading(true);
    setError(null);
    Api2.getTrusteeDataReportDifferences(category, { offset, limit: DEFAULT_SEARCH_LIMIT })
      .then((response) => {
        if (isCancelled) return;
        setReport(response.data);
        setPagination(response.pagination ?? null);
      })
      .catch((err: Error) => {
        if (!isCancelled) setError(err.message);
      })
      .finally(() => {
        if (!isCancelled) setIsLoading(false);
      });
    return () => {
      isCancelled = true;
    };
  }, [category, offset]);

  if (!reportCount) {
    return (
      <div data-testid="trustee-data-report-differences">
        {BACK}
        <h1>Trustee Data Report</h1>
        <p data-testid="trustee-data-report-differences-unknown">
          The report has no list for this link. Go back to the Trustee Data Report and open a count.
        </p>
      </div>
    );
  }

  function retrievePage(predicate: SearchPredicate) {
    const next = new URLSearchParams(searchParams);
    next.set('offset', String(predicate.offset ?? 0));
    setSearchParams(next);
  }

  function filterByField(field: string) {
    const next = new URLSearchParams(searchParams);
    if (field) next.set('field', field);
    else next.delete('field');
    next.delete('offset');
    setSearchParams(next);
  }

  // Counts only from the run the rows came from, so a run finishing mid-visit can't mismatch.
  const filterOptions = fieldFilterOptions(
    reportCount.category.kind,
    latestRun?.summary && latestRun.runId === report?.runId ? latestRun.summary : undefined,
    report?.comparesFax,
  );

  const totalCount = pagination?.totalCount ?? 0;
  const { kind } = reportCount.category;
  const columns = COLUMNS[kind];
  const isNotTranslated = kind === 'tod-appointment-not-translated';

  function body() {
    if (isLoading) {
      return <LoadingSpinner id="trustee-data-report-differences-loading" caption="Loading..." />;
    }
    if (error) {
      return (
        <Alert
          id="trustee-data-report-differences-error"
          type={UswdsAlertStyle.Error}
          title="The list could not be loaded"
          message={error}
          show={true}
          inline={true}
        />
      );
    }
    if (!report?.runId) {
      return (
        <p data-testid="trustee-data-report-differences-no-report">
          No report has completed yet. Start a report from the Trustee Data Report.
        </p>
      );
    }
    return (
      <>
        <p>
          From the report completed{' '}
          <span data-testid="trustee-data-report-differences-finished-at">
            {formatDateTime(report.finishedAt)}
          </span>
        </p>
        {report.rows.length === 0 && isNotTranslated && (
          <p data-testid="trustee-data-report-differences-not-saved">
            This report did not save which TOD appointments it could not translate. Reports run
            before that was added only counted them. Run the report again to see them listed.
          </p>
        )}
        {report.rows.length === 0 && !isNotTranslated && (
          <p data-testid="trustee-data-report-differences-none">This report found none.</p>
        )}
        {report.rows.length > 0 && (
          <CamsTable id="trustee-data-report-differences-table" aria-label={heading}>
            <CamsTableHeader>
              {columns.map((column) => (
                <CamsTableHeaderCell key={column.header} className={column.wide ? WIDE : undefined}>
                  {column.header}
                </CamsTableHeaderCell>
              ))}
            </CamsTableHeader>
            <CamsTableBody>
              {report.rows.map((row, index) => (
                <CamsTableRow key={`${offset + index}`}>
                  {columns.map((column) => (
                    <CamsTableCell key={column.header} className={column.wide ? WIDE : undefined}>
                      {column.value(row)}
                    </CamsTableCell>
                  ))}
                </CamsTableRow>
              ))}
            </CamsTableBody>
          </CamsTable>
        )}
        {pagination && (pagination.totalPages ?? 1) > 1 && (
          <Pagination<SearchPredicate>
            paginationValues={pagination}
            searchPredicate={{ offset, limit: DEFAULT_SEARCH_LIMIT }}
            retrievePage={retrievePage}
          />
        )}
      </>
    );
  }

  const heading = isLoading
    ? reportCount.label
    : describeCount(reportCount, report?.runId ? totalCount : 0);

  return (
    <div data-testid="trustee-data-report-differences">
      {BACK}
      <h1>{heading}</h1>
      {/* Kept mounted so a screen reader announces the new count once the list reloads. */}
      <div role="status" aria-atomic="true" className="usa-sr-only">
        {isLoading ? '' : heading}
      </div>
      {filterOptions.length > 0 && (
        <Select
          id="trustee-data-report-differences-field"
          className="maxw-mobile-lg"
          label="Field"
          options={filterOptions}
          value={reportCount.category.field ?? ''}
          onChange={(event) => filterByField(event.target.value)}
        />
      )}
      {body()}
    </div>
  );
}
