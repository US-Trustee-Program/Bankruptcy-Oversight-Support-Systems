import { ComparisonHeader } from './TrusteeComparisonTable';
import {
  CamsTable,
  CamsTableBody,
  CamsTableCell,
  CamsTableRow,
} from '@/lib/components/cams/CamsTable';
import { NOT_PROVIDED, sourceAddress, TrusteeComparison } from './trustee-comparison';

export type TrusteeInformationReceivedTableProps = {
  comparison: TrusteeComparison;
  labelledBy: string;
  /** Reserve the Potential Matches table's Action column so the two tables' columns line up. */
  reserveActionColumn?: boolean;
};

export default function TrusteeInformationReceivedTable({
  comparison,
  labelledBy,
  reserveActionColumn = false,
}: Readonly<TrusteeInformationReceivedTableProps>) {
  const { source, rows } = comparison;
  const showEmail = rows.some((row) => row.key === 'email');
  const lines = sourceAddress(source);
  return (
    <div className="trustee-comparison-table-container">
      <CamsTable
        className="trustee-comparison-table"
        data-testid="trustee-information-received-table"
        aria-labelledby={labelledBy}
      >
        <ComparisonHeader showEmail={showEmail} action={reserveActionColumn ? 'spacer' : 'none'} />
        <CamsTableBody>
          <CamsTableRow>
            <CamsTableCell className="comparison-col-name" data-cell="Name" rowHeader>
              {source.name ?? NOT_PROVIDED}
            </CamsTableCell>
            <CamsTableCell className="comparison-col-address" data-cell="Address">
              <span className="address-lines">
                {lines.length > 0
                  ? lines.map((line) => (
                      <span className="address-line" key={line}>
                        {line}
                      </span>
                    ))
                  : NOT_PROVIDED}
              </span>
            </CamsTableCell>
            <CamsTableCell className="comparison-col-phone" data-cell="Phone">
              {source.phone ?? NOT_PROVIDED}
            </CamsTableCell>
            {showEmail && (
              <CamsTableCell className="comparison-col-email" data-cell="Email">
                {source.email ?? NOT_PROVIDED}
              </CamsTableCell>
            )}
            {reserveActionColumn && (
              <CamsTableCell className="comparison-col-action comparison-spacer" aria-hidden />
            )}
          </CamsTableRow>
        </CamsTableBody>
      </CamsTable>
    </div>
  );
}
