import { render, screen } from '@testing-library/react';
import LoadingIndicator from './LoadingIndicator';

describe('LoadingIndicator', () => {
  test('renders a visible spinner alongside the "Loading..." text', () => {
    render(<LoadingIndicator />);

    const indicator = screen.getByTestId('loading-indicator');
    expect(indicator).toHaveTextContent('Loading...');
    // role="status" is part of LoadingSpinner's own external contract (not its internal
    // markup), and the old text-only LoadingIndicator had neither it nor a visible spinner -
    // so this still catches a regression back to that bug.
    expect(indicator).toHaveAttribute('role', 'status');
  });
});
