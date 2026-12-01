import { PermissionScope, RoleAssignmentAuditEntry } from '@common/cams/user-access';
import { RoleAssignmentAuditSearchPredicate } from '@common/api/search';
import { getCamsError } from '../../../common-errors/error-utilities';
import QueryBuilder, { ConditionOrConjunction, pick } from '../../../query/query-builder';
import {
  CamsPaginationResponse,
  RoleAssignmentAuditRepository,
} from '../../../use-cases/gateways.types';
import { ApplicationContext } from '../../types/basic';
import { BaseMongoRepository } from './utils/base-mongo-repository';
import QueryPipeline from '../../../query/query-pipeline';

const MODULE_NAME = 'ROLE-ASSIGNMENT-AUDIT-MONGO-REPOSITORY';
const COLLECTION_NAME = 'role-assignment-audit';

const { and, or, using } = QueryBuilder;
const doc = using<RoleAssignmentAuditEntry>();
const { descending, match, paginate, pipeline, sort, source } = QueryPipeline;

type ScopeFields = ['regionId', 'officeCode'] | ['replacedByRegionId', 'replacedByOfficeCode'];

/** The fields hold exactly one of the scopes; the query form of scopesEqual. */
function scopeMatches(scopes: PermissionScope[], [regionField, officeField]: ScopeFields) {
  return or(
    ...scopes.map((scope) =>
      and(doc(regionField).equals(scope.regionId), doc(officeField).equals(scope.officeCode)),
    ),
  );
}

/**
 * Append-only store for role assignment audit records.
 */
export class RoleAssignmentAuditMongoRepository
  extends BaseMongoRepository
  implements RoleAssignmentAuditRepository
{
  private static referenceCount: number = 0;
  private static instance: RoleAssignmentAuditMongoRepository | null = null;

  constructor(context: ApplicationContext) {
    super(context, MODULE_NAME, COLLECTION_NAME);
  }

  public static getInstance(context: ApplicationContext) {
    if (!RoleAssignmentAuditMongoRepository.instance) {
      RoleAssignmentAuditMongoRepository.instance = new RoleAssignmentAuditMongoRepository(context);
    }
    RoleAssignmentAuditMongoRepository.referenceCount++;
    return RoleAssignmentAuditMongoRepository.instance;
  }

  public static dropInstance() {
    if (RoleAssignmentAuditMongoRepository.referenceCount > 0) {
      RoleAssignmentAuditMongoRepository.referenceCount--;
    }
    if (RoleAssignmentAuditMongoRepository.referenceCount < 1) {
      RoleAssignmentAuditMongoRepository.instance?.client.close().then();
      RoleAssignmentAuditMongoRepository.instance = null;
    }
  }

  public release() {
    RoleAssignmentAuditMongoRepository.dropInstance();
  }

  async create(entry: RoleAssignmentAuditEntry): Promise<void> {
    try {
      await this.getAdapter<RoleAssignmentAuditEntry>().insertOne(entry, { useProvidedId: true });
    } catch (originalError) {
      throw getCamsError(
        originalError,
        MODULE_NAME,
        'Unable to create role assignment audit record.',
      );
    }
  }

  async search(
    predicate: RoleAssignmentAuditSearchPredicate,
  ): Promise<CamsPaginationResponse<RoleAssignmentAuditEntry>> {
    if (predicate.userIds && predicate.userIds.length === 0) {
      return { metadata: { total: 0 }, data: [] };
    }
    try {
      const [performedAt, action, id] = source<RoleAssignmentAuditEntry>().fields(
        'performedAt',
        'action',
        'id',
      );
      const conditions: ConditionOrConjunction<RoleAssignmentAuditEntry>[] = [
        doc('documentType').equals('ROLE_ASSIGNMENT_AUDIT'),
      ];
      if (predicate.userIds) {
        conditions.push(doc('userId').contains(predicate.userIds));
      }
      if (predicate.scopes?.length) {
        conditions.push(await this.scopeCondition(conditions, predicate.scopes));
      }
      const spec = pipeline(
        match(and(...conditions)),
        // action descending puts DEACTIVATED before CREATED only because "D" sorts after "C"; a new
        // or renamed action changes this tie-break.
        sort(descending(performedAt), descending(action), descending(id)),
        paginate(predicate.offset, predicate.limit),
      );
      return await this.getAdapter<RoleAssignmentAuditEntry>().paginate(spec);
    } catch (originalError) {
      throw getCamsError(
        originalError,
        MODULE_NAME,
        'Unable to search role assignment audit records.',
      );
    }
  }

  /**
   * A record's own scope is a grant's new scope and a removal's or replacement's previous one. A
   * replacement's new scope is the replacing scope it recorded. Mongo's null match also matches a
   * missing field, so the exists check keeps All Regions from matching records without one.
   * Replacements written before they recorded it (CAMS-941) match by their replacing permission's
   * CREATED record instead; that lookup only covers those older replacements, so it stops growing.
   */
  private async scopeCondition(
    baseConditions: ConditionOrConjunction<RoleAssignmentAuditEntry>[],
    scopes: PermissionScope[],
  ) {
    const byScope = scopeMatches(scopes, ['regionId', 'officeCode']);
    const byReplacingScope = and(
      doc('replacedByRegionId').exists(),
      scopeMatches(scopes, ['replacedByRegionId', 'replacedByOfficeCode']),
    );
    const olderGrantIds = await this.olderReplacementGrantsInScope(baseConditions, byScope);
    if (olderGrantIds.length === 0) return or(byScope, byReplacingScope);
    const olderByGrant = and(
      doc('replacedByRegionId').notExists(),
      doc('replacedByAssignmentId').contains(olderGrantIds),
    );
    return or(byScope, byReplacingScope, olderByGrant);
  }

  private async olderReplacementGrantsInScope(
    baseConditions: ConditionOrConjunction<RoleAssignmentAuditEntry>[],
    byScope: ConditionOrConjunction<RoleAssignmentAuditEntry>,
  ) {
    const adapter = this.getAdapter<RoleAssignmentAuditEntry>();
    const olderReplacements = await adapter.find(
      and(
        ...baseConditions,
        doc('action').equals('DEACTIVATED'),
        doc('replacedByAssignmentId').notEqual(null),
        doc('replacedByRegionId').notExists(),
      ),
      undefined,
      undefined,
      pick<RoleAssignmentAuditEntry>('replacedByAssignmentId'),
    );
    if (olderReplacements.length === 0) return [];
    const grants = await adapter.find(
      and(
        ...baseConditions,
        doc('action').equals('CREATED'),
        doc('assignmentId').contains(
          olderReplacements.map((replacement) => replacement.replacedByAssignmentId!),
        ),
        byScope,
      ),
      undefined,
      undefined,
      pick<RoleAssignmentAuditEntry>('assignmentId'),
    );
    return grants.map((grant) => grant.assignmentId);
  }
}
