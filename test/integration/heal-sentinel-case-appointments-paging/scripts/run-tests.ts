/**
 * Integration test for HEAL-SENTINEL-CASE-APPOINTMENTS cursor paging against a real MongoDB
 * instance. No mocks: proves the continuation never returns a page it has already returned, using
 * the repository's real `_id > lastId` query (ObjectId coercion + ascending _id sort) and the real
 * HealSentinelCaseAppointmentsUseCase.healPage.
 *
 * Why it exists: the unit tests mock the repository, so none of them runs the cursor through real
 * _id ordering. The handler re-enqueues `{ lastId: nextLastId }` via JSON.stringify, and the driver
 * returns _id as an ObjectId (typed as string); this harness feeds every cursor through the same
 * JSON round trip the queue hop performs.
 *
 * Fixture shape: 60 sentinel appointments in ascending _id order. The first 30 are unresolvable
 * (their acmsProfessionalId has no linked trustee-professional-ids record) — more than one page of
 * 25, so a cursor that failed to advance would return the same 25 forever. The last 30 are
 * resolvable, each mapped 1:1 to a linked professional-id record.
 *
 * Stages:
 *   1. Raw cursor walk (repo.findSentinelAppointments only, nothing healed): pages are
 *      25 / 25 / 10 / 0, no _id repeats, ids strictly ascending, every cursor survives the JSON
 *      round trip as a 24-hex string.
 *   2. healPage loop: pageSize 25 / 25 / 10 / 0, documentsWritten 0 / 20 / 10 / 0 (the first page
 *      heals nothing yet the walk still advances past it; the final empty page ends the run, since
 *      the handler requeues after every non-empty page), terminates with nextLastId null, the 30
 *      resolvable sentinels are replaced by real appointments in BOTH partitions, the 30
 *      unresolvable sentinels are untouched.
 *   3. Re-run from the start: only the 30 unresolvable remain, pages 25 / 5 / 0, nothing healed,
 *      terminates.
 *
 *   4. Professional-id resolution against real Mongo, at the handler's page size: 7 more sentinels
 *      are appended — 3 sharing one linked ACMS id, 2 on an ambiguous id (two linked records for
 *      different trustees), 2 on a conflict id (a 'conflict'-disposition record). One healPage run
 *      at HANDLER_PAGE_SIZE (a single page covering every remaining sentinel) must: read the whole
 *      trustee-professional-ids mapping exactly once, heal exactly the 3 shared-id sentinels in
 *      both partitions, leave the ambiguous and conflict sentinels in place, and log the conflict
 *      once for its ACMS id however many sentinels share it.
 *
 * PAGE_SIZE is the page size for stages 1-3; it must stay smaller than the unresolvable run (30) so
 * a cursor that failed to advance is detectable. HANDLER_PAGE_SIZE mirrors HEAL_PAGE_SIZE in
 * backend/function-apps/dataflows/heal-sentinel-case-appointments.ts (not exported); stage 4 only
 * needs it to be at least the number of remaining sentinels (37).
 *
 * Usage (from test/integration/):
 *   npm run heal-sentinel-case-appointments-paging -- [command]
 *
 * Local workflow:
 *   1. cd heal-sentinel-case-appointments-paging/scripts && ./start-services.sh
 *   2. Create heal-sentinel-case-appointments-paging/.env.local with:
 *        MONGO_CONNECTION_STRING=mongodb://localhost:27017/cams-heal-sentinel-paging-integration?retrywrites=false
 *        COSMOS_DATABASE_NAME=cams-heal-sentinel-paging-integration
 *   3. npm run heal-sentinel-case-appointments-paging -- run
 *   4. npm run heal-sentinel-case-appointments-paging -- clean   (optional; `run` also cleans first)
 *   5. cd heal-sentinel-case-appointments-paging/scripts && ./stop-services.sh
 *
 * Commands:
 *   run     Clean, seed, then run all stages (leaves the end state in place for inspection)
 *   clean   Remove all fixture documents
 *   help    Show this help
 *
 * Exit code is 1 if any assertion fails.
 */

