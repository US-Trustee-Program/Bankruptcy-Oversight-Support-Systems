import { render, screen } from '@testing-library/react';
import LoadingIndicator from './LoadingIndicator';

describe('LoadingIndicator', () => {
  test('renders a visible spinner alongside the "Loading..." text', () => {
    render(<LoadingIndicator />);

    const indicator = screen.getByTestId('loading-indicator');
    expect(indicator).toHaveTextContent('Loading...');
    expect(indicator.querySelector('svg.animate-spin')).toBeInTheDocument();
  });
});
