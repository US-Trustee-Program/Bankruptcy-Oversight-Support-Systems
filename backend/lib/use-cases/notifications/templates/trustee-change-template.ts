import {
  TrusteeChangeDigest,
  TrusteeChangeField,
  TrusteeChangeSet,
  TrusteeDigestItem,
  TrusteeDigestOfficeDistrict,
} from '@common/cams/notifications';
import { formatChapterType } from '@common/cams/trustees';
import { TRUSTEE_CHANGE_TEMPLATE, TRUSTEE_DAILY_DIGEST_TEMPLATE } from './trustee-change.template';

export type CompiledTemplate = {
  subject: string;
  html: string;
  text: string;
};

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

const STACK_ITEM_STYLE = 'margin: 0; padding: 0;';

function splitListValue(value: string): string[] {
  return value
    .replace(/[[\]]/g, '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function formatCellValue(
  value: string,
  propertyName: string | undefined,
  shouldStack: boolean,
): string {
  if (!value) return '';

  if (propertyName) {
    return `<div style="${STACK_ITEM_STYLE}"><strong>${escapeHtml(propertyName)}:</strong> ${escapeHtml(value)}</div>`;
  }

  if (shouldStack) {
    const items = splitListValue(value);
    if (items.length > 1) {
      return items
        .map((item) => `<div style="${STACK_ITEM_STYLE}">${escapeHtml(item)}</div>`)
        .join('');
    }
  }

  return escapeHtml(value);
}

function buildChangedAtSuffix(iso?: string): string {
  return iso ? ` on ${formatTimestamp(iso)}` : '';
}

function chapterWord(chapters: NonNullable<TrusteeChangeSet['chapters']>): string {
  return chapters.length > 1 ? 'Chapters' : 'Chapter';
}

function formatChapterList(chapters: NonNullable<TrusteeChangeSet['chapters']>): string {
  return chapters.map(formatChapterType).join(', ');
}

function formatChapterLabel(chapters: TrusteeChangeSet['chapters']): string | undefined {
  if (!chapters || chapters.length === 0) return undefined;
  return `${chapterWord(chapters)}: ${formatChapterList(chapters)}`;
}

function generateRow(field: TrusteeChangeField): string {
  const shouldStack = field.stackValues ?? false;
  const beforeCell = field.comparisons
    .map((c) => formatCellValue(c.before, c.propertyName, shouldStack))
    .filter(Boolean)
    .join('');
  const afterCell = field.comparisons
    .map((c) => formatCellValue(c.after, c.propertyName, shouldStack))
    .filter(Boolean)
    .join('');

  return `
                                <tr class="change-row">
                                    <td width="200" style="border-bottom: 1px solid #000000; font-weight: bold; padding: 8px; width: 200px; min-width: 200px; max-width: 200px;">${escapeHtml(field.label)}</td>
                                    <td width="50%" style="border-bottom: 1px solid #000000; padding: 8px;">${beforeCell}</td>
                                    <td width="50%" style="border-bottom: 1px solid #000000; padding: 8px;">${afterCell}</td>
                                </tr>`;
}

function compileRows(fields: TrusteeChangeField[]): string {
  return fields.map(generateRow).join('');
}

function formatPlaintextValue(
  value: string,
  propertyName: string | undefined,
  shouldStack: boolean,
): string {
  if (!value) return value;
  if (propertyName) return `${propertyName}: ${value}`;
  if (shouldStack) {
    const items = splitListValue(value);
    return items.length > 1 ? items.join(', ') : value;
  }
  return value;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return iso;
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = date.getUTCDate().toString().padStart(2, '0');
  const year = date.getUTCFullYear();
  const rawHours = date.getUTCHours();
  const minutes = date.getUTCMinutes().toString().padStart(2, '0');
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const hours = rawHours % 12 || 12;
  return `${month}/${day}/${year} ${hours}:${minutes} ${ampm} UTC`;
}

function buildPlaintext(changeSet: TrusteeChangeSet): string {
  const safeName = changeSet.trusteeName.replace(/[\r\n]/g, ' ');
  const lines: string[] = [`Trustee ${safeName}'s information has changed.`];

  const chapterLabel = formatChapterLabel(changeSet.chapters);
  if (chapterLabel) {
    lines.push(chapterLabel);
  }

  const appointmentFields = changeSet.fields.filter((f) => f.section === 'appointment');
  const meetingFields = changeSet.fields.filter((f) => f.section === 'meeting');

  if (appointmentFields.length > 0) {
    lines.push('', 'Appointment Information');
    for (const field of appointmentFields) {
      const shouldStack = field.stackValues ?? false;
      for (const c of field.comparisons) {
        const before = formatPlaintextValue(c.before, c.propertyName, shouldStack);
        const after = formatPlaintextValue(c.after, c.propertyName, shouldStack);
        lines.push(`${field.label}: ${before} -> ${after}`);
      }
    }
  }

  if (meetingFields.length > 0) {
    lines.push('', '341 Meeting Information');
    for (const field of meetingFields) {
      const shouldStack = field.stackValues ?? false;
      for (const c of field.comparisons) {
        const before = formatPlaintextValue(c.before, c.propertyName, shouldStack);
        const after = formatPlaintextValue(c.after, c.propertyName, shouldStack);
        lines.push(`${field.label}: ${before} -> ${after}`);
      }
    }
  }

  if (changeSet.author) {
    const emailPart = changeSet.author.email ? ` (${changeSet.author.email})` : '';
    const timePart = buildChangedAtSuffix(changeSet.changedAt);
    lines.push('', `Changed by ${changeSet.author.name}${emailPart}${timePart}`);
    if (changeSet.profileLink) {
      lines.push(`View profile: ${changeSet.profileLink}`);
    }
  }

  return lines.join('\n');
}

function stripTrailingWhitespace(html: string): string {
  return html
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n');
}

function renderSection(sectionHtml: string, rows: string): string {
  if (!rows) return '';
  return sectionHtml;
}

function buildChapterLineHtml(changeSet: TrusteeChangeSet): string {
  const label = formatChapterLabel(changeSet.chapters);
  if (!label) return '';
  return `\n                            <p style="margin: 4px 0 0 0; font-size: 14px; color: #000000;">${escapeHtml(label)}</p>`;
}

function buildAuthorSection(changeSet: TrusteeChangeSet): string {
  if (!changeSet.author) return '';

  const name = escapeHtml(changeSet.author.name);
  const emailDisplay = changeSet.author.email ? ` (${escapeHtml(changeSet.author.email)})` : '';
  const timestamp = escapeHtml(buildChangedAtSuffix(changeSet.changedAt));

  const profileLinkHtml = changeSet.profileLink
    ? `\n                            <p style="margin: 0; font-size: 13px;"><a href="${escapeHtml(changeSet.profileLink)}" style="color: #005ea2;">View Trustee Profile in CAMS</a></p>`
    : '';

  return `<tr>
                        <td style="padding-top: 10px;">
                            <p style="margin: 0 0 8px 0; font-size: 13px; color: #333333;">Changed by ${name}${emailDisplay}${timestamp}</p>${profileLinkHtml}
                        </td>
                    </tr>`;
}

export function buildUndeliverableAdminHtml(
  originalRecipient: string,
  originalHtml: string,
): string {
  return (
    `<p>The trustee change notification below failed to deliver to <strong>${escapeHtml(originalRecipient)}</strong>. ` +
    `The original message content is reproduced below for review. Be sure this information is forwarded on to OO.</p>` +
    `<hr>${originalHtml}`
  );
}

export function buildUndeliverableAdminText(
  originalRecipient: string,
  originalText: string,
): string {
  return (
    `The trustee change notification below failed to deliver to ${originalRecipient}. ` +
    `The original message content is reproduced below for review. Be sure this information is forwarded on to OO.\n\n---\n\n${originalText}`
  );
}

function buildSubjectContextSuffix(changeSet: TrusteeChangeSet): string {
  const parts: string[] = [];

  if (changeSet.chapters && changeSet.chapters.length > 0) {
    parts.push(`${chapterWord(changeSet.chapters)} ${formatChapterList(changeSet.chapters)}`);
  }

  if (changeSet.fields.some((field) => field.section === 'meeting')) {
    parts.push('341 Meeting Update');
  }

  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

// Daily trustee change summary (CAMS-989, CAMS-990), laid out per the UX design in Figma file
// OubYAz6uvkjIRjG9ClKj9w, section "Web authors email updates".

const DIGEST_WINDOW =
  'This summary covers changes made from 12:00 AM through 11:59 PM Eastern time. Each item is shown as it stood at the end of the day.';
const DIGEST_LEGEND =
  'Changed information is shown in bold and marked with a pencil icon (✎). Everything else is shown for reference.';
const DIGEST_TEXT_LEGEND =
  'Changed information is marked (changed). Everything else is shown for reference.';

const INK = '#1b1b1b';
const GRAY = '#565c65';
const META_STYLE = 'margin: 0; font-size: 15px; line-height: 22px; color: #757575;';
const PARAGRAPH_STYLE = 'margin: 0 0 4px 0;';
const LINK_STYLE = 'color: #005ea2; text-decoration: underline;';
const CELL_STYLE = `border-bottom: 1px solid ${INK}; padding: 10px 6px; text-align: left; vertical-align: top;`;
const PENCIL = `<span role="img" aria-label="Changed" style="color: #005ea2; font-weight: normal;">&#9998;</span>`;
const LEGEND_PENCIL = `<span aria-hidden="true" style="color: #005ea2;">&#9998;</span>`;

type DigestSection = {
  title: string;
  /** The title of the section's line in the change summary. */
  summaryTitle: string;
  items: TrusteeDigestItem[];
  changedBy: string[];
  added?: boolean;
};

function formatDigestDay(day: string): string {
  const [year, month, date] = day.split('-');
  return `${month}/${date}/${year}`;
}

function formatDigestLongDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "A", "A and B", "A, B and C". */
function joinNames(names: string[]): string {
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : (names[0] ?? '');
}

/** The line under a section heading: who changed it and when, or that it did not change. */
function sectionMeta(section: DigestSection, day: string): string | undefined {
  if (!section.items.some(isChanged)) return `No changes on ${day}.`;
  if (section.added && section.changedBy.length) {
    return `Added by ${joinNames(section.changedBy)} on ${day}.`;
  }
  if (section.changedBy.length) return `Changes made by ${joinNames(section.changedBy)} on ${day}.`;
  return undefined;
}

function formatOfficeDistrict({ office, district }: TrusteeDigestOfficeDistrict): string {
  return `${office ?? 'Office unknown'}: ${district}`;
}

function isChanged(item: TrusteeDigestItem): boolean {
  return item.previous !== undefined;
}

function wasRemoved(item: TrusteeDigestItem): boolean {
  return !item.current && isChanged(item);
}

function digestValueHtml(value: string): string {
  if (!value) return '<em>None</em>';
  // An email address with ?, & or , could add recipients or text to a mailto link, so it is not linked.
  if (/^https?:\/\/\S+$/i.test(value) || /^[^\s@?&,]+@[^\s@?&,]+\.[^\s@?&,]+$/.test(value)) {
    const href = value.includes('@') && !/^https?:/i.test(value) ? `mailto:${value}` : value;
    return `<a href="${escapeHtml(href)}" style="${LINK_STYLE}">${escapeHtml(value)}</a>`;
  }
  return escapeHtml(value).replace(/\n/g, '<br>');
}

function digestCurrentHtml(item: TrusteeDigestItem): string {
  return wasRemoved(item) ? '<strong><em>Removed</em></strong>' : digestValueHtml(item.current);
}

function digestCell(content: string, style: string, width?: string): string {
  const widthAttribute = width ? ` width="${width}"` : '';
  return `<td${widthAttribute} style="${CELL_STYLE} ${style}">${content}</td>`;
}

/** The label cell of a comparison row, so screen readers read each value with its item. */
function digestRowHeader(content: string, style: string, width: string): string {
  return `<th scope="row" width="${width}" style="${CELL_STYLE} ${style}">${content}</th>`;
}

function comparisonRow(item: TrusteeDigestItem): string {
  const changed = isChanged(item);
  const style = changed ? `color: ${INK}; font-weight: bold;` : `color: ${GRAY};`;
  const labelStyle = changed ? style : `${style} font-weight: bold;`;
  const previous = changed ? digestValueHtml(item.previous!) : '';
  return `
                                <tr>
                                    ${digestCell(changed ? PENCIL : '', style, '4%')}
                                    ${digestRowHeader(escapeHtml(item.label), labelStyle, '24%')}
                                    ${digestCell(digestCurrentHtml(item), style, '36%')}
                                    ${digestCell(previous, style, '36%')}
                                </tr>`;
}

function referenceRow(item: TrusteeDigestItem): string {
  const style = `color: ${GRAY};`;
  return `
                                <tr>
                                    ${digestCell(escapeHtml(item.label), `${style} font-weight: bold;`, '28%')}
                                    ${digestCell(digestValueHtml(item.current), style, '72%')}
                                </tr>`;
}

const HEADING_STYLES = {
  h2: `margin: 0 0 4px 0; font-size: 18px; line-height: 24px; font-weight: bold; color: ${INK};`,
  h3: `margin: 0 0 4px 0; font-size: 16px; line-height: 22px; font-weight: 600; color: ${INK};`,
};

/** A section or appointment: heading, the line under it, and its table. */
function digestBlockHtml(section: DigestSection, day: string, level: 'h2' | 'h3'): string {
  const changed = section.items.some(isChanged);
  const header = changed
    ? `
                                <tr>
                                    <td width="4%" style="${CELL_STYLE} padding: 8px 6px;">&nbsp;</td>
                                    <td width="24%" style="${CELL_STYLE} padding: 8px 6px;">&nbsp;</td>
                                    <th scope="col" width="36%" style="${CELL_STYLE} padding: 8px 6px; font-weight: bold;">Current</th>
                                    <th scope="col" width="36%" style="${CELL_STYLE} padding: 8px 6px; font-weight: bold;">Previous</th>
                                </tr>`
    : '';
  const metaText = sectionMeta(section, day);
  const meta = metaText ? `<p style="${META_STYLE}">${escapeHtml(metaText)}</p>` : '';
  const rows = section.items.map(changed ? comparisonRow : referenceRow).join('');
  const tableBorder = changed ? '' : ` border-top: 1px solid ${INK};`;
  // A changed section is a data table, so screen readers announce its headers.
  const tableRole = changed ? '' : ' role="presentation"';
  return `
                            <${level} style="${HEADING_STYLES[level]}">${escapeHtml(section.title)}</${level}>
                            ${meta}
                            <table${tableRole} cellspacing="0" cellpadding="0" border="0" width="100%" style="border-collapse: collapse; margin-top: 8px;${tableBorder}">${header}${rows}
                            </table>`;
}

function digestSectionHtml(section: DigestSection, day: string): string {
  return `<tr>
                        <td style="padding-bottom: 28px;">${digestBlockHtml(section, day, 'h2')}
                        </td>
                    </tr>`;
}

function appointmentSections(digest: TrusteeChangeDigest): DigestSection[] {
  return digest.appointments.map((appointment) => ({
    title: `${appointment.district}, ${appointment.divisions}: Chapter ${appointment.chapter}`,
    summaryTitle: `Appointments, ${appointment.district}, ${appointment.divisions}: Chapter ${appointment.chapter}`,
    items: appointment.items,
    changedBy: appointment.changedBy,
    added: appointment.added,
  }));
}

function appointmentsHtml(appointments: DigestSection[], day: string): string {
  const blocks = appointments.length
    ? appointments
        .map(
          (appointment) =>
            `<div style="margin-top: 12px;">${digestBlockHtml(appointment, day, 'h3')}
                            </div>`,
        )
        .join('')
    : `<p style="${META_STYLE}">No active appointments.</p>`;
  return `<tr>
                        <td style="padding-bottom: 28px;">
                            <h2 style="${HEADING_STYLES.h2}">Appointments</h2>
                            ${blocks}
                        </td>
                    </tr>`;
}

function appointmentsText(appointments: DigestSection[], day: string): string[] {
  if (!appointments.length) return ['', 'APPOINTMENTS', 'No active appointments.'];
  return [
    '',
    'APPOINTMENTS',
    ...appointments.flatMap((appointment) => {
      return ['', appointment.title, ...digestItemLines(appointment, day)];
    }),
  ];
}

function digestSectionText(section: DigestSection, day: string): string[] {
  return ['', section.title.toUpperCase(), ...digestItemLines(section, day)];
}

/** A section's line under its heading, then one line per item. */
function digestItemLines(section: DigestSection, day: string): string[] {
  const lines: string[] = [];
  const meta = sectionMeta(section, day);
  if (meta) lines.push(meta);
  for (const item of section.items) {
    const current = wasRemoved(item) ? 'Removed' : item.current || 'None';
    lines.push(
      isChanged(item)
        ? `${item.label} (changed): ${current} (previous: ${item.previous || 'None'})`
        : `${item.label}: ${current}`,
    );
  }
  return lines;
}

function compileDigest(changeSet: TrusteeChangeSet, digest: TrusteeChangeDigest): CompiledTemplate {
  const day = formatDigestDay(digest.day);
  const safeName = changeSet.trusteeName.replace(/[\r\n]/g, ' ');
  const opening = `Changes to trustee ${safeName}'s information on ${formatDigestLongDay(digest.day)}.`;
  const chapters = `Chapters: ${
    digest.chapters.length ? digest.chapters.map(formatChapterType).join(', ') : 'None'
  }`;
  const offices = digest.offices.length ? digest.offices.map(formatOfficeDistrict) : ['None'];
  const sections: DigestSection[] = [
    {
      title: '341 Meeting Information',
      summaryTitle: '341 Meeting Information',
      items: digest.zoom,
      changedBy: digest.zoomChangedBy,
    },
    {
      title: 'Public Contact Information',
      summaryTitle: 'Public Contact Information',
      items: digest.publicContact,
      changedBy: digest.publicContactChangedBy,
    },
  ];
  const appointments = appointmentSections(digest);
  // An added appointment counts as one change, listed as "Added".
  const summaryLines = [...appointments, ...sections]
    .filter((section) => section.items.some(isChanged))
    .map((section) => {
      const labels = section.added
        ? ['Added']
        : section.items.filter(isChanged).map((item) => item.label);
      return { title: section.summaryTitle, labels: labels.join(', '), count: labels.length };
    });
  const changeCount = summaryLines.reduce((total, line) => total + line.count, 0);
  const count = `${changeCount} change${changeCount === 1 ? '' : 's'} on ${day}`;

  const paragraph = (text: string, style = PARAGRAPH_STYLE) =>
    `\n                            <p style="${style}">${escapeHtml(text)}</p>`;
  const where =
    paragraph(chapters, 'margin: 16px 0 4px 0;') +
    paragraph('Offices and districts', 'margin: 16px 0 4px 0; font-weight: bold;') +
    offices.map((line) => paragraph(line)).join('');
  const changeSummary = `
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="border: 1px solid ${INK};">
                                <tr>
                                    <td style="padding: 16px 20px;">
                                        <p style="margin: 0 0 6px 0; font-size: 18px; line-height: 24px; font-weight: bold;">${escapeHtml(count)}</p>${summaryLines
                                          .map(
                                            ({ title, labels }) =>
                                              `\n                                        <p style="margin: 0 0 6px 0;"><strong>${escapeHtml(title)}:</strong> ${escapeHtml(labels)}</p>`,
                                          )
                                          .join('')}
                                    </td>
                                </tr>
                            </table>`;
  const legend = `
                            <p style="margin: 0; font-size: 15px;">${LEGEND_PENCIL} ${escapeHtml(DIGEST_LEGEND)}</p>`;
  const profileLinkSection = changeSet.profileLink
    ? `<tr>
                        <td>
                            <p style="margin: 0;"><a href="${escapeHtml(changeSet.profileLink)}" style="${LINK_STYLE}">View Trustee Profile in CAMS</a></p>
                        </td>
                    </tr>`
    : '';

  const html = TRUSTEE_DAILY_DIGEST_TEMPLATE.replace(
    '{{opening}}',
    () => paragraph(opening) + paragraph(DIGEST_WINDOW),
  )
    .replace('{{where}}', () => where)
    .replace('{{change_summary}}', () => changeSummary)
    .replace('{{legend}}', () => legend)
    .replace('{{sections}}', () =>
      [
        appointmentsHtml(appointments, day),
        ...sections.map((section) => digestSectionHtml(section, day)),
      ].join('\n                    '),
    )
    .replace('{{profile_link_section}}', () => profileLinkSection);

  const lines = [
    opening,
    DIGEST_WINDOW,
    '',
    chapters,
    '',
    'Offices and districts',
    ...offices,
    '',
    count,
    ...summaryLines.map(({ title, labels }) => `${title}: ${labels}`),
    '',
    DIGEST_TEXT_LEGEND,
    ...appointmentsText(appointments, day),
    ...sections.flatMap((section) => digestSectionText(section, day)),
  ];
  if (changeSet.profileLink) {
    lines.push('', `View Trustee Profile in CAMS: ${changeSet.profileLink}`);
  }

  return {
    subject: `Daily Trustee Change Summary: ${safeName}`,
    html: stripTrailingWhitespace(html),
    text: lines.join('\n'),
  };
}

export function compileTrusteeChangeTemplate(changeSet: TrusteeChangeSet): CompiledTemplate {
  if (changeSet.digest) return compileDigest(changeSet, changeSet.digest);

  const appointmentFields = changeSet.fields.filter((f) => f.section === 'appointment');
  const meetingFields = changeSet.fields.filter((f) => f.section === 'meeting');
  const appointmentRows = compileRows(appointmentFields);
  const meetingRows = compileRows(meetingFields);

  const rendered = TRUSTEE_CHANGE_TEMPLATE.replaceAll('{{trustee_name}}', () =>
    escapeHtml(changeSet.trusteeName),
  )
    .replace(
      /<!-- Appointment Information Section -->[\s\S]*?{{appointment_info_rows}}[\s\S]*?<\/td>\s*<\/tr>/,
      (match) =>
        renderSection(
          match.replace('{{appointment_info_rows}}', () => appointmentRows),
          appointmentRows,
        ),
    )
    .replace(
      /<!-- 341 Meeting Information Section -->[\s\S]*?{{meeting_info_rows}}[\s\S]*?<\/td>\s*<\/tr>/,
      (match) =>
        renderSection(
          match.replace('{{meeting_info_rows}}', () => meetingRows),
          meetingRows,
        ),
    )
    .replace('{{chapter_line}}', () => buildChapterLineHtml(changeSet))
    .replace('{{author_section}}', () => buildAuthorSection(changeSet));

  const baseSubject =
    changeSet.subjectOverride ?? `Trustee Information Changed: ${changeSet.trusteeName}`;
  const rawSubject = `${baseSubject}${buildSubjectContextSuffix(changeSet)}`;
  const subject = rawSubject.replace(/[\r\n]/g, ' ');

  return {
    subject,
    html: stripTrailingWhitespace(rendered),
    text: buildPlaintext(changeSet),
  };
}
