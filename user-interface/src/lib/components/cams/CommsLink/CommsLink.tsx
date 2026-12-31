import React from 'react';
import './CommsLink.scss';
import { ContactWithPartialPhoneAndAddress } from '@common/cams/contact';
import { IconLabel } from '@/lib/components/cams/IconLabel/IconLabel';
import Validators from '@common/cams/validators';
import { FIELD_VALIDATION_MESSAGES } from '@common/cams/validation-messages';
import { EMAIL_REGEX, PHONE_REGEX } from '@common/cams/regex';

type CommsLinkProps = {
  contact: ContactWithPartialPhoneAndAddress;
  mode: 'teams-chat' | 'teams-call' | 'phone-dialer' | 'email' | 'website';
  label?: string;
  icon?: string;
  emailSubject?: string;
  hideIcon?: boolean;
  name?: string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  forceExtensionLineBreak?: boolean;
};

const NON_DIGITS = /\D/g;

function formatWebsiteUrl(website: string) {
  return website.replace(/^(?:http:\/\/|(?!https?:\/\/))/i, 'https://');
}

function toTelephoneUri(number: string, extension?: string) {
  const strippedNumber = number.replaceAll(NON_DIGITS, '');
  const strippedExtension = extension?.replaceAll(NON_DIGITS, '');
  if (strippedExtension) {
    return `tel:+1${strippedNumber};ext=${strippedExtension}`;
  } else {
    return `tel:+1${strippedNumber}`;
  }
}

function CommsLink(props: Readonly<CommsLinkProps>) {
  const {
    contact,
    mode,
    label,
    icon,
    emailSubject,
    hideIcon,
    name,
    onClick,
    forceExtensionLineBreak,
  } = props;
  const { email, website, phone } = contact;
  const { number, extension } = phone ?? {};

  const isValidEmail: boolean = !!Validators.matches(
    EMAIL_REGEX,
    FIELD_VALIDATION_MESSAGES.EMAIL,
  )(email).valid;
  const isValidPhoneNumber: boolean = !!Validators.matches(
    PHONE_REGEX,
    FIELD_VALIDATION_MESSAGES.PHONE_NUMBER,
  )(number).valid;

  let href = '';
  let labelToUse = label ?? '';
  let ariaLabel = '';
  let iconToUse = 'error';
  let target = undefined;

  if (isValidEmail && mode === 'teams-chat') {
    href = `msteams://teams.microsoft.com/l/chat/0/0?users=${email}`;
    labelToUse = label ?? 'Chat';
    ariaLabel = `Start Teams chat with ${name ?? email}`;
    iconToUse = icon ?? 'chat';
  } else if (isValidEmail && mode === 'teams-call') {
    href = `msteams://teams.microsoft.com/l/call/0/0?users=${email}`;
    labelToUse = label ?? 'Talk';
    ariaLabel = `Start Teams call with ${name ?? email}`;
    iconToUse = icon ?? 'phone';
  } else if (isValidEmail && mode === 'email') {
    href = `mailto:${email}`;
    if (emailSubject) {
      href += `?subject=${encodeURIComponent(emailSubject)}`;
    }
    labelToUse = label ?? email!;
    ariaLabel = `Email: ${email}`;
    iconToUse = icon ?? 'mail';
  } else if (mode === 'website' && website) {
    target = '_blank';
    href = formatWebsiteUrl(website);
    labelToUse = label ?? website;
    ariaLabel = label ? `${label} (opens in new tab)` : `Website: ${website} (opens in new tab)`;
    iconToUse = icon ?? 'launch';
  } else if (mode === 'phone-dialer' && number) {
    // Always display the phone number, even if it doesn't match our expected format
    // If valid, create a clickable tel: link; otherwise just display the number
    if (isValidPhoneNumber) {
      href = toTelephoneUri(number, extension);
    }
    const visibleLabel = extension
      ? forceExtensionLineBreak
        ? `${number}\next. ${extension}`
        : `${number} ext. ${extension}`
      : number;
    // Screen readers speak hyphens as "dash"; spaces give natural pauses between digit groups.
    const spokenNumber = number.replaceAll('-', ' ');
    const spokenLabel = extension ? `${spokenNumber} extension ${extension}` : spokenNumber;
    labelToUse = label ?? visibleLabel;
    ariaLabel = `Phone: ${label ?? spokenLabel}`;
    iconToUse = icon ?? 'phone';
  }

  const linkContent = hideIcon ? (
    labelToUse
  ) : (
    <IconLabel label={labelToUse} icon={iconToUse} location="left" />
  );

  if (href) {
    return (
      <a
        href={href}
        className="usa-link comms-link"
        target={target}
        rel="noopener noreferrer"
        aria-label={ariaLabel}
        onClick={onClick}
      >
        {linkContent}
      </a>
    );
  } else if (ariaLabel) {
    // Without a link there is no aria-label to read, so give screen readers the spoken text.
    return (
      <>
        <span aria-hidden="true">{linkContent}</span>
        <span className="usa-sr-only">{ariaLabel}</span>
      </>
    );
  } else {
    return <>{linkContent}</>;
  }
}

export default CommsLink;
