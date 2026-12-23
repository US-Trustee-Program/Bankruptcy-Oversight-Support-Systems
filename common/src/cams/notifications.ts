import { AppointmentChapterType } from './trustees';
import { Identifiable } from './document';
import { Auditable } from './auditable';

export type RoutingCategory = 'profile' | 'zoom-341';

export type NotificationRoutingDefinition = {
  id: string;
  covers: string[];
  displayName: string;
};

export const NOTIFICATION_ROUTING_DEFINITIONS: NotificationRoutingDefinition[] = [
  {
    id: 'chapter-7-oversight',
    covers: ['chapter:7'],
    displayName: 'Chapter 7 Oversight',
  },
  {
    id: 'chapter-11-oversight',
    covers: ['chapter:11'],
    displayName: 'Chapter 11 Oversight',
  },
  {
    id: 'chapter-12-oversight',
    covers: ['chapter:12'],
    displayName: 'Chapter 12 Oversight',
  },
  {
    id: 'chapter-13-oversight',
    covers: ['chapter:13'],
    displayName: 'Chapter 13 Oversight',
  },
  {
    id: 'subchapter-v-oversight',
    covers: ['chapter:11-subchapter-v'],
    displayName: 'Chapter 11 Subchapter V',
  },
  {
    id: '341-meeting-oversight',
    covers: ['category:zoom-341'],
    displayName: '341 Meeting Oversight',
  },
];

export type NotificationRecipient = {
  covers: string[];
  recipientAddresses: string[];
  displayName: string;
};

export type NotificationRoutingRecord = Identifiable &
  NotificationRecipient & {
    documentType: 'NOTIFICATION_ROUTING';
  };

export type NotificationRoutingUpdateInput = {
  recipientAddresses: string[];
};

export type NotificationRoutingAuditHistory = Identifiable &
  Auditable & {
    documentType: 'AUDIT_NOTIFICATION_ROUTING';
    routingRecordId: string;
    before: string;
    after: string;
  };

export type NotificationConfig = {
  enabled: boolean;
};

export type Notification = {
  /** Routed recipient address. Required. */
  to: string;
  /** Optional display name to pair with the To: address. */
  toDisplayName?: string;
  /** Subject line. */
  subject: string;
  /** Rendered HTML body. */
  html: string;
  /** Plaintext fallback. Mechanically derived from the same change set. */
  text: string;
  /** Correlation id sourced from ApplicationContext.invocationId. Used by gateway impls + log lines. */
  correlationId: string;
  /** Optional reply-to address (e.g. the user who made the change). */
  replyTo?: { address: string; displayName?: string };
  /** Optional trustee id, logged alongside the ACS messageId so a bounce alert can be traced back to a trustee. */
  trusteeId?: string;
};

export type TrusteeChangeComparison = {
  /** Sub-property name, e.g. "Email", "Website". Omit for single-value fields. */
  propertyName?: string;
  /** Previous value. Empty string for newly-added fields. */
  before: string;
  /** New value. Empty string for cleared fields. */
  after: string;
};

export type TrusteeChangeField = {
  /** Display label shown in the email row header, e.g. "Public Contact", "Zoom Info". */
  label: string;
  /** One entry per changed sub-property. Single-value fields have exactly one entry. */
  comparisons: TrusteeChangeComparison[];
  /** Routing category — drives recipient resolution. */
  category: RoutingCategory;
  /** Template grouping. */
  section: 'appointment' | 'meeting';
  /** True for fields whose values are comma/semicolon-separated lists that should render stacked. */
  stackValues?: boolean;
};

/** One line of the daily digest (name, public contact or Zoom). */
export type TrusteeDigestItem = {
  label: string;
  /**
   * Value at the end of the digest day, even if the item was edited again before the digest
   * ran. Empty string when the item was removed.
   */
  current: string;
  /** Value before the day's first change. Present only when the item changed that day. */
  previous?: string;
};

/** A district the trustee serves and the USTP office that covers it, for the daily digest. */
export type TrusteeDigestOfficeDistrict = {
  /** "Name (Region N)". Absent when the division maps to no USTP office. */
  office?: string;
  district: string;
};

/** One of the trustee's appointments, for the daily digest. */
export type TrusteeDigestAppointment = {
  district: string;
  /** Division names, comma-separated. */
  divisions: string;
  /** Display chapter, such as "11 Subchapter V". */
  chapter: string;
  /** District, Division(s), Chapter, Type, Appt. Date, Status and Status Effective Date. */
  items: TrusteeDigestItem[];
  /** Names of the people who changed or added the appointment that day, in order of first edit. */
  changedBy: string[];
  /** Added that day: every item carries an empty previous value. */
  added: boolean;
};

/** The trustee's whole name, public contact and Zoom entry, for the daily digest (CAMS-989, CAMS-990). */
export type TrusteeChangeDigest = {
  /** YYYY-MM-DD: the Eastern calendar day the changes were made. */
  day: string;
  zoom: TrusteeDigestItem[];
  publicContact: TrusteeDigestItem[];
  /** Office and district pairs from active appointments, known offices first. */
  offices: TrusteeDigestOfficeDistrict[];
  /** Distinct chapters of active appointments. Display only; routing reads TrusteeChangeSet.chapters. */
  chapters: AppointmentChapterType[];
  /** Active appointments, ordered by region, office, district, then chapter. */
  appointments: TrusteeDigestAppointment[];
  /** Names of the people who edited the Zoom entry that day, in order of first edit. Empty when it did not change. */
  zoomChangedBy: string[];
  /** Names of the people who edited the name or public contact that day, in order of first edit. Empty when they did not change. */
  publicContactChangedBy: string[];
};

export type TrusteeChangeSet = {
  trusteeId: string;
  trusteeName: string;
  /** Never empty when emitted — callers MUST short-circuit if no fields changed. */
  fields: TrusteeChangeField[];
  /** Distinct chapters used for routing, read from the trustee's appointments; undefined when no appointments exist. */
  chapters?: AppointmentChapterType[];
  /** When set, overrides the default subject line. Used by appointment notifications. */
  subjectOverride?: string;
  /** The user who made the change. */
  author?: { name: string; email?: string };
  /** ISO 8601 UTC timestamp of when the change was saved. */
  changedAt?: string;
  /** Full URL to the trustee profile page in CAMS. Omitted if frontend URL is not configured. */
  profileLink?: string;
  /**
   * When set, the email is the daily Zoom digest: it renders this instead of the field
   * comparisons and always goes to the 341 Meeting Oversight list, ignoring fields and chapters.
   */
  digest?: TrusteeChangeDigest;
};
