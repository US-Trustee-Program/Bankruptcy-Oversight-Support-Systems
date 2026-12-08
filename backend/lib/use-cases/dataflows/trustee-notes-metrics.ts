import { CamsRole, CamsRoleType, OversightRoles } from '@common/cams/roles';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { isNotFoundError } from '../../common-errors/not-found-error';

const MODULE_NAME = 'TRUSTEE-NOTES-METRICS';

/** Roles allowed to write trustee notes: oversight attorneys, auditors and paralegals, and Trustee Admins. */
const NOTE_WRITER_ROLES: CamsRoleType[] = [...OversightRoles, CamsRole.TrusteeAdmin];

/**
 * The users who may write trustee notes. With cams-role-assignments on, the distinct holders of an
 * active permission for a note-writing role, at any scope; otherwise the members of the matching
 * AD groups. Logs which source was used, so a run shows which path the dataflow took (its feature
 * flags come from the LaunchDarkly anonymous context).
 */
async function findUsersWithNotePermission(context: ApplicationContext): Promise<Set<string>> {
  const userIds = new Set<string>();
  let source: 'permissions' | 'ad-groups';
  if (context.featureFlags['cams-role-assignments']) {
    source = 'permissions';
    const permissions = await factory
      .getUserRoleAssignmentRepository(context)
      .findActiveByRoles(NOTE_WRITER_ROLES);
    permissions.forEach((p) => userIds.add(p.userId));
  } else {
    source = 'ad-groups';
    const roleMapping = factory.getStorageGateway(context).getRoleMapping();
    const targetRoles = new Set<CamsRoleType>(NOTE_WRITER_ROLES);
    const groupNames = [...roleMapping.entries()]
      .filter(([, role]) => targetRoles.has(role))
      .map(([groupName]) => groupName);
    const groups = await factory
      .getUserGroupsRepository(context)
      .getUserGroupsByNames(context, groupNames);
    groups.forEach((group) => (group.users ?? []).forEach((user) => userIds.add(user.id)));
  }
  context.logger.info(
    MODULE_NAME,
    `Counted users allowed to write trustee notes from ${source === 'permissions' ? 'CAMS permissions' : 'AD groups'}.`,
    { source, usersWithNotePermission: userIds.size },
  );
  return userIds;
}

function toPercent(n: number): number {
  return Math.round(n * 100);
}

export type TrusteeNoteMetrics = {
  notesLast24Hrs: number;
  trusteesWithNotes: number;
  notesPerTrustee: Array<{ trusteeId: string; noteCount: number }>;
  uniqueNoteAuthors: number;
  totalTrustees: number;
  trusteesWithNotesPercent: number;
  usersWithNotePermission: number;
  userEngagementPercent: number;
};

export class TrusteeNotesMetricsUseCase {
  public async gatherMetrics(context: ApplicationContext): Promise<TrusteeNoteMetrics> {
    const stateRepo = factory.getTrusteeNotesMetricsSyncStateRepo(context);
    let lastSyncDate: string;
    try {
      const state = await stateRepo.read('TRUSTEE_NOTES_METRICS_STATE');
      lastSyncDate = state.lastSyncDate;
    } catch (e) {
      if (!isNotFoundError(e)) throw e;
      // First run — no state exists yet, fall back to 24 hours ago
      lastSyncDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    }
    const runAt = new Date().toISOString();

    const [notes, trustees, eligibleUserIds] = await Promise.all([
      factory.getTrusteeNotesRepository(context).getNotesSince(lastSyncDate),
      factory.getTrusteesRepository(context).listTrustees(),
      findUsersWithNotePermission(context),
    ]);

    const trusteesWithNotes = new Set(notes.map((n) => n.trusteeId)).size;

    const countMap = notes.reduce<Map<string, number>>((acc, n) => {
      acc.set(n.trusteeId, (acc.get(n.trusteeId) ?? 0) + 1);
      return acc;
    }, new Map());
    const notesPerTrustee = [...countMap.entries()]
      .map(([trusteeId, noteCount]) => ({ trusteeId, noteCount }))
      .sort((a, b) => b.noteCount - a.noteCount);

    const noteAuthorIds = new Set(notes.map((n) => n.createdBy.id));
    const uniqueNoteAuthors = noteAuthorIds.size;
    // Only authors who can still write notes count toward engagement, so it never exceeds 100%.
    const eligibleNoteAuthors = [...noteAuthorIds].filter((id) => eligibleUserIds.has(id)).length;
    const usersWithNotePermission = eligibleUserIds.size;

    const totalTrustees = trustees.length;

    const trusteesWithNotesPercent =
      totalTrustees === 0 ? 0 : toPercent(trusteesWithNotes / totalTrustees);

    const userEngagementPercent =
      usersWithNotePermission === 0 ? 0 : toPercent(eligibleNoteAuthors / usersWithNotePermission);

    await stateRepo.upsert({ documentType: 'TRUSTEE_NOTES_METRICS_STATE', lastSyncDate: runAt });

    return {
      notesLast24Hrs: notes.length,
      trusteesWithNotes,
      notesPerTrustee,
      uniqueNoteAuthors,
      totalTrustees,
      trusteesWithNotesPercent,
      usersWithNotePermission,
      userEngagementPercent,
    };
  }
}
