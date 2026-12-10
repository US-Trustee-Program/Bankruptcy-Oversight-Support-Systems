import { type JSX, type PropsWithChildren } from 'react';

type CamsTableCellProps = PropsWithChildren<{
  className?: string;
  'data-testid'?: string;
  'data-cell'?: string;
  'aria-hidden'?: boolean;
  /** Announce this cell as the row's header, for the value that names the row. */
  rowHeader?: boolean;
}>;

export function CamsTableCell({
  children,
  className,
  rowHeader = false,
  ...rest
}: CamsTableCellProps): JSX.Element {
  const classes = ['cams-table__cell', className].filter(Boolean).join(' ');
  const dataCell = rest['data-cell'];

  return (
    <div className={classes} role={rowHeader ? 'rowheader' : 'cell'} {...rest}>
      {dataCell && dataCell !== '' && <span className="cams-table__cell-label">{dataCell}: </span>}
      {children}
    </div>
  );
}
