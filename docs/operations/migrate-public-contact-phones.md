# Migrate Public Contact Phones

## Overview

A one-time migration for CAMS-997. Public contact information on a trustee held one phone number
with no type, in `public.phone`. It now holds typed numbers in `public.phones`: one Office number
and at most one Fax number.

The script `ops/migrations/CAMS-997-public-contact-phone-types.js` converts each `TRUSTEE` document
in the `trustees` collection:

| Stored before                | Stored after                                                    |
| ---------------------------- | --------------------------------------------------------------- |
| `public.phone` with a number | The same number and extension as one `office` entry             |
| `public.phone`, no number    | An empty `public.phones`. The script prints how many there were |
| `public.phones`              | No change                                                       |

Trustee change history (`AUDIT_PUBLIC_CONTACT` documents) is not changed. CAMS reads both forms, and
shows a phone stored without a type as the Office number.

The migration does not create history entries or notifications, and does not change `updatedBy` or
`updatedOn`.

**Safe to re-run:** a second run finds nothing to migrate.

## When to run

Run in **dev**, then **staging**, then **prod**. In each environment, run the script only after the
CAMS-997 release is deployed there.

**In prod, wait until that release has been stable for a few days.** Earlier code reads only
`public.phone`. If the release were rolled back after the migration, migrated trustees would show no
public phone, and trustee matching would have no phone to compare. CAMS works correctly before the
migration runs, so there is no harm in waiting.

## Running the migration

`load()` does not work in the MongoDB Compass embedded shell, so paste the script instead.

1. Connect to the environment's database in a mongosh-compatible shell, such as the one in Compass.
2. Switch to the CAMS database with `use <database>`.
3. Paste the contents of `ops/migrations/CAMS-997-public-contact-phone-types.js` and press Enter.

Example output:

```text
Found 4980 TRUSTEE document(s) to migrate.
Updated 4980 document(s).
3 of them had no phone number, so they have no Office number.
Migration complete.
```

`Updated` can be lower than `Found` if someone saves a trustee in CAMS during the run. That save
already stores the new form, so the script leaves the trustee alone.

If the run stops partway, for example because Cosmos DB limits the request rate (429), run it again.
It continues with the trustees that are left.

## Checking the result

This counts the trustees still stored the old way. It should return `0`:

```js
db.trustees.countDocuments({ documentType: 'TRUSTEE', 'public.phone': { $exists: true } });
```

This lists the trustees with no Office number. The public contact form requires one, so the next
person to edit one of these trustees has to enter it:

```js
db.trustees.find(
  { documentType: 'TRUSTEE', 'public.phones': { $size: 0 } },
  { trusteeId: 1, name: 1 },
);
```
