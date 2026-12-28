/*
 * Deletes stored Privileged Identity data (CAMS-1002).
 *
 * Run by hand: in MongoDB Compass, connect to the environment's Cosmos account, open the mongosh
 * shell, run `use <CAMS database name>`, then paste this whole file.
 *
 * It starts as a dry run that only counts. Check the counts, set DRY_RUN to false, paste it again.
 * Running it again is safe. Run it after the release that removes Privileged Identity is deployed;
 * an older release can recreate this data.
 *
 * Deletes: Privileged Identity User permissions (active and inactive), stored elevations, the
 * cached sessions of those people, and the synced AD group. Removes the role from office staff
 * records. Keeps Change History (user-role-assignment audit) records.
 */
(() => {
  const DRY_RUN = true;

  const ROLE = 'PrivilegedIdentityUser';
  const AD_GROUP = 'USTP CAMS Privileged Identity Management';

  // Cosmos rejects calls over the request-unit limit with error 16500. Wait and try again.
  function retry(operation) {
    for (let attempt = 1; ; attempt++) {
      try {
        return operation();
      } catch (error) {
        const throttled = error.code === 16500 || /16500|TooManyRequests/.test(error.message);
        if (!throttled || attempt === 10) throw error;
        sleep(attempt * 500);
      }
    }
  }

  const read = (collection, filter, projection) =>
    retry(() => db.getCollection(collection).find(filter, projection).toArray());

  // One document at a time, filtering on the shard key, so each write stays in one partition.
  function deleteEach(collection, shardKey, documents) {
    print(`${collection}: ${documents.length} to delete`);
    if (DRY_RUN) return;
    let deleted = 0;
    for (const document of documents) {
      const filter = { _id: document._id, [shardKey]: document[shardKey] };
      deleted += retry(() => db.getCollection(collection).deleteOne(filter)).deletedCount;
    }
    print(`${collection}: ${deleted} deleted`);
  }

  print(`Database: ${db.getName()}. ${DRY_RUN ? 'DRY RUN, nothing changes.' : 'DELETING.'}`);

  const permissions = read('user-role-assignments', { role: ROLE }, { userId: 1 });
  const elevations = read('users', { documentType: 'PRIVILEGED_IDENTITY_USER' }, { id: 1 });
  const userIds = [
    ...new Set([...permissions.map((p) => p.userId), ...elevations.map((e) => e.id)]),
  ];
  print(`People affected: ${userIds.length}`);
  print(`User IDs: ${JSON.stringify(userIds)}`);

  // Sessions go first: once the permissions are gone, a re-run could not tell whose they were.
  const sessions = read(
    'user-session-cache',
    { $or: [{ 'user.id': { $in: userIds } }, { 'user.roles': ROLE }] },
    { signature: 1 },
  );
  deleteEach('user-session-cache', 'signature', sessions);

  deleteEach('users', 'id', elevations);
  deleteEach('user-role-assignments', 'userId', permissions);

  const staff = read('offices', { documentType: 'OFFICE_STAFF', roles: ROLE }, { officeCode: 1 });
  print(`offices: ${staff.length} staff records to remove the role from`);
  if (!DRY_RUN) {
    let updated = 0;
    for (const { _id, officeCode } of staff) {
      updated += retry(() =>
        db.getCollection('offices').updateOne({ _id, officeCode }, { $pull: { roles: ROLE } }),
      ).modifiedCount;
    }
    print(`offices: ${updated} updated`);
  }

  // The office staff sync recreates this while the AD group exists.
  const groups = read('user-groups', { groupName: AD_GROUP }, { groupName: 1 });
  deleteEach('user-groups', 'groupName', groups);

  print(DRY_RUN ? 'Dry run complete.' : 'Done. Run as a dry run again; every count should be 0.');
})();
