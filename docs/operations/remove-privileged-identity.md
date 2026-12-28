# Remove Privileged Identity

## Overview

CAMS-1002 removes Privileged Identity from CAMS. Stored data is deleted by hand with
`dev-tools/db_scripts/cams/remove-privileged-identity.mongosh.js`. No dataflow deletes anything.

The script deletes Privileged Identity User permissions, stored elevations, those people's cached
sessions and the synced AD group, and removes the role from office staff records. It keeps Change
History records, which CAMS no longer displays.

**Deletion cannot be undone.**

## Before you start

Check all of these for the environment:

1. `cams-role-assignments` is on for everyone, as a global flag with no targeting rules or
   percentage rollout. See
   [Flags that must not use targeting](/contributing/feature-flags.md#flags-that-must-not-use-targeting).
   Turning it off after this release does not bring back any Privileged Identity access.
2. The product owner has decided that CAMS will not go back to AD groups.
3. In non-production environments, testers are already Super Users.

`cosmos-mongo-ustp-cams-dev` is shared by everyone's local development. Agree a time with the team
before running the script against it.

## Order of steps

Do these in order, for each environment:

1. Deploy the release that removes Privileged Identity. Older releases still use the AD group and
   can create the data again.
2. Ask DOJ IT to delete the AD group "USTP CAMS Privileged Identity Management". Wait until it is
   gone from Okta, so the office staff sync cannot recreate its record.
3. Run the script (below).
4. Delete the `privileged-identity-management` flag in LaunchDarkly.

If environments share the AD group or the flag, delete it only after the release is deployed to all
of them.

After step 2, rolling back to an older release does not bring Privileged Identity back.

## Run the script

1. In MongoDB Compass, connect to the environment's Cosmos account and open the mongosh shell.
2. Run `use <CAMS database name>`.
3. Paste the whole script. It runs as a dry run and prints what it would delete.
4. Check the database name, the counts and the user IDs of the people affected.
5. Change `const DRY_RUN = true;` to `false` and paste it again.
6. Paste a fresh copy of the script, with `DRY_RUN = true`. Every count should be 0.

If a run stops partway, for example because Cosmos keeps throttling it, run it again.