import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { InvocationContext } from '@azure/functions';
import { MongoClient, ObjectId } from 'mongodb';
import ApplicationContextCreator from '../../../../backend/function-apps/azure/application-context-creator';
import factory from '../../../../backend/lib/factory';
import HealSentinelCaseAppointmentsUseCase from '../../../../backend/lib/use-cases/dataflows/heal-sentinel-case-appointments';
import { SENTINEL_TRUSTEE_ID } from '../../../../backend/lib/use-cases/cases/sentinel-trustee';

const HARNESS_DIR = path.resolve(__dirname, '../');

const CASE_COLLECTION = 'case-trustee-appointments';
const TRUSTEE_COLLECTION = 'trustee-case-appointments';
const PROFESSIONAL_IDS_COLLECTION = 'trustee-professional-ids';

const PAGE_SIZE = 25;
const HANDLER_PAGE_SIZE = 500;
const UNRESOLVABLE_COUNT = 30;
const RESOLVABLE_COUNT = 30;
const TOTAL = UNRESOLVABLE_COUNT + RESOLVABLE_COUNT;
// Guards the page loops: a broken cursor would otherwise never terminate.
const MAX_PAGES = 10;

const CASE_PREFIX = 'integration-heal-paging-case-';
const ACMS_PREFIX = 'INTEG-HEAL-PAGING-';
const TRUSTEE_PREFIX = 'integration-heal-paging-trustee-';
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/;

// ---------------------------------------------------------------------------
// Env
// ---------------------------------------------------------------------------

function loadEnv() {
  const localEnvPath = path.join(HARNESS_DIR, '.env.local');
  if (!fs.existsSync(localEnvPath)) {
    console.error(
      `Missing ${localEnvPath} — create it with MONGO_CONNECTION_STRING and COSMOS_DATABASE_NAME set (see the usage header at the top of this file).`,
    );
    process.exit(1);
  }
  dotenv.config({ path: localEnvPath, override: true });
}

loadEnv();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pass(msg: string) {
  console.log(`  ✓ PASS: ${msg}`);
}

function fail(msg: string) {
  console.error(`  ✗ FAIL: ${msg}`);
  process.exitCode = 1;
}

function assertEqual<T>(actual: T, expected: T, msg: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass(`${msg} (${a})`);
  } else {
    fail(`${msg} — expected ${e}, got ${a}`);
  }
}

function assertTrue(condition: boolean, msg: string) {
  if (condition) {
    pass(msg);
  } else {
    fail(msg);
  }
}

async function getMongoClient() {
  const uri = process.env.MONGO_CONNECTION_STRING;
  const dbName = process.env.COSMOS_DATABASE_NAME;
  if (!uri || !dbName) {
    throw new Error('MONGO_CONNECTION_STRING and COSMOS_DATABASE_NAME must be set');
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000 });
  await client.connect();
  return { client, db: client.db(dbName) };
}

async function getAppContext() {
  const invocationContext = new InvocationContext();
  return ApplicationContextCreator.getApplicationContext({
    invocationContext,
    logger: ApplicationContextCreator.getLogger(invocationContext),
  });
}

/**
 * The handler sends `JSON.stringify({ lastId: nextLastId })` and the next invocation reads
 * `message.lastId` back out. At runtime nextLastId is the driver's ObjectId (typed as string),
 * so the round trip is part of what is under test.
 */
