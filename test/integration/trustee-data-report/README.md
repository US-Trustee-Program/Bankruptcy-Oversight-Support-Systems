# trustee-data-report — Integration Harness

Runs the trustee data report (CAMS-977) end to end on real local infrastructure and checks what each
run stores. Every scenario has a stated expected result, so the table below is also the behavior
spec later slices build on.

A run is started through the real start use case (`startTrusteeDataReport`), which claims the run
lock and enqueues the start message. The real dataflows function app then pages through TOD and
finalizes the run. Nothing is stubbed: not the queues, the lock, or the run document. Assertions
read the `trustee-data-report` collection, not logs.

Manual dev tooling, not run in CI.

## 1. Containers

| Container                            | Image                                            | Port        | Purpose                                                                      |
| ------------------------------------ | ------------------------------------------------ | ----------- | ---------------------------------------------------------------------------- |
| `cams-mongodb-trustee-data-report`   | `mongo:7.0`                                      | 27017       | Cosmos stand-in: `trustees`, `trustee-data-report`, `runtime-state`          |
| `cams-sqledge-trustee-data-report`   | `mcr.microsoft.com/azure-sql-edge:latest`        | 1433        | TOD (`ATS_INT`: `TRUSTEES`, `CHAPTER_DETAILS`) and DXTR offices (`DXTR_INT`) |
| `cams-azurite-trustee-data-report`   | `mcr.microsoft.com/azure-storage/azurite:3.21.0` | 10000–10002 | `trustee-data-report-start`, `-page` and `-dlq` queues                       |
| `cams-dataflows-trustee-data-report` | built from `Dockerfile.dataflows`                | 7072        | The dataflows function app running the real `handleStart`/`handlePage`       |

All four run in the Podman pod `cams-trustee-data-report-pod`.

**Local only.** The report reads every TOD trustee and every CAMS trustee, so its counts are only
predictable against databases holding nothing but these fixtures. Seeding replaces every TOD row,
and the harness checks that CAMS holds no other trustees before running. A shared lower-environment
database does not qualify, so there is no Azure mode.

## 2. Prerequisites

- Podman installed and running (`podman info` succeeds).
- Node.js matching `.nvmrc`, with the root `node_modules` installed (`npm ci` at the repo root).
- `backend/.env` present. The harness loads it, then points Mongo, TOD and storage at the local
  containers. The only local secret is the SQL Edge password in `scripts/.env`.

## 3. Quick start

```bash
cd test/integration/trustee-data-report
cp local.settings.integration.json.template local.settings.integration.json
cp scripts/.env.template scripts/.env
# The template password is the same in both files. To change it, change MSSQL_PASS in
# scripts/.env and both ATS_MSSQL_PASS and MSSQL_PASS in local.settings.integration.json together.

cd scripts && ./start-services.sh        # builds the dataflows image, starts the pod

cd ../.. && npm run trustee-data-report -- run   # clean, seed, run every check, print the table

cd trustee-data-report/scripts && ./stop-services.sh
```

`run` exits non-zero on a failure, or when a known gap starts passing (update the table and
`KNOWN_GAPS` in the harness). A known gap that still fails the documented way (`knownGapActual` in
the fixtures) does not fail the run; one that fails any other way does.

## 4. Commands

```
check-env    Verify the environment the harness and the start use case need
seed-schema  Create ATS_INT and the TRUSTEES/CHAPTER_DETAILS tables
seed-sql     Replace all TOD rows with the fixtures
seed-cosmos  Replace the fixture CAMS trustees and create the bicep-declared indexes
run          clean, seed, then run every scenario and lifecycle check
clean        Remove report results, fixture trustees and the run lock; clear the queues
```

## 5. Scenarios

TOD rows are in `seed/01-seed-trustees.sql` and `seed/02-seed-chapter-details.sql`, and for the
appointment scenarios (S48–S57) in `seed/05-seed-appointments.sql`; CAMS trustees, their
appointments and expected results in `scripts/trustee-data-report-fixtures.ts`. Appointment
scenarios are in the Southern District of New York (0208), which `DXTR_INT` gives divisions 081
and 087. The report reads TOD 100 trustees per page; 100 filler rows (`seed/03-seed-filler.sql`)
push TOD IDs 500–507 onto page 2 so S26, S27, S42, S74 and S76 are merged across pages, and S46 and
S47 write their results from page 2.

Each scenario asserts the exact set of difference rows the run records for it: none, or the listed
ones with their values.

