import './DifferenceIcon.scss';
import Icon from '@/lib/components/uswds/Icon';

type DifferenceIconProps = { description: string };

/**
 * The single marker for a value that differs from some reference (the source record here;
 * callers elsewhere supply their own reference description, e.g. CAMS-956's "differs from these
 * cases"). The icon carries its own accessible name so a screen reader announces it on
 * hover/touch exploration as well as in a full read, and the meaning never rests on color alone
 * (WCAG 1.4.1).
 */
export function DifferenceIcon({ description }: DifferenceIconProps) {
  return (
    <span className="difference-icon" title={description}>
      <Icon
        name="warning"
        className="difference-icon-symbol"
        decorative={false}
        tooltip={description}
      />
    </span>
  );
}
