import {
  addressMatchStreetCloseness,
  nameMatchQuality,
  ProjectedTrustee,
  rankCandidates,
  ScoreByScorer,
  SerializedCandidate,
  TrusteeSerializedState,
} from '@common/cams/trustee-match-pipeline';
import { CanonicalTrusteeSource } from '@common/cams/dataflow-events';
import { TrusteeMatchSource } from '@common/cams/trustee-match-verification';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { formatPhoneWithExtension } from '@/lib/utils/phone-extension.utils';

export type ComparisonRowKey = 'name' | 'phone' | 'street' | 'city' | 'state' | 'zip' | 'email';

/** The placeholder shown wherever a comparison field has no value. */
export const NOT_PROVIDED = 'Not provided';

export type ComparisonRow = { key: ComparisonRowKey; label: string };

/**
 * A candidate's value for one row; differs is true only when the stored findings show the field
 * was compared and did not match exactly. A field the pipeline could not compare never differs.
 */
export type ComparisonCell = { value?: string; differs: boolean };

export type ComparisonCandidate = {
  trusteeId: string;
  trusteeName: string;
  camsRaw: ProjectedTrustee;
  cells: Record<ComparisonRowKey, ComparisonCell>;
};

/** The trustee a verifier is about to match, with the cells the comparison table shows for it. */
export type SelectedTrustee = Pick<ComparisonCandidate, 'trusteeId' | 'trusteeName' | 'cells'>;

export type TrusteeComparison = {
  rows: ComparisonRow[];
  source: Record<ComparisonRowKey, string | undefined>;
  candidates: ComparisonCandidate[];
};

