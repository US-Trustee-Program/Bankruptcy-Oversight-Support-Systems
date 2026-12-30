/**
 * case-sync-appointments integration harness.
 *
 * What case sync does to a case's trustee appointment rows when it loads the case. Each scenario
 * (see scenarios.ts) is rendered into a real DXTR_INT SQL Edge database and a real MongoDB, then
 * driven IN-PROCESS through the production ExportAndLoadCase.exportAndLoad (DXTR getCaseDetail ->
 * appointment updates -> SYNCED_CASE), and the rows left in case-trustee-appointments and
 * trustee-case-appointments are asserted. No Azure Functions host, queues or mocks.
 *
 * Usage (from test/integration/):
 *   npm run case-sync-appointments -- <command> [options]
 *
 * Commands:
 *   check-env    Verify environment
 *   seed-schema  Create DXTR_INT, apply the DXTR DDL and load office reference data
 *   run          Run every scenario; options: --only <key>, --verbose (show production log lines)
 *   list         List scenarios with their basis
 *   clean        Wipe all fixture data from DXTR_INT and Mongo
 *   help         This text
 *
 * Exit codes: 0 all pass, 1 a failure or nothing matched --only, 3 a database is unreachable,
 * 4 refused by the local-only guard.
 */
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { InvocationContext } from '@azure/functions';
import { MongoClient, Db, Document } from 'mongodb';
import * as mssql from 'mssql';
import { randomUUID } from 'crypto';
import ApplicationContextCreator from '../../../../backend/function-apps/azure/application-context-creator';
import ExportAndLoadCase from '../../../../backend/lib/use-cases/dataflows/export-and-load-case';
import { ApplicationContext } from '../../../../backend/lib/adapters/types/basic';
import { DIVISION, ExpectedRow, Scenario, SCENARIOS, StoredRow } from './scenarios';

const HARNESS_DIR = path.resolve(__dirname, '../');
const SEED_DIR = path.join(HARNESS_DIR, 'seed');
const CASE_COLLECTION = 'case-trustee-appointments';
const TRUSTEE_COLLECTION = 'trustee-case-appointments';
const SEEDED_UPDATED_ON = '2026-01-01T00:00:00.000Z';
const SYSTEM = { id: 'SYSTEM', name: 'SYSTEM' };

function loadEnv() {
  const envPath = path.join(HARNESS_DIR, '.env.local');
  if (!fs.existsSync(envPath)) {
    console.error(
      `Missing ${envPath}. Copy .env.local.template to .env.local and set the password (see README.md).`,
    );
    process.exit(1);
  }
  dotenv.config({ path: envPath, override: true });
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const realLog = console.log.bind(console);
// The production logger prints each DEBUG/INFO/WARN record as a one-element array. Hide those so
// scenario output stays readable; ERROR records and --verbose still show everything.
if (!process.argv.includes('--verbose')) {
  for (const method of ['log', 'debug', 'info', 'warn'] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      const first = args[0];
      if (
        Array.isArray(first) &&
        typeof first[0] === 'string' &&
        /^\[(DEBUG|INFO|WARN)\]/.test(first[0])
      ) {
        return;
      }
      original(...args);
    };
  }
}

function line(msg: string) {
  realLog(msg);
}

