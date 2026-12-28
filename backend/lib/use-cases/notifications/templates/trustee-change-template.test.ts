import {
  TrusteeChangeDigest,
  TrusteeChangeField,
  TrusteeChangeSet,
} from '@common/cams/notifications';
import { compileTrusteeChangeTemplate } from './trustee-change-template';

function buildChangeSet(
  fields: TrusteeChangeField[],
  overrides: Partial<TrusteeChangeSet> = {},
): TrusteeChangeSet {
  return {
    trusteeId: 'trustee-1',
    trusteeName: 'Henry Green',
    fields,
    chapters: ['7'],
    ...overrides,
  };
}

describe('compileTrusteeChangeTemplate', () => {
  describe('subject', () => {
    test('uses the un-escaped trustee name', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Public Email',
              comparisons: [{ before: 'a@b.test', after: 'c@d.test' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { trusteeName: 'Smith & Co' },
        ),
      );

      expect(result.subject).toBe('Trustee Information Changed: Smith & Co (Chapter 7)');
    });

    test('uses the default subject when subjectOverride is not set', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Public Email',
            comparisons: [{ before: 'a@b.test', after: 'c@d.test' }],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      expect(result.subject).toBe('Trustee Information Changed: Henry Green (Chapter 7)');
    });

    test('uses subjectOverride when provided', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Chapter',
              comparisons: [{ before: '7', after: '11 Subchapter V' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { subjectOverride: 'Trustee Appointment Changed: Henry Green' },
        ),
      );

      expect(result.subject).toBe('Trustee Appointment Changed: Henry Green (Chapter 7)');
    });

    test('strips CRLF from subjectOverride to prevent header injection', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Chapter',
              comparisons: [{ before: '7', after: '11' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { subjectOverride: 'Appointment Changed\r\nBcc: attacker@evil.test' },
        ),
      );

      expect(result.subject).toBe('Appointment Changed  Bcc: attacker@evil.test (Chapter 7)');
      expect(result.subject).not.toContain('\r');
      expect(result.subject).not.toContain('\n');
    });

    test('omits the chapter suffix when no chapters are known', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Public Email',
              comparisons: [{ before: 'a@b.test', after: 'c@d.test' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { chapters: undefined },
        ),
      );

      expect(result.subject).toBe('Trustee Information Changed: Henry Green');
    });

    test('joins multiple chapters with a comma', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Public Email',
              comparisons: [{ before: 'a@b.test', after: 'c@d.test' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { chapters: ['7', '11-subchapter-v'] },
        ),
      );

      expect(result.subject).toBe(
        'Trustee Information Changed: Henry Green (Chapters 7, 11 Subchapter V)',
      );
    });

    test('pluralizes "Chapter(s)" consistently between subject and body', () => {
      const fields: TrusteeChangeField[] = [
        {
          label: 'Public Email',
          comparisons: [{ before: 'a@b.test', after: 'c@d.test' }],
          category: 'profile',
          section: 'appointment',
        },
      ];

      const single = compileTrusteeChangeTemplate(buildChangeSet(fields, { chapters: ['7'] }));
      expect(single.subject).toContain('(Chapter 7)');
      expect(single.text).toContain('Chapter: 7');

      const multiple = compileTrusteeChangeTemplate(
        buildChangeSet(fields, { chapters: ['7', '11'] }),
      );
      expect(multiple.subject).toContain('(Chapters 7, 11)');
      expect(multiple.text).toContain('Chapters: 7, 11');
    });

    test('appends a 341 Meeting Update marker when meeting fields changed', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Zoom Link',
              comparisons: [{ before: 'https://zoom.us/old', after: 'https://zoom.us/new' }],
              category: 'zoom-341',
              section: 'meeting',
            },
          ],
          { chapters: undefined },
        ),
      );

      expect(result.subject).toBe('Trustee Information Changed: Henry Green (341 Meeting Update)');
    });

    test('includes both chapter and meeting marker for a mixed change', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Name',
            comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
            category: 'profile',
            section: 'appointment',
          },
          {
            label: 'Zoom Link',
            comparisons: [{ before: 'https://zoom.us/old', after: 'https://zoom.us/new' }],
            category: 'zoom-341',
            section: 'meeting',
          },
        ]),
      );

      expect(result.subject).toBe(
        'Trustee Information Changed: Henry Green (Chapter 7, 341 Meeting Update)',
      );
    });
  });

  describe('html', () => {
    test('renders multiple appointment rows for a multi-field profile change', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Name',
            comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
            category: 'profile',
            section: 'appointment',
          },
          {
            label: 'Public Email',
            comparisons: [{ before: 'a@b.test', after: 'c@d.test' }],
            category: 'profile',
            section: 'appointment',
          },
          {
            label: 'Software',
            comparisons: [{ before: 'OldSoft', after: 'NewSoft' }],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      const rowCount = (result.html.match(/class="change-row"/g) ?? []).length;
      expect(rowCount).toBe(3);
      expect(result.html).toContain('Name');
      expect(result.html).toContain('Public Email');
      expect(result.html).toContain('Software');
    });

    test('renders comma-separated stackValues fields as multiple <div> lines', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Division(s)',
            comparisons: [
              { before: 'Manhattan, Queens', after: 'Brooklyn, Queens, Staten Island' },
            ],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
        ]),
      );

      expect(result.html).toContain(
        '<div style="margin: 0; padding: 0;">Brooklyn</div><div style="margin: 0; padding: 0;">Queens</div><div style="margin: 0; padding: 0;">Staten Island</div>',
      );
      expect(result.html).toContain(
        '<div style="margin: 0; padding: 0;">Manhattan</div><div style="margin: 0; padding: 0;">Queens</div>',
      );
    });

    test('renders semicolon-separated and bracketed stackValues fields as multiple <div> lines', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Division(s)',
            comparisons: [{ before: '[Manhattan; Queens]', after: '[Brooklyn; Staten Island]' }],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
        ]),
      );

      expect(result.html).toContain(
        '<div style="margin: 0; padding: 0;">Brooklyn</div><div style="margin: 0; padding: 0;">Staten Island</div>',
      );
      expect(result.html).toContain(
        '<div style="margin: 0; padding: 0;">Manhattan</div><div style="margin: 0; padding: 0;">Queens</div>',
      );
    });

    test('renders a single-item stackValues field without propertyName as plain escaped text', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Division(s)',
            comparisons: [{ before: 'Manhattan', after: 'Brooklyn' }],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
        ]),
      );

      expect(result.html).not.toContain('<div style="margin: 0; padding: 0;">');
      expect(result.html).toContain('Manhattan');
      expect(result.html).toContain('Brooklyn');
    });

    test('renders a comparison with propertyName as a bold label', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Public Contact',
            comparisons: [
              {
                propertyName: 'Website',
                before: 'https://old.example.com',
                after: 'https://new.example.com',
              },
            ],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      expect(result.html).toContain('<strong>Website:</strong> https://old.example.com');
      expect(result.html).toContain('<strong>Website:</strong> https://new.example.com');
    });

    test('renders multiple comparisons in a single row when they share a label', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Public Contact',
            comparisons: [
              { propertyName: 'Email', before: 'old@example.com', after: 'new@example.com' },
              { propertyName: 'Website', before: 'https://old.com', after: 'https://new.com' },
            ],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      const rowCount = (result.html.match(/class="change-row"/g) ?? []).length;
      expect(rowCount).toBe(1);
      expect(result.html).toContain('<strong>Email:</strong> old@example.com');
      expect(result.html).toContain('<strong>Email:</strong> new@example.com');
      expect(result.html).toContain('<strong>Website:</strong> https://old.com');
      expect(result.html).toContain('<strong>Website:</strong> https://new.com');
    });

    test('escapes HTML special characters in field values', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Public Email',
            comparisons: [{ before: '', after: '<script>alert(1)</script>' }],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      expect(result.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(result.html).not.toContain('<script>alert(1)</script>');
    });

    test('escapes HTML special characters in the trustee name in the body', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Public Email',
              comparisons: [{ before: '', after: 'x@y.test' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { trusteeName: 'Smith <b>&</b> Co' },
        ),
      );

      expect(result.html).toContain("Trustee Smith &lt;b&gt;&amp;&lt;/b&gt; Co's information");
      expect(result.html).not.toContain('Smith <b>&</b> Co');
    });

    test('appointment section is omitted when only meeting fields changed', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Zoom Link',
            comparisons: [{ before: 'https://zoom.us/old', after: 'https://zoom.us/new' }],
            category: 'zoom-341',
            section: 'meeting',
          },
        ]),
      );

      expect(result.html).toContain('Zoom Link');
      expect(result.html).not.toContain('Appointment Information');
    });
  });

  describe('text (plaintext fallback)', () => {
    test('renders Label: before -> after for a single profile change', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Public Email',
            comparisons: [{ before: 'old@example.test', after: 'new@example.test' }],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      expect(result.text).toBe(
        [
          "Trustee Henry Green's information has changed.",
          'Chapter: 7',
          '',
          'Appointment Information',
          'Public Email: old@example.test -> new@example.test',
        ].join('\n'),
      );
    });

    test('adds a chapter line to the plaintext body when chapters are known', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Public Email',
              comparisons: [{ before: 'old@example.test', after: 'new@example.test' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { chapters: ['7', '11-subchapter-v'] },
        ),
      );

      expect(result.text).toContain('Chapters: 7, 11 Subchapter V');
    });

    test('omits the chapter line from the plaintext body when no chapters are known', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet(
          [
            {
              label: 'Public Email',
              comparisons: [{ before: 'old@example.test', after: 'new@example.test' }],
              category: 'profile',
              section: 'appointment',
            },
          ],
          { chapters: undefined },
        ),
      );

      expect(result.text).not.toContain('Chapter');
    });

    test('omits the meeting section when no meeting fields are present', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Name',
            comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      expect(result.text).not.toContain('341 Meeting Information');
    });

    test('omits the appointment section when no appointment fields are present', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Zoom Link',
            comparisons: [{ before: 'https://zoom.us/old', after: 'https://zoom.us/new' }],
            category: 'zoom-341',
            section: 'meeting',
          },
        ]),
      );

      expect(result.text).not.toContain('Appointment Information');
      expect(result.text).toContain('341 Meeting Information');
      expect(result.text).toContain('Zoom Link: https://zoom.us/old -> https://zoom.us/new');
    });

    test('renders both sections when both have changes', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Name',
            comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
            category: 'profile',
            section: 'appointment',
          },
          {
            label: 'Zoom Link',
            comparisons: [{ before: 'https://zoom.us/old', after: 'https://zoom.us/new' }],
            category: 'zoom-341',
            section: 'meeting',
          },
        ]),
      );

      expect(result.text).toContain('Appointment Information');
      expect(result.text).toContain('Name: Henry Green -> Henry G. Green');
      expect(result.text).toContain('341 Meeting Information');
      expect(result.text).toContain('Zoom Link: https://zoom.us/old -> https://zoom.us/new');
    });

    test('flattens stacked-multivalue cells to comma-separated for plaintext', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Division(s)',
            comparisons: [
              { before: 'Manhattan, Queens', after: 'Brooklyn, Queens, Staten Island' },
            ],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
        ]),
      );

      expect(result.text).toContain(
        'Division(s): Manhattan, Queens -> Brooklyn, Queens, Staten Island',
      );
    });

    test('flattens semicolon-separated and bracketed cells to comma-separated for plaintext', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Division(s)',
            comparisons: [{ before: '[Manhattan; Queens]', after: '[Brooklyn; Staten Island]' }],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
        ]),
      );

      expect(result.text).toContain('Division(s): Manhattan, Queens -> Brooklyn, Staten Island');
    });

    test('leaves single-item stackValues field as-is in plaintext', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Division(s)',
            comparisons: [{ before: 'Manhattan', after: 'Brooklyn' }],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
        ]),
      );

      expect(result.text).toContain('Division(s): Manhattan -> Brooklyn');
    });

    test('renders propertyName in plaintext as PropertyName: value', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Public Contact',
            comparisons: [
              { propertyName: 'Email', before: 'old@example.test', after: 'new@example.test' },
              { propertyName: 'Website', before: 'https://old.com', after: 'https://new.com' },
            ],
            category: 'profile',
            section: 'appointment',
          },
        ]),
      );

      expect(result.text).toContain(
        'Public Contact: Email: old@example.test -> Email: new@example.test',
      );
      expect(result.text).toContain(
        'Public Contact: Website: https://old.com -> Website: https://new.com',
      );
    });
  });

  describe('snapshot', () => {
    test('matches the rendered HTML for a representative multi-field change', () => {
      const result = compileTrusteeChangeTemplate(
        buildChangeSet([
          {
            label: 'Name',
            comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
            category: 'profile',
            section: 'appointment',
          },
          {
            label: 'Division(s)',
            comparisons: [
              { before: 'Manhattan, Queens', after: 'Brooklyn, Queens, Staten Island' },
            ],
            category: 'profile',
            section: 'appointment',
            stackValues: true,
          },
          {
            label: 'Zoom Link',
            comparisons: [
              { before: 'https://zoom.us/j/1234567890', after: 'https://zoom.us/j/9876543210' },
            ],
            category: 'zoom-341',
            section: 'meeting',
          },
        ]),
      );

      expect(result.html).toMatchSnapshot();
    });
  });

  describe('author and profile link section', () => {
    const baseChangeSet: TrusteeChangeSet = {
      trusteeId: 'trustee-1',
      trusteeName: 'Henry Green',
      fields: [
        {
          label: 'Name',
          comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
          category: 'profile',
          section: 'appointment',
        },
      ],
    };

    test('renders author name and email in the footer when author is provided', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'Alex Rivera', email: 'alex@ustp.test' },
        changedAt: '2026-06-26T14:30:00.000Z',
      });

      expect(result.html).toContain(
        'Changed by Alex Rivera (alex@ustp.test) on 06/26/2026 2:30 PM UTC',
      );
    });

    test('renders author name without email when email is undefined', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'Alex Rivera' },
        changedAt: '2026-06-26T14:30:00.000Z',
      });

      expect(result.html).toContain('Changed by Alex Rivera on 06/26/2026 2:30 PM UTC');
      expect(result.html).not.toContain('(');
    });

    test('renders profile link when profileLink is provided', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'Alex Rivera', email: 'alex@ustp.test' },
        changedAt: '2026-06-26T14:30:00.000Z',
        profileLink: 'https://cams.ustp.gov/trustees/trustee-1',
      });

      expect(result.html).toContain('href="https://cams.ustp.gov/trustees/trustee-1"');
      expect(result.html).toContain('View Trustee Profile in CAMS');
    });

    test('omits profile link paragraph when profileLink is undefined', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'Alex Rivera', email: 'alex@ustp.test' },
        changedAt: '2026-06-26T14:30:00.000Z',
      });

      expect(result.html).toContain(
        'Changed by Alex Rivera (alex@ustp.test) on 06/26/2026 2:30 PM UTC',
      );
      expect(result.html).not.toContain('View Trustee Profile');
    });

    test('omits entire author section when author is undefined', () => {
      const result = compileTrusteeChangeTemplate(baseChangeSet);

      expect(result.html).not.toContain('Changed by');
      expect(result.html).not.toContain('View Trustee Profile');
    });

    test('escapes HTML in author name and email', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: '<script>alert(1)</script>', email: 'x"@y.com' },
        changedAt: '2026-06-26T14:30:00.000Z',
      });

      expect(result.html).toContain('&lt;script&gt;');
      expect(result.html).toContain('&quot;');
      expect(result.html).not.toContain('<script>alert');
    });

    test('plaintext includes author and link when both are provided', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'Alex Rivera', email: 'alex@ustp.test' },
        changedAt: '2026-06-26T14:30:00.000Z',
        profileLink: 'https://cams.ustp.gov/trustees/trustee-1',
      });

      expect(result.text).toContain(
        'Changed by Alex Rivera (alex@ustp.test) on 06/26/2026 2:30 PM UTC',
      );
      expect(result.text).toContain('View profile: https://cams.ustp.gov/trustees/trustee-1');
    });

    test('plaintext omits author line when author is undefined', () => {
      const result = compileTrusteeChangeTemplate(baseChangeSet);

      expect(result.text).not.toContain('Changed by');
      expect(result.text).not.toContain('View profile');
    });

    test('does not leak the placeholder token for an author name containing "$&"', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'A$&B' },
      });

      expect(result.html).toContain('Changed by A$&amp;B');
      expect(result.html).not.toContain('{{author_section}}');
    });

    test('does not duplicate the preceding template for an author name containing "$`"', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'X$`Y' },
      });

      expect(result.html).toContain('Changed by X$`Y');
      expect(result.html.match(/<!DOCTYPE html>/g)?.length).toBe(1);
    });

    test('does not collapse a doubled "$$" in an author name', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: 'Cost$$100' },
      });

      expect(result.html).toContain('Changed by Cost$$100');
    });

    test('does not leak the placeholder token when escaping an apostrophe manufactures a "$&" pattern', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        author: { name: "P$'Q" },
      });

      expect(result.html).toContain('Changed by P$&#39;Q');
      expect(result.html).not.toContain('{{author_section}}');
    });

    test('does not treat "$" sequences in the trustee name as replace() substitution patterns', () => {
      const result = compileTrusteeChangeTemplate({
        ...baseChangeSet,
        trusteeName: 'A$&B',
      });

      expect(result.html).toContain("Trustee A$&amp;B's information has changed.");
    });
  });

  describe('daily trustee change summary (CAMS-989, CAMS-990)', () => {
    const zoomField: TrusteeChangeField = {
      label: 'Zoom Info',
      comparisons: [{ propertyName: 'Meeting ID', before: '111', after: '333' }],
      category: 'zoom-341',
      section: 'meeting',
    };

    function buildDigest(overrides: Partial<TrusteeChangeDigest> = {}): TrusteeChangeSet {
      return buildChangeSet([zoomField], {
        chapters: undefined,
        digest: {
          day: '2026-12-07',
          zoom: [
            { label: 'Link', current: 'https://zoom.us/j/333' },
            { label: 'Phone', current: '', previous: '555-555-0000' },
            { label: 'Meeting ID', current: '333', previous: '111' },
            { label: 'Passcode', current: '9876543210' },
            { label: 'Account Email', current: 'zoom@example.test' },
          ],
          publicContact: [
            { label: 'Name', current: 'Henry Green' },
            { label: 'Address', current: '1 Main St\nSpringfield, IL, 62701' },
            { label: 'Phone', current: '555-555-1234' },
            { label: 'Email', current: 'henry@example.test' },
          ],
          offices: [
            { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
            { office: 'Wilmington (Region 3)', district: 'District of Delaware' },
          ],
          chapters: ['7', '11-subchapter-v', '13'],
          zoomChangedBy: ['Natarajan, Priya'],
          publicContactChangedBy: [],
          appointments: [
            {
              district: 'District of Delaware',
              divisions: 'Wilmington',
              chapter: '11 Subchapter V',
              items: [
                { label: 'District', current: 'District of Delaware' },
                { label: 'Division(s)', current: 'Wilmington' },
                { label: 'Chapter', current: '11 Subchapter V' },
                { label: 'Type', current: 'Pool' },
                { label: 'Appt. Date', current: '03/01/2024' },
                { label: 'Status', current: 'Active' },
                { label: 'Status Effective Date', current: '03/01/2024' },
              ],
              changedBy: [],
              added: false,
            },
          ],
          ...overrides,
        },
      });
    }

    /** The HTML from a section's heading to the next section heading (or the end). */
    function sectionHtml(html: string, section: string): string {
      const start = html.indexOf(`>${section}</h2>`);
      expect(start).toBeGreaterThan(-1);
      const next = html.indexOf('</h2>', start + section.length + 6);
      return html.slice(start, next === -1 ? undefined : next);
    }

    /** The cells (<td> or <th>), whole, of the row for `label` in `section`. */
    function rowCells(html: string, section: string, label: string): string[] {
      const sectionPart = sectionHtml(html, section);
      const labelAt = sectionPart.search(new RegExp(`<t[dh][^>]*>${label}</t[dh]>`));
      expect(labelAt).toBeGreaterThan(-1);
      const row = sectionPart.slice(
        sectionPart.lastIndexOf('<tr', labelAt),
        sectionPart.indexOf('</tr>', labelAt),
      );
      return [...row.matchAll(/<t([dh])[^>]*>[\s\S]*?<\/t\1>/g)].map((match) => match[0]);
    }

    /** The cell contents of a row, with tags removed. */
    function rowText(html: string, section: string, label: string): string[] {
      return rowCells(html, section, label).map((cell) =>
        cell.replace(/<br>/g, '\n').replace(/<[^>]+>/g, ''),
      );
    }

    test('subject is the daily trustee change summary for the trustee', () => {
      const { subject, html } = compileTrusteeChangeTemplate(buildDigest());

      expect(subject).toBe('Daily Trustee Change Summary: Henry Green');
      expect(html).toContain('<title>Daily Trustee Change Summary</title>');
    });

    test('strips line breaks from the subject and the plain-text opening', () => {
      const changeSet = { ...buildDigest(), trusteeName: 'Henry\r\nGreen' };

      const { subject, text } = compileTrusteeChangeTemplate(changeSet);

      expect(subject).toBe('Daily Trustee Change Summary: Henry  Green');
      expect(text.split('\n')[0]).toBe(
        "Changes to trustee Henry  Green's information on Monday, December 7, 2026.",
      );
    });

    test('opens with the trustee and the long date of the day, then the time window', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const opening = 'information on Monday, December 7, 2026.';
      const window =
        'This summary covers changes made from 12:00 AM through 11:59 PM Eastern time. Each item is shown as it stood at the end of the day.';
      expect(html).toContain(`Changes to trustee Henry Green&#39;s ${opening}`);
      expect(html).toContain(window);
      expect(text.split('\n').slice(0, 2)).toEqual([
        `Changes to trustee Henry Green's ${opening}`,
        window,
      ]);
    });

    test('escapes HTML in the trustee name', () => {
      const changeSet = { ...buildDigest(), trusteeName: '<b>Henry</b> & Co' };

      const { html } = compileTrusteeChangeTemplate(changeSet);

      expect(html).toContain('Changes to trustee &lt;b&gt;Henry&lt;/b&gt; &amp; Co&#39;s');
      expect(html).not.toContain('<b>Henry</b>');
    });

    test('lists the chapters with their display names, or None', () => {
      const listed = compileTrusteeChangeTemplate(buildDigest());
      const none = compileTrusteeChangeTemplate(buildDigest({ chapters: [] }));

      expect(listed.html).toContain('Chapters: 7, 11 Subchapter V, 13');
      expect(listed.text).toContain('\nChapters: 7, 11 Subchapter V, 13\n');
      expect(none.html).toContain('Chapters: None');
      expect(none.text).toContain('\nChapters: None\n');
    });

    test('lists each office with the district it serves', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toContain('Offices and districts');
      expect(html).toContain('Manhattan (Region 2): Southern District of New York');
      expect(text).toContain(
        '\nOffices and districts\nManhattan (Region 2): Southern District of New York\nWilmington (Region 3): District of Delaware\n',
      );
    });

    test('lists a district with no office as office unknown', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({ offices: [{ district: 'District of the Virgin Islands' }] }),
      );

      expect(html).toContain('Office unknown: District of the Virgin Islands');
      expect(text).toContain('\nOffice unknown: District of the Virgin Islands\n');
    });

    test('says None when there are no offices or districts', () => {
      const { text } = compileTrusteeChangeTemplate(buildDigest({ offices: [] }));

      expect(text).toContain('\nOffices and districts\nNone\n');
    });

    test('escapes HTML in office and district names', () => {
      const { html } = compileTrusteeChangeTemplate(
        buildDigest({ offices: [{ office: '<b>Office</b>', district: '<i>District</i>' }] }),
      );

      expect(html).toContain('&lt;b&gt;Office&lt;/b&gt;: &lt;i&gt;District&lt;/i&gt;');
      expect(html).not.toContain('<b>Office</b>');
    });

    test('counts the changes and lists the changed items of each changed section', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({
          publicContact: [
            { label: 'Name', current: 'Henry Green' },
            { label: 'Email', current: 'new@example.test', previous: 'old@example.test' },
          ],
        }),
      );

      expect(html).toContain('3 changes on 12/07/2026');
      expect(html).toContain('<strong>341 Meeting Information:</strong> Phone, Meeting ID');
      expect(html).toContain('<strong>Public Contact Information:</strong> Email');
      expect(text).toContain(
        '\n3 changes on 12/07/2026\n341 Meeting Information: Phone, Meeting ID\nPublic Contact Information: Email\n',
      );
    });

    test('leaves an unchanged section out of the change summary and counts one change as singular', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({ zoom: [{ label: 'Passcode', current: '2', previous: '1' }] }),
      );

      expect(html).toContain('1 change on 12/07/2026');
      expect(html).not.toContain('<strong>Public Contact Information:</strong>');
      expect(text).toContain('\n1 change on 12/07/2026\n341 Meeting Information: Passcode\n\n');
    });

    test('explains how changed information is marked', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toContain(
        'Changed information is shown in bold and marked with a pencil icon (✎). Everything else is shown for reference.',
      );
      expect(text).toContain(
        '\nChanged information is marked (changed). Everything else is shown for reference.\n',
      );
    });

    test('shows the sections in order: 341 meeting information, then public contact', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html.indexOf('>341 Meeting Information</h2>')).toBeLessThan(
        html.indexOf('>Public Contact Information</h2>'),
      );
      expect(text.indexOf('\n341 MEETING INFORMATION\n')).toBeLessThan(
        text.indexOf('\nPUBLIC CONTACT INFORMATION\n'),
      );
    });

    test('shows the appointments between the legend and the 341 meeting information', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const appointmentsAt = html.indexOf('>Appointments</h2>');
      expect(appointmentsAt).toBeGreaterThan(html.indexOf('Changed information is shown in bold'));
      expect(appointmentsAt).toBeLessThan(html.indexOf('>341 Meeting Information</h2>'));
      expect(text.indexOf('\nAPPOINTMENTS\n')).toBeLessThan(
        text.indexOf('\n341 MEETING INFORMATION\n'),
      );
    });

    test('shows each appointment under a heading of its district, divisions and chapter', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const heading = 'District of Delaware, Wilmington: Chapter 11 Subchapter V';
      const block = html.slice(
        html.indexOf(`>${heading}</h3>`),
        html.indexOf('>341 Meeting Information</h2>'),
      );
      expect(block).toContain('No changes on 12/07/2026.');
      expect(block).toMatch(/<td[^>]*>Status Effective Date<\/td>\s*<td[^>]*>03\/01\/2024<\/td>/);
      expect(block).not.toContain('>Previous</th>');
      expect(text).toContain(
        `\nAPPOINTMENTS\n\n${heading}\nNo changes on 12/07/2026.\nDistrict: District of Delaware\nDivision(s): Wilmington\n`,
      );
    });

    test('escapes HTML in appointment headings', () => {
      const { html } = compileTrusteeChangeTemplate(
        buildDigest({
          appointments: [
            {
              district: '<b>D</b>',
              divisions: 'W',
              chapter: '7',
              items: [],
              changedBy: [],
              added: false,
            },
          ],
        }),
      );

      expect(html).toContain('&lt;b&gt;D&lt;/b&gt;, W: Chapter 7');
    });

    describe('appointment changes (Slice 4)', () => {
      const resigned = {
        district: 'Southern District of New York',
        divisions: 'Manhattan',
        chapter: '11 Subchapter V',
        items: [
          { label: 'District', current: 'Southern District of New York' },
          { label: 'Division(s)', current: 'Manhattan' },
          { label: 'Chapter', current: '11 Subchapter V' },
          { label: 'Type', current: 'Pool' },
          { label: 'Appt. Date', current: '03/01/2024' },
          { label: 'Status', current: 'Resigned', previous: 'Active' },
          { label: 'Status Effective Date', current: '12/07/2026', previous: '03/01/2024' },
        ],
        changedBy: ['Natarajan, Priya'],
        added: false,
      };
      const added = {
        district: 'Southern District of New York',
        divisions: 'White Plains',
        chapter: '7',
        items: [
          { label: 'District', current: 'Southern District of New York', previous: '' },
          { label: 'Division(s)', current: 'White Plains', previous: '' },
          { label: 'Chapter', current: '7', previous: '' },
          { label: 'Type', current: 'Panel', previous: '' },
          { label: 'Appt. Date', current: '12/07/2026', previous: '' },
          { label: 'Status', current: 'Active', previous: '' },
          { label: 'Status Effective Date', current: '12/07/2026', previous: '' },
        ],
        changedBy: ['Bell, Marcus'],
        added: true,
      };
      const changedDigest = () =>
        buildDigest({
          zoom: [{ label: 'Passcode', current: '2', previous: '1' }],
          appointments: [added, resigned],
        });

      function blockHtml(html: string, heading: string): string {
        const start = html.indexOf(`>${heading}</h3>`);
        expect(start).toBeGreaterThan(-1);
        const bodyStart = start + heading.length + 6;
        const next = html.slice(bodyStart).search(/<\/h[23]>/);
        return html.slice(start, bodyStart + next);
      }

      test('a changed appointment shows its previous values and who changed it', () => {
        const { html, text } = compileTrusteeChangeTemplate(changedDigest());

        const block = blockHtml(
          html,
          'Southern District of New York, Manhattan: Chapter 11 Subchapter V',
        );
        expect(block).toContain('Changes made by Natarajan, Priya on 12/07/2026.');
        expect(block).toContain('>Previous</th>');
        expect(block).toContain('&#9998;');
        expect(text).toContain(
          '\nSouthern District of New York, Manhattan: Chapter 11 Subchapter V\nChanges made by Natarajan, Priya on 12/07/2026.\n',
        );
        expect(text).toContain('\nStatus (changed): Resigned (previous: Active)\n');
      });

      test('an added appointment says who added it and shows None as every previous value', () => {
        const { html, text } = compileTrusteeChangeTemplate(changedDigest());

        const block = blockHtml(html, 'Southern District of New York, White Plains: Chapter 7');
        expect(block).toContain('Added by Bell, Marcus on 12/07/2026.');
        expect(block.match(/&#9998;/g)).toHaveLength(7);
        expect(block.match(/<em>None<\/em>/g)).toHaveLength(7);
        expect(text).toContain('\nType (changed): Panel (previous: None)\n');
      });

      test('the summary lists each changed appointment with its divisions before the other sections', () => {
        const { html, text } = compileTrusteeChangeTemplate(changedDigest());

        expect(html).toContain('4 changes on 12/07/2026');
        expect(html).toContain(
          '<strong>Appointments, Southern District of New York, White Plains: Chapter 7:</strong> Added',
        );
        expect(html).toContain(
          '<strong>Appointments, Southern District of New York, Manhattan: Chapter 11 Subchapter V:</strong> Status, Status Effective Date',
        );
        expect(text).toContain(
          '\n4 changes on 12/07/2026\nAppointments, Southern District of New York, White Plains: Chapter 7: Added\nAppointments, Southern District of New York, Manhattan: Chapter 11 Subchapter V: Status, Status Effective Date\n341 Meeting Information: Passcode\n',
        );
      });

      test('escapes HTML in appointment summary lines', () => {
        const { html } = compileTrusteeChangeTemplate(
          buildDigest({ appointments: [{ ...resigned, district: '<b>D</b>' }] }),
        );

        expect(html).toContain('<strong>Appointments, &lt;b&gt;D&lt;/b&gt;, Manhattan');
      });
    });

    test('says when the trustee has no active appointments', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest({ appointments: [] }));

      expect(html).toContain('No active appointments.');
      expect(text).toContain('\nAPPOINTMENTS\nNo active appointments.\n');
    });

    test('a changed item is bold and marked with the pencil, with its previous value', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const cells = rowCells(html, '341 Meeting Information', 'Meeting ID');
      expect(cells[0]).toContain('&#9998;');
      expect(cells[0]).toContain('aria-label="Changed"');
      expect(cells.slice(1).every((cell) => cell.includes('font-weight: bold'))).toBe(true);
      expect(rowText(html, '341 Meeting Information', 'Meeting ID')).toEqual([
        '&#9998;',
        'Meeting ID',
        '333',
        '111',
      ]);
      expect(text).toContain('\nMeeting ID (changed): 333 (previous: 111)\n');
    });

    test('a changed section has a Current and Previous header', () => {
      const { html } = compileTrusteeChangeTemplate(buildDigest());

      const zoomSection = sectionHtml(html, '341 Meeting Information');
      expect(zoomSection).toContain('>Current</th>');
      expect(zoomSection).toContain('>Previous</th>');
    });

    test('a changed section is a data table that screen readers can read by header', () => {
      const { html } = compileTrusteeChangeTemplate(buildDigest());

      const zoomSection = sectionHtml(html, '341 Meeting Information');
      const table = zoomSection.slice(zoomSection.indexOf('<table'));
      expect(table.slice(0, table.indexOf('>'))).not.toContain('role="presentation"');
      expect(table).toMatch(/<th scope="col"[^>]*>Current<\/th>/);
      expect(table).toMatch(/<th scope="col"[^>]*>Previous<\/th>/);
      expect(rowCells(html, '341 Meeting Information', 'Meeting ID')[1]).toMatch(
        /^<th scope="row"/,
      );
    });

    test('a section with no changes stays a layout table', () => {
      const { html } = compileTrusteeChangeTemplate(buildDigest());

      const contactSection = sectionHtml(html, 'Public Contact Information');
      const table = contactSection.slice(contactSection.indexOf('<table'));
      expect(table.slice(0, table.indexOf('>'))).toContain('role="presentation"');
      expect(contactSection).not.toContain('<th');
    });

    test('an unchanged item in a changed section is gray, unmarked and has no previous value', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const cells = rowCells(html, '341 Meeting Information', 'Passcode');
      expect(cells.slice(1).every((cell) => cell.includes('color: #565c65'))).toBe(true);
      expect(rowText(html, '341 Meeting Information', 'Passcode')).toEqual([
        '',
        'Passcode',
        '9876543210',
        '',
      ]);
      expect(text).toContain('\nPasscode: 9876543210\n');
    });

    test('a section with no changes says so and lists its values for reference only', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const contactSection = sectionHtml(html, 'Public Contact Information');
      expect(contactSection).toContain('No changes on 12/07/2026.');
      expect(contactSection).not.toContain('>Previous</th>');
      expect(contactSection).not.toContain('&#9998;');
      expect(rowText(html, 'Public Contact Information', 'Name')).toEqual(['Name', 'Henry Green']);
      expect(text).toContain(
        '\nPUBLIC CONTACT INFORMATION\nNo changes on 12/07/2026.\nName: Henry Green\n',
      );
    });

    test('a changed section names who changed it and when', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(sectionHtml(html, '341 Meeting Information')).toContain(
        'Changes made by Natarajan, Priya on 12/07/2026.',
      );
      expect(text).toContain(
        '\n341 MEETING INFORMATION\nChanges made by Natarajan, Priya on 12/07/2026.\nLink: ',
      );
    });

    test.each([
      [['Natarajan, Priya', 'Bell, Marcus'], 'Natarajan, Priya and Bell, Marcus'],
      [
        ['Natarajan, Priya', 'Bell, Marcus', 'Lee, Jordan'],
        'Natarajan, Priya, Bell, Marcus and Lee, Jordan',
      ],
    ])('joins several names: %j', (names, joined) => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest({ zoomChangedBy: names }));

      expect(html).toContain(`Changes made by ${joined} on 12/07/2026.`);
      expect(text).toContain(`Changes made by ${joined} on 12/07/2026.`);
    });

    test('names who changed the public contact information', () => {
      const { html } = compileTrusteeChangeTemplate(
        buildDigest({
          publicContact: [
            { label: 'Email', current: 'b@example.test', previous: 'a@example.test' },
          ],
          publicContactChangedBy: ['Lee, Jordan'],
        }),
      );

      expect(sectionHtml(html, 'Public Contact Information')).toContain(
        'Changes made by Lee, Jordan on 12/07/2026.',
      );
    });

    test('escapes HTML in the names of who made the changes', () => {
      const { html } = compileTrusteeChangeTemplate(buildDigest({ zoomChangedBy: ['<b>Eve</b>'] }));

      expect(html).toContain('Changes made by &lt;b&gt;Eve&lt;/b&gt; on 12/07/2026.');
    });

    test('a removed item says Removed in bold italics', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowCells(html, '341 Meeting Information', 'Phone')[2]).toContain(
        '<strong><em>Removed</em></strong>',
      );
      expect(text).toContain('\nPhone (changed): Removed (previous: 555-555-0000)\n');
    });

    test('an added item has None as its previous value', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({ zoom: [{ label: 'Passcode', current: '999', previous: '' }] }),
      );

      expect(rowCells(html, '341 Meeting Information', 'Passcode')[3]).toContain('<em>None</em>');
      expect(text).toContain('\nPasscode (changed): 999 (previous: None)\n');
    });

    test('an empty item that did not change says None in italics', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({ zoom: [{ label: 'Account Email', current: '' }] }),
      );

      expect(rowCells(html, '341 Meeting Information', 'Account Email')[1]).toContain(
        '<em>None</em>',
      );
      expect(text).toContain('\nAccount Email: None\n');
    });

    test('a multi-line address shows each line on its own line', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowText(html, 'Public Contact Information', 'Address')[1]).toBe(
        '1 Main St\nSpringfield, IL, 62701',
      );
      expect(text).toContain('\nAddress: 1 Main St\nSpringfield, IL, 62701\n');
    });

    test('links web addresses and email addresses', () => {
      const { html } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowCells(html, '341 Meeting Information', 'Link')[2]).toContain(
        '<a href="https://zoom.us/j/333" style="color: #005ea2; text-decoration: underline;">https://zoom.us/j/333</a>',
      );
      expect(rowCells(html, 'Public Contact Information', 'Email')[1]).toContain(
        '<a href="mailto:henry@example.test"',
      );
    });

    test('does not link a value that is not a web or email address', () => {
      const { html } = compileTrusteeChangeTemplate(
        buildDigest({
          zoom: [
            { label: 'Link', current: 'javascript:alert(1)' },
            { label: 'Account Email', current: 'not an email' },
          ],
        }),
      );

      expect(sectionHtml(html, '341 Meeting Information')).not.toContain('<a ');
    });

    test.each(['a@b.co?bcc=x', 'a@b.co?subject=hi', 'a@b.co,c'])(
      'does not link an email address that would add recipients: %s',
      (value) => {
        const { html } = compileTrusteeChangeTemplate(
          buildDigest({ zoom: [{ label: 'Account Email', current: value }] }),
        );

        expect(sectionHtml(html, '341 Meeting Information')).not.toContain('<a ');
      },
    );

    test('escapes HTML in values', () => {
      const { html } = compileTrusteeChangeTemplate(
        buildDigest({ zoom: [{ label: 'Link', current: '<b>x</b>', previous: '<i>' }] }),
      );

      expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
      expect(html).toContain('&lt;i&gt;');
      expect(html).not.toContain('<b>x</b>');
    });

    test('includes the profile link when present', () => {
      const changeSet = { ...buildDigest(), profileLink: 'https://cams.test/trustees/trustee-1' };

      const { html, text } = compileTrusteeChangeTemplate(changeSet);

      expect(html).toContain('href="https://cams.test/trustees/trustee-1"');
      expect(html).toContain('View Trustee Profile in CAMS');
      expect(text).toContain('View Trustee Profile in CAMS: https://cams.test/trustees/trustee-1');
    });

    test('matches snapshot', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toMatchSnapshot();
      expect(text).toMatchSnapshot();
    });
  });
});
