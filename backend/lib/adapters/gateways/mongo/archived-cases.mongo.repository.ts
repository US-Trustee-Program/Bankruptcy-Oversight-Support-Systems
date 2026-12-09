import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { getCamsErrorWithStack } from '../../../common-errors/error-utilities';
import { ArchivedCasesRepository } from '../../../use-cases/gateways.types';
import { ApplicationContext } from '../../types/basic';
import QueryBuilder, { using } from '../../../query/query-builder';
import { BaseMongoRepository } from './utils/base-mongo-repository';

const MODULE_NAME = 'ARCHIVED-CASES-MONGO-REPOSITORY';
const COLLECTION_NAME = 'archived-cases';

const { and } = QueryBuilder;

interface ArchivedDocument {
  id?: string;
  archivedOn: string;
  archivedBy: { id: string; name: string };
  archivedReason: string;
  originalCollection: string;
  caseId: string;
}

export class ArchivedCasesMongoRepository
  extends BaseMongoRepository
  implements ArchivedCasesRepository
{
  private static referenceCount: number = 0;
  private static instance: ArchivedCasesMongoRepository | null;

  constructor(context: ApplicationContext) {
    super(context, MODULE_NAME, COLLECTION_NAME);
  }

  public static getInstance(context: ApplicationContext) {
    if (!ArchivedCasesMongoRepository.instance) {
      ArchivedCasesMongoRepository.instance = new ArchivedCasesMongoRepository(context);
    }
    ArchivedCasesMongoRepository.referenceCount++;
    return ArchivedCasesMongoRepository.instance;
  }

  public static dropInstance() {
    if (ArchivedCasesMongoRepository.referenceCount > 0) {
      ArchivedCasesMongoRepository.referenceCount--;
    }
    if (ArchivedCasesMongoRepository.referenceCount < 1) {
      ArchivedCasesMongoRepository.instance?.client.close().then();
      ArchivedCasesMongoRepository.instance = null;
    }
  }

  public release() {
    ArchivedCasesMongoRepository.dropInstance();
  }

  async archiveDocument<T>(document: T, originalCollection: string, caseId: string): Promise<void> {
    try {
      const { _id: _sourceMongoId, ...source } = document as T & { _id?: unknown; id?: string };
      const archiveData = {
        ...source,
        archivedOn: new Date().toISOString(),
        archivedBy: SYSTEM_USER_REFERENCE,
        archivedReason: 'DELETED_IN_ACMS',
        originalCollection,
        caseId,
      };

      const adapter = this.getAdapter<ArchivedDocument>();
      if (source.id) {
        const doc = using<ArchivedDocument>();
        const query = and(
          doc('caseId').equals(caseId),
          doc('originalCollection').equals(originalCollection),
          doc('id').equals(source.id),
        );
        await adapter.replaceOne(query, archiveData, true);
      } else {
        await adapter.insertOne(archiveData);
      }
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        camsStackInfo: {
          module: MODULE_NAME,
          message: `Failed to archive document from ${originalCollection}.`,
        },
      });
    }
  }
}