class Reporter {
  failures = 0;
  step(kind: 'Given' | 'When' | 'Then' | 'And', text: string) {
    line(`    ${kind.padEnd(5)} ${text}`);
  }
  check(ok: boolean, passMsg: string, failMsg: string) {
    if (ok) {
      line(`      ✓ ${passMsg}`);
    } else {
      this.failures += 1;
      line(`      ✗ ${failMsg}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

const dxtrDatabase = () => process.env.MSSQL_DATABASE_DXTR || 'DXTR_INT';

async function dxtrPool(database = dxtrDatabase()) {
  const host = process.env.MSSQL_HOST;
  if (!host) throw new Error('MSSQL_HOST is not set');
  return new mssql.ConnectionPool({
    server: host,
    port: Number(process.env.MSSQL_PORT) || 1433,
    database,
    user: process.env.MSSQL_USER,
    password: process.env.MSSQL_PASS,
    options: {
      encrypt: process.env.MSSQL_ENCRYPT?.toLowerCase() === 'true',
      trustServerCertificate: process.env.MSSQL_TRUST_UNSIGNED_CERT?.toLowerCase() === 'true',
    },
    requestTimeout: 120000,
  }).connect();
}

async function getMongo(): Promise<{ client: MongoClient; db: Db }> {
  const uri = process.env.MONGO_CONNECTION_STRING;
  const name = process.env.COSMOS_DATABASE_NAME;
  if (!uri || !name)
    throw new Error('MONGO_CONNECTION_STRING and COSMOS_DATABASE_NAME must be set');
  // ignoreUndefined matches production (mongo-humble.ts).
  const client = new MongoClient(uri, { ignoreUndefined: true, serverSelectionTimeoutMS: 5000 });
  await client.connect();
  return { client, db: client.db(name) };
}

async function executeSqlFile(pool: mssql.ConnectionPool, file: string) {
  const batches = fs
    .readFileSync(file, 'utf-8')
    .split(/^\s*GO\s*$/im)
    .map((b) => b.trim())
    .filter(Boolean);
  for (const [i, batch] of batches.entries()) {
    try {
      await pool.request().query(batch);
    } catch (e) {
      throw new Error(
        `${path.basename(file)} batch ${i + 1}/${batches.length} failed: ${(e as Error).message}`,
      );
    }
  }
}

async function getContext(): Promise<ApplicationContext> {
  const invocationContext = new InvocationContext();
  return ApplicationContextCreator.getApplicationContext({
    invocationContext,
    logger: ApplicationContextCreator.getLogger(invocationContext),
  });
}

// ---------------------------------------------------------------------------
// Schema and wipe
// ---------------------------------------------------------------------------

async function seedSchema() {
  const master = await dxtrPool('master');
  try {
    await master
      .request()
      .query(
        `IF NOT EXISTS (SELECT 1 FROM sys.databases WHERE name = '${dxtrDatabase()}') CREATE DATABASE [${dxtrDatabase()}]`,
      );
  } finally {
    await master.close();
  }
  const pool = await dxtrPool();
  try {
    await executeSqlFile(pool, path.join(SEED_DIR, '00-seed-dxtr-schema.sql'));
    await executeSqlFile(pool, path.join(SEED_DIR, '01-seed-dxtr-offices.sql'));
  } finally {
    await pool.close();
  }
  line(`  ✓ DXTR schema applied and office reference data loaded (${dxtrDatabase()})`);
}

async function wipeAll() {
  const pool = await dxtrPool();
  try {
    await pool
      .request()
      .batch(
        'DELETE FROM dbo.AO_TX; DELETE FROM dbo.AO_PY; DELETE FROM dbo.AO_AT; DELETE FROM dbo.AO_CS;',
      );
  } finally {
    await pool.close();
  }
  const { client, db } = await getMongo();
  try {
    await db.command({ profile: 0 });
    await db
      .collection('system.profile')
      .drop()
      .catch(() => undefined);
    for (const name of ['cases', CASE_COLLECTION, TRUSTEE_COLLECTION]) {
      await db.collection(name).deleteMany({});
    }
  } finally {
    await client.close();
  }
}

// ---------------------------------------------------------------------------
// The "Given": DXTR rows and CAMS documents
// ---------------------------------------------------------------------------

/** '2026-07-01' -> '260701', the date form packed into a DXTR transaction record. */
const toYymmdd = (iso: string): string => iso.slice(2).replace(/-/g, '');

async function renderDxtrCase(pool: mssql.ConnectionPool, s: Scenario) {
  const spec = s.dxtrCase;
  const dxtrId = '999000001';
  const caseNumber = spec.caseId.slice(4); // '26-00001'
  const blankRec = ''.padEnd(237, ' ');
  await pool
    .request()
    .input('id', mssql.VarChar(9), dxtrId)
    .input('court', mssql.VarChar(4), DIVISION.court)
    .input('caseNumber', mssql.VarChar(10), caseNumber)
    .input('div', mssql.VarChar(3), DIVISION.code)
    .input('chapter', mssql.VarChar(3), spec.chapter ?? '7')
    .input('grp', mssql.VarChar(2), DIVISION.group)
    .input('title', mssql.VarChar(80), `Fixture Debtor ${spec.caseId}`)
    .input('filed', mssql.DateTime2, new Date(`${spec.filed ?? '2026-01-15'}T00:00:00Z`)).query(`
      INSERT INTO dbo.AO_CS (CS_CASEID, COURT_ID, CASE_ID, CS_DIV, CS_CHAPTER, GRP_DES, CS_SHORT_TITLE, CS_DATE_FILED)
      VALUES (@id, @court, @caseNumber, @div, @chapter, @grp, @title, @filed)`);
  // getCaseSummary requires a debtor.
  await pool
    .request()
    .input('id', mssql.VarChar(9), dxtrId)
    .input('court', mssql.VarChar(4), DIVISION.court)
    .input('last', mssql.VarChar(200), `Debtor ${spec.caseId}`).query(`
      INSERT INTO dbo.AO_PY (CS_CASEID, COURT_ID, PY_ROLE, PY_FIRST_NAME, PY_LAST_NAME, PY_CITY, PY_STATE, PY_ZIP)
      VALUES (@id, @court, 'db', 'Fixture', @last, 'New York', 'NY', '10004')`);
  // Closing and reopening transactions: TX_TYPE 'O', the date packed at REC[20..25] (1-based).
  for (const [code, date] of [
    ['CBC', spec.closedOn],
    ['OCO', spec.reopenedOn],
  ] as const) {
    if (!date) continue;
    await pool
      .request()
      .input('id', mssql.VarChar(9), dxtrId)
      .input('court', mssql.VarChar(4), DIVISION.court)
      .input('code', mssql.VarChar(3), code)
      .input('txDate', mssql.DateTime2, new Date(`${date}T00:00:00Z`))
      .input('rec', mssql.VarChar(237), blankRec).query(`
        INSERT INTO dbo.AO_TX (CS_CASEID, COURT_ID, TX_TYPE, TX_CODE, TX_DATE, REC)
        VALUES (@id, @court, 'O', @code, @txDate, STUFF(@rec, 20, 6, '${toYymmdd(date)}'))`);
  }
}

async function seedMongo(db: Db, s: Scenario) {
  if (s.syncedCase) {
    const c = s.syncedCase;
    await db.collection('cases').insertOne({
      documentType: 'SYNCED_CASE',
      caseId: s.dxtrCase.caseId,
      dxtrId: '999000001',
      courtId: DIVISION.court,
      courtDivisionCode: DIVISION.code,
      regionId: DIVISION.region,
      chapter: c.chapter ?? '7',
      dateFiled: c.filed ?? '2026-01-15',
      ...(c.closedDate ? { closedDate: c.closedDate } : {}),
      ...(c.reopenedDate ? { reopenedDate: c.reopenedDate } : {}),
      caseTitle: `Fixture Debtor ${s.dxtrCase.caseId}`,
      debtor: { name: `Fixture Debtor ${s.dxtrCase.caseId}` },
      updatedOn: SEEDED_UPDATED_ON,
      updatedBy: SYSTEM,
    });
  }
  for (const row of s.rows) await insertRow(db, row);
}

/** Written to both collections with one id, as the repository dual-writes. */
async function insertRow(db: Db, row: StoredRow) {
  const doc = {
    id: randomUUID(),
    documentType: row.documentType,
    caseId: row.caseId,
    trusteeId: row.trusteeId,
    assignedOn: row.assignedOn,
    appointedDate: row.assignedOn,
    ...(row.unassignedOn ? { unassignedOn: row.unassignedOn } : {}),
    ...(row.isSurrogate ? { isSurrogate: true, variant: 'fixture' } : {}),
    courtId: DIVISION.court,
    ...(row.court ?? {}),
    createdOn: SEEDED_UPDATED_ON,
    createdBy: SYSTEM,
    updatedOn: SEEDED_UPDATED_ON,
    updatedBy: SYSTEM,
  };
  await db.collection(CASE_COLLECTION).insertOne({ ...doc });
  await db.collection(TRUSTEE_COLLECTION).insertOne({ ...doc });
}

// ---------------------------------------------------------------------------
// The "Then"
// ---------------------------------------------------------------------------

type RowDoc = Document & {
  trusteeId: string;
  assignedOn: string;
  unassignedOn?: string;
  isSurrogate?: boolean;
  chapter?: string;
  courtDivisionCode?: string;
  dateFiled?: string;
  closedDate?: string;
  reopenedDate?: string;
  caseStatus?: string;
  updatedOn?: string;
};

const day = (iso?: string) => (iso ? iso.slice(0, 10) : undefined);
const describeRow = (d: RowDoc) =>
  `${d.trusteeId} ${day(d.assignedOn)}→${day(d.unassignedOn) ?? 'open'}`;

function problemsWith(d: RowDoc, e: ExpectedRow): string[] {
  const problems: string[] = [];
  if (day(d.unassignedOn) !== e.unassignedOn)
    problems.push(`unassignedOn ${day(d.unassignedOn) ?? 'open'} ≠ ${e.unassignedOn ?? 'open'}`);
  if (Boolean(d.isSurrogate) !== Boolean(e.isSurrogate))
    problems.push(e.isSurrogate ? 'expected a placeholder' : 'unexpected placeholder');
  for (const field of ['chapter', 'courtDivisionCode', 'dateFiled', 'caseStatus'] as const) {
    if (e[field] !== undefined && d[field] !== e[field])
      problems.push(`${field} ${d[field]} ≠ ${e[field]}`);
  }
  for (const field of ['closedDate', 'reopenedDate'] as const) {
    if (e[field] === null && d[field]) problems.push(`${field} ${d[field]} should be absent`);
    if (e[field] && day(d[field]) !== e[field]) problems.push(`${field} ${d[field]} ≠ ${e[field]}`);
  }
  return problems;
}

async function assertPlaced(r: Reporter, db: Db, caseId: string, expected: ExpectedRow[]) {
  r.step('Then', `case ${caseId} has ${expected.length} placed appointment(s)`);
  const read = (name: string): Promise<RowDoc[]> =>
    db.collection<RowDoc>(name).find({ documentType: 'CASE_APPOINTMENT', caseId }).toArray();
  const [primary, secondary] = await Promise.all([read(CASE_COLLECTION), read(TRUSTEE_COLLECTION)]);
  r.check(
    primary.length === expected.length,
    `${primary.length} row(s)`,
    `${primary.length} row(s) [${primary.map(describeRow).join(', ')}], expected ${expected.length}`,
  );
  for (const e of expected) {
    const match = primary.find(
      (d) => d.trusteeId === e.trusteeId && day(d.assignedOn) === e.assignedOn,
    );
    if (!match) {
      r.check(false, '', `no row for ${e.trusteeId} ${e.assignedOn}`);
      continue;
    }
    const problems = problemsWith(match, e);
    r.check(
      problems.length === 0,
      `${describeRow(match)} ${match.caseStatus ?? ''}`.trim(),
      `${describeRow(match)}: ${problems.join('; ')}`,
    );
  }
  const key = (d: RowDoc) =>
    [
      d.trusteeId,
      day(d.assignedOn),
      day(d.unassignedOn) ?? '',
      d.chapter ?? '',
      d.courtDivisionCode ?? '',
      day(d.dateFiled) ?? '',
      day(d.closedDate) ?? '',
      day(d.reopenedDate) ?? '',
      d.caseStatus ?? '',
      d.isSurrogate ? 'surrogate' : '',
    ].join('|');
  const a = primary.map(key).sort().join(',');
  const b = secondary.map(key).sort().join(',');
  r.check(a === b, 'both collections agree', `collections disagree [${a}] vs [${b}]`);
}

async function assertNoParked(r: Reporter, db: Db, caseId: string) {
  r.step('And', `case ${caseId} has no parked row in either collection`);
  for (const name of [CASE_COLLECTION, TRUSTEE_COLLECTION]) {
    const n = await db
      .collection(name)
      .countDocuments({ documentType: 'CASE_APPOINTMENT_UNATTACHED', caseId });
    r.check(n === 0, `${name}: none`, `${name}: ${n} parked row(s) left`);
  }
}

async function assertUntouched(r: Reporter, db: Db, caseId: string) {
  r.step('And', `case ${caseId}'s stored rows are untouched`);
  for (const name of [CASE_COLLECTION, TRUSTEE_COLLECTION]) {
    const docs = await db.collection<RowDoc>(name).find({ caseId }).toArray();
    const changed = docs.filter((d) => d.updatedOn !== SEEDED_UPDATED_ON);
    r.check(
      docs.length > 0 && changed.length === 0,
      `${name}: ${docs.length} unchanged`,
      docs.length === 0 ? `${name}: rows are gone` : `${name}: ${changed.length} row(s) modified`,
    );
  }
}

// --- Mongo profiler: every operation the load sent to the two appointment collections ---

type ProfileEntry = { ns: string; op: string; command?: Document };

/** The query filter of a profiled operation, or undefined for one that has none (an insert). */
function filterOf(entry: ProfileEntry): Document | undefined {
  const c = entry.command ?? {};
  if (c.filter) return c.filter; // find
  if (c.q) return c.q; // update, delete
  if (c.query) return c.query; // count, findAndModify
  const match = Array.isArray(c.pipeline) ? c.pipeline.find((stage) => stage.$match) : undefined;
  return match?.$match; // aggregate (countDocuments)
}

/** True when the filter constrains `field` at its top level or inside a top-level $and. */
function constrains(filter: Document, field: string): boolean {
  if (field in filter) return true;
  return Array.isArray(filter.$and) && filter.$and.some((part) => constrains(part, field));
}

async function readProfile(db: Db): Promise<ProfileEntry[]> {
  const dbName = db.databaseName;
  return (await db
    .collection('system.profile')
    .find({
      ns: { $in: [`${dbName}.${CASE_COLLECTION}`, `${dbName}.${TRUSTEE_COLLECTION}`] },
      op: { $in: ['query', 'update', 'remove', 'insert', 'command'] },
    })
    .toArray()) as unknown as ProfileEntry[];
}

function assertPartitionKeyed(r: Reporter, entries: ProfileEntry[]) {
  r.step('And', 'every appointment operation carries its partition key');
  const keyFor = (ns: string) => (ns.endsWith(`.${CASE_COLLECTION}`) ? 'caseId' : 'trusteeId');
  const filtered = entries.filter((e) => e.op !== 'insert');
  const unkeyed = filtered.filter((e) => {
    const filter = filterOf(e);
    return !filter || !constrains(filter, keyFor(e.ns));
  });
  r.check(
    filtered.length > 0 && unkeyed.length === 0,
    `${filtered.length} operation(s), each filtered on its key`,
    filtered.length === 0
      ? 'the profiler recorded no appointment operations'
      : `${unkeyed.length} operation(s) without the key: ${unkeyed
          .map((e) => `${e.op} ${e.ns.split('.').pop()} ${JSON.stringify(filterOf(e))}`)
          .join('; ')}`,
  );
}

function assertWriteCount(r: Reporter, entries: ProfileEntry[], expected: number) {
  r.step('And', `case sync sends ${expected} write(s) to the appointment collections`);
  const writes = entries.filter((e) => ['update', 'remove', 'insert'].includes(e.op));
  r.check(
    writes.length === expected,
    `${writes.length} write(s)`,
    `${writes.length} write(s): ${writes.map((e) => `${e.op} ${e.ns.split('.').pop()}`).join(', ')}`,
  );
}

// ---------------------------------------------------------------------------
// Scenario execution
// ---------------------------------------------------------------------------

async function runScenario(context: ApplicationContext, s: Scenario): Promise<boolean> {
  line(`\n  Scenario: ${s.title}   (${s.basis}; ${s.note})`);
  const r = new Reporter();
  await wipeAll();
  const pool = await dxtrPool();
  const { client, db } = await getMongo();
  try {
    await renderDxtrCase(pool, s);
    await seedMongo(db, s);
    const parked = s.rows.filter((row) => row.documentType === 'CASE_APPOINTMENT_UNATTACHED');
    r.step(
      'Given',
      `${s.syncedCase ? 'a case already in CAMS' : 'a case not yet in CAMS'}, ${s.rows.length - parked.length} placed and ${parked.length} parked row(s)`,
    );
    r.step('When', `case sync loads ${s.dxtrCase.caseId} from DXTR`);

    await db.command({ profile: 2 });
    const [event] = await ExportAndLoadCase.exportAndLoad(context, [
      { type: 'CASE_CHANGED', caseId: s.dxtrCase.caseId },
    ]);
    await db.command({ profile: 0 });
    const profile = await readProfile(db);

    r.step('Then', 'the load succeeds');
    r.check(
      !event.error && !event.appointmentPatchFailed && !event.divisionChange,
      'no error, no failed appointment patch',
      `error: ${String((event.error as Error | undefined)?.message ?? event.error)}; appointmentPatchFailed: ${event.appointmentPatchFailed}`,
    );
    for (const [caseId, expected] of Object.entries(s.expect.placed)) {
      await assertPlaced(r, db, caseId, expected);
    }
    for (const caseId of s.expect.noParked ?? []) await assertNoParked(r, db, caseId);
    for (const caseId of s.expect.untouched ?? []) await assertUntouched(r, db, caseId);
    if (s.expect.partitionKeyed) assertPartitionKeyed(r, profile);
    if (s.expect.appointmentWrites !== undefined) {
      assertWriteCount(r, profile, s.expect.appointmentWrites);
    }
  } catch (e) {
    r.check(false, '', `infrastructure or harness error: ${(e as Error).stack ?? e}`);
  } finally {
    await pool.close();
    await client.close();
  }
  return r.failures === 0;
}

async function preflight(): Promise<boolean> {
  const problems: string[] = [];
  try {
    const { client, db } = await getMongo();
    await db.command({ ping: 1 });
    await client.close();
  } catch (e) {
    problems.push(`MongoDB: ${(e as Error).message}`);
  }
  try {
    const pool = await dxtrPool();
    await pool.request().query('SELECT 1 FROM dbo.AO_AT WHERE 1 = 0');
    await pool.close();
  } catch (e) {
    problems.push(`DXTR SQL: ${(e as Error).message}`);
  }
  if (problems.length > 0) {
    line(
      '\n  Infrastructure is not reachable (is start-services.sh running, and seed-schema done?):',
    );
    for (const problem of problems) line(`   - ${problem}`);
    process.exitCode = 3;
    return false;
  }
  return true;
}

async function run() {
  if (!(await preflight())) return;
  const onlyIndex = process.argv.indexOf('--only');
  const only = onlyIndex > 0 ? process.argv[onlyIndex + 1] : undefined;
  const selected = SCENARIOS.filter((s) => !only || s.key === only);
  if (selected.length === 0) {
    line(`\n  No scenario matched --only ${only}.`);
    process.exitCode = 1;
    return;
  }
  const context = await getContext();
  let failed = 0;
  for (const s of selected) {
    if (!(await runScenario(context, s))) failed += 1;
  }
  await wipeAll();
  line(
    `\n  ${selected.length - failed} passed, ${failed} failed (of ${selected.length} scenario(s)).`,
  );
  if (failed > 0) process.exitCode = 1;
}

function list() {
  for (const s of SCENARIOS) line(`  ${s.key.padEnd(42)} ${s.basis.padEnd(8)} ${s.title}`);
}

function checkEnv() {
  let ok = true;
  for (const name of [
    'MONGO_CONNECTION_STRING',
    'COSMOS_DATABASE_NAME',
    'MSSQL_HOST',
    'MSSQL_PASS',
  ]) {
    const present = Boolean(process.env[name]);
    ok = ok && present;
    line(`  ${present ? '✓' : '✗'} ${name}`);
  }
  if (!ok) process.exitCode = 1;
}

function help() {
  const header = fs.readFileSync(__filename, 'utf-8').split('*/')[0];
  line(header.replace(/^\/\*\*\n/, '').replace(/^ \* ?/gm, ''));
}

/**
 * Refuse to run anything destructive unless every target is local and the Mongo database name is
 * disposable: wipeAll() deletes every document in three collections and every fixture table row.
 * The name rule copies the '-idxtest-' convention of ../_lib/ephemeral-cosmos-database.ts.
 */
function assertLocalTargets() {
  const problems: string[] = [];
  const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const dbName = process.env.COSMOS_DATABASE_NAME ?? '';
  if (!dbName.includes('-idxtest-')) {
    problems.push(
      `COSMOS_DATABASE_NAME '${dbName}' must contain '-idxtest-' (disposable databases only)`,
    );
  }
  const uri = process.env.MONGO_CONNECTION_STRING ?? '';
  const match = uri.match(/^mongodb(\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/);
  if (!match || match[1]) {
    problems.push('MONGO_CONNECTION_STRING must be a plain mongodb:// URI to a local host');
  } else {
    for (const hostPort of match[2].split(',')) {
      const host = hostPort.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (!isLocal(host)) problems.push(`MONGO_CONNECTION_STRING host '${host}' is not local`);
    }
  }
  const sqlHost = process.env.MSSQL_HOST ?? '';
  if (!isLocal(sqlHost)) problems.push(`MSSQL_HOST '${sqlHost}' is not local`);
  if (problems.length > 0) {
    console.error(
      '\nRefusing to run: this harness wipes its databases and only runs against local containers.',
    );
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(4);
  }
}

async function main() {
  const command = process.argv[2] ?? 'help';
  if (command !== 'list' && command !== 'help') loadEnv();
  if (['seed-schema', 'run', 'clean'].includes(command)) assertLocalTargets();
  switch (command) {
    case 'check-env':
      return checkEnv();
    case 'seed-schema':
      return seedSchema();
    case 'run':
      return run();
    case 'list':
      return list();
    case 'clean':
      await wipeAll();
      return line('Wiped fixture data.');
    default:
      return help();
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100));
