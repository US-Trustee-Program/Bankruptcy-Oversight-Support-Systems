/**
 * CAMS-997: Migrate public contact phone field to typed phones array
 *
 * Transforms trustee public contact from a single `phone` object to a `phones` array where each
 * entry carries an explicit type. The existing public number becomes type 'office'. A trustee whose
 * `phone` has no number gets an empty array, and is counted because it has no Office number.
 *
 * Idempotent: only processes TRUSTEE documents where `public.phone` exists and `public.phones` does
 * not. Documents already migrated are skipped on re-run.
 *
 * AUDIT_PUBLIC_CONTACT documents are NOT touched. They are immutable history.
 *
 * WHEN TO RUN: only after the release that reads `public.phones` is deployed to the environment, and
 * in production only after that release has been stable for a few days. Earlier code shows no public
 * phone for a migrated trustee. See docs/operations/migrate-public-contact-phones.md.
 *
 * Usage: `load()` is not available in MongoDB Compass's embedded shell
 * (it returns a [COMMON-90002] error). Open this file, copy its contents,
 * and paste them directly into an interactive mongosh-compatible shell
 * (e.g. Compass's shell) connected to the target database.
 */

(function () {
  const collection = db.getCollection('trustees');
  const notMigrated = {
    documentType: 'TRUSTEE',
    'public.phone': { $exists: true },
    'public.phones': { $exists: false },
  };

  const matching = collection.countDocuments(notMigrated);

  print(`Found ${matching} TRUSTEE document(s) to migrate.`);

  if (matching === 0) {
    print('Nothing to do.');
    return;
  }

  let updated = 0;
  let withoutNumber = 0;

  collection.find(notMigrated).forEach(function (doc) {
    const phone = doc.public.phone;
    const typedPhones = [];

    if (phone && phone.number) {
      const typedPhone = { number: phone.number, type: 'office' };
      if (phone.extension) {
        typedPhone.extension = phone.extension;
      }
      typedPhones.push(typedPhone);
    }

    // Repeats the filter so a trustee saved in CAMS since it was read here keeps the saved number.
    const result = collection.updateOne(
      { _id: doc._id, ...notMigrated },
      {
        $set: { 'public.phones': typedPhones },
        $unset: { 'public.phone': '' },
      },
    );

    updated += result.modifiedCount;
    if (result.modifiedCount && typedPhones.length === 0) withoutNumber++;
  });

  print(`Updated ${updated} document(s).`);
  print(`${withoutNumber} of them had no phone number, so they have no Office number.`);
  print('Migration complete.');
})();
