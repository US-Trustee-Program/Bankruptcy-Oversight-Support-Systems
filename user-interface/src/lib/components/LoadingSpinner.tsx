import './LoadingSpinner.scss';

import type { JSX } from 'react';

/**
 * CONVENTION - avoid duplicate loading indicators: when adding or reviewing a loading state,
 * check whether a sibling element (a heading, a static guidance line, another status region)
 * already says "Loading..." or similar for the SAME fetch. This component should be the one
 * visible indicator per in-flight fetch - pair it with a caption instead of leaving a separate
 * text-only line next to it, and hide/unmount anything else that would say the same thing while
 * this is showing. Fixed as a one-off, independently, in three places before this comment existed
 * (CaseDetailHeader, TrusteeAppointmentVerificationRow, TrusteeMatchVerificationAccordion) - this
 * note exists so a fourth doesn't need its own investigation.
 */
export type LoadingSpinnerProps = JSX.IntrinsicElements['div'] & {
  id?: string;
  caption?: string;
  className?: string;
  hidden?: boolean;
  height?: string;
};

export function LoadingSpinner(props: LoadingSpinnerProps) {
  const { id: idProp, caption, className, hidden, height, ...otherProps } = props;
  const id = idProp || 'loading-spinner-' + Date.now();

  return (
    <div
      {...otherProps}
      id={id}
      className={`loading-spinner ${className ?? ''}`}
      data-testid={id}
      role="status"
      aria-live="polite"
      style={{
        display: hidden === true ? 'none' : 'flex',
        height: height ? height : undefined,
      }}
    >
      <svg
        id={`${id}-loading-spinner-svg`}
        className="animate-spin"
        xmlns="http://www.w3.org/2000/svg"
        fill="none"
        viewBox="0 0 24 24"
      >
        <circle
          className="opacity-25"
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          strokeWidth="4"
        ></circle>
        <path
          className="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
        ></path>
      </svg>
      <span className="loading-spinner-caption">{caption}</span>
    </div>
  );
}
