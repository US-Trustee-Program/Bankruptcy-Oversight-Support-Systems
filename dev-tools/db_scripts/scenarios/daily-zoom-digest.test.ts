import { describe, test, expect } from 'vitest';
import { getOwedEasternDays } from '@common/eastern-day-windows.js';
import type { SeedOperation } from '../../runner.js';
import { generate } from './daily-zoom-digest.js';

type Doc = Record<string, unknown> & { id: string; documentType: string; trusteeId: string };

function docsOf(ops: SeedOperation[]): Doc[] {
  return ops.filter((op) => op.collectionOrTable === 'trustees').flatMap((op) => op.data) as Doc[];
}

const NOW = new Date('2026-12-08T15:00:00.000Z');
const PREVIOUS_DAY = getOwedEasternDays(undefined, NOW)[0];

function zoomHistoryInPreviousDay(docs: Doc[]) {
  return docs.filter(
    (doc) =>
      doc.documentType === 'AUDIT_ZOOM_INFO' &&
      String(doc.updatedOn) >= PREVIOUS_DAY.start &&
      String(doc.updatedOn) < PREVIOUS_DAY.end,
  );
}

describe('daily-zoom-digest scenario', () => {
  test('seeds Zoom history for the previous Eastern day: one change, two changes, and a second trustee', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const countsByTrustee = zoomHistoryInPreviousDay(docs).reduce<Record<string, number>>(
      (counts, doc) => ({ ...counts, [doc.trusteeId]: (counts[doc.trusteeId] ?? 0) + 1 }),
      {},
    );
    expect(countsByTrustee).toEqual({
      'seed-daily-zoom-one-change': 1,
      'seed-daily-zoom-two-changes': 2,
      'seed-daily-zoom-second-trustee': 1,
    });
  });

  test('seeds a Zoom change two days earlier that the digest must not include', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const outside = docs.filter(
      (doc) => doc.documentType === 'AUDIT_ZOOM_INFO' && doc.trusteeId === 'seed-daily-zoom-older',
    );
    expect(outside).toHaveLength(1);
    expect(String(outside[0].updatedOn) < PREVIOUS_DAY.start).toBe(true);
  });

  test("each trustee's current Zoom info is the last change's after value", async () => {
    const docs = docsOf(await generate(undefined, NOW));

    for (const trustee of docs.filter((doc) => doc.documentType === 'TRUSTEE')) {
      const history = docs
        .filter(
          (doc) => doc.documentType === 'AUDIT_ZOOM_INFO' && doc.trusteeId === trustee.trusteeId,
        )
        .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
      expect(trustee.zoomInfo).toEqual(history[history.length - 1].after);
    }
  });

  test("the second same-day change starts from the first change's result", async () => {
    const docs = docsOf(await generate(undefined, NOW));

    const [first, second] = zoomHistoryInPreviousDay(docs)
      .filter((doc) => doc.trusteeId === 'seed-daily-zoom-two-changes')
      .sort((a, b) => String(a.updatedOn).localeCompare(String(b.updatedOn)));
    expect(second.before).toEqual(first.after);
    expect(first.before).not.toEqual(first.after);
  });

  test('every id starts with seed- so unseed removes it', async () => {
    const docs = docsOf(await generate(undefined, NOW));

    expect(docs.every((doc) => doc.id.startsWith('seed-'))).toBe(true);
  });
});
