import { useMemo, useState } from 'react';
import Icon from '@/lib/components/uswds/Icon';
import { Pagination } from '@/lib/components/uswds/Pagination';
import { Pagination as PaginationModel } from '@common/api/pagination';
import { CourtDivisionDetails } from '@common/cams/courts';
import { TrusteeAppointmentWithAgreement } from '@common/cams/trustee-appointment-verification';
import { formatAppointmentStatus } from '@common/cams/trustee-appointments';
import { formatAppointmentType, formatChapterType } from '@common/cams/trustees';
import {
  CamsTable,
  CamsTableBody,
  CamsTableCell,
  CamsTableHeader,
  CamsTableHeaderCell,
  CamsTableRow,
} from '@/lib/components/cams/CamsTable';
import useCourts from '@/lib/hooks/UseCourts';
import { buildDivisionsDisplay } from '@/lib/utils/court-utils';
import { DifferenceIcon } from '../trustee-verification/DifferenceIcon';

const APPOINTMENTS_PAGE_SIZE = 5;
const COLUMNS = ['District', 'Division', 'Chapter', 'Type', 'Status'] as const;

function differsDescription(field: string): string {
  return `${field} differs from these cases`;
}

export type AppointmentsTableProps = {
  appointments: TrusteeAppointmentWithAgreement[];
};

function AppointmentRow({
  appointment,
  allCourts,
}: {
  appointment: TrusteeAppointmentWithAgreement;
  allCourts: CourtDivisionDetails[];
}) {
  const { agreement } = appointment;
  const district = appointment.courtName ?? appointment.courtId;
  const division = buildDivisionsDisplay(appointment, allCourts);

  return (
    <CamsTableRow>
      <CamsTableCell data-cell="District">
        <span className="appointment-cell-value">
          {!agreement.matchesCourt && (
            <DifferenceIcon description={differsDescription('District')} />
          )}
          {district}
        </span>
      </CamsTableCell>
      <CamsTableCell data-cell="Division">
        <span className="appointment-cell-value">
          {!agreement.matchesDivision && (
            <DifferenceIcon description={differsDescription('Division')} />
          )}
          {division}
        </span>
      </CamsTableCell>
      <CamsTableCell data-cell="Chapter">
        <span className="appointment-cell-value">
          {!agreement.matchesChapter && (
            <DifferenceIcon description={differsDescription('Chapter')} />
          )}
          Chapter {formatChapterType(appointment.chapter)}
        </span>
      </CamsTableCell>
      <CamsTableCell data-cell="Type">
        {formatAppointmentType(appointment.appointmentType)}
      </CamsTableCell>
      <CamsTableCell data-cell="Status">
        <span className="appointment-cell-value">
          {!agreement.isActive && <DifferenceIcon description={differsDescription('Status')} />}
          {formatAppointmentStatus(appointment.status)}
        </span>
      </CamsTableCell>
    </CamsTableRow>
  );
}

// The trustee's appointments, already ordered by agreement with the task's tuple (closest first)
// by the backend -- this component paginates and renders only, it never re-sorts. A cell whose
// field differs from the task's cases (court, division, chapter or active status) shows a
// warning icon.
export function AppointmentsTable({ appointments }: Readonly<AppointmentsTableProps>) {
  const [offset, setOffset] = useState(0);
  // Shared/cached across the app (see useCourts), so this never triggers its own fetch when
  // another component on the page has already loaded courts.
  const { courts: allCourts, error: courtsError } = useCourts();

  if (courtsError) {
    console.error('Error loading courts:', courtsError);
  }

  const pagedAppointments = useMemo(
    () => appointments.slice(offset, offset + APPOINTMENTS_PAGE_SIZE),
    [appointments, offset],
  );

  const paginationValues = useMemo((): PaginationModel => {
    return {
      count: pagedAppointments.length,
      limit: APPOINTMENTS_PAGE_SIZE,
      currentPage: Math.floor(offset / APPOINTMENTS_PAGE_SIZE) + 1,
      totalPages: Math.ceil(appointments.length / APPOINTMENTS_PAGE_SIZE),
      totalCount: appointments.length,
    };
  }, [pagedAppointments, appointments, offset]);

  const hasMultiplePages = appointments.length > APPOINTMENTS_PAGE_SIZE;

  return (
    <div className="appointments-table-container">
      <h3>Appointments</h3>
      {appointments.length === 0 ? (
        <p>This trustee has no appointments in CAMS.</p>
      ) : (
        <>
          <p className="appointments-table-key">
            A{' '}
            <Icon
              name="warning"
              className="difference-icon-symbol subtext-icon"
              decorative={false}
              tooltip="warning"
            />{' '}
            icon marks information that differs from the court, division, chapter or status of these
            cases.
          </p>
          <CamsTable className="appointments-table" aria-label="Appointments">
            <CamsTableHeader>
              {COLUMNS.map((column) => (
                <CamsTableHeaderCell key={column}>{column}</CamsTableHeaderCell>
              ))}
            </CamsTableHeader>
            <CamsTableBody>
              {pagedAppointments.map((appointment) => (
                <AppointmentRow
                  key={appointment.id}
                  appointment={appointment}
                  allCourts={allCourts}
                />
              ))}
            </CamsTableBody>
          </CamsTable>
          {hasMultiplePages && (
            <Pagination<{ limit: number; offset: number }>
              paginationValues={paginationValues}
              searchPredicate={{ limit: APPOINTMENTS_PAGE_SIZE, offset }}
              retrievePage={(predicate) => setOffset(predicate.offset ?? 0)}
            />
          )}
        </>
      )}
    </div>
  );
}