| ID  | Given                                                                             | Then                                                                        | Status          |
| --- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------- |
| S01 | A linked trustee identical to TOD                                                 | Nothing reported                                                            | Pass            |
| S02 | Padded and double-spaced values, phone punctuation, email case                    | Nothing reported                                                            | Pass            |
| S03 | TOD has address line 2 and a separate `ZIP_PLUS`                                  | Nothing reported when CAMS has the same                                     | Pass            |
| S04 | TOD ZIP has a leading zero, with a `ZIP_PLUS`                                     | Nothing reported when CAMS has `02108-0001`                                 | Pass            |
| S05 | Only `DISP_ON_WEB_A2` is `y`                                                      | The A2 address is compared as public, the other as internal                 | Pass            |
| S06 | Both display flags are `y`                                                        | The first address stays public                                              | Pass            |
| S07 | TOD record has no person name; CAMS has a real name                               | A `name` difference against "Unknown"                                       | Pass            |
| S08 | Middle initial, and a suffix inside `LAST_NAME`                                   | Nothing reported                                                            | Pass            |
| S09 | Empty-string TOD columns                                                          | Nothing reported against absent CAMS fields                                 | Pass            |
| S10 | TOD phone `503-555-0119 204`; CAMS phone `503-555-0119`, extension `204`          | Nothing reported                                                            | Known gap       |
| S11 | Eleven-digit TOD phone with a country code                                        | Nothing reported                                                            | Pass            |
| S12 | Name differs                                                                      | One `name` difference with both values                                      | Pass            |
| S13 | Company name differs                                                              | One `companyName` difference                                                | Pass            |
| S14 | Public address differs                                                            | One `publicAddress` difference                                              | Pass            |
| S15 | Internal address differs                                                          | One `internalAddress` difference                                            | Pass            |
| S16 | Phone differs                                                                     | One `phone` difference                                                      | Pass            |
| S17 | Email differs                                                                     | One `email` difference                                                      | Pass            |
| S18 | Linked to one existing and one missing TOD ID                                     | Compared against the existing one; not CAMS only                            | Pass            |
| S19 | Linked TOD trustee has only inactive appointments                                 | Still compared                                                              | Pass            |
| S20 | Unlinked TOD trustee with one active and one resigned appointment                 | TOD only                                                                    | Pass            |
| S21 | Unlinked TOD trustee with only resigned appointments                              | Not reported                                                                | Pass            |
| S22 | Unlinked TOD trustee with no appointment rows                                     | Not reported                                                                | Pass            |
| S23 | The same person twice in TOD, neither record linked                               | TOD only, once per record                                                   | Pass            |
| S24 | An unlinked TOD record for a person CAMS links to a different TOD record          | The unlinked record is TOD only; the linked one matches                     | Pass            |
| S25 | Unlinked TOD trustee active through a converted-case (`O`) appointment            | TOD only                                                                    | Pass            |
| S26 | Merged trustee, TOD records on pages 1 and 2, CAMS holds the most complete record | Compared once; only the records' differing public addresses are listed      | Pass            |
| S27 | Merged trustee across pages, CAMS holds the less complete record                  | Compared against the record it matches; differing addresses listed          | Pass            |
| S28 | Merged trustee, both records on page 1, CAMS holds the more complete record       | Only the records' differing public addresses are listed                     | Pass            |
| S74 | Merged across pages: CAMS holds the later record's contact, the earlier's A2      | Only the records' differing emails are listed                               | Pass            |
| S75 | Two records matched CAMS; then one record's email was edited in TOD               | No profile difference; the records' differing emails are listed             | Pass            |
| S76 | A Chapter 7 record and a Subchapter V record with different offices               | Compared against the one CAMS holds; differing address and phone listed     | Pass            |
| S29 | CAMS-native trustee with no TOD IDs                                               | CAMS only                                                                   | Pass            |
| S30 | CAMS trustee whose only TOD ID no longer exists                                   | CAMS only                                                                   | Pass            |
| S31 | CAMS trustee whose only TOD ID is not a number (none in CAMS today)               | CAMS only                                                                   | Pass            |
| S34 | Both display flags `N` (the most common combination)                              | The first address is public, A2 internal                                    | Pass            |
| S35 | `DISP_ON_WEB` missing, `DISP_ON_WEB_A2` `Y`                                       | The A2 address is public                                                    | Pass            |
| S36 | TOD trustee with no address at all                                                | Nothing reported against the empty CAMS address                             | Pass            |
| S37 | The public address has no state; the A2 address does                              | The public state comes from A2                                              | Pass            |
| S38 | `ZIP_PLUS` is not four digits                                                     | It is dropped; nothing reported against a five-digit CAMS ZIP               | Pass            |
| S39 | TOD phone has punctuation and no digits                                           | Nothing reported against a CAMS trustee with no phone                       | Pass            |
| S40 | Unlinked TOD trustee whose only status is inactive chapter 11 (`9`)               | Not reported                                                                | Pass            |
| S43 | Unlinked TOD trustee active through chapter 13 standing (`1`)                     | TOD only                                                                    | Pass            |
| S44 | Unlinked TOD trustee active through chapter 12 case-by-case (`2`)                 | TOD only                                                                    | Pass            |
| S41 | Unlinked TOD trustee whose only status is empty                                   | TOD only, flagged for review                                                | Pass            |
| S42 | Merged from three TOD records, two on page 2; CAMS holds the most complete        | Only the records' differing public addresses are listed                     | Pass            |
| S46 | Unlinked active TOD trustee on page 2 only                                        | TOD only                                                                    | Pass            |
| S47 | Trustee linked to one TOD record on page 2 only; email differs                    | One `email` difference                                                      | Pass            |
| S32 | Filler TOD trustees, and anything outside the scenarios                           | Nothing reported                                                            | Pass            |
| S33 | The whole run                                                                     | Compared and CAMS-only counts add up to the scenarios                       | Pass            |
| S45 | The whole run                                                                     | TOD-only and field-difference counts add up to the scenarios                | Known gap (S10) |
| S48 | Appointment matches TOD in district, chapter, type, status and dates              | Nothing reported                                                            | Pass            |
| S49 | TOD has chapter 13 standing; CAMS does not                                        | Appointment in TOD only                                                     | Pass            |
| S50 | CAMS has chapter 13 standing; TOD does not                                        | Appointment in CAMS only                                                    | Pass            |
| S51 | Chapter 7 panel in TOD is off panel in CAMS                                       | One appointment in TOD only and one in CAMS only                            | Pass            |
| S52 | Appointment status differs                                                        | One `status` difference with both values                                    | Pass            |
| S53 | Appointed date differs                                                            | One `appointedDate` difference                                              | Pass            |
| S54 | Status effective date differs                                                     | One `effectiveDate` difference                                              | Pass            |
| S55 | CAMS appointment covers only division 081 of 081 and 087                          | Noted as divisions narrowed; not a difference                               | Pass            |
| S56 | One TOD row has a district the load cannot map                                    | Listed as not translated, with a reason; not TOD only                       | Pass            |
| S57 | Merged from two TOD records; both have chapter 7 panel                            | The first record's (in `truIds` order) is compared; nothing reported        | Pass            |
| S58 | The whole run                                                                     | Appointment, narrowed-division and not-translated counts add up             | Pass            |
| S59 | The whole run                                                                     | One not-translated row with a reason per untranslated appointment counted   | Pass            |
| S60 | The drill-in read, two rows at a time                                             | Every field difference once, sorted by trustee name; phone filter narrows   | Pass            |
| S61 | A user changed the phone that differs (history on S16)                            | Changed in CAMS, naming the user and date                                   | Pass            |
| S62 | A user changed only the email; the address differs (history on S14)               | Address difference: since load (the email edit is not blamed)               | Pass            |
| S63 | The only edit to the differing email was by the system (history on S17)           | Since load (system edits are not CAMS user changes)                         | Pass            |
| S64 | A user changed the status of the appointment whose status differs (S52)           | Changed in CAMS, naming the user and date                                   | Pass            |
| S65 | A user created the trustee that is in CAMS only (history on S29)                  | Created in CAMS, naming the user and date                                   | Pass            |
| S66 | Every other difference                                                            | With a cause: since load. Only in TOD: no cause                             | Pass            |
| S67 | The whole run                                                                     | Changed-or-created and since-load totals add up                             | Known gap (S10) |
| S68 | A user changed the company name that differs, in May 2026 (history on S13)        | Changed in CAMS, naming the user and date                                   | Pass            |
| S69 | The May 2026 change (S68), before CAMS sent notification emails (2026-07-08)      | Email outcome: before emails                                                | Pass            |
| S70 | The trustee a user created in CAMS (S65)                                          | Email outcome: no email is sent for new trustees                            | Pass            |
| S71 | No Log Analytics workspace is set; the November 2026 changes (S61, S64)           | The run records email records not available; those rows have no outcome     | Pass            |
| S72 | Every other difference (since load, or only in TOD)                               | No email outcome                                                            | Pass            |
| S73 | The whole run                                                                     | Rows by email outcome add up                                                | Pass            |
| S77 | Fax differs                                                                       | One `fax` difference with both values                                       | Pass            |
| S78 | Only CAMS has a fax                                                               | One `fax` difference with the CAMS value only                               | Pass            |
| S79 | Only TOD has a fax                                                                | One `fax` difference with the TOD value only                                | Pass            |
| S80 | TOD fax `(312) 555-0183`; CAMS has the same number                                | Nothing reported                                                            | Pass            |
| S81 | TOD fax `3125550184`; CAMS has the same number                                    | Nothing reported                                                            | Pass            |
| S82 | TOD fax `1-312-555-0185`; CAMS has the ten-digit number                           | Nothing reported                                                            | Pass            |
| S83 | TOD fax `000-000-0000`; CAMS has none                                             | Nothing reported                                                            | Pass            |
| S84 | TOD fax has too few digits; CAMS has none                                         | Nothing reported                                                            | Pass            |
| S85 | TOD fax `312-555-0188 204`; CAMS has none                                         | Nothing reported                                                            | Pass            |
| S86 | Merged; CAMS holds one record's office and fax                                    | No profile difference; differing address, phone and fax listed              | Pass            |
| S87 | Merged; the records differ only in fax                                            | Compared against the one with CAMS's fax; differing faxes listed            | Pass            |
| S88 | Merged; one record has a fax, CAMS has none                                       | One `fax` difference with the TOD value only                                | Pass            |
| S89 | The run and the drill-in read, filtered to fax                                    | The run records that it compared fax; only fax rows are returned            | Pass            |
| L1  | A run started through the start use case                                          | Completes on real infrastructure                                            | Pass            |
| L2  | A run completes                                                                   | The lock is released                                                        | Pass            |
| L3  | A second start while a run is active                                              | Refused with 409                                                            | Pass            |
| L4  | A second run completes                                                            | The first run and all of its rows are removed                               | Pass            |
| L5  | A run cannot read TOD (the `TRUSTEES` table is renamed for the run)               | Fails with "Could not read from TOD…"; previous results kept; lock released | Pass            |
| L6  | The lock is older than 2 hours                                                    | A start takes it over, marks that run failed, and completes                 | Pass            |
| L7  | A page message is delivered again after the run completed                         | Dead-lettered; results and summary unchanged                                | Pass            |