function viaQueue(nextLastId: string): string {
  const received = JSON.parse(JSON.stringify({ lastId: nextLastId })) as { lastId: string };
  assertTrue(
    typeof received.lastId === 'string' && OBJECT_ID_HEX.test(received.lastId),
    `cursor survives the queue JSON round trip as a 24-hex string (${String(received.lastId)})`,
  );
  return received.lastId;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date().toISOString();
const ASSIGNED_ON = '2024-01-01T05:00:00.000Z';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function isUnresolvable(n: number): boolean {
  return n <= UNRESOLVABLE_COUNT;
}

function acmsIdFor(n: number): string {
  return isUnresolvable(n) ? `${ACMS_PREFIX}UNMAPPED-${pad(n)}` : `${ACMS_PREFIX}MAPPED-${pad(n)}`;
}

function resolvedTrusteeFor(n: number): string {
  return `${TRUSTEE_PREFIX}${pad(n)}`;
}

function sentinelDocument(n: number) {
  return {
    documentType: 'CASE_APPOINTMENT' as const,
    id: randomUUID(),
    caseId: `${CASE_PREFIX}${pad(n)}`,
    trusteeId: SENTINEL_TRUSTEE_ID,
    assignedOn: ASSIGNED_ON,
    appointedDate: ASSIGNED_ON,
    dateFiled: '2023-01-01',
    chapter: '7',
    courtDivisionCode: '081',
    reason: 'trustee-not-found',
    acmsProfessionalId: acmsIdFor(n),
    createdOn: NOW,
    createdBy: { id: 'integration-test', name: 'Integration Test' },
    updatedOn: NOW,
    updatedBy: { id: 'integration-test', name: 'Integration Test' },
  };
}

// Stage 4 fixtures: numbered after the stage 1-3 population so their _ids sort after it.
const SHARED_ACMS_ID = `${ACMS_PREFIX}SHARED`;
const SHARED_TRUSTEE = `${TRUSTEE_PREFIX}shared`;
const AMBIGUOUS_ACMS_ID = `${ACMS_PREFIX}AMBIGUOUS`;
const CONFLICT_ACMS_ID = `${ACMS_PREFIX}CONFLICT`;
const STAGE4_SENTINELS: Array<{ n: number; acmsProfessionalId: string }> = [
  { n: TOTAL + 1, acmsProfessionalId: SHARED_ACMS_ID },
  { n: TOTAL + 2, acmsProfessionalId: SHARED_ACMS_ID },
  { n: TOTAL + 3, acmsProfessionalId: SHARED_ACMS_ID },
  { n: TOTAL + 4, acmsProfessionalId: AMBIGUOUS_ACMS_ID },
  { n: TOTAL + 5, acmsProfessionalId: AMBIGUOUS_ACMS_ID },
  { n: TOTAL + 6, acmsProfessionalId: CONFLICT_ACMS_ID },
  { n: TOTAL + 7, acmsProfessionalId: CONFLICT_ACMS_ID },
];
const STAGE4_HEALED = 3;

function professionalIdDocument(
  acmsProfessionalId: string,
  camsTrusteeId: string,
  disposition: 'linked' | 'conflict',
) {
  return {
    documentType: 'TRUSTEE_PROFESSIONAL_ID' as const,
    id: randomUUID(),
    acmsProfessionalId,
    camsTrusteeId,
    disposition,
    createdOn: NOW,
    createdBy: { id: 'integration-test', name: 'Integration Test' },
    updatedOn: NOW,
    updatedBy: { id: 'integration-test', name: 'Integration Test' },
  };
}

// ---------------------------------------------------------------------------
// clean / seed
// ---------------------------------------------------------------------------

async function clean() {
  console.log('\nCleaning up integration test data...\n');
  const { client, db } = await getMongoClient();
  try {
    const caseFilter = { caseId: { $regex: `^${CASE_PREFIX}` } };
    const r1 = await db.collection(CASE_COLLECTION).deleteMany(caseFilter);
    const r2 = await db.collection(TRUSTEE_COLLECTION).deleteMany(caseFilter);
    const r3 = await db
      .collection(PROFESSIONAL_IDS_COLLECTION)
      .deleteMany({ acmsProfessionalId: { $regex: `^${ACMS_PREFIX}` } });
    pass(
      `Deleted ${r1.deletedCount} case-partition, ${r2.deletedCount} trustee-partition and ${r3.deletedCount} professional-id document(s)`,
    );
  } finally {
    await client.close();
  }
}

async function seed() {
  console.log('\nSeeding fixtures...\n');
  const { client, db } = await getMongoClient();
  try {
    // Sequential inserts so the driver-assigned ObjectIds ascend in fixture order; the first
    // UNRESOLVABLE_COUNT sort ahead of every resolvable row.
    for (let n = 1; n <= TOTAL; n++) {
      const sentinel = sentinelDocument(n);
      await db.collection(CASE_COLLECTION).insertOne({ _id: new ObjectId(), ...sentinel });
      await db.collection(TRUSTEE_COLLECTION).insertOne({ _id: new ObjectId(), ...sentinel });
      if (!isUnresolvable(n)) {
        await db.collection(PROFESSIONAL_IDS_COLLECTION).insertOne({
          documentType: 'TRUSTEE_PROFESSIONAL_ID',
          acmsProfessionalId: acmsIdFor(n),
          camsTrusteeId: resolvedTrusteeFor(n),
          disposition: 'linked',
          createdOn: NOW,
          createdBy: { id: 'integration-test', name: 'Integration Test' },
          updatedOn: NOW,
          updatedBy: { id: 'integration-test', name: 'Integration Test' },
        });
      }
    }
    pass(
      `Seeded ${TOTAL} sentinel appointment(s) in both partitions (${UNRESOLVABLE_COUNT} unresolvable first, then ${RESOLVABLE_COUNT} resolvable)`,
    );
  } finally {
    await client.close();
  }
}

async function countSentinelsByPrefix(): Promise<{ case: number; trustee: number }> {
  const { client, db } = await getMongoClient();
  try {
    const filter = {
      caseId: { $regex: `^${CASE_PREFIX}` },
      trusteeId: SENTINEL_TRUSTEE_ID,
    };
    return {
      case: await db.collection(CASE_COLLECTION).countDocuments(filter),
      trustee: await db.collection(TRUSTEE_COLLECTION).countDocuments(filter),
    };
  } finally {
    await client.close();
  }
}

// ---------------------------------------------------------------------------
// Stage 1 — raw cursor walk, nothing healed
// ---------------------------------------------------------------------------

async function stage1RawCursorWalk() {
  console.log('\nStage 1: raw cursor walk — repo.findSentinelAppointments, nothing healed\n');
  const context = await getAppContext();
  const repo = factory.getTrusteeCaseAppointmentsRepository(context);

  const seen: string[] = [];
  const pageSizes: number[] = [];
  let lastId: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await repo.findSentinelAppointments(lastId, PAGE_SIZE);
    pageSizes.push(rows.length);
    if (rows.length === 0) break;
    for (const row of rows) seen.push(String(row._id));
    lastId = viaQueue(rows[rows.length - 1]._id);
  }

  assertEqual(pageSizes, [25, 25, 10, 0], 'page sizes walk the whole population then end empty');
  assertEqual(new Set(seen).size, seen.length, 'no _id is returned on more than one page');
  assertEqual(seen.length, TOTAL, 'every seeded sentinel is returned exactly once');
  assertTrue(
    seen.every((id, i) => i === 0 || seen[i - 1] < id),
    '_ids are returned in strictly ascending order across pages',
  );
}

