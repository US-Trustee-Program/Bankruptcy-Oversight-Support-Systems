import { render, screen, within, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import TrusteeComparisonTable, { ComparisonColumns } from './TrusteeComparisonTable';
import { ComparisonCandidate, ComparisonCell, TrusteeComparison } from './trustee-comparison';

function cells(
  overrides: Partial<Record<keyof ComparisonCandidate['cells'], Partial<ComparisonCell>>> = {},
): ComparisonCandidate['cells'] {
  const base: ComparisonCandidate['cells'] = {
    name: { value: 'Jane Doe', differs: false },
    phone: { value: '518-555-0100', differs: false },
    street: { value: '1 Main St', differs: false },
    city: { value: 'Albany', differs: false },
    state: { value: 'NY', differs: false },
    zip: { value: '12207', differs: false },
    email: { value: 'jane@example.com', differs: false },
  };
  for (const [key, cell] of Object.entries(overrides)) {
    base[key as keyof typeof base] = { ...base[key as keyof typeof base], ...cell };
  }
  return base;
}

function candidate(
  trusteeId: string,
  trusteeName: string,
  cellOverrides?: Parameters<typeof cells>[0],
): ComparisonCandidate {
  return {
    trusteeId,
    trusteeName,
    camsRaw: { trusteeId, name: trusteeName, firstName: '', lastName: trusteeName },
    cells: cells(cellOverrides),
  };
}

const comparison: TrusteeComparison = {
  rows: [
    { key: 'name', label: 'Name' },
    { key: 'phone', label: 'Phone' },
    { key: 'street', label: 'Street' },
    { key: 'city', label: 'City' },
    { key: 'state', label: 'State' },
    { key: 'zip', label: 'Zip' },
    { key: 'email', label: 'Email' },
  ],
  source: {
    name: 'Jane Q. Doe',
    phone: '518-555-0100',
    street: '1 Main St',
    city: 'Albany',
    state: 'NY',
    zip: '12207',
    email: undefined,
  },
  candidates: [
    candidate('t1', 'Jane Doe', {
      phone: { value: '518-555-0199', differs: true },
      state: { value: 'NJ', differs: true },
    }),
    candidate('t2', 'Janet Doe', { email: { value: undefined } }),
  ],
};

function renderTable(props: Partial<Parameters<typeof TrusteeComparisonTable>[0]> = {}) {
  return render(
    <BrowserRouter>
      <TrusteeComparisonTable comparison={comparison} {...props} />
    </BrowserRouter>,
  );
}

function candidateRow(trusteeName: string) {
  const header = screen.getByRole('rowheader', { name: new RegExp(trusteeName) });
  return header.closest('tr')!;
}

describe('TrusteeComparisonTable', () => {
  test('has one column per field, Name first and Action last, when approval is offered', () => {
    renderTable({ onApprove: vi.fn() });

    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['Name', 'Address', 'Phone', 'Email', 'Action']);
    for (const th of screen.getAllByRole('columnheader')) {
      expect(th).toHaveAttribute('scope', 'col');
    }
  });

  test('omits the Email column when the comparison has no email row', () => {
    renderTable({
      comparison: { ...comparison, rows: comparison.rows.filter((r) => r.key !== 'email') },
    });

    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Name',
      'Address',
      'Phone',
    ]);
  });

  test('omits the Action column when approval is not offered', () => {
    renderTable();

    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Name',
      'Address',
      'Phone',
      'Email',
    ]);
  });

  test('renders one row per candidate, in the given order', () => {
    renderTable();

    const rowHeaders = screen.getAllByRole('rowheader');
    expect(rowHeaders).toHaveLength(2);
    expect(rowHeaders[0]).toHaveTextContent('Jane Doe');
    expect(rowHeaders[1]).toHaveTextContent('Janet Doe');
    for (const th of rowHeaders) {
      expect(th).toHaveAttribute('scope', 'row');
    }
  });

  test('links each candidate name to the CAMS trustee', () => {
    renderTable();

    expect(screen.getByRole('link', { name: /Janet Doe/ })).toHaveAttribute('href', '/trustees/t2');
  });

  test('shows each candidate value in its row', () => {
    renderTable();

    const row = within(candidateRow('Jane Doe'));
    expect(row.getAllByRole('cell')[1]).toHaveTextContent('518-555-0199');
  });

  test('combines street, city, state and zip into one Address cell', () => {
    renderTable();

    const row = within(candidateRow('Janet Doe'));
    const addressCell = row.getAllByRole('cell')[0];
    expect(addressCell).toHaveTextContent('1 Main St');
    expect(addressCell).toHaveTextContent('Albany, NY 12207');
  });

  test('marks a differing field with a warning icon placed before its value', () => {
    renderTable();

    const row = within(candidateRow('Jane Doe'));
    const phoneCell = row.getAllByRole('cell')[1];
    const icon = within(phoneCell).getByRole('img', {
      name: 'Phone differs from the source record',
    });
    // Finds the actual bare text node holding the value (not a wrapping element returned by
    // getByText, which would resolve to the shared container the icon also lives in) so the
    // position check is a real sibling comparison: does this specific node - the one found by
    // its accessible name - sit before the text node carrying the value.
    const valueText = Array.from(
      phoneCell.querySelector('.comparison-cell-value')?.childNodes ?? [],
    ).find(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('518-555-0199'),
    );
    expect(valueText).toBeDefined();
    expect(
      icon.compareDocumentPosition(valueText!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test('marks the whole Address cell with one icon when any of its parts differs', () => {
    const withAddressDiff = {
      ...comparison,
      candidates: [candidate('t1', 'Jane Doe', { street: { value: '2 Oak St', differs: true } })],
    };
    renderTable({ comparison: withAddressDiff });

    const row = within(candidateRow('Jane Doe'));
    const addressCell = row.getAllByRole('cell')[0];
    expect(
      within(addressCell).getByLabelText('Address differs from the source record'),
    ).toBeInTheDocument();
  });

  test('shows no marker on a cell that does not differ', () => {
    const withNoDiffs = {
      ...comparison,
      candidates: [candidate('t3', 'Jane Q. Doe')],
    };
    renderTable({ comparison: withNoDiffs });

    const row = within(candidateRow('Jane Q. Doe'));
    expect(row.queryByLabelText(/differs/)).not.toBeInTheDocument();
  });

  // Not reachable today - every backend scorer only sets differs: true when both sides have a
  // comparable value - but TrusteeMatchModal.tsx's own confirm-phase render of this same data
  // guards against it (value !== undefined && differs), so this table does too, to keep the two
  // from disagreeing if a future scorer change ever does mark an undefined value as differing.
  test('does not mark a differing field with no value', () => {
    const withDiffNoValue = {
      ...comparison,
      candidates: [candidate('t1', 'Jane Doe', { phone: { value: undefined, differs: true } })],
    };
    renderTable({ comparison: withDiffNoValue });

    const row = within(candidateRow('Jane Doe'));
    const phoneCell = row.getAllByRole('cell')[1];
    expect(phoneCell).toHaveTextContent('Not provided');
    expect(within(phoneCell).queryByRole('img')).not.toBeInTheDocument();
  });

  test('does not mark the Address cell when every part differs but none has a value', () => {
    const withDiffNoAddress = {
      ...comparison,
      candidates: [
        candidate('t1', 'Jane Doe', {
          street: { value: undefined, differs: true },
          city: { value: undefined, differs: true },
          state: { value: undefined, differs: true },
          zip: { value: undefined, differs: true },
        }),
      ],
    };
    renderTable({ comparison: withDiffNoAddress });

    const row = within(candidateRow('Jane Doe'));
    const addressCell = row.getAllByRole('cell')[0];
    expect(addressCell).toHaveTextContent('Not provided');
    expect(within(addressCell).queryByRole('img')).not.toBeInTheDocument();
  });

  test('marks a differing candidate name', () => {
    const withNameDiff = {
      ...comparison,
      candidates: [candidate('t1', 'Jane Doe', { name: { value: 'Jane Doe', differs: true } })],
    };
    renderTable({ comparison: withNameDiff });

    expect(screen.getByLabelText('Name differs from the source record')).toBeInTheDocument();
  });

  test('shows "Not provided" without a marker for a missing value', () => {
    renderTable();

    const row = within(candidateRow('Janet Doe'));
    const emailCell = row.getAllByRole('cell')[2];
    expect(emailCell).toHaveTextContent('Not provided');
    expect(emailCell.querySelector('svg')).toBeNull();
  });

  test('shows "Not provided" in the Address cell when street, city, state and zip are all missing', () => {
    const withNoAddress = {
      ...comparison,
      candidates: [
        candidate('t1', 'Jane Doe', {
          street: { value: undefined },
          city: { value: undefined },
          state: { value: undefined },
          zip: { value: undefined },
        }),
      ],
    };
    renderTable({ comparison: withNoAddress });

    const row = within(candidateRow('Jane Doe'));
    const addressCell = row.getAllByRole('cell')[0];
    expect(addressCell).toHaveTextContent('Not provided');
    expect(addressCell.querySelector('svg')).toBeNull();
  });

  test('wires the labelledBy prop to the table for an accessible name', () => {
    renderTable({ labelledBy: 'potential-matches-heading' });

    expect(screen.getByTestId('trustee-comparison-table')).toHaveAttribute(
      'aria-labelledby',
      'potential-matches-heading',
    );
  });

  test('offers Match Trustee for each candidate and reports the chosen one', () => {
    const onApprove = vi.fn();
    renderTable({ onApprove });

    fireEvent.click(screen.getByRole('button', { name: 'Match Trustee Janet Doe' }));

    expect(onApprove).toHaveBeenCalledWith(comparison.candidates[1]);
    expect(screen.getAllByRole('button', { name: /Match Trustee/ })).toHaveLength(2);
  });

  test('gives each Match Trustee button a distinct accessible name', () => {
    renderTable({ onApprove: vi.fn() });

    expect(screen.getByRole('button', { name: 'Match Trustee Jane Doe' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Match Trustee Janet Doe' })).toBeInTheDocument();
  });

  test('disables Match Trustee while an approval is processing', () => {
    renderTable({ onApprove: vi.fn(), isProcessing: true });

    for (const button of screen.getAllByRole('button', { name: /Match Trustee/ })) {
      expect(button).toBeDisabled();
    }
  });

  test('has no Match Trustee buttons when approval is not offered', () => {
    renderTable();

    expect(screen.queryByRole('button', { name: /Match Trustee/ })).not.toBeInTheDocument();
  });

  test('renders no candidate rows when there are no candidates', () => {
    renderTable({ comparison: { ...comparison, candidates: [] } });

    expect(screen.queryAllByRole('rowheader')).toHaveLength(0);
  });

  describe('shared column widths', () => {
    test.each([
      { showEmail: false, showAction: false },
      { showEmail: true, showAction: false },
      { showEmail: false, showAction: true },
      { showEmail: true, showAction: true },
    ])(
      'renders one col per optional column for showEmail=$showEmail, showAction=$showAction',
      ({ showEmail, showAction }) => {
        render(
          <table>
            <ComparisonColumns showEmail={showEmail} showAction={showAction} />
          </table>,
        );

        const classNames = Array.from(screen.getByRole('table').querySelectorAll('col')).map(
          (col) => col.className,
        );
        expect(classNames).toEqual([
          'comparison-col-name',
          'comparison-col-address',
          'comparison-col-phone',
          ...(showEmail ? ['comparison-col-email'] : []),
          ...(showAction ? ['comparison-col-action'] : []),
        ]);
      },
    );

    test('has one col for each column header when approval is offered', () => {
      renderTable({ onApprove: vi.fn() });

      const headerCount = screen.getAllByRole('columnheader').length;
      expect(headerCount).toBe(5);
      expect(
        screen.getByTestId('trustee-comparison-table').querySelectorAll('colgroup col'),
      ).toHaveLength(headerCount);
    });
  });

  describe('mobile data-label attributes', () => {
    function firstBodyRowCells(): HTMLElement[] {
      const row = document.querySelector('tbody tr');
      return Array.from(row!.children) as HTMLElement[];
    }

    test('labels each cell of the first row with the header text at the same position', () => {
      renderTable({ onApprove: vi.fn() });

      const headers = screen.getAllByRole('columnheader');
      const cells = firstBodyRowCells();
      expect(cells.map((cell) => cell.getAttribute('data-label'))).toEqual([
        'Name',
        'Address',
        'Phone',
        'Email',
        'Action',
      ]);
      cells.forEach((cell, i) => {
        expect(cell.getAttribute('data-label')).toBe(headers[i].textContent);
      });
    });

    test('omits the Action label when approval is not offered', () => {
      renderTable();

      expect(firstBodyRowCells().map((cell) => cell.getAttribute('data-label'))).toEqual([
        'Name',
        'Address',
        'Phone',
        'Email',
      ]);
    });
  });

  describe('pagination', () => {
    const manyCandidates = Array.from({ length: 7 }, (_, i) =>
      candidate(`t${i + 1}`, `Candidate ${i + 1}`),
    );
    const manyComparison: TrusteeComparison = { ...comparison, candidates: manyCandidates };

    test.each([2, 5])('shows no pagination control with %i candidates', (n) => {
      renderTable({ comparison: { ...comparison, candidates: manyCandidates.slice(0, n) } });

      expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument();
    });

    test('shows only the first 5 candidates, in order, when there are more than 5', () => {
      renderTable({ comparison: manyComparison });

      expect(screen.getAllByRole('rowheader').map((th) => th.textContent)).toEqual([
        'Candidate 1',
        'Candidate 2',
        'Candidate 3',
        'Candidate 4',
        'Candidate 5',
      ]);
    });

    test('shows the remaining candidates, still in order, on page 2', () => {
      renderTable({ comparison: manyComparison });

      fireEvent.click(screen.getByTestId('pagination-button-page-2-results'));

      expect(screen.getAllByRole('rowheader').map((th) => th.textContent)).toEqual([
        'Candidate 6',
        'Candidate 7',
      ]);
    });

    test('resets to page 1 when the candidate list changes', () => {
      const { rerender } = renderTable({ comparison: manyComparison });
      fireEvent.click(screen.getByTestId('pagination-button-page-2-results'));
      expect(screen.getAllByRole('rowheader')).toHaveLength(2);

      const otherCandidates = Array.from({ length: 7 }, (_, i) =>
        candidate(`u${i + 1}`, `Other ${i + 1}`),
      );
      rerender(
        <BrowserRouter>
          <TrusteeComparisonTable comparison={{ ...comparison, candidates: otherCandidates }} />
        </BrowserRouter>,
      );

      expect(screen.getAllByRole('rowheader').map((th) => th.textContent)).toEqual([
        'Other 1',
        'Other 2',
        'Other 3',
        'Other 4',
        'Other 5',
      ]);
    });
  });
});
