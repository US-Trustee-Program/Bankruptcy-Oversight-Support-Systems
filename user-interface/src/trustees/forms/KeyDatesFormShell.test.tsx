import { render, screen } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import { KeyDatesFormShell, KeyDatesFormShellProps } from './KeyDatesFormShell';

function renderShell(overrides: Partial<KeyDatesFormShellProps> = {}) {
  const props: Omit<KeyDatesFormShellProps, 'children'> = {
    isLoading: false,
    loadingId: 'test-loading',
    canManage: true,
    forbiddenMessage: 'Forbidden',
    title: 'Edit Test Key Dates',
    containerTestId: 'test-shell',
    idBase: 'test-shell',
    withTestIds: true,
    isSaving: false,
    isSaveDisabled: false,
    loadFailed: false,
    onSave: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  return render(
    <KeyDatesFormShell {...props}>
      <p>Form fields</p>
    </KeyDatesFormShell>,
  );
}

describe('KeyDatesFormShell', () => {
  test('enables Save and shows no load error when the load succeeded', () => {
    renderShell();

    expect(screen.getByTestId('button-save-test-shell')).toBeEnabled();
    expect(screen.queryByText(/Unable to load key dates/)).not.toBeInTheDocument();
  });

  test('disables Save and shows a lasting error when the load failed', () => {
    renderShell({ loadFailed: true });

    expect(screen.getByTestId('button-save-test-shell')).toBeDisabled();
    expect(screen.getByText(/Unable to load key dates for this appointment/)).toBeInTheDocument();
    expect(screen.getByText(/Reload the page to try again/)).toBeInTheDocument();
  });

  test('keeps Save disabled after a failed load even when the form itself allows saving', () => {
    renderShell({ loadFailed: true, isSaveDisabled: false });

    expect(screen.getByTestId('button-save-test-shell')).toBeDisabled();
  });

  test('shows no load error while the form is still loading', () => {
    renderShell({ isLoading: true, loadFailed: true });

    expect(screen.queryByText(/Unable to load key dates/)).not.toBeInTheDocument();
  });
});