// ---------------------------------------------------------------------------
// Stage 2 — healPage loop
// ---------------------------------------------------------------------------

type PageSummary = { pageSize: number; documentsWritten: number; documentsFailed: number };

async function runHealLoop(): Promise<PageSummary[]> {
  const context = await getAppContext();
  const useCase = new HealSentinelCaseAppointmentsUseCase(context);
  const pages: PageSummary[] = [];
  let lastId: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await useCase.healPage(lastId, PAGE_SIZE);
    pages.push({
      pageSize: result.pageSize,
      documentsWritten: result.documentsWritten,
      documentsFailed: result.documentsFailed,
    });
    if (result.nextLastId === null) return pages;
    lastId = viaQueue(result.nextLastId);
  }
  fail(`healPage loop did not terminate within ${MAX_PAGES} pages — the cursor is not advancing`);
  return pages;
}

async function stage2HealLoop() {
  console.log('\nStage 2: healPage loop — heals the resolvable rows, walks past the rest\n');
  const pages = await runHealLoop();

  assertEqual(
    pages.map((p) => p.pageSize),
    [25, 25, 10, 0],
    'page sizes: 25 unresolvable, 5 unresolvable + 20 resolvable, 10 resolvable, then the empty page that ends the run',
  );
  assertEqual(
    pages.map((p) => p.documentsWritten),
    [0, 20, 10, 0],
    'documentsWritten per page — page 1 heals nothing yet the walk still advances',
  );
  assertEqual(
    pages.map((p) => p.documentsFailed),
    [0, 0, 0, 0],
    'no per-record failures',
  );

  const remaining = await countSentinelsByPrefix();
  assertEqual(
    remaining.case,
    UNRESOLVABLE_COUNT,
    'case partition: only unresolvable sentinels remain',
  );
  assertEqual(
    remaining.trustee,
    UNRESOLVABLE_COUNT,
    'trustee partition: only unresolvable sentinels remain',
  );

  const { client, db } = await getMongoClient();
  try {
    for (const collection of [CASE_COLLECTION, TRUSTEE_COLLECTION]) {
      const healed = await db
        .collection(collection)
        .find({
          documentType: 'CASE_APPOINTMENT',
          caseId: { $regex: `^${CASE_PREFIX}` },
          trusteeId: { $regex: `^${TRUSTEE_PREFIX}` },
        })
        .toArray();
      assertEqual(
        healed.length,
        RESOLVABLE_COUNT,
        `${collection}: one healed appointment per resolvable sentinel`,
      );
      const correctlyResolved = healed.every(
        (doc) =>
          doc.trusteeId ===
          resolvedTrusteeFor(Number(String(doc.caseId).slice(CASE_PREFIX.length))),
      );
      assertTrue(
        correctlyResolved,
        `${collection}: each healed appointment carries its own resolved trusteeId`,
      );
      assertTrue(
        healed.every((doc) => doc.reason === undefined && doc.acmsProfessionalId === undefined),
        `${collection}: sentinel-only markers are not carried onto healed appointments`,
      );
    }
  } finally {
    await client.close();
  }
}

