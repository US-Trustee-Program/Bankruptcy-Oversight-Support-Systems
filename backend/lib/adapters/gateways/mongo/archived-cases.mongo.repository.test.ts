import { vi } from 'vitest';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { closeDeferred } from '../../../deferrable/defer-close';
import {
  createMockApplicationContext,
  getTheThrownError,
} from '../../../testing/testing-utilities';
import { ApplicationContext } from '../../types/basic';
import QueryBuilder, { using } from '../../../query/query-builder';
import { ArchivedCasesMongoRepository } from './archived-cases.mongo.repository';
import { MongoCollectionAdapter } from './utils/mongo-adapter';

const { and } = QueryBuilder;
const doc = using<{ caseId: string; originalCollection: string; id: string }>();

describe('archived cases repo tests', () => {
  let context: ApplicationContext;
  let repo: ArchivedCasesMongoRepository;

  beforeEach(async () => {
    context = await createMockApplicationContext();
    repo = ArchivedCasesMongoRepository.getInstance(context);
    vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockResolvedValue('archive-id');
  });

  afterEach(async () => {
    await closeDeferred(context);
    vi.restoreAllMocks();
    repo.release();
  });

  describe('archive document', () => {
    const replaceResult = { id: 'archive-doc-123', modifiedCount: 0, upsertedCount: 1 };

    test('should archive a document with an id by upserting on caseId, originalCollection and id', async () => {
      const originalDoc = {
        _id: 'mongo-internal-id',
        id: 'case-doc-1',
        caseId: '12-12345',
        title: 'Test Case',
      };
      const replaceSpy = vi
        .spyOn(MongoCollectionAdapter.prototype, 'replaceOne')
        .mockResolvedValue(replaceResult);

      await repo.archiveDocument(originalDoc, 'cases', '12-12345');

      const expectedQuery = and(
        doc('caseId').equals('12-12345'),
        doc('originalCollection').equals('cases'),
        doc('id').equals('case-doc-1'),
      );
      expect(replaceSpy).toHaveBeenCalledWith(
        expectedQuery,
        expect.objectContaining({
          id: 'case-doc-1',
          title: 'Test Case',
          caseId: '12-12345',
          originalCollection: 'cases',
          archivedReason: 'DELETED_IN_ACMS',
          archivedBy: SYSTEM_USER_REFERENCE,
          archivedOn: expect.any(String),
        }),
        true,
      );
      const archivedItem = replaceSpy.mock.calls[0][1];
      expect(archivedItem).not.toHaveProperty('_id');
      expect(MongoCollectionAdapter.prototype.insertOne).not.toHaveBeenCalled();
    });

    test('should archive a document without an id by inserting it', async () => {
      const originalDoc = { caseId: '12-12345', documentType: 'SYNCED_CASE' };
      const replaceSpy = vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne');

      await repo.archiveDocument(originalDoc, 'cases', '12-12345');

      expect(MongoCollectionAdapter.prototype.insertOne).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'SYNCED_CASE',
          caseId: '12-12345',
          originalCollection: 'cases',
          archivedReason: 'DELETED_IN_ACMS',
        }),
      );
      expect(replaceSpy).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    const error = new Error('some error');

    test('should wrap an insertOne failure as a CamsError', async () => {
      const originalDoc = { caseId: '12-12345', documentType: 'SYNCED_CASE' };
      vi.spyOn(MongoCollectionAdapter.prototype, 'insertOne').mockRejectedValue(error);

      const thrown = await getTheThrownError(() =>
        repo.archiveDocument(originalDoc, 'cases', '12-12345'),
      );

      expect(thrown).toEqual(
        expect.objectContaining({ module: 'ARCHIVED-CASES-MONGO-REPOSITORY' }),
      );
    });

    test('should wrap a replaceOne failure as a CamsError', async () => {
      const originalDoc = { id: 'case-doc-1', caseId: '12-12345' };
      vi.spyOn(MongoCollectionAdapter.prototype, 'replaceOne').mockRejectedValue(error);

      const thrown = await getTheThrownError(() =>
        repo.archiveDocument(originalDoc, 'cases', '12-12345'),
      );

      expect(thrown).toEqual(
        expect.objectContaining({ module: 'ARCHIVED-CASES-MONGO-REPOSITORY' }),
      );
    });
  });

  describe('singleton and release logic', () => {
    test('singleton getInstance and dropInstance logic', async () => {
      while (ArchivedCasesMongoRepository['referenceCount'] > 0) {
        await ArchivedCasesMongoRepository.dropInstance();
      }

      const context1 = await createMockApplicationContext();
      const repo1 = ArchivedCasesMongoRepository.getInstance(context1);
      expect(repo1).toBeDefined();
      expect(ArchivedCasesMongoRepository['referenceCount']).toBe(1);

      const context2 = await createMockApplicationContext();
      const repo2 = ArchivedCasesMongoRepository.getInstance(context2);
      expect(repo2).toBe(repo1);
      expect(ArchivedCasesMongoRepository['referenceCount']).toBe(2);

      const closeSpy = vi.spyOn(repo1['client'], 'close').mockResolvedValue();
      ArchivedCasesMongoRepository.dropInstance();
      expect(ArchivedCasesMongoRepository['referenceCount']).toBe(1);
      expect(closeSpy).not.toHaveBeenCalled();

      ArchivedCasesMongoRepository.dropInstance();
      expect(ArchivedCasesMongoRepository['referenceCount']).toBe(0);
      await Promise.resolve();
      expect(closeSpy).toHaveBeenCalled();
      expect(ArchivedCasesMongoRepository['instance']).toBeNull();
    });

    test('release calls dropInstance', async () => {
      const dropSpy = vi.spyOn(ArchivedCasesMongoRepository, 'dropInstance');
      repo.release();
      expect(dropSpy).toHaveBeenCalled();
      dropSpy.mockRestore();
    });
  });
});
