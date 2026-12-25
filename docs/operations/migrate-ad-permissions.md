# Migrate AD Permissions

## Overview

A one-time migration for CAMS-943. CAMS is moving who-has-what-access from Okta AD groups to CAMS
permissions (`USER_ROLE_ASSIGNMENT` records in the `user-role-assignments` collection). While the
`cams-role-assignments` feature flag is off, sign-in and staff lists read AD groups and ignore
permissions. Once it is on, they read only permissions. This migration copies every user's AD access
into permissions, so the team can review the result before turning the flag on.

**Run it with `cams-role-assignments` off.** With the flag off, the permissions it writes change no
one's access.

The migration reads AD membership from the `user-groups` collection, which the daily
`SYNC-OFFICE-STAFF` dataflow writes. The data can be up to a day old, so run `SYNC-OFFICE-STAFF`
first if you need current membership. For each user it reads:

| AD groups the user is in                          | Permissions granted                                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Role groups and office groups                     | Each role in each office, e.g. Trial Attorney for Region 2 - Manhattan. Never collapsed into Region N - All Offices |
| `USTP CAMS Super User`                            | Super User (no office), plus each of the user's other roles in each of their offices                                |
| Role groups and no office group                   | Each role with No Region: the role, with no offices                                                                 |
| `USTP CAMS Privileged Identity Management`        | Nothing for this group (see below). The user's other role groups are migrated as usual                              |
| Office groups and no role group                   | Nothing. Listed as skipped: `office group without a role group`                                                     |
| Any groups, but not a member of `USTP Cams Users` | Nothing. Listed as skipped: `not in USTP Cams Users` (such users cannot sign in to CAMS)                            |

**Privileged Identity is not migrated.** CAMS-1002 retires it, so Privileged Identity User can no
longer be granted. A user whose only role group is `USTP CAMS Privileged Identity Management` is
listed as skipped, `office group without a role group`, or is not listed at all if they have no
office group either. This is expected and is not a failure.

Every permission is granted the same way as on the Permissions screen, with an audit record and the
user's cached sessions cleared. The permission and its audit record name the performer **Initial
Migration from AD** (`assignedByName` and `performedByName`; the id is `AD-MIGRATION`).

**Existing permissions are kept.** A permission is not granted when the user already holds the same
role with a scope that contains it: an office is covered by that office, its region, or All Regions;
No Region only by No Region; Super User by Super User. So the migration never replaces a broader
permission. No Region is added even when the user holds the same role for All Regions, because All
Regions does not cover No Region. Permissions that AD does not give are left alone.

**Safe to re-run:** permissions already held are skipped, so a second run grants nothing and writes
no audit records. The exception is a migrated permission a Super User removed: removed permissions
are inactive, so the next run grants them again. To change what a user gets, fix their AD groups
(then run `SYNC-OFFICE-STAFF`) and run the migration again.

**Throttling:** Cosmos DB rate limiting (429) is not a failure. The migration waits and retries in
place, backing off up to 10 minutes. This includes the audit record written with each permission. If
throttling would push a run past 56 minutes, the migration puts a continuation message on its own
start queue and ends. The continuation re-reads everything, skips what is already granted, and
carries forward the count of permissions granted so far. You do not need to do anything; the single
completion entry appears when the last continuation finishes.

## Dry run in dev

Fake seed users cannot be migrated, because only members of the Okta group `USTP Cams Users` can be
granted permissions, and `SYNC-OFFICE-STAFF` replaces any seeded `user-groups` document that has an
Okta group's name. Use real AD membership instead:

1. From `dev-tools/`, copy the `user-groups` collection from the main environment to dev (see the
   script header for the env files it needs):

   ```shell
   npx tsx sync-user-groups.ts
   ```

2. With `cams-role-assignments` off, run the migration against dev as described below.
3. Review the results.

`cosmos-mongo-ustp-cams-dev` is shared by everyone's local development, so the migrated permissions
are visible to the whole team. If the team wants a clean slate afterwards, remove the permissions
whose `assignedByName` is `Initial Migration from AD`, on the Permissions screen or in Cosmos.

## Running the migration

### 1. Enable the dataflow

The module is registered but not in the default set, so it only runs where it is listed in
`CAMS_ENABLED_DATAFLOWS`.

- **Deployed environments:** the deploy reads the list from the environment's Key Vault secret
  `CAMS-ENABLED-DATAFLOWS`. Values are comma-separated, so read the current value, append
  `MIGRATE_AD_PERMISSIONS`, and redeploy:

  ```shell
  az keyvault secret show --vault-name <key-vault> --name CAMS-ENABLED-DATAFLOWS --query value -o tsv
  az keyvault secret set --vault-name <key-vault> --name CAMS-ENABLED-DATAFLOWS \
    --value "<existing values>,MIGRATE_AD_PERMISSIONS"
  ```

- **Local:** set it in the dataflows `local.settings.json`:

  ```shell
  CAMS_ENABLED_DATAFLOWS=MIGRATE_AD_PERMISSIONS
  ```

After the redeploy, the function app's startup log lists `MIGRATE-AD-PERMISSIONS,true`.

### 2. Start a run

There is no HTTP trigger. Put a message containing `{}` on the start queue
`migrate-ad-permissions-start` in the dataflows storage account. Create the queue first if it does
not exist (this does nothing when it already exists):