// ---------------------------------------------------------------------------
// Stage 3 — re-run is idempotent
// ---------------------------------------------------------------------------

async function stage3Rerun() {
  console.log('\nStage 3: re-run from the start — only unresolvable sentinels remain\n');
  const pages = await runHealLoop();
  assertEqual(
    pages.map((p) => p.pageSize),
    [25, 5, 0],
    'page sizes: the 30 unresolvable sentinels in pages of 25 and 5, then the empty page that ends the run',
  );
  assertEqual(
    pages.map((p) => p.documentsWritten),
    [0, 0, 0],
    'nothing is healed on the re-run',
  );
  const remaining = await countSentinelsByPrefix();
  assertEqual(remaining.case, UNRESOLVABLE_COUNT, 'case partition unchanged by the re-run');
  assertEqual(remaining.trustee, UNRESOLVABLE_COUNT, 'trustee partition unchanged by the re-run');
}

// ---------------------------------------------------------------------------
// Stage 4 — resolution cache against real Mongo, at the handler's page size
// ---------------------------------------------------------------------------

async function seedStage4() {
  const { client, db } = await getMongoClient();
  try {
    for (const { n, acmsProfessionalId } of STAGE4_SENTINELS) {
      const sentinel = { ...sentinelDocument(n), acmsProfessionalId };
      await db.collection(CASE_COLLECTION).insertOne({ _id: new ObjectId(), ...sentinel });
      await db.collection(TRUSTEE_COLLECTION).insertOne({ _id: new ObjectId(), ...sentinel });
    }
    await db
      .collection(PROFESSIONAL_IDS_COLLECTION)
      .insertMany([
        professionalIdDocument(SHARED_ACMS_ID, SHARED_TRUSTEE, 'linked'),
        professionalIdDocument(AMBIGUOUS_ACMS_ID, `${TRUSTEE_PREFIX}ambiguous-a`, 'linked'),
        professionalIdDocument(AMBIGUOUS_ACMS_ID, `${TRUSTEE_PREFIX}ambiguous-b`, 'linked'),
        professionalIdDocument(CONFLICT_ACMS_ID, `${TRUSTEE_PREFIX}conflict`, 'conflict'),
      ]);
    pass(
      `Seeded ${STAGE4_SENTINELS.length} more sentinel(s): 3 sharing a linked id, 2 ambiguous, 2 conflict`,
    );
  } finally {
    await client.close();
  }
}

