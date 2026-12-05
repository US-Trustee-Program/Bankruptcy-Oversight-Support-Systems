/**
 * Pure normalization primitives for comparing a legacy-system (DXTR/ACMS) trustee identity field
 * against a CAMS trustee's own field - name, address, phone, email. Every current consumer is
 * backend: the match pipeline itself (trustee-match.helpers.ts re-exports these), and
 * compare-trustee-profiles.ts's data-quality report (phone/email only). Normalizing here never
 * changes what is shown to a user - callers always display the original, unnormalized value
 * alongside this comparison's result.
 */

/**
 * Normalizes a name by trimming whitespace and collapsing multiple spaces.
 * This is the canonical normalization function for trustee name matching.
 *
 * @param name - The raw name to normalize.
 * @returns The trimmed, whitespace-collapsed name.
 */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/**
 * Removes any parenthetical annotation from a name, wherever it appears - court-office codes
 * ("(SV)", "(ND)"), role markers ("(TR)", "(MON)"), or a mid-name nickname ("(Bill)").
 * Example: "John J. (Johnny) Doe Jr." -> "John J. Doe Jr."
 *
 * @param name - The name to strip.
 * @returns The name with every parenthetical annotation removed.
 */
export function stripParentheticalAnnotations(name: string): string {
  return name
    .replace(/ ?\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Removes a trailing trustee-role marker: " Trustee" or "-Trustee" (case-insensitive).
 * Example: "John R. Doe-Trustee" -> "John R. Doe".
 * Deliberately does NOT strip a bare trailing " tr"/"Tr" - indistinguishable from a real name
 * ending in a token that looks like "Tr", and over-strips in practice ("John Doe Tr" -> "John
 * Doe"). A name relying on that convention falls through to human verification instead.
 *
 * @param name - The name to strip.
 * @returns The name with a trailing trustee-role marker removed, if present.
 */
export function stripTrusteeRoleSuffix(name: string): string {
  return name
    .trim()
    .replace(/(?:\s+trustee|-trustee)$/i, '')
    .trim();
}

/**
 * Removes a trailing chapter/subchapter annotation, e.g. " - Ch 11 SubV" or " -SBRA V".
 * Example: "John P. Doe -SBRA V" -> "John P. Doe".
 *
 * @param name - The name to strip.
 * @returns The name with a trailing chapter/subchapter annotation removed, if present.
 */
export function stripChapterAnnotation(name: string): string {
  return name
    .trim()
    .replace(/\s*-\s*ch(?:apter)?\.?\s*\d+\s*(?:sub\s*v)?$/i, '')
    .replace(/\s*-\s*sbra\s*v$/i, '')
    .trim();
}

/**
 * Removes trailing source-system artifacts: a "_\d+" suffix (e.g. "_13") or a bare trailing
 * apostrophe left behind by an upstream export (e.g. "Soule'").
 * Example: "John M. Doe_13" -> "John M. Doe".
 *
 * @param name - The name to strip.
 * @returns The name with trailing source-system artifacts removed, if present.
 */
export function stripSourceSystemArtifacts(name: string): string {
  return name
    .replace(/_\d+\s*$/, '')
    .replace(/'\s*$/, '')
    .trim();
}

/**
 * Normalizes a trailing generational suffix (Jr, Sr, II, III, IV) so that formatting differences
 * (a preceding comma, a trailing period) don't prevent two names from comparing equal.
 * Example: "John Doe Jr." and "John Doe, Jr." both normalize to "John Doe Jr".
 * Does NOT bridge a suffix present on only one side (e.g. "John Doe" vs "John Doe, Jr.") - that
 * gap is a genuine content difference, not a formatting one.
 *
 * @param name - The name to normalize.
 * @returns The name with its generational suffix normalized, if present.
 */
export function normalizeGenerationalSuffix(name: string): string {
  return name.trim().replace(/,?\s+(Jr|Sr|II|III|IV)\.?$/i, ' $1');
}

/**
 * Final normalization pass for name-matching comparison: lowercases, drops apostrophes, converts
 * periods and hyphens to spaces (so "M.A." and "M. A." converge, and "Jean-Pierre" splits into
 * separate words), and collapses whitespace.
 * Example: "John D ODoe" and "John D. O'Doe" both normalize to "john d odoe".
 *
 * @param name - The name to normalize.
 * @returns The lowercased, punctuation-stripped name.
 */
export function stripNamePunctuation(name: string): string {
  return name.toLowerCase().replaceAll("'", '').replace(/[.-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Orchestrates the normalization pipeline used to compare a legacy-system trustee name against a
 * CAMS trustee's own stored name. Order matters - outermost/most specific annotations are
 * stripped first, generic punctuation last. Distinct from normalizeName, which is used unchanged
 * for query construction and write paths.
 *
 * @param name - The name to normalize for matching.
 * @returns The fully normalized name, ready for equality comparison.
 */
export function normalizeNameForMatching(name: string): string {
  return stripNamePunctuation(
    normalizeGenerationalSuffix(
      stripSourceSystemArtifacts(
        stripChapterAnnotation(stripTrusteeRoleSuffix(stripParentheticalAnnotations(name))),
      ),
    ),
  );
}

/**
 * Common USPS street-suffix, secondary-unit-designator, and directional abbreviations
 * encountered in trustee office addresses. Scoped to what's plausible for a law office address,
 * not the full USPS Publication 28 standard. Expanding to full word form means "St"/"Street" and
 * "Ste"/"Suite" share tokens instead of comparing as unrelated. Keys are matched as whole tokens
 * only, so this never mis-expands an abbreviation embedded inside a longer word.
 */
const ADDRESS_ABBREVIATIONS: Record<string, string> = {
  st: 'street',
  ave: 'avenue',
  blvd: 'boulevard',
  dr: 'drive',
  rd: 'road',
  ln: 'lane',
  ct: 'court',
  pl: 'place',
  ste: 'suite',
  apt: 'apartment',
  fl: 'floor',
  bldg: 'building',
  pkwy: 'parkway',
  n: 'north',
  s: 'south',
  e: 'east',
  w: 'west',
};

/** Unit designators (post-expansion) that already convey the same thing a bare "#" marker does. */
const UNIT_DESIGNATOR_WORDS = new Set(['suite', 'apartment', 'floor', 'unit', 'room']);

/**
 * Normalizes a single address line (or lines already joined into one string) for comparison:
 * lowercases, strips punctuation, expands common USPS street-suffix/unit/directional
 * abbreviations (see ADDRESS_ABBREVIATIONS) token-by-token, resolves a bare "#" unit marker (see
 * below), and collapses whitespace. Returns an empty string for undefined/blank input.
 *
 * "#" is handled separately from the abbreviation map: expanding it to "suite" unconditionally
 * would double up when the line already spells out a unit designator ("Suite #4" would otherwise
 * become "suite suite 4"). A "#" is dropped when the preceding token already expanded to a unit
 * designator (see UNIT_DESIGNATOR_WORDS), and expanded to "suite" only when it stands alone.
 *
 * Example: "123 Main St., Suite #4" -> "123 main street suite 4".
 * Example: "123 Main St. #4" -> "123 main street suite 4".
 * Example: "P.O. Box 51067" -> "po box 51067" (same as "PO Box 51067").
 *
 * @param line - The address line to normalize; undefined/blank returns ''.
 * @returns The normalized address line.
 */
export function normalizeAddressLine(line?: string): string {
  if (!line) return '';

  const withoutPunctuation = line
    .toLowerCase()
    // "P.O." has to collapse to "po" before the generic punctuation strip below runs, or its
    // periods leave "p" and "o" as separate 1-character tokens instead of one token equal to
    // "PO" Box's own "po" - the same PO box would otherwise never match itself.
    .replace(/\bp\.?\s*o\.?\b/g, 'po ')
    .replaceAll('#', ' # ')
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!withoutPunctuation) return '';

  const tokens = withoutPunctuation
    .split(' ')
    .map((token) => ADDRESS_ABBREVIATIONS[token] ?? token);

  const resolved: string[] = [];
  for (const token of tokens) {
    if (token === '#') {
      const previous = resolved.at(-1);
      if (!previous || !UNIT_DESIGNATOR_WORDS.has(previous)) resolved.push('suite');
      continue;
    }
    resolved.push(token);
  }

  return resolved.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Strips everything but digits and takes the last 10 - tolerates an inconsistently present
 * leading country-code digit (e.g. a leading "1"). Also reused by compare-trustee-profiles.ts's
 * normalizeForComparison for the trustee data-quality report's own phone-field comparison, so the
 * two never diverge on what counts as "the same phone number".
 *
 * @param phone - The phone string to normalize.
 * @returns The last 10 digits, or '' when fewer than 10 digits remain (too short/garbled to
 * usefully compare).
 */
export function normalizePhoneDigits(phone?: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/**
 * Trims and lowercases for case/whitespace-insensitive comparison.
 *
 * @param email - The email to normalize.
 * @returns The trimmed, lowercased email, or '' for a blank/whitespace-only or missing value.
 */
export function normalizeEmail(email?: string): string {
  return (email ?? '').trim().toLowerCase();
}
