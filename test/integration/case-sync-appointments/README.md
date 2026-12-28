# case-sync-appointments — Integration Harness

What case sync does to a case's trustee appointment rows when it loads the case from DXTR. It runs
scenarios against a **real** SQL Edge (`DXTR_INT`) and MongoDB, **in-process**, through the
production `ExportAndLoadCase.exportAndLoad`
(`backend/lib/use-cases/dataflows/export-and-load-case.ts`): DXTR `getCaseDetail` → appointment
updates → `SYNCED_CASE`. Then it asserts the rows left in `case-trustee-appointments` and
`trustee-case-appointments`. There is no Azure Functions host, no queues and no mocks.

It is separate from `../sync-trustee-case-appointments`, which drives the trustee appointment sync.
This harness drives case sync only.

## What it checks

Each scenario in [`scripts/scenarios.ts`](scripts/scenarios.ts) has three parts: a DXTR case, the
CAMS state before the load (an optional `SYNCED_CASE` and stored appointment rows), and the rows
both collections must hold after the load. Every scenario carries a `basis` (`bead`, `decision` or
`code`) and a `note` with its source.

| Scenario                               | What                                                                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parked-rows-attach-on-load`           | Parked rows become `CASE_APPOINTMENT` in both collections, take the loaded case's court fields, and follow the active-trustee rule. No parked row is left. |
| `parked-placeholder-attaches`          | A parked placeholder becomes a placed placeholder with the case's court fields.                                                                            |
| `parked-row-merges-with-placed-twin`   | A parked row for an appointment that is already placed merges into the placed row (natural-key upsert, sticky dates).                                      |
| `queries-carry-partition-keys`         | Every operation sent to `case-trustee-appointments` filters on `caseId`, and every one sent to `trustee-case-appointments` filters on `trusteeId`.         |
| `case-update-writes-dates-with-status` | `closedDate` and `reopenedDate` are written together with `caseStatus` to every placed row.                                                                |
| `case-update-unsets-dropped-date`      | A court date the case no longer has is removed from its rows.                                                                                              |
| `no-parked-rows-writes-nothing-extra`  | A case with no parked rows and no field change gets no write to either collection.                                                                         |

For every case it asserts, the harness requires both collections to agree on each row's trustee,
dates, court fields and `caseStatus`.

**Partition keys.** While the load runs, the harness turns on the Mongo profiler (level 2). It then
reads `system.profile` for the two appointment collections. Each find, update, delete, count or
aggregate filter must constrain its collection's partition key, either at the top level or inside a
top-level `$and`. Writes are counted from the same entries.

## Prerequisites

- Podman (`podman info` works), Node per `.nvmrc`, and root `npm ci` done.
- The DXTR DDL in `seed/00-seed-dxtr-schema.sql` is a hand-built subset: the tables and columns
  `CasesDxtrGateway.getCaseDetail` reads. It was copied from the sibling harness and adds `AO_AT`.
  `seed/01-seed-dxtr-offices.sql` loads the one division the scenarios use (Manhattan: region 02,
  group NY, court 0208, division 081).
- A closing or reopening is an `AO_TX` row with `TX_TYPE` `O` and `TX_CODE` `CBC` or `OCO`. Its date
  is packed as `YYMMDD` at `REC[20..25]`, as `parseTransactionDate` reads it.

## Run

```bash
cd test/integration/case-sync-appointments
cp scripts/.env.template scripts/.env           # set MSSQL_PASS (SQL Edge SA password)
cp .env.local.template .env.local               # same password for MSSQL_PASS
scripts/start-services.sh                       # MongoDB + SQL Edge on 127.0.0.1

cd ..                                           # test/integration
npm run case-sync-appointments -- check-env
npm run case-sync-appointments -- seed-schema
npm run case-sync-appointments -- run
npm run case-sync-appointments -- run --only parked-rows-attach-on-load
npm run case-sync-appointments -- run --verbose     # show production log lines
npm run case-sync-appointments -- clean

cd case-sync-appointments && scripts/stop-services.sh
```

The containers publish the same ports as the other harnesses (1433 and 27017). Stop another
harness's pod before starting this one.

**Safety.** The harness wipes its databases between scenarios. It refuses to run `seed-schema`,
`run` or `clean` unless the Mongo host and `MSSQL_HOST` are `localhost`/`127.0.0.1` and
`COSMOS_DATABASE_NAME` contains `-idxtest-`. When it refuses, it exits 4.

**Exit codes:** `0` all pass; `1` a failure, or nothing matched `--only`; `3` a database is
unreachable or the schema is not seeded; `4` refused by the local-only guard.

## Design decisions

- **Duplication over reuse.** Nothing here imports from another harness. Deleting this directory
  removes the harness completely.
- **The production entry point, not a stub.** DXTR is a real SQL database, so `getCaseDetail`,
  change detection, `updateCaseFields`, the parked-row attach and `syncDxtrCase` all run as in
  production. A scenario that fails here fails in production.

## Not covered (and why)

- **Transient errors, which rethrow so the event is retried.** This needs fault injection into the
  Mongo write path. It is covered by unit tests (`export-and-load-case.test.ts`).
- **Trustee appointment tasks.** Attaching a parked row opens no trustee appointment task. The daily
  heal that CAMS-1007 removed used to open them; nothing here asserts tasks.
