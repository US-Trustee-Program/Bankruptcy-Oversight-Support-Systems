import { ApplicationContext } from '../../types/basic';
import { createAuditRecord } from '@common/cams/auditable';
import { PublicContactInformation } from '@common/cams/contact';
import { getCamsErrorWithStack } from '../../../common-errors/error-utilities';
import { CamsPaginationResponse, TrusteesRepository } from '../../../use-cases/gateways.types';
import { BaseMongoRepository } from './utils/base-mongo-repository';
import { CamsUserReference } from '@common/cams/users';
import QueryBuilder, { ConditionOrConjunction } from '../../../query/query-builder';
import QueryPipeline from '../../../query/query-pipeline';
import { Creatable } from '@common/cams/creatable';
import {
  Trustee,
  TrusteeHistory,
  TrusteeDigestHistory,
  TrusteeInput,
  TrusteeOversightAssignment,
  TrusteeSummary,
  ZoomInfo,
  computeTrusteeName,
} from '@common/cams/trustees';
import { isNotFoundError, NotFoundError } from '../../../common-errors/not-found-error';
import { normalizeName } from '../../../use-cases/dataflows/trustee-match.helpers';
import { escapeRegex } from '@common/string-helper';
import {
  combinePhoneticTokens,
  generateSearchTokens,
  generateStructuredQueryTokens,
} from '../../utils/phonetic-helper';
import { buildPhoneticScore } from '../../../query/query-pipeline';

const MODULE_NAME = 'TRUSTEES-MONGO-REPOSITORY';
const COLLECTION_NAME = 'trustees';

const { using, and } = QueryBuilder;

export type TrusteeDocument = Trustee & {
  documentType: 'TRUSTEE';
};

// Type augmentation for dot-notation queries on nested fields
type TrusteeDocumentQueryable = TrusteeDocument & {
  'legacy.truIds'?: string[]; // truthful type — callers wrap single values in an array before passing to contains()
  'public.address.state'?: string;
  phoneticTokens?: string[];
};

type TrusteeOversightAssignmentDocument = TrusteeOversightAssignment & {
  documentType: 'TRUSTEE_OVERSIGHT_ASSIGNMENT';
};

export class TrusteesMongoRepository extends BaseMongoRepository implements TrusteesRepository {
  private static referenceCount: number = 0;
  private static instance: TrusteesMongoRepository;

  constructor(context: ApplicationContext) {
    super(context, MODULE_NAME, COLLECTION_NAME);
  }

  public static getInstance(context: ApplicationContext) {
    if (!TrusteesMongoRepository.instance) {
      TrusteesMongoRepository.instance = new TrusteesMongoRepository(context);
    }
    TrusteesMongoRepository.referenceCount++;
    return TrusteesMongoRepository.instance;
  }

  public static dropInstance() {
    if (TrusteesMongoRepository.referenceCount > 0) {
      TrusteesMongoRepository.referenceCount--;
    }
    if (TrusteesMongoRepository.referenceCount < 1) {
      TrusteesMongoRepository.instance?.client.close().then();
      TrusteesMongoRepository.instance = null;
    }
  }

  public release() {
    TrusteesMongoRepository.dropInstance();
  }

