import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SessionEnd } from './SessionEnd';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import LocalStorage from '@/lib/utils/local-storage';
import LocalCache from '@/lib/utils/local-cache';
import { API_CACHE_NAMESPACE } from '@/lib/models/api2';
import * as applicationInsights from '@/lib/hooks/UseApplicationInsights';
import * as broadcastLogoutModule from '@/login/broadcast-logout';
import { LOGIN_PATH, LOGOUT_SESSION_END_PATH } from './login-library';

describe('SessionEnd', () => {
  function CurrentPath() {
    return <span data-testid="current-path">{useLocation().pathname}</span>;
  }

  // A MemoryRouter reports POP until something calls navigate(), then PUSH.
  function NavigationType() {
    return <span data-testid="navigation-type">{useNavigationType()}</span>;
  }

  function renderAtPath(path: string = LOGOUT_SESSION_END_PATH) {
    render(
      <MemoryRouter initialEntries={[path]}>
        <SessionEnd />
        <CurrentPath />
        <NavigationType />
      </MemoryRouter>,
    );
  }

  function currentPath() {
    return screen.getByTestId('current-path').textContent;
  }

  function navigationType() {
    return screen.getByTestId('navigation-type').textContent;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('should tell the user they are logged out', () => {
    renderAtPath();
    expect(screen.getByTestId('alert')).toHaveTextContent(
      'You are now logged out of the application.',
    );
  });

  test('should clear session from local storage', () => {
    const removeSession = vi.spyOn(LocalStorage, 'removeSession');
    const removeAck = vi.spyOn(LocalStorage, 'removeAck');
    renderAtPath();
    expect(removeSession).toHaveBeenCalled();
    expect(removeAck).toHaveBeenCalled();
  });

  test('should stop tagging telemetry with the user id', () => {
    const clearTelemetryUser = vi.spyOn(applicationInsights, 'clearTelemetryUser');
    renderAtPath();
    expect(clearTelemetryUser).toHaveBeenCalled();
  });

  test('should clear the API cache', () => {
    const removeNamespace = vi.spyOn(LocalCache, 'removeNamespace');
    renderAtPath();
    expect(removeNamespace).toHaveBeenCalledWith(API_CACHE_NAMESPACE);
  });

  test('should tell other windows to log out', () => {
    const broadcastLogout = vi.spyOn(broadcastLogoutModule, 'broadcastLogout');
    renderAtPath();
    expect(broadcastLogout).toHaveBeenCalled();
  });

  test('should redirect to the session end path from any other path', () => {
    renderAtPath('/my-cases');
    expect(currentPath()).toEqual(LOGOUT_SESSION_END_PATH);
    expect(navigationType()).toEqual('PUSH');
  });

  test('should not redirect when already on the session end path', () => {
    renderAtPath(LOGOUT_SESSION_END_PATH);
    expect(currentPath()).toEqual(LOGOUT_SESSION_END_PATH);
    expect(navigationType()).toEqual('POP');
  });

  test('should go to the login page when the login button is clicked', async () => {
    renderAtPath();
    await userEvent.click(screen.getByTestId('button-login'));
    expect(currentPath()).toEqual(LOGIN_PATH);
  });
});
