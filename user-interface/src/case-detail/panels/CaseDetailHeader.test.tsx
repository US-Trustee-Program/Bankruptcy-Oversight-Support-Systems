import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import CaseDetailHeader from './CaseDetailHeader';
import MockData from '@common/cams/test-utilities/mock-data';
import { ResourceActions } from '@common/cams/actions';
import { CaseDetail } from '@common/cams/cases';
import * as caseNumber from '@/lib/utils/caseNumber';

function basicRender(caseDetail: ResourceActions<CaseDetail>, isLoading: boolean) {
  render(
    <BrowserRouter>
      <CaseDetailHeader caseDetail={caseDetail} isLoading={isLoading} caseId={caseDetail.caseId} />
    </BrowserRouter>,
  );
}

const testCaseDetail = MockData.getCaseDetail({
  override: {
    petitionLabel: 'Voluntary',
  },
});

describe('Case Detail Header tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('renders no heading text while loading, leaving the page-level spinner as the only loading indicator', () => {
    basicRender(testCaseDetail, true);

    expect(screen.queryByTestId('case-detail-heading')).not.toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
  });

  test('should fix header in place when screen is scrolled and header hits the top of the screen', async () => {
    const rectSpy = vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect');

    // CaseDetailHeader reads document.querySelector('.cams-header') synchronously during render,
    // so (as in the real app, where it's only ever mounted after an async case-load effect) it
    // must first render while loading - so the sibling header below has already committed to the
    // real DOM - then rerender once loaded, same as CaseDetailScreen's own two-pass mount.
    const scaffold = (isLoading: boolean) => (
      <BrowserRouter>
        <div className="App" data-testid="app-component-test-id">
          <header
            className="cams-header usa-header-usa-header--basic"
            style={{ minHeight: '100px', height: '100px' }}
            data-testid="cams-header-test-id"
          ></header>
          <CaseDetailHeader
            caseDetail={testCaseDetail}
            isLoading={isLoading}
            caseId={testCaseDetail.caseId}
          />
          <div style={{ minHeight: '2000px', height: '2000px' }}></div>
        </div>
      </BrowserRouter>
    );
    const { rerender } = render(scaffold(true));
    rerender(scaffold(false));

    const app = await screen.findByTestId('app-component-test-id');
    const heading = await screen.findByTestId('case-detail-heading-title');
    expect(heading.textContent).toContain(testCaseDetail.debtor.name);

    let normalHeader = await screen.findByTestId('case-detail-header');
    expect(normalHeader).toBeInTheDocument();

    rectSpy.mockReturnValue({ top: 2 } as DOMRect);
    fireEvent.scroll(app as Element, { target: { scrollTop: 98 } });

    expect(normalHeader).toBeInTheDocument();
    expect(normalHeader).not.toHaveClass('fixed');

    rectSpy.mockReturnValue({ top: -175 } as DOMRect);
    fireEvent.scroll(app as Element, { target: { scrollTop: 275 } });

    const fixedHeader = await screen.findByTestId('case-detail-fixed-header');
    expect(normalHeader).not.toBeInTheDocument();
    expect(fixedHeader).toBeInTheDocument();

    const camsHeader = await screen.findByTestId('cams-header-test-id');
    rectSpy.mockReturnValue({ top: 100 } as DOMRect);
    camsHeader.getBoundingClientRect = vi.fn().mockReturnValue({
      bottom: 150,
    } as DOMRect);
    fixedHeader.getBoundingClientRect = vi.fn().mockReturnValue({
      bottom: 100,
    } as DOMRect);
    fireEvent.scroll(app as Element, { target: { scrollTop: 0 } });

    await waitFor(
      async () => {
        normalHeader = await screen.findByTestId('case-detail-header');
        expect(normalHeader).toBeInTheDocument();
        expect(fixedHeader).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  describe('Testing the clipboard with caseId', () => {
    test('clicking copy button should write caseId to clipboard', async () => {
      const copySpy = vi.spyOn(caseNumber, 'copyCaseNumber').mockImplementation(vi.fn());

      basicRender(testCaseDetail, false);

      const caseIdCopyButton = document.querySelector('#header-case-id');

      fireEvent.click(caseIdCopyButton!);

      expect(copySpy).toHaveBeenCalledWith(testCaseDetail.caseId);
    });
  });

  test('should render case ID and tags in header', () => {
    basicRender(testCaseDetail, false);

    const isLoadingH1 = screen.getByTestId('case-detail-heading');
    const isLoadingH2 = screen.getByTestId('case-detail-heading-title');
    const isFinishedH2 = screen.getByTestId('h2-with-case-info');
    const caseChapter = screen.getByTestId('tag-case-chapter');
    const courtNameAndDistrict = screen.getByTestId('tag-court-name-and-district');
    const judgeTag = screen.getByTestId('tag-case-judge');

    expect(isLoadingH1).toHaveClass('case-number');
    expect(isLoadingH1).toHaveTextContent(testCaseDetail.caseId);
    expect(screen.getByTitle('Copy Case ID to clipboard')).toBeInTheDocument();
    expect(isLoadingH2.textContent).toContain(testCaseDetail.debtor.name);
    expect(isFinishedH2).toBeInTheDocument();
    expect(caseChapter.innerHTML).toEqual(
      `${testCaseDetail.petitionLabel} Chapter ${testCaseDetail.chapter}`,
    );
    expect(courtNameAndDistrict).toHaveTextContent(
      `${testCaseDetail.courtName} (${testCaseDetail.courtDivisionName})`,
    );
    expect(judgeTag).toHaveTextContent(testCaseDetail.judgeName!);
  });

  test('does not render a judge tag when the case has no judge assigned', () => {
    const noJudgeCaseDetail = MockData.getCaseDetail({
      override: { petitionLabel: 'Voluntary', judgeName: undefined },
    });

    basicRender(noJudgeCaseDetail, false);

    expect(screen.queryByTestId('tag-case-judge')).not.toBeInTheDocument();
    expect(screen.getByTestId('tag-court-name-and-district')).toBeInTheDocument();
  });

  test('renders only the parts of chapter info that are present', () => {
    const noChapterInfoCaseDetail = MockData.getCaseDetail({
      override: { petitionLabel: undefined, chapter: undefined },
    });

    basicRender(noChapterInfoCaseDetail, false);

    expect(screen.getByTestId('tag-case-chapter').innerHTML).toEqual('');
  });

  test('should display tooltip for lead case icon with consolidation type', () => {
    const leadCaseDetail = MockData.getCaseDetail({
      override: {
        petitionLabel: 'Voluntary',
        consolidation: [
          MockData.getConsolidationReference({
            override: { documentType: 'CONSOLIDATION_FROM', consolidationType: 'administrative' },
          }),
        ],
      },
    });

    basicRender(leadCaseDetail, false);

    const leadIcon = screen.getByTestId('lead-case-icon');
    const titleElement = leadIcon.querySelector('title');
    expect(titleElement).toHaveTextContent('Lead case in joint administration');
  });

  test('should display tooltip for member case icon with consolidation type', () => {
    const memberCaseDetail = MockData.getCaseDetail({
      override: {
        petitionLabel: 'Voluntary',
        consolidation: [
          MockData.getConsolidationReference({
            override: { documentType: 'CONSOLIDATION_TO', consolidationType: 'substantive' },
          }),
        ],
      },
    });

    basicRender(memberCaseDetail, false);

    const memberIcon = screen.getByTestId('member-case-icon');
    const titleElement = memberIcon.querySelector('title');
    expect(titleElement).toHaveTextContent('Member case in substantive consolidation');
  });

  test('should display tooltip for transferred case icon', () => {
    const transferredCaseDetail = MockData.getCaseDetail({
      override: {
        petitionLabel: 'Voluntary',
        transfers: [
          {
            documentType: 'TRANSFER_FROM',
            caseId: '081-23-12345',
            orderDate: '2024-01-15',
            otherCase: MockData.getCaseSummary(),
          },
        ],
      },
    });

    basicRender(transferredCaseDetail, false);

    const transferIcon = screen.getByTestId('transfer-icon');
    const titleElement = transferIcon.querySelector('title');
    expect(titleElement).toHaveTextContent('Transferred case');
  });

  test('should display tooltip for lead case icon without consolidation type when empty', () => {
    const leadCaseDetail = MockData.getCaseDetail({
      override: {
        petitionLabel: 'Voluntary',
        consolidation: [
          MockData.getConsolidationReference({
            override: { documentType: 'CONSOLIDATION_FROM', consolidationType: undefined },
          }),
        ],
      },
    });

    basicRender(leadCaseDetail, false);

    const leadIcon = screen.getByTestId('lead-case-icon');
    const titleElement = leadIcon.querySelector('title');
    expect(titleElement).toHaveTextContent('Lead case');
  });

  test('should display tooltip for member case icon without consolidation type when empty', () => {
    const memberCaseDetail = MockData.getCaseDetail({
      override: {
        petitionLabel: 'Voluntary',
        consolidation: [
          MockData.getConsolidationReference({
            override: { documentType: 'CONSOLIDATION_TO', consolidationType: undefined },
          }),
        ],
      },
    });

    basicRender(memberCaseDetail, false);

    const memberIcon = screen.getByTestId('member-case-icon');
    const titleElement = memberIcon.querySelector('title');
    expect(titleElement).toHaveTextContent('Member case');
  });
});