  async createTrustee(trustee: TrusteeInput, user: CamsUserReference): Promise<Trustee> {
    const computedName = computeTrusteeName(
      trustee.firstName,
      trustee.middleName,
      trustee.lastName,
    );
    const { middleName, ...trusteeWithoutMiddle } = trustee;
    const trusteeDocument = createAuditRecord<Creatable<TrusteeDocument>>(
      {
        ...trusteeWithoutMiddle,
        ...(middleName ? { middleName } : {}),
        name: computedName,
        documentType: 'TRUSTEE',
        trusteeId: crypto.randomUUID(),
        phoneticTokens: generateSearchTokens(computedName),
      },
      user,
    );

    try {
      const id = await this.getAdapter<Creatable<TrusteeDocument>>().insertOne(trusteeDocument);
      return { id, ...trusteeDocument };
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to create trustee ${trustee.name}.`,
      });
    }
  }

  async createTrusteeHistory(history: Creatable<TrusteeHistory>) {
    try {
      await this.getAdapter<Creatable<TrusteeHistory>>().insertOne(history, {
        useProvidedId: true,
      });
    } catch (originalError) {
      const message =
        'Unable to create trustee history. Please try again later. If the problem persists, please contact USTP support.';
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message,
        camsStackInfo: { message, module: MODULE_NAME },
      });
    }
  }

  async listTrustees(): Promise<Trustee[]> {
    try {
      const doc = using<TrusteeDocument>();
      const query = doc('documentType').equals('TRUSTEE');
      return await this.getAdapter<TrusteeDocument>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to retrieve trustees list.',
      });
    }
  }

  async findTrusteesBySoftware(
    softwareId: string,
    limit: number,
    offset: number,
  ): Promise<CamsPaginationResponse<TrusteeSummary>> {
    const { match, sort, ascending, paginate, pipeline, source } = QueryPipeline;
    try {
      const doc = using<TrusteeDocument>();
      const [nameField] = source<TrusteeDocument>().fields('name');

      const spec = pipeline(
        match(and(doc('documentType').equals('TRUSTEE'), doc('softwareId').equals(softwareId))),
        sort(ascending(nameField)),
        paginate(offset, limit),
      );

      const result = await this.getAdapter<TrusteeDocument>().paginate(spec);
      return {
        metadata: result.metadata,
        data: result.data.map((t) => ({
          id: t.id,
          trusteeId: t.trusteeId,
          name: t.name,
        })),
      };
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to retrieve trustees for software.',
      });
    }
  }

  async findTrusteesByBank(
    bankId: string,
    limit: number,
    offset: number,
  ): Promise<CamsPaginationResponse<TrusteeSummary>> {
    const { match, sort, ascending, paginate, pipeline, source } = QueryPipeline;
    try {
      const doc = using<TrusteeDocument>();
      const [nameField] = source<TrusteeDocument>().fields('name');

      const spec = pipeline(
        match(and(doc('documentType').equals('TRUSTEE'), doc('banks').contains([bankId]))),
        sort(ascending(nameField)),
        paginate(offset, limit),
      );

      const result = await this.getAdapter<TrusteeDocument>().paginate(spec);
      return {
        metadata: result.metadata,
        data: result.data.map((t) => ({
          id: t.id,
          trusteeId: t.trusteeId,
          name: t.name,
        })),
      };
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to retrieve trustees for bank.',
      });
    }
  }

  async findTrusteesByBankAndSoftware(
    softwareId: string,
    bankId: string,
    limit: number,
    offset: number,
  ): Promise<CamsPaginationResponse<TrusteeSummary>> {
    const { match, sort, ascending, paginate, pipeline, source } = QueryPipeline;
    try {
      const doc = using<TrusteeDocument>();
      const [nameField] = source<TrusteeDocument>().fields('name');

      const spec = pipeline(
        match(
          and(
            doc('documentType').equals('TRUSTEE'),
            doc('softwareId').equals(softwareId),
            doc('banks').contains([bankId]),
          ),
        ),
        sort(ascending(nameField)),
        paginate(offset, limit),
      );

      const result = await this.getAdapter<TrusteeDocument>().paginate(spec);
      return {
        metadata: result.metadata,
        data: result.data.map((t) => ({
          id: t.id,
          trusteeId: t.trusteeId,
          name: t.name,
        })),
      };
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to retrieve trustees for bank and software.',
      });
    }
  }

  async countTrusteesByBankAndSoftware(softwareId: string, bankId: string): Promise<number> {
    try {
      const doc = using<TrusteeDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('softwareId').equals(softwareId),
        doc('banks').contains([bankId]),
      );
      return await this.getAdapter<TrusteeDocument>().countDocuments(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to count trustees for bank and software.',
      });
    }
  }

  // The trustee-match findings generator (trustee-match-findings.generator.test.ts) mirrors the
  // four name/id lookups below in memory; change it with them.
  async findTrusteesByName(name: string): Promise<Trustee[]> {
    try {
      const normalized = normalizeName(name);
      const escaped = escapeRegex(normalized);
      const doc = using<TrusteeDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('name').regex(new RegExp(`^${escaped}$`, 'i')),
      );
      return await this.getAdapter<TrusteeDocument>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to find trustees by name.`,
      });
    }
  }

  async findTrusteesByIds(trusteeIds: string[]): Promise<Trustee[]> {
    if (trusteeIds.length === 0) return [];
    try {
      const doc = using<TrusteeDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('trusteeId').contains(trusteeIds),
      );
      return await this.getAdapter<TrusteeDocument>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to find trustees by ids.`,
      });
    }
  }

  async findTrusteesByLegacyTruIds(truIds: string[]): Promise<Trustee[]> {
    if (truIds.length === 0) return [];
    try {
      const doc = using<TrusteeDocumentQueryable>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('legacy.truIds').contains(truIds),
      );
      return await this.getAdapter<TrusteeDocumentQueryable>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to find trustees by legacy TRU_IDs.`,
      });
    }
  }

  async searchTrusteesByName(name: string): Promise<Trustee[]> {
    try {
      const normalized = normalizeName(name);
      const escaped = escapeRegex(normalized);
      const doc = using<TrusteeDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('name').regex(new RegExp(escaped, 'i')),
      );
      return await this.getAdapter<TrusteeDocument>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to search trustees by name.`,
      });
    }
  }

  async searchTrusteesByPhoneticTokens(tokens: string[]): Promise<Trustee[]> {
    try {
      const doc = using<TrusteeDocumentQueryable>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('phoneticTokens').contains(tokens),
      );
      return await this.getAdapter<TrusteeDocument>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to search trustees by phonetic tokens.`,
      });
    }
  }

  async searchTrusteesByNameScored(name: string): Promise<Trustee[]> {
    try {
      const structured = generateStructuredQueryTokens(name);

      if (structured.searchWords.length === 0 && structured.searchMetaphones.length === 0) {
        return [];
      }

      const { match, sort, descending, pipeline } = QueryPipeline;
      const doc = using<TrusteeDocumentQueryable>();

      const allTokens = combinePhoneticTokens(structured);
      const conditions: ConditionOrConjunction<TrusteeDocumentQueryable>[] = [
        doc('documentType').equals('TRUSTEE'),
      ];
      if (allTokens.length > 0) {
        conditions.push(doc('phoneticTokens').contains(allTokens));
      }

      const spec = pipeline(
        match(and(...conditions)),
        buildPhoneticScore(structured, ['name'], ['phoneticTokens']),
        match(using<TrusteeDocument & { matchScore: number }>()('matchScore').greaterThan(0)),
        sort(descending({ name: 'matchScore' })),
      );

      return await this.getAdapter<TrusteeDocument>().aggregate<TrusteeDocument>(spec);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to search trustees by name with scoring.`,
      });
    }
  }

  async findTrusteeByNameAndState(
    firstName: string,
    lastName: string,
    state: string,
  ): Promise<Trustee | null> {
    try {
      // Normalize the name components
      const normalizedFirstName = normalizeName(firstName);
      const normalizedLastName = normalizeName(lastName);
      const normalizedState = state.trim().toUpperCase();

      // Escape regex special characters
      const escapedFirstName = escapeRegex(normalizedFirstName);
      const escapedLastName = escapeRegex(normalizedLastName);

      // Build query with token-boundary matching against the composite `name`
      // field (`firstName [middleName] lastName [suffix]`), so we match
      // "John Smith", "John Q. Smith", "John Smith Jr.", etc.
      //
      // We deliberately avoid `\b` (word/non-word TRANSITION assertion): when a
      // name token ends or begins in punctuation (e.g. "J.", "Brandt, Jr.",
      // "Andres'", "D'Amour") the `\b` adjacent to the escaped literal sits
      // between two non-word chars and can never match, so the dedup lookup
      // returns null and a duplicate trustee is created every migration run.
      //
      // Instead: the first name's leading boundary is the start-of-string anchor
      // `^`, and every token's trailing boundary is the zero-width lookahead
      // `(?!\w)`. The trailing assertion MUST be zero-width — if it also consumed
      // a char, the first name's trailing boundary would eat the single space
      // before the last name, breaking matches like "Merrill Cohen".
      //
      // The incoming first name is ALWAYS at string position 0 in the composite
      // `name` (`firstName [middleName] lastName [suffix]`), so anchoring to `^`
      // both satisfies its leading boundary AND prevents a bare-initial first
      // name (e.g. "J.") from binding to a DIFFERENT person's interior middle
      // initial — without `^`, "J." would match stored "Robert J. Elsaesser" and
      // merge two distinct trustees during upsert.
      //
      // The last-name token is always preceded by the first-name token (and its
      // separating whitespace), so its leading boundary is simply `\s`.
      //
      // Cosmos-compatibility: this query runs SERVER-SIDE on the Cosmos DB Mongo
      // API (name/state are not the shard key, so it is a scatter-gather $regex).
      // This construction uses lookAHEAD only and NO lookBEHIND, since lookbehind
      // support on the Cosmos Mongo API compatibility layer could not be
      // confirmed. Lookahead is broadly supported in PCRE-family engines. A live
      // Cosmos verification is still recommended before re-running the migration.
      const doc = using<TrusteeDocumentQueryable>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('name').regex(
          new RegExp(`^${escapedFirstName}(?!\\w).*\\s${escapedLastName}(?!\\w)`, 'i'),
        ),
        doc('public.address.state').equals(normalizedState),
      );

      return await this.getAdapter<TrusteeDocument>().findOne(query);
    } catch (originalError) {
      if (isNotFoundError(originalError)) {
        return null;
      }
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to find trustee by name and state.`,
      });
    }
  }

  async findTrusteeByLegacyTruId(trusteeId: string): Promise<Trustee | null> {
    try {
      const doc = using<TrusteeDocumentQueryable>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('legacy.truIds').contains([trusteeId]),
      );
      return await this.getAdapter<TrusteeDocumentQueryable>().findOne(query);
    } catch (originalError) {
      if (isNotFoundError(originalError)) {
        return null;
      }
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to find trustee by legacy TRU_ID ${trusteeId}.`,
      });
    }
  }

  async listTrusteeHistory(id: string): Promise<TrusteeHistory[]> {
    const doc = using<TrusteeHistory>();
    try {
      const query = and(doc('documentType').regex('^AUDIT_'), doc('trusteeId').equals(id));
      const adapter = this.getAdapter<TrusteeHistory>();
      return await adapter.find(query);
    } catch (originalError) {
      const message = `Failed to get trustee history for ${id}.`;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message,
        camsStackInfo: { message, module: MODULE_NAME },
      });
    }
  }

  async listTrusteeHistoryForTrustees(
    trusteeIds: string[],
    documentTypes: TrusteeHistory['documentType'][],
  ): Promise<TrusteeHistory[]> {
    if (trusteeIds.length === 0 || documentTypes.length === 0) return [];
    try {
      const doc = using<TrusteeHistory>();
      const query = and(
        doc('documentType').contains(documentTypes),
        doc('trusteeId').contains(trusteeIds),
      );
      return await this.getAdapter<TrusteeHistory>().find(query);
    } catch (originalError) {
      const message = `Failed to get trustee history for ${trusteeIds.length} trustees.`;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message,
        camsStackInfo: { message, module: MODULE_NAME },
      });
    }
  }

  async listDigestHistoryBetween(start: string, end: string): Promise<TrusteeDigestHistory[]> {
    try {
      const doc = using<TrusteeDigestHistory>();
      // No sort: Cosmos rejects a sort whose keys differ from an index. Callers order the results.
      const query = and(
        doc('documentType').contains([
          'AUDIT_ZOOM_INFO',
          'AUDIT_PUBLIC_CONTACT',
          'AUDIT_NAME',
          'AUDIT_APPOINTMENT',
        ]),
        doc('updatedOn').greaterThanOrEqual(start),
        doc('updatedOn').lessThan(end),
      );
      return await this.getAdapter<TrusteeDigestHistory>().find(query);
    } catch (originalError) {
      const message = `Failed to get digest history from ${start} to ${end}.`;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message,
        camsStackInfo: { message, module: MODULE_NAME },
      });
    }
  }

  async read(id: string): Promise<Trustee> {
    try {
      const doc = using<TrusteeDocument>();
      const query = and(doc('documentType').equals('TRUSTEE'), doc('trusteeId').equals(id));
      const trustee = await this.getAdapter<TrusteeDocument>().findOne(query);

      if (!trustee) {
        throw new Error(`Trustee with ID ${id} not found.`);
      }

      return trustee;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to retrieve trustee with ID ${id}.`,
      });
    }
  }

  async updateTrustee(
    id: string,
    input: TrusteeDocument,
    userRef: CamsUserReference,
  ): Promise<Trustee> {
    try {
      const doc = using<TrusteeDocument>();
      const query = and(doc('documentType').equals('TRUSTEE'), doc('trusteeId').equals(id));

      const {
        _id: _mongoId,
        middleName,
        ...inputWithoutIdOrMiddle
      } = input as TrusteeDocument & { _id?: unknown };
      const computedName =
        input.firstName && input.lastName
          ? computeTrusteeName(input.firstName, middleName, input.lastName)
          : input.name;
      const updateData = {
        ...inputWithoutIdOrMiddle,
        ...(middleName ? { middleName } : {}),
        name: computedName,
        phoneticTokens: generateSearchTokens(computedName),
        updatedOn: new Date().toISOString(),
        updatedBy: userRef,
      };

      const result = await this.getAdapter<TrusteeDocument>().replaceOne(query, updateData);

      if (result.modifiedCount === 0) {
        throw new NotFoundError(MODULE_NAME);
      }

      // Return the updated trustee by reading it back
      return await this.read(id);
    } catch (originalError) {
      const message = `Failed to update trustee with ID ${id}.`;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message,
        camsStackInfo: { module: MODULE_NAME, message },
      });
    }
  }

  async getTrusteeOversightAssignments(trusteeId: string): Promise<TrusteeOversightAssignment[]> {
    try {
      const doc = using<TrusteeOversightAssignmentDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE_OVERSIGHT_ASSIGNMENT'),
        doc('trusteeId').equals(trusteeId),
        doc('unassignedOn').notExists(),
      );
      return await this.getAdapter<TrusteeOversightAssignmentDocument>().find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to retrieve oversight assignments for trustee ${trusteeId}.`,
      });
    }
  }

  async createTrusteeOversightAssignment(
    assignment: Creatable<TrusteeOversightAssignment>,
  ): Promise<TrusteeOversightAssignment> {
    try {
      const id = await this.getAdapter<Creatable<TrusteeOversightAssignmentDocument>>().insertOne({
        documentType: 'TRUSTEE_OVERSIGHT_ASSIGNMENT',
        ...assignment,
      });
      return { id, ...assignment };
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to create oversight assignment for trustee ${assignment.trusteeId}.`,
      });
    }
  }

  async updateTrusteeOversightAssignment(
    id: string,
    updates: Partial<TrusteeOversightAssignment>,
  ): Promise<TrusteeOversightAssignment> {
    try {
      const doc = using<TrusteeOversightAssignmentDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE_OVERSIGHT_ASSIGNMENT'),
        doc('id').equals(id),
      );

      const updateData = {
        ...updates,
      } as Partial<TrusteeOversightAssignmentDocument>;

      const result = await this.getAdapter<TrusteeOversightAssignmentDocument>().updateOne(
        query,
        updateData,
      );

      if (result.matchedCount === 0) {
        throw new NotFoundError(MODULE_NAME, { message: `Oversight assignment ${id} not found.` });
      }

      const updated = await this.getAdapter<TrusteeOversightAssignmentDocument>().findOne(query);

      return updated;
    } catch (originalError) {
      const message = `Failed to update oversight assignment ${id}.`;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message,
        camsStackInfo: { module: MODULE_NAME, message },
      });
    }
  }

  async setPhoneticTokens(trusteeId: string, tokens: string[]): Promise<void> {
    try {
      const doc = using<TrusteeDocument>();
      const query = and(doc('documentType').equals('TRUSTEE'), doc('trusteeId').equals(trusteeId));
      await this.getAdapter<TrusteeDocument>().updateOne(query, { phoneticTokens: tokens });
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to set phonetic tokens for trustee ${trusteeId}.`,
      });
    }
  }

  async setZoomInfo(trusteeId: string, zoomInfo: ZoomInfo): Promise<void> {
    try {
      const doc = using<TrusteeDocument>();
      const query = and(doc('documentType').equals('TRUSTEE'), doc('trusteeId').equals(trusteeId));
      await this.getAdapter<TrusteeDocument>().updateOne(query, { zoomInfo });
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to set zoom info for trustee ${trusteeId}.`,
      });
    }
  }

  async setPublicContactIfUnchanged(
    trusteeId: string,
    updatedOn: string,
    publicContact: PublicContactInformation,
  ): Promise<boolean> {
    try {
      const doc = using<TrusteeDocument>();
      const query = and(
        doc('documentType').equals('TRUSTEE'),
        doc('trusteeId').equals(trusteeId),
        doc('updatedOn').equals(updatedOn),
      );
      await this.getAdapter<TrusteeDocument>().updateOne(query, { public: publicContact });
      return true;
    } catch (originalError) {
      if (isNotFoundError(originalError)) return false;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to set public contact for trustee ${trusteeId}.`,
      });
    }
  }

  async deleteAll(): Promise<number> {
    try {
      const doc = using<TrusteeDocument>();
      const query = doc('documentType').equals('TRUSTEE');
      return await this.getAdapter<TrusteeDocument>().deleteMany(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to delete all trustees.',
      });
    }
  }
}
