// Active CAMS trustees with no 'linked' trustee-professional-ids record (issue #3192).
//
// Run in Compass MongoSH (or mongosh). Written for Cosmos DB for MongoDB: it uses only plain
// find() calls with projections and does the anti-join in JavaScript, because Cosmos RU does not
// support $lookup sub-pipelines or $facet.
//
// "Active" = the trustee has at least one trustee-appointments record with status 'active'.
// "Linked" = a trustee-professional-ids record with disposition 'linked'.

const DB_NAME = null; // e.g. 'cams'; null = use the current db
const database = DB_NAME ? db.getSiblingDB(DB_NAME) : db;

// 1. Trustee ids that have a real (linked) ACMS professional id. Evidence is excluded by projection.
const linkedTrusteeIds = new Set(
  database
    .getCollection('trustee-professional-ids')
    .find(
      { documentType: 'TRUSTEE_PROFESSIONAL_ID', disposition: 'linked' },
      { _id: 0, camsTrusteeId: 1 },
    )
    .toArray()
    .map((d) => d.camsTrusteeId),
);

// 2. Active appointments, grouped by trustee.
const activeByTrustee = new Map();
database
  .getCollection('trustee-appointments')
  .find(
    { documentType: 'TRUSTEE_APPOINTMENT', status: 'active' },
    {
      _id: 0,
      trusteeId: 1,
      courtId: 1,
      courtName: 1,
      divisionCode: 1,
      divisionCodes: 1,
      courtDivisionName: 1,
      chapter: 1,
      appointmentType: 1,
    },
  )
  .forEach((a) => {
    const { trusteeId, ...appointment } = a;
    if (!activeByTrustee.has(trusteeId)) activeByTrustee.set(trusteeId, []);
    activeByTrustee.get(trusteeId).push(appointment);
  });

// 3. Trustees that are active (>=1 active appointment) and not linked.
const rows = database
  .getCollection('trustees')
  .find({ documentType: 'TRUSTEE' }, { _id: 0, trusteeId: 1, name: 1 })
  .toArray()
  .filter((t) => activeByTrustee.has(t.trusteeId) && !linkedTrusteeIds.has(t.trusteeId))
  .map((t) => ({
    trusteeId: t.trusteeId,
    name: t.name,
    activeAppointments: activeByTrustee.get(t.trusteeId),
  }))
  .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

print(`Active trustees with no linked ACMS professional id: ${rows.length}`);
rows.forEach((r) => {
  print(`\n${r.name}  (${r.trusteeId})`);
  r.activeAppointments.forEach((a) => {
    const divisions = a.divisionCodes?.join(',') ?? a.divisionCode ?? '';
    print(`  - court ${a.courtId} / division ${divisions}, ch ${a.chapter}, ${a.appointmentType}`);
  });
});

rows; // last expression, so Compass also shows the structured result
