import {
  TrusteeChangeDigest,
  TrusteeChangeField,
  TrusteeChangeSet,
  TrusteeDigestItem,
} from '@common/cams/notifications';
import { formatChapterType } from '@common/cams/trustees';
import { TRUSTEE_CHANGE_TEMPLATE, TRUSTEE_ZOOM_DIGEST_TEMPLATE } from './trustee-change.template';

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

function formatDigestDay(day: string): string {
  const [year, month, date] = day.split('-');
  return `${month}/${date}/${year}`;
}

function wasRemoved(item: TrusteeDigestItem): boolean {
  return !item.current && item.previous !== undefined;
}

function wasAdded(item: TrusteeDigestItem): boolean {
  return item.previous === '' && !!item.current;
}

function digestCellHtml(value: string): string {
  return escapeHtml(value).replace(/\n/g, '<br>');
}

function digestRow(item: TrusteeDigestItem): string {
  const current = wasRemoved(item) ? '<em>Removed</em>' : digestCellHtml(item.current);
  const previous =
    item.previous === undefined
      ? ''
      : wasAdded(item)
        ? '<em>None</em>'
        : digestCellHtml(item.previous);
  return `
                                <tr class="digest-row">
                                    <td width="200" style="border-bottom: 1px solid #000000; font-weight: bold; padding: 8px; width: 200px; min-width: 200px; max-width: 200px;">${escapeHtml(item.label)}</td>
                                    <td width="50%" style="border-bottom: 1px solid #000000; padding: 8px;">${current}</td>
                                    <td width="50%" style="border-bottom: 1px solid #000000; padding: 8px;">${previous}</td>
                                </tr>`;
}

function digestTextLine(item: TrusteeDigestItem): string {
  const current = wasRemoved(item) ? '(removed)' : item.current;
  const previous =
    item.previous === undefined ? '' : ` (previous: ${wasAdded(item) ? 'none' : item.previous})`;
  return `${item.label}: ${current}${previous}`;
}

function compileDigest(changeSet: TrusteeChangeSet, digest: TrusteeChangeDigest): CompiledTemplate {
  const day = formatDigestDay(digest.day);
  const offices = digest.offices.length ? digest.offices.join(', ') : 'Office unknown';
  const chapters = digest.chapters.length
    ? digest.chapters.map(formatChapterType).join(', ')
    : 'None';
  const profileLinkSection = changeSet.profileLink
    ? `<tr>
                        <td style="padding-top: 10px;">
                            <p style="margin: 0; font-size: 13px;"><a href="${escapeHtml(changeSet.profileLink)}" style="color: #005ea2;">View Trustee Profile in CAMS</a></p>
                        </td>
                    </tr>`
    : '';

  const html = TRUSTEE_ZOOM_DIGEST_TEMPLATE.replace('{{trustee_name}}', () =>
    escapeHtml(changeSet.trusteeName),
  )
    .replace('{{day}}', () => escapeHtml(day))
    .replace('{{offices}}', () => escapeHtml(offices))
    .replace('{{chapters}}', () => escapeHtml(chapters))
    .replace('{{zoom_rows}}', () => digest.zoom.map(digestRow).join(''))
    .replace('{{public_contact_rows}}', () => digest.publicContact.map(digestRow).join(''))
    .replace('{{profile_link_section}}', () => profileLinkSection);

  const safeName = changeSet.trusteeName.replace(/[\r\n]/g, ' ');
  const lines = [
    `Trustee ${safeName}'s Local Section 341 meeting information has changed.`,
    `Changes made on ${day} (Eastern time).`,
    `Offices: ${offices}`,
    `Chapters: ${chapters}`,
    '',
    '341 Meeting Information',
    ...digest.zoom.map(digestTextLine),
    '',
    'Public Contact Information',
    ...digest.publicContact.map(digestTextLine),
  ];
  if (changeSet.profileLink) {
    lines.push('', `View profile: ${changeSet.profileLink}`);
  }

  return {
    subject: `Local Section 341 Meeting Information Change: ${safeName}`,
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