```shell
az storage queue create \
  --account-name <dataflows-storage-account> \
  --name migrate-ad-permissions-start \
  --auth-mode login
```

The queue trigger expects Base64-encoded messages (`{}` is `e30=`):

- **Azure portal:** open the storage account → Queues → `migrate-ad-permissions-start` → Add
  message, enter `{}`, and check **Encode the message body in Base64**.
- **Azure CLI:**

  ```shell
  az storage message put \
    --account-name <dataflows-storage-account> \
    --queue-name migrate-ad-permissions-start \
    --content e30= \
    --auth-mode login
  ```

The queue commands with `--auth-mode login` need a data-plane role on the storage account: Storage
Queue Data Message Sender to put a message, and Storage Queue Data Contributor to create or purge
the queue.

### 3. Disable the dataflow

When the migration has run in every environment, remove `MIGRATE_AD_PERMISSIONS` from the
`CAMS-ENABLED-DATAFLOWS` Key Vault secret (keep the other values) and redeploy. Locally, remove it
from `CAMS_ENABLED_DATAFLOWS`.

### Stopping a run

Remove `MIGRATE_AD_PERMISSIONS` from `CAMS-ENABLED-DATAFLOWS` and redeploy, then purge the start
queue so no continuation is left:

```shell
az storage message clear \
  --account-name <dataflows-storage-account> \
  --queue-name migrate-ad-permissions-start \
  --auth-mode login
```

Permissions already granted stay granted, and the migration can be started again later.

## Reviewing results

Review the result before turning `cams-role-assignments` on.

**The permissions:** every migrated permission has `assignedByName` `Initial Migration from AD`.
Look at them on the Permissions screen (each user's permissions, and Change History), or in Cosmos:

```javascript
db.getCollection('user-role-assignments').find({
  documentType: 'USER_ROLE_ASSIGNMENT',
  active: true,
  assignedByName: 'Initial Migration from AD',
});
```

**The summary:** each run ends with one entry in Application Insights:

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message has "MIGRATE-AD-PERMISSIONS"
| where Message has "AD permissions migration complete"
| project TimeGenerated, Message
```

Example:

```text
AD permissions migration complete. Migrated: 2, Unchanged: 1, Skipped: 1, Failed: 1. Permissions granted: 4. Failed users: Gray (<id>): granted before the failure: Paralegal, Region 2 - Buffalo. No Region attorneys, offered for case assignment in every office: Emery (<id>): Trial Attorney. Skipped users: Devon (<id>): office group without a role group. Migrated users: Alex (<id>): Trial Attorney, Region 2 - Manhattan; Paralegal, Region 2 - Manhattan | Emery (<id>): Trial Attorney, No Region.
```

| Part of the summary        | Meaning                                                                                                                                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Migrated`                 | Users granted at least one permission, with each permission granted                                                                                                                                              |
| `Unchanged`                | Users who already held everything their AD groups give                                                                                                                                                           |
| `Skipped`                  | Users granted nothing, with the reason                                                                                                                                                                           |
| `Failed`                   | Users whose grant failed for a reason other than throttling, with any permissions granted to them before the failure; see the errors below                                                                       |
| `plus N by earlier passes` | Only after a throttled run: permissions granted before a continuation, whose users this pass shows as unchanged                                                                                                  |
| `No Region attorneys`      | Everyone holding Trial Attorney or Lead Trial Attorney with No Region after the run, migrated or not. With the flag on, they are offered for case assignment in every office, which AD-based sign-in does not do |

Users are listed by name and Okta id. A user who is in no CAMS role or office group is not listed.

The lists come in this order: Failed users, No Region attorneys, Skipped users, Migrated users.
Application Insights cuts off a very long trace at the end, so on a large first run the Migrated
users list is the one that loses entries. Every migrated permission can still be found in Cosmos.

**Errors:** there is no dead-letter queue. Every failure is logged as a trace whose message starts
with `[ERROR]`:

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message has "MIGRATE-AD-PERMISSIONS"
| where Message has "[ERROR]"
| project TimeGenerated, Message
```

| Error message starts with                  | Meaning                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `Failed to migrate the AD access of user…` | One user's grant failed; they are listed under `Failed users`. Grants made before it stay   |
| `Continuation could not be enqueued;`      | A throttled run could not continue; the entry says how many permissions were granted so far |
| `AD permissions migration failed;`         | The run stopped, e.g. it could not read the AD groups. Permissions already granted stay     |

For any of these, fix the cause and re-run the migration. Only the error message is logged, never
the record being written.

**Lost audit records:** a throttled audit write is retried in place. If the run's time budget ends
first, the permission stays granted without its audit record, and re-running does not write it,
because the permission is already held. That error is logged by the user access code, not the
migration, and its message includes the audit record that could not be written, without the names.
Look those up by `userId` and `performedBy`:

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message has "USER-ACCESS-USE-CASE"
| where Message has "ROLE_ASSIGNMENT_AUDIT write failed"
| project TimeGenerated, Message
```

Application Insights sampling is enabled for the dataflows app. Because the counts and the lists are
one entry, sampling keeps or drops them together. If no summary appears, review the permissions
directly, or re-run: a re-run lists everyone as unchanged or skipped, plus anything still missing.
