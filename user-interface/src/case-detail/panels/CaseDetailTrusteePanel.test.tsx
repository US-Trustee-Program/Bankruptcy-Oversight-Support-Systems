import { render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { describe, test, expect, vi, beforeEach, MockInstance } from 'vitest';
import { JSX } from 'react/jsx-runtime';
import CaseDetailTrusteePanel from './CaseDetailTrusteePanel';
import MockData from '@common/cams/test-utilities/mock-data';
import { ZoomInfo } from '@common/cams/trustees';
import * as useTrusteeModule from './useTrustee';
import * as useCaseAppointmentModule from './useCaseAppointment';
import * as TrusteeOverviewCardModule from '@/trustees/panels/TrusteeOverviewCard';
import * as ContactInformationCardModule from '@/trustees/panels/ContactInformationCard';
import * as MeetingOfCreditorsInfoCardModule from '@/trustees/panels/MeetingOfCreditorsInfoCard';
import * as TrusteeNameModule from './TrusteeName';
import * as AppInsightsModule from '@/lib/hooks/UseApplicationInsights';
import * as featureFlagsHook from '@/lib/hooks/UseFeatureFlags';
import { TRUSTEE_PUBLIC_OFFICE_FAX } from '@/lib/hooks/UseFeatureFlags';

const mockTrackEvent = vi.fn();

let mockUseTrustee: MockInstance<typeof useTrusteeModule.useTrustee>;
let mockUseCaseAppointment: MockInstance<typeof useCaseAppointmentModule.useCaseAppointment>;
let mockTrusteeOverviewCard: MockInstance<() => JSX.Element>;
let mockContactInformationCard: MockInstance<() => JSX.Element>;
let mockMeetingOfCreditorsInfoCard: MockInstance<() => JSX.Element>;
let mockTrusteeName: MockInstance<typeof TrusteeNameModule.TrusteeName>;

function renderPanel(caseDetail = MockData.getCaseDetail()) {
  render(
    <BrowserRouter>
      <CaseDetailTrusteePanel caseDetail={caseDetail} />
    </BrowserRouter>,
  );
}

function setupLoadedTrustee(overrides = {}) {
  const trustee = MockData.getTrustee();
  mockUseCaseAppointment.mockReturnValue({
    appointedDate: null,
    trusteeId: trustee.trusteeId,
    history: [],
    loading: false,
    ...overrides,
  });
  mockUseTrustee.mockReturnValue({ trustee, loading: false });
  return { trustee };
}

describe('CaseDetailTrusteePanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockTrackEvent.mockClear();
    vi.spyOn(AppInsightsModule, 'getAppInsights').mockReturnValue({
      reactPlugin: {} as ReturnType<typeof AppInsightsModule.getAppInsights>['reactPlugin'],
      appInsights: { trackEvent: mockTrackEvent } as unknown as ReturnType<
        typeof AppInsightsModule.getAppInsights
      >['appInsights'],
    });

    mockUseTrustee = vi.spyOn(useTrusteeModule, 'useTrustee');
    mockUseCaseAppointment = vi.spyOn(useCaseAppointmentModule, 'useCaseAppointment');
    mockTrusteeOverviewCard = vi
      .spyOn(TrusteeOverviewCardModule, 'default')
      .mockImplementation(() => <div data-testid="mock-trustee-overview-card" />);
    mockContactInformationCard = vi
      .spyOn(ContactInformationCardModule, 'default')
      .mockImplementation(() => <div data-testid="mock-contact-information-card" />);
    mockMeetingOfCreditorsInfoCard = vi
      .spyOn(MeetingOfCreditorsInfoCardModule, 'default')
      .mockImplementation(() => <div data-testid="mock-meeting-of-creditors-info-card" />);
    mockTrusteeName = vi
      .spyOn(TrusteeNameModule, 'TrusteeName')
      .mockImplementation(({ trusteeName }) => <span>{trusteeName}</span>);

    mockUseCaseAppointment.mockReturnValue({
      appointedDate: null,
      trusteeId: null,
      history: [],
      loading: false,
    });
    mockUseTrustee.mockReturnValue({ trustee: null, loading: false });
  });

  test('fetches the case appointment for the given case', () => {
    const caseDetail = MockData.getCaseDetail();
    renderPanel(caseDetail);

    expect(mockUseCaseAppointment).toHaveBeenCalledWith(caseDetail.caseId);
  });

  test('renders plain text message when no active appointment exists', () => {
    mockUseCaseAppointment.mockReturnValue({
      appointedDate: null,
      trusteeId: null,
      history: [],
      loading: false,
    });

    renderPanel();

    expect(screen.getByTestId('case-detail-trustee-panel-empty')).toBeInTheDocument();
    expect(screen.getByText('No Trustee has been appointed for this case.')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-trustee-overview-card')).not.toBeInTheDocument();
  });

  test('renders loading state while appointment is fetching', () => {
    mockUseCaseAppointment.mockReturnValue({
      appointedDate: null,
      trusteeId: null,
      history: [],
      loading: true,
    });

    renderPanel();

    const loading = screen.getByTestId('case-detail-trustee-panel-loading');
    // role="status" is part of LoadingSpinner's own external contract, not its internal
    // markup - verifying the panel renders LoadingSpinner, not how LoadingSpinner itself
    // draws its spinner.
    expect(loading).toHaveAttribute('role', 'status');
    expect(screen.queryByTestId('mock-trustee-overview-card')).not.toBeInTheDocument();
  });

  test('renders loading state while trustee is fetching', () => {
    mockUseCaseAppointment.mockReturnValue({
      appointedDate: null,
      trusteeId: 'trustee-001',
      history: [],
      loading: false,
    });
    mockUseTrustee.mockReturnValue({ trustee: null, loading: true });

    renderPanel();

    expect(screen.getByTestId('case-detail-trustee-panel-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-trustee-overview-card')).not.toBeInTheDocument();
  });

  test('renders no-info state when trustee fetch returns null', () => {
    mockUseCaseAppointment.mockReturnValue({
      appointedDate: null,
      trusteeId: 'trustee-001',
      history: [],
      loading: false,
    });
    mockUseTrustee.mockReturnValue({ trustee: null, loading: false });

    renderPanel();

    expect(screen.getByTestId('case-detail-trustee-panel-no-info')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-trustee-overview-card')).not.toBeInTheDocument();
  });

  test('passes the loaded trustee and trusteeId to TrusteeOverviewCard', () => {
    const { trustee } = setupLoadedTrustee();

    renderPanel();

    expect(screen.getByTestId('mock-trustee-overview-card')).toBeInTheDocument();
    expect(mockTrusteeOverviewCard).toHaveBeenCalledWith(
      expect.objectContaining({
        trustee,
        trusteeId: trustee.trusteeId,
        headerText: 'Public Contact Info',
        testIdPrefix: 'case-trustee-public',
      }),
      undefined,
    );
  });

  test('labels the public number Office', () => {
    mockTrusteeOverviewCard.mockRestore();
    vi.spyOn(featureFlagsHook, 'default').mockReturnValue({ [TRUSTEE_PUBLIC_OFFICE_FAX]: true });
    setupLoadedTrustee();

    renderPanel();

    expect(screen.getByTestId('case-trustee-public-phone-number')).toHaveTextContent('(Office)');
  });

  test('renders trustee name as heading text when trustee is loaded', () => {
    const { trustee } = setupLoadedTrustee();

    renderPanel();

    expect(screen.getByTestId('case-detail-trustee-panel-heading')).toHaveTextContent(
      `Trustee - ${trustee.name}`,
    );
  });

  test('passes the internal contact to ContactInformationCard', () => {
    const { trustee } = setupLoadedTrustee();

    renderPanel();

    expect(screen.getByTestId('mock-contact-information-card')).toBeInTheDocument();
    expect(mockContactInformationCard).toHaveBeenCalledWith(
      expect.objectContaining({ internalContact: trustee.internal }),
      undefined,
    );
  });

  test.each([
    { name: 'undefined', zoomInfo: undefined },
    {
      name: 'defined',
      zoomInfo: {
        link: 'https://zoom.us/j/123456789',
        phone: '1-555-123-4567',
        meetingId: '123456789',
        passcode: 'abc123',
      } as ZoomInfo,
    },
  ])('passes $name zoomInfo to MeetingOfCreditorsInfoCard', ({ zoomInfo }) => {
    setupLoadedTrustee();
    const trustee = MockData.getTrustee({ zoomInfo });
    mockUseTrustee.mockReturnValue({ trustee, loading: false });

    renderPanel();

    expect(screen.getByTestId('mock-meeting-of-creditors-info-card')).toBeInTheDocument();
    expect(mockMeetingOfCreditorsInfoCard).toHaveBeenCalledWith(
      expect.objectContaining({ zoomInfo }),
      undefined,
    );
  });

  test('renders appointed date when appointedDate is present', () => {
    setupLoadedTrustee({ appointedDate: '2026-04-07' });

    renderPanel();

    expect(screen.getByTestId('case-detail-trustee-panel-appointed-date')).toHaveTextContent(
      'Appointed: 04/07/2026',
    );
  });

  test('does not render appointed date when appointedDate is null', () => {
    setupLoadedTrustee();

    renderPanel();

    expect(
      screen.queryByTestId('case-detail-trustee-panel-appointed-date'),
    ).not.toBeInTheDocument();
  });

  test('does not render appointed date when date is invalid', () => {
    setupLoadedTrustee({ appointedDate: 'invalid-date-string' });

    renderPanel();

    expect(
      screen.queryByTestId('case-detail-trustee-panel-appointed-date'),
    ).not.toBeInTheDocument();
  });

  test('fires "Trustee Info Viewed" telemetry event when trustee loads', () => {
    setupLoadedTrustee();

    renderPanel();

    expect(mockTrackEvent).toHaveBeenCalledWith({ name: 'Trustee Info Viewed' });
  });

  test('does not fire "Trustee Info Viewed" telemetry when trustee is null', () => {
    mockUseCaseAppointment.mockReturnValue({
      appointedDate: null,
      trusteeId: null,
      history: [],
      loading: false,
    });
    mockUseTrustee.mockReturnValue({ trustee: null, loading: false });

    renderPanel();

    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  describe('Past Trustees section', () => {
    const historyItem = {
      id: 'ca-past-1',
      caseId: '111-24-00001',
      trusteeId: 'trustee-past-1',
      trusteeName: 'Past Trustee One',
      assignedOn: '2025-01-01T00:00:00Z',
      appointedDate: '2025-04-01',
      unassignedOn: '2025-12-31T00:00:00Z',
      createdOn: '2025-01-01T00:00:00Z',
      createdBy: { id: 'system', name: 'System' },
      updatedOn: '2025-01-01T00:00:00Z',
      updatedBy: { id: 'system', name: 'System' },
    };

    test('renders past trustees table when history is non-empty', () => {
      setupLoadedTrustee({ history: [historyItem] });

      renderPanel();

      expect(screen.getByTestId('past-trustees-section')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Past Trustees' })).toBeInTheDocument();
      expect(screen.getByText('Past Trustee One')).toBeInTheDocument();
    });

    test('renders trusteeId as plain text when a history row has no trusteeName', () => {
      setupLoadedTrustee({ history: [{ ...historyItem, trusteeName: undefined }] });

      renderPanel();

      expect(screen.getByText('trustee-past-1')).toBeInTheDocument();
      expect(mockTrusteeName).not.toHaveBeenCalled();
    });

    test('renders blank appointment-started/ended cells when a history row has neither date', () => {
      setupLoadedTrustee({
        history: [{ ...historyItem, appointedDate: undefined, unassignedOn: undefined }],
      });

      renderPanel();

      expect(document.querySelector('[data-cell="Appointment Started"]')?.textContent?.trim()).toBe(
        'Appointment Started:',
      );
      expect(document.querySelector('[data-cell="Appointment Ended"]')?.textContent?.trim()).toBe(
        'Appointment Ended:',
      );
    });

    test('renders the started date and a blank ended cell when only appointedDate is present', () => {
      setupLoadedTrustee({ history: [{ ...historyItem, unassignedOn: undefined }] });

      renderPanel();

      expect(document.querySelector('[data-cell="Appointment Started"]')?.textContent?.trim()).toBe(
        'Appointment Started: 04/01/2025',
      );
      expect(document.querySelector('[data-cell="Appointment Ended"]')?.textContent?.trim()).toBe(
        'Appointment Ended:',
      );
    });

    test('renders a blank started cell and the ended date when only unassignedOn is present', () => {
      setupLoadedTrustee({ history: [{ ...historyItem, appointedDate: undefined }] });

      renderPanel();

      expect(document.querySelector('[data-cell="Appointment Started"]')?.textContent?.trim()).toBe(
        'Appointment Started:',
      );
      expect(document.querySelector('[data-cell="Appointment Ended"]')?.textContent?.trim()).toBe(
        'Appointment Ended: 12/31/2025',
      );
    });

    test('does not render past trustees section when history is empty', () => {
      setupLoadedTrustee({ history: [] });

      renderPanel();

      expect(screen.queryByTestId('past-trustees-section')).not.toBeInTheDocument();
    });

    // What TrusteeName does with these props (link vs. plain text, telemetry on click,
    // target="_blank" wiring) is TrusteeName's own contract, covered by TrusteeName.test.tsx -
    // this only confirms the panel hands it the right data for a past-trustee row.
    test('passes the past trustee name, id, and source to TrusteeName for a new-tab link', () => {
      setupLoadedTrustee({ history: [historyItem] });

      renderPanel();

      expect(mockTrusteeName).toHaveBeenCalledWith(
        expect.objectContaining({
          trusteeName: 'Past Trustee One',
          trusteeId: 'trustee-past-1',
          openNewTab: true,
          source: 'case-detail-past',
        }),
        undefined,
      );
    });
  });
});