const ROWS: ComparisonRow[] = [
  { key: 'name', label: 'Name' },
  { key: 'street', label: 'Street' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'zip', label: 'Zip' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
];

function joinStreet(lines: (string | undefined)[]): string | undefined {
  return lines.filter(Boolean).join(', ') || undefined;
}

/**
 * The street on its own line, then city/state/zip on a second line. Either line - or both - is
 * omitted when it has nothing to show, so the table never renders an empty line.
 *
 * @param street - The street address line.
 * @param city - The city.
 * @param state - The state.
 * @param zip - The zip code.
 * @returns The address formatted as one or two display lines.
 */
export function formatAddress(
  street?: string,
  city?: string,
  state?: string,
  zip?: string,
): string[] {
  const cityStateZip = [city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [street, cityStateZip].filter((line): line is string => Boolean(line));
}

/**
 * The sent record's address, for the "Trustee Information Received" table.
 *
 * @param source - The source record's row values.
 * @returns The address formatted as one or two display lines.
 */
export function sourceAddress(source: Record<ComparisonRowKey, string | undefined>): string[] {
  return formatAddress(source.street, source.city, source.state, source.zip);
}

/**
 * A candidate's address, combined from its street/city/state/zip cells for the Potential
 * Matches table. Differs if any of those four fields differs from the source record.
 *
 * @param cells - The candidate's comparison cells.
 * @returns The candidate's address as display lines, and whether any address field differs.
 */
export function candidateAddress(cells: Record<ComparisonRowKey, ComparisonCell>): {
  lines: string[];
  differs: boolean;
} {
  const { street, city, state, zip } = cells;
  return {
    lines: formatAddress(street.value, city.value, state.value, zip.value),
    differs: street.differs || city.differs || state.differs || zip.differs,
  };
}

function isExactGrade(scores: ScoreByScorer, scorer: string): boolean {
  const score = scores[scorer];
  return !score || (score.pass && score.quality === 'exact');
}

/**
 * Like isExactGrade, but for doesNameMatch specifically: goes through the typed accessor instead
 * of reading `.quality` off the untyped ScoreRecord, so a scorer field rename fails to compile
 * here instead of this row silently always differing. A missing record (no name score written)
 * still counts as exact/non-differing, same as isExactGrade - nameMatchQuality can't distinguish
 * that case from a scored-but-failed name, since both return undefined.
 *
 * @param scores - The candidate's stored scores.
 * @returns Whether the name scored as an exact match, or wasn't scored at all.
 */
function isExactNameGrade(scores: ScoreByScorer): boolean {
  return !scores.doesNameMatch || nameMatchQuality(scores) === 'exact';
}

function isPass(scores: ScoreByScorer, scorer: string): boolean {
  const score = scores[scorer];
  return !score || score.pass;
}

function isStreetExact(scores: ScoreByScorer): boolean {
  const closeness = addressMatchStreetCloseness(scores);
  return closeness === undefined || closeness === 1;
}

/**
 * Which rows differ, read from the stored scores. A scorer that wrote no record found nothing to
 * compare (see ScoreByScorer), so its row does not differ.
 *
 * @param scores - The candidate's stored scores.
 * @returns Whether each row differs from the source record.
 */
export function differingRows(scores: ScoreByScorer): Record<ComparisonRowKey, boolean> {
  return {
    name: !isExactNameGrade(scores),
    phone: !isExactGrade(scores, 'doesPhoneMatch'),
    street: !isStreetExact(scores),
    city: !isPass(scores, 'doesCityMatch'),
    state: !isPass(scores, 'doesStateMatch'),
    zip: !isPass(scores, 'doesZipCodeMatch'),
    email: !isPass(scores, 'doesEmailMatch'),
  };
}

type TrusteeContact = Pick<ProjectedTrustee, 'name' | 'address' | 'phone' | 'email'>;

/**
 * A trustee's contact fields, keyed the same way comparison rows are, with no differs flag -
 * shared by toCells (which adds differs for a scored candidate) and by a plain, unscored preview
 * of a trustee nothing has compared yet (e.g. the search modal's live combobox-selection preview,
 * before the verifier has committed to it and triggered real scoring).
 *
 * @param trustee - The trustee whose contact fields to read.
 * @returns The trustee's contact fields, keyed by comparison row.
 */
export function trusteeRowValues(
  trustee: TrusteeContact,
): Record<ComparisonRowKey, string | undefined> {
  const { address } = trustee;
  return {
    name: trustee.name,
    phone: formatPhoneWithExtension(trustee.phone),
    street: joinStreet([address?.address1, address?.address2, address?.address3]),
    city: address?.city,
    state: address?.state,
    zip: address?.zipCode,
    email: trustee.email,
  };
}

function toCells(
  trustee: TrusteeContact,
  differs: Record<ComparisonRowKey, boolean>,
): Record<ComparisonRowKey, ComparisonCell> {
  const values = trusteeRowValues(trustee);
  return Object.fromEntries(
    ROWS.map(({ key }) => [key, { value: values[key], differs: differs[key] }]),
  ) as Record<ComparisonRowKey, ComparisonCell>;
}

/**
 * Converts one scored candidate to its display cells, standalone - e.g. for a trustee just
 * scored on demand (TrusteeMatchModal's manual-search path), without rebuilding the whole
 * TrusteeComparison via buildTrusteeComparison.
 *
 * @param candidate - The scored candidate.
 * @returns The candidate in display-cell form.
 */
export function toCandidate(candidate: SerializedCandidate<ProjectedTrustee>): ComparisonCandidate {
  const { camsRaw, scores } = candidate;
  const cells = toCells(camsRaw, differingRows(scores));
  return { trusteeId: camsRaw.trusteeId, trusteeName: camsRaw.name, camsRaw, cells };
}

const NOTHING_DIFFERS = Object.fromEntries(ROWS.map(({ key }) => [key, false])) as Record<
  ComparisonRowKey,
  boolean
>;

/**
 * The trustee a verifier picked from search. A candidate keeps its stored cells so its markers
 * match the table; any other trustee was never scored, so nothing is marked as differing.
 *
 * @param result - The trustee the verifier picked from search.
 * @param candidates - The task's already-scored candidates.
 * @returns The picked trustee, with cells from a matching candidate if one exists.
 */
export function selectedTrusteeFromSearch(
  result: TrusteeSearchResult,
  candidates: ComparisonCandidate[],
): SelectedTrustee {
  const candidate = candidates.find((c) => c.trusteeId === result.trusteeId);
  if (candidate) {
    const { trusteeId, trusteeName, cells } = candidate;
    return { trusteeId, trusteeName, cells };
  }
  return {
    trusteeId: result.trusteeId,
    trusteeName: result.name,
    cells: toCells(result, NOTHING_DIFFERS),
  };
}

type ParsedCityStateZip = { city?: string; state?: string | null; zipCode?: string } | undefined;

/**
 * The source record's own row values and which rows apply (DXTR vs ACMS) - independent of any
 * candidate, so it's reusable wherever only the original record is shown and there's nothing to
 * compare it against (e.g. a resolved task's "Original Trustee Information Received" table, built
 * straight from the list response with no candidates and no detail fetch).
 *
 * @param sourceTrustee - The legacy-system trustee record.
 * @param source - Which legacy system (DXTR or ACMS) the record came from; ACMS has no email row.
 * @param parsed - A pre-parsed city/state/zip, if the caller already has one; otherwise parsed
 * from `sourceTrustee`'s own legacy fields.
 * @returns The applicable rows and the source record's own values for them.
 */
export function sourceTrusteeComparison(
  sourceTrustee: CanonicalTrusteeSource,
  source: TrusteeMatchSource,
  parsed?: ParsedCityStateZip,
): Pick<TrusteeComparison, 'rows' | 'source'> {
  const legacy = sourceTrustee.legacy;
  const resolvedParsed = parsed ?? legacy?.parsedCityStateZip ?? undefined;

  return {
    rows: source === 'DXTR' ? ROWS : ROWS.filter((row) => row.key !== 'email'),
    source: {
      name: sourceTrustee.fullName,
      phone: legacy?.phone,
      street: joinStreet([legacy?.address1, legacy?.address2, legacy?.address3]),
      // When nothing parsed the address (parse failed, or no parse was ever attempted), the raw
      // string still goes in City rather than leaving City/State/Zip all blank with the evidence
      // gone entirely - State/Zip have no raw equivalent to fall back to.
      city: resolvedParsed ? resolvedParsed.city : legacy?.cityStateZipCountry,
      state: resolvedParsed?.state ?? undefined,
      zip: resolvedParsed?.zipCode,
      email: legacy?.email,
    },
  };
}

/**
 * Maps an identity task's stored findings to the comparison: the source record (rendered on its own
 * in the Trustee Information Received table), then one row per candidate in pipeline rank order
 * (the Potential Matches table). Reads only stored facts - nothing is re-matched.
 *
 * @param findings - The task's stored, serialized match-pipeline state.
 * @param source - Which legacy system (DXTR or ACMS) the source record came from.
 * @returns The full comparison: applicable rows, the source record's values, and the candidates.
 */
export function buildTrusteeComparison(
  findings: TrusteeSerializedState,
  source: TrusteeMatchSource,
): TrusteeComparison {
  const { sourceRaw, sourceNormalized } = findings;
  // The pipeline caches the city/state/zip it parsed and compared on sourceNormalized.address;
  // with no candidates it never parsed, so sourceTrusteeComparison falls back to the sync's own
  // parse of the record.
  const { rows, source: sourceRow } = sourceTrusteeComparison(
    sourceRaw,
    source,
    sourceNormalized.address,
  );

  return {
    rows,
    source: sourceRow,
    candidates: rankCandidates(findings.candidates).map(toCandidate),
  };
}
