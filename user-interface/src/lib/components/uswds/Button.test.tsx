import { act, fireEvent, render, screen } from '@testing-library/react';
import React, { useEffect, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import Button, { ButtonRef, UswdsButtonState, UswdsButtonStyle } from './Button';

describe('Test button component', () => {
  test('Should add the proper css class when uswdsButtonStyle is passed in', () => {
    render(
      <React.StrictMode>
        <BrowserRouter>
          <Button id="test" uswdsStyle={UswdsButtonStyle.Cool}>
            Button text
          </Button>
        </BrowserRouter>
      </React.StrictMode>,
    );

    const button = screen.getByTestId('button-test');
    expect(button).toHaveClass('usa-button--accent-cool');
  });

  test('Should add the proper css class when uswdsButtonState is passed in', () => {
    render(
      <React.StrictMode>
        <BrowserRouter>
          <Button id="test" buttonState={UswdsButtonState.Focus}>
            Button text
          </Button>
        </BrowserRouter>
      </React.StrictMode>,
    );

    const button = screen.getByTestId('button-test');
    expect(button).toHaveClass('usa-focus');
  });

  test('Should disable button when disable attribute is set on the Button', () => {
    render(
      <React.StrictMode>
        <BrowserRouter>
          <Button id="test" disabled={true}>
            Button text
          </Button>
        </BrowserRouter>
      </React.StrictMode>,
    );

    const button = screen.getByTestId('button-test');
    expect(button).toHaveAttribute('disabled');
  });

  test('Should disable button when the disable method is called on the Button ref', () => {
    const buttonRef = React.createRef<ButtonRef>();
    render(
      <React.StrictMode>
        <BrowserRouter>
          <Button id="test" ref={buttonRef}>
            Button text
          </Button>
        </BrowserRouter>
      </React.StrictMode>,
    );

    const button = screen.getByTestId('button-test');

    expect(button).not.toHaveAttribute('disabled');

    act(() => buttonRef.current?.disableButton(true));
    expect(button).toHaveAttribute('disabled');

    act(() => buttonRef.current?.disableButton(false));
    expect(button).not.toHaveAttribute('disabled');
  });

  test('Should be focusable by a parent effect in the same commit that re-enables it', () => {
    function EnableAndFocus() {
      const [disabled, setDisabled] = useState(true);
      const [shouldFocus, setShouldFocus] = useState(false);
      useEffect(() => {
        if (shouldFocus) {
          document.getElementById('test')?.focus();
        }
      }, [shouldFocus]);
      return (
        <>
          <Button id="test" disabled={disabled}>
            Button text
          </Button>
          <button
            onClick={() => {
              setDisabled(false);
              setShouldFocus(true);
            }}
          >
            enable
          </button>
        </>
      );
    }
    render(<EnableAndFocus />);

    fireEvent.click(screen.getByText('enable'));

    expect(screen.getByTestId('button-test')).toHaveFocus();
  });

  test('Should let a later disabled prop change override an earlier disableButton call', () => {
    const buttonRef = React.createRef<ButtonRef>();
    const { rerender } = render(
      <Button id="test" ref={buttonRef} disabled={false}>
        Button text
      </Button>,
    );
    const button = screen.getByTestId('button-test');

    act(() => buttonRef.current?.disableButton(true));
    expect(button).toBeDisabled();

    rerender(
      <Button id="test" ref={buttonRef} disabled={true}>
        Button text
      </Button>,
    );
    rerender(
      <Button id="test" ref={buttonRef} disabled={false}>
        Button text
      </Button>,
    );
    expect(button).not.toBeDisabled();
  });

  test('Should keep a disableButton call when a re-render leaves the disabled prop unchanged', () => {
    const buttonRef = React.createRef<ButtonRef>();
    const { rerender } = render(
      <Button id="test" ref={buttonRef} disabled={false}>
        Button text
      </Button>,
    );
    const button = screen.getByTestId('button-test');

    act(() => buttonRef.current?.disableButton(true));
    rerender(
      <Button id="test" ref={buttonRef} disabled={false}>
        New text
      </Button>,
    );

    expect(button).toHaveTextContent('New text');
    expect(button).toBeDisabled();
  });

  test('Should default to type="button" when no type prop is provided', () => {
    render(
      <React.StrictMode>
        <BrowserRouter>
          <Button id="test">Button text</Button>
        </BrowserRouter>
      </React.StrictMode>,
    );

    const button = screen.getByTestId('button-test');
    expect(button).toHaveAttribute('type', 'button');
  });

  test('Should respect type="submit" when explicitly provided', () => {
    render(
      <React.StrictMode>
        <BrowserRouter>
          <Button id="test" type="submit">
            Submit text
          </Button>
        </BrowserRouter>
      </React.StrictMode>,
    );

    const button = screen.getByTestId('button-test');
    expect(button).toHaveAttribute('type', 'submit');
  });
});