async function stage4ResolutionCache() {
  console.log(
    '\nStage 4: resolution cache — one mapping read, shared, ambiguous and conflict ids\n',
  );
  await seedStage4();

  const context = await getAppContext();
  const professionalIdsRepo = factory.getTrusteeProfessionalIdsRepository(context);
  let findAllCalls = 0;
  const originalFindAll = professionalIdsRepo.findAll.bind(professionalIdsRepo);
  professionalIdsRepo.findAll = async () => {
    findAllCalls++;
    return originalFindAll();
  };
  const conflictWarnings: string[] = [];
  const originalWarn = context.logger.warn.bind(context.logger);
  context.logger.warn = (module: string, message: string, ...rest: unknown[]) => {
    if (message.includes('data-integrity conflict')) conflictWarnings.push(message);
    return originalWarn(module, message, ...rest);
  };

  const useCase = new HealSentinelCaseAppointmentsUseCase(context);
  const pages: PageSummary[] = [];
  let lastId: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await useCase.healPage(lastId, HANDLER_PAGE_SIZE);
    pages.push({
      pageSize: result.pageSize,
      documentsWritten: result.documentsWritten,
      documentsFailed: result.documentsFailed,
    });
    if (result.nextLastId === null) break;
    lastId = viaQueue(result.nextLastId);
  }

  const remainingBefore = UNRESOLVABLE_COUNT + STAGE4_SENTINELS.length;
  assertEqual(
    pages.map((p) => p.pageSize),
    [remainingBefore, 0],
    'one page covers every remaining sentinel at the handler page size, then the empty page',
  );
  assertEqual(
    pages.map((p) => p.documentsWritten),
    [STAGE4_HEALED, 0],
    'only the 3 shared-id sentinels heal; ambiguous and conflict sentinels do not',
  );
  assertEqual(
    pages.map((p) => p.documentsFailed),
    [0, 0],
    'no per-record failures',
  );
  assertEqual(
    findAllCalls,
    1,
    'trustee-professional-ids is read once for the whole run, not once per sentinel or page',
  );
  assertEqual(
    conflictWarnings.length,
    1,
    'the conflict ACMS id is logged once however many sentinels share it',
  );

  const remaining = await countSentinelsByPrefix();
  const expectedRemaining = remainingBefore - STAGE4_HEALED;
  assertEqual(
    remaining.case,
    expectedRemaining,
    'case partition: ambiguous/conflict/unresolvable remain',
  );
  assertEqual(
    remaining.trustee,
    expectedRemaining,
    'trustee partition: ambiguous/conflict/unresolvable remain',
  );

  const { client, db } = await getMongoClient();
  try {
    for (const collection of [CASE_COLLECTION, TRUSTEE_COLLECTION]) {
      const shared = await db
        .collection(collection)
        .countDocuments({ documentType: 'CASE_APPOINTMENT', trusteeId: SHARED_TRUSTEE });
      assertEqual(
        shared,
        STAGE4_HEALED,
        `${collection}: the shared-id sentinels each healed to the shared trustee`,
      );
    }
  } finally {
    await client.close();
  }
}

// ---------------------------------------------------------------------------
// CLI dispatch
// ---------------------------------------------------------------------------

async function run() {
  await clean();
  await seed();
  await stage1RawCursorWalk();
  await stage2HealLoop();
  await stage3Rerun();
  await stage4ResolutionCache();
}

async function main() {
  const command = process.argv[2] ?? 'help';

  console.log('='.repeat(60));
  console.log('HEAL-SENTINEL-CASE-APPOINTMENTS — Paging Integration Test');
  console.log('='.repeat(60));

  switch (command) {
    case 'run':
      await run();
      break;
    case 'clean':
      await clean();
      break;
    case 'help':
    default: {
      const HARNESS = 'npm run heal-sentinel-case-appointments-paging --';
      console.log('\nUsage (from test/integration/):');
      console.log(`  ${HARNESS} <command>`);
      console.log('\nLocal workflow:');
      console.log('  1. ./heal-sentinel-case-appointments-paging/scripts/start-services.sh');
      console.log(
        '  2. Create heal-sentinel-case-appointments-paging/.env.local with MONGO_CONNECTION_STRING and COSMOS_DATABASE_NAME',
      );
      console.log(`  3. ${HARNESS} run`);
      console.log('  4. ./heal-sentinel-case-appointments-paging/scripts/stop-services.sh');
      console.log('\nAll commands:');
      console.log('  run     Clean, seed, then run all stages');
      console.log('  clean   Remove seeded data');
      console.log('  help    Show this help');
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log(process.exitCode ? 'RESULT: FAIL' : 'RESULT: OK');
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
