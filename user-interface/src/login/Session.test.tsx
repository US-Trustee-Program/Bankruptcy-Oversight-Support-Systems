import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, useLocation } from 'react-router-dom';
import { CamsSession } from '@common/cams/session';
import LocalStorage from '@/lib/utils/local-storage';
import { LOGIN_BASE_PATH, LOGIN_PATHS } from './login-library';
import { Session, SessionProps } from './Session';
import MockData from '@common/cams/test-utilities/mock-data';
import Api2 from '@/lib/models/api2';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import * as sessionEndLogout from './session-end-logout';
import TestingUtilities from '@/lib/testing/testing-utilities';
import * as applicationInsights from '@/lib/hooks/UseApplicationInsights';

describe('Session', () => {
  const testSession: CamsSession = {
    user: {
      id: 'mockId',
      name: 'Mock User',
      offices: [MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!],
    },
    provider: 'mock',
    accessToken: MockData.getJwt(),
    expires: Number.MAX_SAFE_INTEGER,
    issuer: 'http://issuer/',
  };

  function CurrentPath() {
    return <span data-testid="current-path">{useLocation().pathname}</span>;
  }

  function renderAtPath(path: string) {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Session {...testSession}>
          <CurrentPath />
        </Session>
      </MemoryRouter>,
    );
  }

  function renderWithProps(props: Partial<SessionProps> = {}) {
    const defaultProps: SessionProps = testSession;

    render(
      <BrowserRouter>
        <Session {...defaultProps} {...props}></Session>
      </BrowserRouter>,
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    // Mock the initializeSessionEndLogout function to prevent infinite timers
    vi.spyOn(sessionEndLogout, 'initializeSessionEndLogout').mockImplementation(() => {
      // Do nothing
    });
  });

  // A user with every office would otherwise send one request per office at login, queueing the
  // first page's own requests behind them. The Assign Attorney modal loads its office's attorneys.
  // The mock session has an office, so the old prefetch would have called getOfficeAttorneys.
  test('should not prefetch attorneys for the offices the user is assigned to', async () => {
    const mockSession = MockData.getNonPaginatedResponseBody(MockData.getCamsSession());
    vi.spyOn(Api2, 'getMe').mockResolvedValue(mockSession);
    const getOfficeAttorneys = vi.spyOn(Api2, 'getOfficeAttorneys');
    renderWithProps();
    await waitFor(() => {
      expect(sessionEndLogout.initializeSessionEndLogout).toHaveBeenCalledWith(mockSession.data);
    });
    expect(getOfficeAttorneys).not.toHaveBeenCalled();
  });

  test('should write the session to local storage', async () => {
    const setSession = vi.spyOn(LocalStorage, 'setSession');
    renderWithProps();
    await TestingUtilities.waitForDocumentBody();
    expect(setSession).toHaveBeenCalledWith(testSession);
  });

  test.each(LOGIN_PATHS)('should redirect to "/" if path is "%s"', async (path: string) => {
    vi.spyOn(Api2, 'getMe').mockResolvedValue({ data: testSession });
    renderAtPath(path);

    await waitFor(() => {
      expect(screen.getByTestId('current-path').textContent).toEqual(LOGIN_BASE_PATH);
    });
  });

  test('should stay on the current path if it is not a login path', async () => {
    const path = '/my-cases';
    vi.spyOn(Api2, 'getMe').mockResolvedValue({ data: testSession });
    renderAtPath(path);

    await waitFor(() => {
      expect(sessionEndLogout.initializeSessionEndLogout).toHaveBeenCalled();
    });
    expect(screen.getByTestId('current-path').textContent).toEqual(path);
  });

  test('should display Access Denied if getMe returns an error', async () => {
    const errorMessage = 'user does not exist';
    vi.spyOn(LocalStorage, 'setSession');
    // Create a controlled rejection that will update the component state
    let rejectPromise: (reason: Error) => void;
    const mockPromise = new Promise<{ data: CamsSession }>((_, reject) => {
      rejectPromise = reject;
    });
    vi.spyOn(Api2, 'getMe').mockReturnValue(mockPromise);
    renderWithProps();
    // Now reject the promise to trigger the error state
    rejectPromise!(new Error(errorMessage));
    await waitFor(() => {
      const alertHeading = document.querySelector('.usa-alert__heading');
      expect(alertHeading).toHaveTextContent('Access Denied');
      const alertText = document.querySelector('.usa-alert__text');
      expect(alertText).toHaveTextContent(errorMessage);
    });
  });

  test('should display a default message when getMe rejects without an error message', async () => {
    vi.spyOn(Api2, 'getMe').mockRejectedValue({});

    renderWithProps();

    await waitFor(() => {
      const alertHeading = document.querySelector('.usa-alert__heading');
      expect(alertHeading).toHaveTextContent('Access Denied');
      const alertText = document.querySelector('.usa-alert__text');
      expect(alertText).toHaveTextContent(
        'Access to this application is denied without successful authentication.',
      );
    });
  });

  test('should default to an empty user when no user prop is provided', async () => {
    const setSession = vi.spyOn(LocalStorage, 'setSession');
    const mockSession = MockData.getNonPaginatedResponseBody(MockData.getCamsSession());
    vi.spyOn(Api2, 'getMe').mockResolvedValue(mockSession);

    const { user: _user, ...propsWithoutUser } = testSession;
    render(
      <BrowserRouter>
        <Session {...propsWithoutUser}></Session>
      </BrowserRouter>,
    );

    await waitFor(() => {
      expect(setSession).toHaveBeenCalledWith(
        expect.objectContaining({ user: { id: '', name: '' } }),
      );
    });
  });

  test('should tag telemetry with the user id from the getMe response', async () => {
    const setTelemetryUser = vi.spyOn(applicationInsights, 'setTelemetryUser');
    const meSession = MockData.getCamsSession({
      user: { id: 'okta-sub-from-me', name: 'Mock Name' },
    });
    vi.spyOn(Api2, 'getMe').mockResolvedValue(MockData.getNonPaginatedResponseBody(meSession));

    renderWithProps();

    await waitFor(() => {
      expect(setTelemetryUser).toHaveBeenCalledWith('okta-sub-from-me');
    });
    expect(setTelemetryUser).not.toHaveBeenCalledWith(testSession.user.id);
  });

  test('should not tag telemetry with a user id when getMe fails', async () => {
    const setTelemetryUser = vi.spyOn(applicationInsights, 'setTelemetryUser');
    vi.spyOn(Api2, 'getMe').mockRejectedValue(new Error('user does not exist'));

    renderWithProps();

    await waitFor(() => {
      expect(document.querySelector('.usa-alert__heading')).toHaveTextContent('Access Denied');
    });
    expect(setTelemetryUser).not.toHaveBeenCalled();
  });

  test('should report only the stored user id when getMe fails', async () => {
    const trackEvent = vi.spyOn(applicationInsights.getAppInsights().appInsights, 'trackEvent');
    vi.spyOn(Api2, 'getMe').mockRejectedValue(new Error('user does not exist'));

    renderWithProps({
      user: { id: 'stored-id', name: 'Stored Person', email: 'stored.person@example.gov' },
    });

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith(
        { name: 'Api2.getMe() error' },
        expect.objectContaining({
          localStorageSession: {
            user: { id: 'stored-id' },
            provider: testSession.provider,
            issuer: testSession.issuer,
          },
        }),
      );
    });
    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith({ name: 'Session state error' }, expect.anything());
    });
    const allTelemetry = JSON.stringify(trackEvent.mock.calls);
    expect(allTelemetry).not.toContain('stored.person@example.gov');
    expect(allTelemetry).not.toContain('Stored Person');
  });

  test('should report the getMe error without a user id when the stored session has no user', async () => {
    const trackEvent = vi.spyOn(applicationInsights.getAppInsights().appInsights, 'trackEvent');
    vi.spyOn(LocalStorage, 'getSession').mockReturnValue({} as CamsSession);
    vi.spyOn(Api2, 'getMe').mockRejectedValue(new Error('user does not exist'));

    renderWithProps();

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith(
        { name: 'Api2.getMe() error' },
        expect.objectContaining({
          localStorageSession: { user: { id: undefined }, provider: undefined, issuer: undefined },
        }),
      );
    });
  });
});
