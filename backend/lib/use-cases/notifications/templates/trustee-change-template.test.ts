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

  describe('daily Zoom digest (CAMS-989)', () => {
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
          offices: ['Manhattan (Region 2)', 'Wilmington (Region 3)'],
          chapters: ['7', '11-subchapter-v', '13'],
          ...overrides,
        },
      });
    }

    /** The cells of the row for `label` in `section`: [label, current, previous]. */
    function rowFor(html: string, section: string, label: string): string[] {
      const sectionStart = html.indexOf(`>${section}</h2>`);
      expect(sectionStart).toBeGreaterThan(-1);
      const sectionHtml = html.slice(sectionStart);
      const start = sectionHtml.indexOf(`>${label}</td>`);
      expect(start).toBeGreaterThan(-1);
      const rowStart = sectionHtml.lastIndexOf('<tr', start);
      const row = sectionHtml.slice(rowStart, sectionHtml.indexOf('</tr>', start));
      return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1]);
    }

    test('subject names the trustee and says Local Section 341 meeting information changed', () => {
      const result = compileTrusteeChangeTemplate(buildDigest());

      expect(result.subject).toBe('Local Section 341 Meeting Information Change: Henry Green');
    });

    test('title and heading say the Local Section 341 meeting information changed, not only Zoom', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toContain('<title>Local Section 341 Meeting Information Change</title>');
      const heading = "Trustee Henry Green's Local Section 341 meeting information has changed.";
      expect(html).toContain(heading);
      expect(text.split('\n')[0]).toBe(heading);
      expect(html).not.toContain('Zoom information');
      expect(text).not.toContain('Zoom information');
    });

    test('strips line breaks from the subject and the plain-text heading', () => {
      const changeSet = { ...buildDigest(), trusteeName: 'Henry\r\nGreen' };

      const { subject, text } = compileTrusteeChangeTemplate(changeSet);

      expect(subject).toBe('Local Section 341 Meeting Information Change: Henry  Green');
      expect(text.split('\n')[0]).toBe(
        "Trustee Henry  Green's Local Section 341 meeting information has changed.",
      );
    });

    test('escapes HTML in the trustee name in the heading', () => {
      const changeSet = { ...buildDigest(), trusteeName: '<b>Henry</b> & Co' };

      const { html } = compileTrusteeChangeTemplate(changeSet);

      expect(html).toContain(
        "Trustee &lt;b&gt;Henry&lt;/b&gt; &amp; Co's Local Section 341 meeting information has changed.",
      );
      expect(html).not.toContain('<b>Henry</b>');
    });

    test('a changed item shows its current and previous values', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowFor(html, '341 Meeting Information', 'Meeting ID')).toEqual([
        'Meeting ID',
        '333',
        '111',
      ]);
      expect(text).toContain('Meeting ID: 333 (previous: 111)');
    });

    test('an unchanged item shows its current value and no previous value', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowFor(html, '341 Meeting Information', 'Link')).toEqual([
        'Link',
        'https://zoom.us/j/333',
        '',
      ]);
      expect(text).toContain('Link: https://zoom.us/j/333\n');
    });

    test('a removed item shows its previous value and no current value', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowFor(html, '341 Meeting Information', 'Phone')).toEqual([
        'Phone',
        '<em>Removed</em>',
        '555-555-0000',
      ]);
      expect(text).toContain('Phone: (removed) (previous: 555-555-0000)');
    });

    test('an added item shows its current value and None as the previous value', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({ zoom: [{ label: 'Passcode', current: '999', previous: '' }] }),
      );

      expect(rowFor(html, '341 Meeting Information', 'Passcode')).toEqual([
        'Passcode',
        '999',
        '<em>None</em>',
      ]);
      expect(text).toContain('Passcode: 999 (previous: none)');
    });

    test('a multi-line address shows each line on its own line', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({
          publicContact: [{ label: 'Address', current: '1 Main St\nSpringfield, IL, 62701' }],
        }),
      );

      expect(rowFor(html, 'Public Contact Information', 'Address')[1]).toBe(
        '1 Main St<br>Springfield, IL, 62701',
      );
      expect(text).toContain('Address: 1 Main St\nSpringfield, IL, 62701');
    });

    test('an item that is empty and did not change is blank, not removed', () => {
      const { html, text } = compileTrusteeChangeTemplate(
        buildDigest({ zoom: [{ label: 'Account Email', current: '' }] }),
      );

      expect(rowFor(html, '341 Meeting Information', 'Account Email')).toEqual([
        'Account Email',
        '',
        '',
      ]);
      expect(text).toContain('Account Email: \n');
    });

    test('shows the passcode in full', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowFor(html, '341 Meeting Information', 'Passcode')[1]).toBe('9876543210');
      expect(text).toContain('Passcode: 9876543210');
    });

    test('lists every public contact item', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(rowFor(html, 'Public Contact Information', 'Address')[1]).toBe(
        '1 Main St<br>Springfield, IL, 62701',
      );
      expect(rowFor(html, 'Public Contact Information', 'Email')[1]).toBe('henry@example.test');
      expect(text).toContain('Public Contact Information\nName: Henry Green\n');
    });

    test('names the Eastern day the changes were made', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toContain('Changes made on 12/07/2026 (Eastern time).');
      expect(text.split('\n')[1]).toBe('Changes made on 12/07/2026 (Eastern time).');
    });

    test('lists the USTP offices after the day line', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      const officesLine = 'Offices: Manhattan (Region 2), Wilmington (Region 3)';
      expect(html).toContain(officesLine);
      expect(html.indexOf(officesLine)).toBeGreaterThan(html.indexOf('Changes made on'));
      expect(text).toContain(`(Eastern time).\n${officesLine}\n`);
    });

    test('says the office is unknown when there are no offices', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest({ offices: [] }));

      expect(html).toContain('Offices: Office unknown');
      expect(text).toContain('Offices: Office unknown\n');
    });

    test('lists the chapters with their display names', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toContain('Chapters: 7, 11 Subchapter V, 13');
      expect(text).toContain(
        'Offices: Manhattan (Region 2), Wilmington (Region 3)\nChapters: 7, 11 Subchapter V, 13\n',
      );
    });

    test('says None when there are no chapters', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest({ chapters: [] }));

      expect(html).toContain('Chapters: None');
      expect(text).toContain('Chapters: None\n');
    });

    test('escapes HTML in office names', () => {
      const { html } = compileTrusteeChangeTemplate(
        buildDigest({ offices: ['<b>Office</b> (Region 2)'] }),
      );

      expect(html).toContain('Offices: &lt;b&gt;Office&lt;/b&gt; (Region 2)');
      expect(html).not.toContain('<b>Office</b>');
    });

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
      expect(text).toContain('View profile: https://cams.test/trustees/trustee-1');
    });

    test('matches snapshot', () => {
      const { html, text } = compileTrusteeChangeTemplate(buildDigest());

      expect(html).toMatchSnapshot();
      expect(text).toMatchSnapshot();
    });
  });
});
