# Remove Privileged Identity

## Overview

A one-time cleanup for CAMS-1002. It removes the **Privileged Identity User** permission from
everyone who holds it. Their other permissions do not change. Each removal is recorded in Change
History with the performer **System — Privileged Identity retired** (the id is
`SYSTEM_PRIVILEGED_IDENTITY_CLEANUP`), and the person's cached sessions are cleared.

An elevation counts only while the person holds this permission, so removing it also ends the
elevation, for sign-in and for staff lists.

**Safe to re-run:** a run removes only what is still held, so it never repeats a removal or an audit
record.

## Before you run it

Check all of these for the environment:

1. The release that stops Privileged Identity User being granted (CAMS-1002) is deployed. Otherwise
   someone can be granted it again after the cleanup.
2. `cams-role-assignments` is on for everyone. The cleanup refuses to run while it is off, because
   Privileged Identity then works from AD groups. It checks the flag without a signed-in user, so a
   rule that turns the flag on only for some users does not count.
3. The product owner has decided that CAMS will not go back to AD groups.
4. `MIGRATE_AD_PERMISSIONS` is disabled (see
   [Migrate AD Permissions](/operations/migrate-ad-permissions.md)).
5. In non-production environments, testers are already Super Users. In production, Super User stays
   limited to the people who administer access.
6. The product owner has confirmed the performer name above. Audit records are never edited, so it
   cannot be corrected afterwards.

`cosmos-mongo-ustp-cams-dev` is shared by everyone's local development. A local run against it
removes the permission for the whole team, so agree a time with the team first.

## Running the cleanup

### 1. Enable the dataflow

The module is registered but not in the default set, so it only runs where it is listed in
`CAMS_ENABLED_DATAFLOWS`.

- **Deployed environments:** the deploy reads the list from the environment's Key Vault secret
  `CAMS-ENABLED-DATAFLOWS`. Values are comma-separated, so read the current value, append
  `REMOVE_PRIVILEGED_IDENTITY`, and redeploy:

  ```shell
  az keyvault secret show --vault-name <key-vault> --name CAMS-ENABLED-DATAFLOWS --query value -o tsv
  az keyvault secret set --vault-name <key-vault> --name CAMS-ENABLED-DATAFLOWS \
    --value "<existing values>,REMOVE_PRIVILEGED_IDENTITY"
  ```

- **Local:** set it in the dataflows `local.settings.json`:

  ```shell
  CAMS_ENABLED_DATAFLOWS=REMOVE_PRIVILEGED_IDENTITY
  ```

After the redeploy, the function app's startup log lists `REMOVE-PRIVILEGED-IDENTITY,true`.

### 2. Start a run

There is no HTTP trigger. Put a message containing `{}` on the start queue
`remove-privileged-identity-start` in the dataflows storage account. Create the queue first if it
does not exist (this does nothing when it already exists). The trigger expects Base64-encoded
messages (`{}` is `e30=`):

```shell
az storage queue create \
  --account-name <dataflows-storage-account> \
  --name remove-privileged-identity-start \
  --auth-mode login

az storage message put \
  --account-name <dataflows-storage-account> \
  --queue-name remove-privileged-identity-start \
  --content e30= \
  --auth-mode login
```

These need a data-plane role on the storage account: Storage Queue Data Contributor to create the
queue, and Storage Queue Data Message Sender to put a message. In the Azure portal, add the message
`{}` with **Encode the message body in Base64** checked.

### 3. Check the result

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message has "REMOVE-PRIVILEGED-IDENTITY"
| project TimeGenerated, Message
```

A finished run logs one summary:

```text
Privileged Identity cleanup complete. Removed: 6, Failed: 1, People who still hold it: 1.
```

**Repeat step 2 until it says `People who still hold it: 0`.** That count is read again after the
removals. Then look at Change History on the Permissions screen for the removals.

Sampling is enabled for the dataflows app, so a summary can be missing. If it is, run the cleanup
again: a run with nothing left to do reports `Removed: 0`.

| Error message starts with                             | Meaning and what to do                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `Failed to remove Privileged Identity User from user` | One removal failed; the others continued. Fix the cause and run it again                                                  |
| `Privileged Identity cleanup failed;`                 | The run stopped, e.g. the flag is off or the database could not be read. Fix it and run again. Removals already made stay |
| `ROLE_ASSIGNMENT_AUDIT write failed`                  | A permission was removed but its history record was not written. See below                                                |
| `USER_SESSION_CACHE_INVALIDATION failed`              | A permission was removed but the person's sessions were not cleared. See below                                            |

Throttled (429) reads, removals and audit writes are retried in place. A removal still throttled
when the run's time is up counts as failed. Clearing sessions is not retried.

**Check that every removal has a history record.** Sampling can drop an error entry, and a run that
stops partway through a removal logs nothing, so do not rely on the logs alone. Compare these two
lists: every `id` in the first should be an `assignmentId` in the second.

```javascript
db.getCollection('user-role-assignments').find(
  { documentType: 'USER_ROLE_ASSIGNMENT', role: 'PrivilegedIdentityUser', active: false },
  { id: 1, userId: 1 },
);
db.getCollection('role-assignment-audit').find(
  { documentType: 'ROLE_ASSIGNMENT_AUDIT', role: 'PrivilegedIdentityUser', action: 'DEACTIVATED' },
  { assignmentId: 1, userId: 1, performedBy: 1 },
);
```

### 4. Disable the dataflow

When nobody holds the permission, remove `REMOVE_PRIVILEGED_IDENTITY` from `CAMS-ENABLED-DATAFLOWS`
(keep the other values) and redeploy. Locally, remove it from `CAMS_ENABLED_DATAFLOWS`.

## Problems a re-run does not fix

The permission is already removed in both cases, so another run skips it. When these errors are
logged, it is by the user access code, not the cleanup:

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message has "USER-ACCESS-USE-CASE"
| where Message has "ROLE_ASSIGNMENT_AUDIT write failed"
    or Message has "USER_SESSION_CACHE_INVALIDATION failed"
| project TimeGenerated, Message
```

**Missing history record:** the log entry includes the whole audit record except the two names. To
restore it, insert that record into the `role-assignment-audit` collection with the names added:

- `performedByName`: `System — Privileged Identity retired`
- `userName`: the `userName` on the removed permission, found in `user-role-assignments` by its
  `userId` and the record's `assignmentId`

Keep the logged `id`, and check first that no record with that `id` exists.

If there is no log entry, use another of the cleanup's records as the pattern: copy its fields, take
the user and `assignmentId` from the removed permission, give it a new UUID as its `id`, and use the
time of the run for `performedAt`. That person's sessions may not have been cleared either.

**Sessions not cleared:** the person keeps their old access until their token expires. Nothing else
is needed once it does.

## Rolling back

A release from before CAMS-1002 can grant Privileged Identity User again. If you roll back to one,
run the cleanup again after redeploying the newer release.
