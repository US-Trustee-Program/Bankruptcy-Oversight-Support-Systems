import { TrusteeDataDifference } from '@common/cams/trustee-data-report';
import { MockMongoRepository } from './mock-mongo.repository';

describe('MockMongoRepository trustee data report', () => {
  test('should keep rows that share a trustee name in the order they were stored, as _id does in Mongo', async () => {
    const repo = new MockMongoRepository();
    const runId = `mock-ties-${Date.now()}`;
    const row = (camsTrusteeId: string, trusteeName: string): TrusteeDataDifference => ({
      kind: 'field',
      camsTrusteeId,
      todIds: ['1'],
      trusteeName,
      field: 'phone',
    });
    await repo.replacePageResults(
      runId,
      'page-start',
      [row('z-stored-first', 'Same Name'), row('a-stored-second', 'Same Name'), row('m', 'Able')],
      {} as never,
    );

    const { rows } = await repo.readDifferences(runId, { kind: 'field' }, { offset: 0, limit: 25 });

    expect(rows.map((r) => r.camsTrusteeId)).toEqual(['m', 'z-stored-first', 'a-stored-second']);
    await repo.deleteRun(runId);
  });
});