### Known gaps and caveats

- **S10, phone extension (known gap, latent).** No CAMS trustee has a separate extension today (CAMS
  profile: 0), so this cannot happen yet. TOD has no extension field. ATS_SUB has no `x` or `ext`
  markers, but 11 phones have 12 or 13 digits, which looks like extension digits after the number
  (`503-555-0119 204`). The migration copies such a phone as-is. CAMS stores an extension in its own
  field, and the comparison reads only `phone.number` and compares digits, so once a trustee's
  number and extension are stored separately the same phone is reported as a `phone` difference.
- **S45 and S67 (known gaps).** Follow from S10: one false phone difference, which is one more
  difference that differed since load.
- **S61-S65 and S68 add trustee history, not TOD rows.** Each reuses the TOD data of the scenario it
  names, so the TOD seed SQL is unchanged. Only these six trustees have history (`AUDIT_*` documents
  by Casey Clerk, 2026-11-25, except S68's on 2026-05-15); the original load wrote none, so every
  other difference differs since the load.
- **S69-S73 run without email records.** `local.settings.integration.json` sets no
  `ANALYTICS_WORKSPACE_CUSTOMER_ID`, so the run cannot read notification log records. Only the
  outcomes that need no records are checked; sent, failed, no record and older than records are
  covered by the backend unit tests.
- **S44 and S41 (product decisions, passing since 2026-11-20).** Confirmed by the product owner
  (2026-11-18). Chapter 12 case-by-case status `2` is active, as the migration treats it
  (`CBC_STATUS_MAP`); ATS_SUB has 3 such appointment rows. An unlinked TOD trustee with no active
  status and an empty status is reported as TOD only and flagged for review (`todStatusMissing`);
  ATS_SUB has 10 empty-status appointment rows.
- **Merged trustees (S26-S28, S42, S74-S76; product decision 2026-12-22).** A trustee can have
  several TOD records on purpose: one per chapter or region, or a new one after a reappointment. The
  Office of Oversight updates only the record a change was asked for and keeps old records as
  history, so no record is known to be the current one. CAMS holds one contact: the load kept the
  record it processed last, and kept an earlier record's internal address when the later one had
  none. So the report compares a merged trustee with the linked record it matches best, and accepts
  an internal address from any linked record when that record has none. Because an edit to one
  record can then match an untouched one (S75), every trustee whose linked records hold different
  values is also listed (`tod-records-disagree`), as the Office of Oversight asked. A value on one
  record and none on another is not a disagreement; a partial address against a full one is.
- **Fax (S77-S89, CAMS-998).** Fax is compared only when the feature flag
  `trustee-public-office-fax` is on. The harness sets no LaunchDarkly key, so the test flags apply
  and it is on; the backend unit tests cover a run with it off. A TOD fax is usable only if it has
  ten digits after dropping a leading 1 and is not all zeros; anything else counts as no number. Fax
  decides which linked record is closest only to break a tie, and only when CAMS has a fax:
  otherwise a record with no fax would win and hide the number CAMS is missing (S88).
- **S07 and S29 (product decisions, passing).** Confirmed by the product owner (2026-11-18): a
  linked TOD record with no name (3 in ATS_SUB) is compared as "Unknown" and flagged with a `name`
  difference, and a CAMS-native trustee with no TOD IDs is reported as CAMS only.
- **Appointments are rebuilt with today's rules (caveat).** The report rebuilds the appointments the
  load would create today: today's cleansing rules, the overrides file and DXTR's current divisions.
  If any of these changed after a trustee was loaded, the report shows differences no CAMS edit
  caused. For example, CAMS-772 made rows with an `ARCHIVE_DATE` inactive, and a district that gains
  a division makes every loaded appointment there read as narrowed. The load does not record which
  rules it used, so the report cannot tell these apart.
- **Tied appointed dates (caveat).** The load keeps the first TOD row for each district, chapter and
  type, newest `APPOINTED_DATE` first. Both reads now break ties on every column they read, so the
  order is the same in each. Trustees loaded before that tiebreaker kept whatever order SQL Server
  returned, so tied rows can still show a status or effective-date difference.
- **Several CAMS appointments with one key.** CAMS merges an appointment into an existing one only
  when both are active, so an ended appointment and a later one can share a district, chapter and
  type. The report compares the active one with TOD (or else the most recently appointed) and lists
  the others as in CAMS only.
- **Overrides are required.** The load carries on without the TOD overrides file if it cannot be
  read. The report fails the page instead, because without the overrides the rows the load skipped
  or remapped would show as differences.

The first run also caught a bug, since fixed: L5 showed "See the dataflows app's logs" instead of
"Could not read from TOD", because TOD's SQL client raises errors under the module
`ABSTRACT-MSSQL-CLIENT (ATS-GATEWAY)`, not `ATS-GATEWAY`.

## 6. Profiling real data

`profiling/ats-sub-patterns.sql` (TOD) and `profiling/cams-trustees-patterns.js` (CAMS, mongosh)
count the data patterns these fixtures stand in for. They return counts and code values only, never
names or contact details. Run them read-only where the real databases are reachable, and add a
scenario for any pattern the fixtures do not cover. Both were checked against these fixtures.

## 7. Not covered

- **Redelivery of a page while its run is in progress.** Sequential redelivery is idempotent by
  design (a page replaces its own rows) and the use-case tests cover it; timing a duplicate into a
  live run is not deterministic here.
- **TOD unreachable.** Timeouts are retried for about 75 minutes before the run fails, too long for
  this harness. L5 covers the failure path with a query error instead.

## 8. Keeping in step

- Indexes are created in `seed-cosmos` to match `trusteeDataReportCollection` and the trustees
  single-field `legacy.truIds` index in
  `ops/cloud-deployment/lib/cosmos/mongo/cosmos-collections.bicep`. Change both together.
- The TOD DDL holds only the columns the report reads (`TRUSTEE_COLUMNS` and `APPOINTMENT_COLUMNS`
  in `ats.gateway.ts`).
- The Slice 1 `CHAPTER_DETAILS` rows have no district, so each one of a compared trustee counts as
  not translated and stores a not-translated row. The harness counts them in `ATS_INT`
  (`countRowsWithoutDistrict`) and S59 checks their rows by count, not by scenario.
- Fixtures are synthetic: invented names, `555-01xx` phones, `example.com`/`.org` emails. Do not add
  rows copied from TOD or CAMS.
