# Migrate Public Contact Phones

## Overview

A one-time migration for CAMS-997. Public contact information on a trustee held one phone number
with no type, in `public.phone`. It now holds typed numbers in `public.phones`: one Office number
and at most one Fax number.

The script `ops/migrations/CAMS-997-public-contact-phone-types.js` converts each `TRUSTEE` document
in the `trustees` collection:

| Stored before                | Stored after                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `public.phone` with a number | The same number and extension as one `office` entry                                             |
| `public.phone`, no number    | An empty `public.phones`, even if there was an extension. The script prints how many there were |
| `public.phones`              | No change                                                                                       |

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
public phone, and trustee matching would have no phone to compare, until the steps in
[Rolling back the release](#rolling-back-the-release) were done. CAMS works correctly before the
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

If it does not, run the migration again. A trustee saved in CAMS at the moment the script converted
it can go back to the old form, and a second run converts it. If the count is still not `0`, the
trustees left have both `public.phone` and `public.phones`, which the script does not touch. CAMS
uses `public.phones`. List them and compare the two numbers by hand before removing `public.phone`:

```js
db.trustees.find(
  { documentType: 'TRUSTEE', 'public.phone': { $exists: true } },
  { trusteeId: 1, name: 1, 'public.phone': 1, 'public.phones': 1 },
);
```

Once the count is `0`, this lists the trustees with no Office number. The public contact form
requires one, so the next person to edit one of these trustees has to enter it:

```js
db.trustees.find(
  {
    documentType: 'TRUSTEE',
    'public.phones': { $not: { $elemMatch: { type: 'office' } } },
  },
  { trusteeId: 1, name: 1 },
);
```

## Rolling back the release

Turning off the `trustee-public-office-fax` feature flag is not a rollback. It only hides the number
types.

If the release itself is rolled back, earlier code shows no public phone for any trustee stored with
`public.phones`. That includes trustees added or saved in CAMS since the release, **even if the
migration never ran**. After the earlier release is running again, copy each Office number back to
`public.phone`:

```js
db.trustees
  .find({
    documentType: 'TRUSTEE',
    'public.phone': { $exists: false },
    'public.phones': { $elemMatch: { type: 'office' } },
  })
  .forEach(function (doc) {
    const office = doc.public.phones.find((phone) => phone.type === 'office');
    const phone = { number: office.number };
    if (office.extension) phone.extension = office.extension;
    db.trustees.updateOne(
      { _id: doc._id, 'public.phone': { $exists: false } },
      { $set: { 'public.phone': phone } },
    );
  });
```

This keeps `public.phones`, so Fax numbers are not lost. Earlier code ignores that field, and
removes it when someone saves the trustee's public contact information.

When the release is deployed again, trustees that still have both fields should hold the same Office
number in each. This removes the copy where they match, and lists any trustee where they don't:

```js
db.trustees
  .find({
    documentType: 'TRUSTEE',
    'public.phone': { $exists: true },
    'public.phones': { $exists: true },
  })
  .forEach(function (doc) {
    const phone = doc.public.phone || {};
    const office = doc.public.phones.find((entry) => entry.type === 'office') || {};
    const matches =
      phone.number === office.number && (phone.extension || '') === (office.extension || '');
    if (matches) {
      db.trustees.updateOne({ _id: doc._id }, { $unset: { 'public.phone': '' } });
    } else {
      print(`Not changed, the numbers differ: ${doc.trusteeId} ${doc.name}`);
    }
  });
```

For each trustee listed, compare the two numbers by hand, correct `public.phones` if needed, then
remove `public.phone`. Then run the migration for the rest.
