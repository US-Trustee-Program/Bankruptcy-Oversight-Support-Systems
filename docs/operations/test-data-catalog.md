# Test Data Catalog

Quick reference for available test data scenarios. For detailed setup instructions, see
[dev-tools/README.md](../../dev-tools/README.md).

## Test Scenarios

### Cases

| Scenario                | Source Script                  | What It Tests                                                                                                                                                               |
| ----------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Historical Trustees** | `dxtr-historical-trustees.ts`  | Trustee changes over time: single stable trustee, single change, recent transitions, long tenure, multiple changes. Includes 341 meeting info for testing virtual meetings. |
| **Case Notes**          | `ch7-with-assignment.ts`       | Case notes and annotations                                                                                                                                                  |
| **Transfer Orders**     | `ch11-with-transfer-orders.ts` | Transfer order workflow (pending, approved, rejected states)                                                                                                                |
| **Consolidations**      | `consolidation-scenarios.ts`   | Case consolidations (lead cases, child cases, pending and approved states)                                                                                                  |
| **Case Assignments**    | `ch7-with-assignment.ts`       | Chapter 7 case assignment workflow                                                                                                                                          |
| **Fuzzy Search**        | `cases-fuzzy-search.ts`        | 41 cases with varied debtor names for testing phonetic search, homophones (John/Jon), misspellings (Smith/Smyth), nickname variations                                       |

### Trustees

| Scenario                                   | Source Script                                              | What It Tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Oversight Assignments**                  | `oversight-assignments.ts`                                 | Attorney-only, auditor-only, both, paralegal-only, and no-oversight assignment states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Trustee Staff**                          | `trustee-staff.ts`                                         | Trustees with 0, 1, 2, and 3 staff for testing trustee staff management                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Key Dates**                              | `trustee-key-dates.ts`                                     | Trustees with and without key dates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Match Verification**                     | `trustee-match-all-scenarios.ts`                           | Identity tasks whose findings are the real pipeline's output (see `trustee-match-findings.scenarios.ts`): no candidates, 2 tied candidates (ambiguous), 1 candidate per explanation-sentence shape (name/address/phone, state only, name/address/email, exact name, nothing to compare), multi-case mismatches (pending; already-resolved with a populated `affectedCaseIds` snapshot; already-resolved with no snapshot and no surviving surrogates), caseless pending tasks (DXTR **C Caselessmatch**; ACMS-sourced **A Acmsambiguous**, `seed-match-acms-ambiguous`, ambiguous between Avery and Ashley Acmsambiguous with ACMS professional id `SEED-ACMS-AMBIGUOUS`, as the ACMS professional-id sync writes it; ACMS-sourced **Noel Acmsnomatch**, `seed-match-acms-no-match`, no match with one name-passing candidate whose state differs, ACMS professional id `SEED-ACMS-NO-MATCH`), ACMS-sourced case-bearing tasks with their case's surrogate appointment, as the ACMS case-appointment sync writes them (CAMS-955): **B Acmscaseambiguous** (`091-99-64660`, Ch 11, ACMS professional id `SEED-ACMS-CASE-AMBIGUOUS`) and **Nova Acmscasenomatch** (`091-99-75623`, Ch 12)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Trustee Name Search**                    | `trustee-fuzzy-search.ts`                                  | Exact/substring, phonetic (e.g. Smith/Smyth), nickname, and prefix name matching for trustee search — including the mismatch verification search modal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **341 Meeting Info**                       | `dxtr-historical-trustees.ts`, `trustees-comprehensive.ts` | Trustees with Zoom meeting details for 341 hearings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **4-Level Sorting Test**                   | `trustees-comprehensive.ts`                                | **Patricia Manhattan** (seed-trustee-ny-002) - 6 appointments demonstrating state → region → chapter → appointment type sorting across CA, ID, IA with real DXTR court IDs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Ch11 Accordion States**                  | `trustees-comprehensive.ts`                                | **Olivia Ashworth** (seed-trustee-add-025) - one trustee holding both an active and an inactive Chapter 11 case-by-case appointment, for verifying the appointment accordion's green (active) vs. gray (inactive) status tags side by side on the same trustee; both appointments collapse by default and expand independently on click                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Ch7 Elected Accordion States**           | `trustees-comprehensive.ts`                                | **Marcus Whitfield** (seed-trustee-add-026) - one trustee holding both an active and an inactive Chapter 7 Elected appointment, for verifying the appointment accordion's green (active) vs. gray (inactive) status tags side by side on the same trustee; both appointments collapse by default and expand independently on click                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Ch11 SubV Accordion States**             | `trustees-comprehensive.ts`                                | **Derek Pemberton** (seed-trustee-add-027) - one trustee holding both a Chapter 11 Subchapter V Pool appointment (active) and an Out of Pool appointment (resigned), for verifying the appointment accordion's Pool ("Other" key-dates card) vs. Out of Pool (no key-dates card) bodies side by side on the same trustee; both appointments collapse by default and expand independently on click                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Comprehensive Trustee Set**              | `trustees-comprehensive.ts`                                | 24+ trustees with varied chapters, districts, and appointment types for pagination/filtering tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Zoom Phone Correction (CAMS-975)**       | `trustees-comprehensive.ts`                                | Six trustees whose Zoom phones are stored in the format the Zoom Info Import used before validation, for exercising the CORRECT-TRUSTEE-ZOOM-PHONES migration ([runbook](/operations/correct-trustee-zoom-phones.md)). All other Zoom fields are valid. Converted by the migration: **Alpha Zoomfix** (`seed-trustee-cams975-01`, `(555) 010-0123`), **Bravo Zoomfix** (`seed-trustee-cams975-02`, `(555)010-0123`), **Charlie Zoomfix** (`seed-trustee-cams975-03`, `(555) 010-0123 x123`). Flagged for review: **Delta Zoomfix** (`seed-trustee-cams975-04`, `214-45`), **Echo Zoomfix** (`seed-trustee-cams975-05`, empty). Already valid: **Foxtrot Zoomfix** (`seed-trustee-cams975-06`, `555-010-0123`). Re-seeding restores the original values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Daily Zoom Digest (CAMS-989, CAMS-990)** | `daily-zoom-digest.ts`                                     | Ten trustees with history placed relative to the previous Eastern day: one change, two changes (previous value from the first), a second trustee (separate email), a trustee with an active and an inactive appointment, one change two days earlier (not emailed), one with only an appointment change (not emailed), and three whose changes cancel out: a passcode added then removed and a meeting ID changed back (neither emailed), and a meeting ID changed back alongside a real phone change (email shows only the phone as changed), and one whose passcode was added (email shows "None" as the previous passcode). Appointments show offices and chapters: Manhattan (Region 2) and Wilmington (Region 3) with chapters 7 and 13; Manhattan listed once for two appointments; office unknown for no appointments; only the active office (Buffalo) when one appointment is inactive. Nine more trustees (CAMS-990), each with one active chapter 7 appointment in Manhattan: a name change; a public phone changed A, then B, then C (email shows C, previous A); a website added (previous "None"); a website removed; a public address and Zoom meeting ID change on one trustee (one email showing both); a public phone changed and back (not emailed); a public phone changed and back beside a Zoom passcode change (email shows only the passcode); a public phone changed during the day and again an hour after it ended (email shows the in-day value; the later change waits for the next day); and an internal contact change only (not emailed). Turn on `daily-zoom-change-email` and run the `DAILY-ZOOM-DIGEST` timer. The digest skips days it already processed: to retest the same day, or locally where the timer never ran, delete the `DAILY_ZOOM_DIGEST_STATE` document in `runtime-state` first. |
| **Trustee Appointment Tasks (CAMS-956)**   | `trustee-appointment-tasks.ts`                             | Data Verification "Trustee Appointment" tasks and the identity tasks whose approval reaches them. Requires `cases-fuzzy-search.ts` to be seeded first (a default run does). See [Trustee Appointment Tasks (CAMS-956)](#trustee-appointment-tasks-cams-956) below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Trustee Case List**                      | `trustee-case-list.ts`                                     | Paginated trustee with 60 active case appointments (pages of 25/25/10) across chapters 7, 11, 13 with varied dateFiled dates (2020–2024). Empty trustee for empty-state testing. Cases seeded in both DXTR (AO_CS, AO_PY, AO_DE) and Cosmos (SYNCED_CASE) so case detail and docket tabs render completely when following links.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Missing Email Trustee**                  | `trustee-data.ts`                                          | **Nolan Nocontact** (seed-trustee-nocontact-001) - active, searchable trustee with an address and phone but no email, for exercising the "Email not provided" placeholder in `TrusteeMatchModal`'s selected-trustee comparison column                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Nickname Identity Task**                 | `trustee-data.ts`                                          | **Samuel Seedtrustee** - a name-only DXTR source; the pipeline recalls **Sam** (nickname, `strong`) and **Pat Seedtrustee** (no name match), so the task is ambiguous                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Ch13 Standing Key Dates**                | `trustee-key-dates.ts`                                     | **Felicia Keydates** (seed-trustee-keydates-ch13-standing-001) - active appointment with fully populated key dates across all four Ch13 Standing accordion cards, and **Gregory Nokeydates** (seed-trustee-keydates-ch13-standing-empty) - inactive appointment with no key dates, for testing the "No date added" placeholder state and the accordion's default-closed behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### Appointment Accordions (CAMS-909–915)

One-stop matrix of the trustee-appointment accordion coverage, which otherwise spans two scripts and
several rows above. Rows are the chapter/appointment-type variants the CAMS-909–915 epic migrated
onto `AppointmentAccordion`.

| Chapter / Appointment Type | Populated Key Dates                                                                            | Empty / No Saved Key Dates                  | Active + Inactive Side-by-Side (status tags)                                     | Source Script(s)                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Ch7 Panel**              | Marcus Keydates, Diana Keydates, Samuel Keydates (quarter/mid-quarter/year-boundary TIR dates) | Emily Nokeydates                            | —                                                                                | `trustee-key-dates.ts`                              |
| **Ch7 Elected**            | Owen Keydates (bond dates)                                                                     | Owen Nokeydates                             | Owen Inactivekeydates (inactive appt); Marcus Whitfield (`seed-trustee-add-026`) | `trustee-key-dates.ts`, `trustees-comprehensive.ts` |
| **Ch11 Case by Case**      | —                                                                                              | —                                           | Olivia Ashworth (`seed-trustee-add-025`)                                         | `trustees-comprehensive.ts`                         |
| **Ch11 Subchapter V Pool** | Priya Keydates                                                                                 | Priya Nokeydates                            | Derek Pemberton (`seed-trustee-add-027` — Pool active + Out of Pool resigned)    | `trustee-key-dates.ts`, `trustees-comprehensive.ts` |
| **Ch12 Case by Case**      | Nadia Keydates (TPR dates)                                                                     | —                                           | —                                                                                | `trustee-key-dates.ts`                              |
| **Ch13 Case by Case**      | —                                                                                              | Nadia Nokeydates                            | —                                                                                | `trustee-key-dates.ts`                              |
| **Ch12 Standing**          | Catherine Keydates (Audit/TPR completion status, Last TPR Submitted)                           | —                                           | —                                                                                | `trustee-key-dates.ts`                              |
| **Ch13 Standing**          | Felicia Keydates (all four accordion cards populated)                                          | Gregory Nokeydates (inactive, no key dates) | Felicia Keydates (active) / Gregory Nokeydates (inactive) pair                   | `trustee-key-dates.ts`                              |

### Trustee Appointment Tasks (CAMS-956)

Seeded by `trustee-appointment-tasks.ts`. Tasks 1-9 are Trustee Appointment tasks in the Data
Verification queue; 11-13 are Trustee Identity tasks whose approval reaches one. `unseed` also
removes any appointment task the app opens for a seeded trustee-match candidate during testing.

| #   | Trustee                                       | Court / Chapter           | What It Tests                                                                                                  |
| --- | --------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | **Pat Noappointments**                        | Buffalo Ch 11, 1 case     | No appointments at all ("This trustee has no appointments in CAMS."); add one on the profile, then refresh     |
| 2   | **Morgan Mismatchappt**                       | Manhattan Ch 12, 3 cases  | 7 appointments that differ in district, division, chapter or status: table ordering, pagination, warning icons |
| 3   | **Morgan Mismatchappt**                       | Delaware Ch 13, 1 case    | A second task for the same trustee                                                                             |
| 4   | **Ines Inactiveappt**                         | Buffalo Ch 12, 2 cases    | "Appointment inactive" reason sentence                                                                         |
| 5   | **Ria Readyappt**                             | Delaware Ch 7, 3 cases    | Already covered: Refresh Trustee Appointments resolves the task for all 3 cases                                |
| 6   | **Rae Resolvedappt**                          | Delaware Ch 7, 1 case     | Already resolved (shown when the queue includes verified tasks)                                                |
| 7   | **Mary Manycasesappt**                        | Manhattan Ch 7, 12 cases  | A long affected-case list                                                                                      |
| 8   | **Nolan Nocourtnameappt**                     | Court 0674 Ch 12, 2 cases | Unresolvable court names: the row and subject fall back to the codes ("0674 (674)")                            |
| 9   | **Paige Partialappt**                         | Delaware Ch 7, 3 cases    | Partial coverage: one case was closed and one reassigned, so refresh verifies 1 case                           |
| 10  | Placeholder and parked records                | Manhattan Ch 7            | A placeholder (`081-26-90171`) and a parked record (`081-99-90001`) that must never join a task                |
| 11  | **Jules Joinmatch** → **Julia Joinmatch**     | Manhattan Ch 13           | Approving joins Julia's open task, which grows from 1 to 2 cases                                               |
| 12  | **Remy Reopenmatch** → **Rowena Reopenmatch** | Delaware Ch 13            | Approving reopens Rowena's resolved task (her appointment has since resigned) with the new case                |
| 13  | **V Coverpair** → **Vera** or **Vince**       | Manhattan Ch 7            | Vera covers the case and Vince does not, so the approval preview differs; switch candidates to test staleness  |

### Trustee Data Report (CAMS-977)

Seeded by `trustee-data-report.ts` into TOD (`TRUSTEES`, `CHAPTER_DETAILS`, IDs 9900000-9900999) and
CAMS (`trustees`, `trustee-appointments`). Run the report from Admin → Trustee Data Report. Other
TOD and CAMS trustees in the environment add to the counts. All appointments are in the Southern
District of New York (0208); TOD rows use district `Southern`, serving state `New York`.

| CAMS trustee (TOD ID)                  | Profile result                                                                   | Appointment result                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Avery Exact** (9900010)              | No difference                                                                    | Ch 7 panel matches; Ch 13 standing covers only division 081 in CAMS: "Divisions narrowed in CAMS"                               |
| **Robert Brown** (9900021)             | Name differs                                                                     | Ch 7 matches; Ch 13 standing is in TOD only                                                                                     |
| **Jamie Firm** (9900022)               | Company name differs                                                             | Ch 13 standing is in CAMS only; the TOD row's district can't be mapped: 1 TOD appointment not translated                        |
| **Kai Mover** (9900023)                | Public address differs                                                           | Ch 7 panel in TOD is off-panel in CAMS: one appointment in TOD only and one in CAMS only                                        |
| **Lane Backoffice** (9900024)          | Internal address differs                                                         | Ch 7 status differs (active in TOD, voluntarily suspended in CAMS)                                                              |
| **Morgan Caller** (9900025)            | Phone differs                                                                    | Ch 7 appointed date differs                                                                                                     |
| **Noel Mailer** (9900026)              | Email differs                                                                    | Ch 7 status effective date differs                                                                                              |
| **Sam Splitstreet** (9900027)          | No difference: TOD has `2700 Split Ave, Suite 3` on one line, CAMS has it on two | Ch 7 panel matches                                                                                                              |
| **Jude Apptmerged** (9900069, 9900070) | No difference (merged from two TOD records)                                      | No difference: Ch 7 panel matches 9900069's, the first in truIds, not 9900070's resigned one; Ch 13 standing comes from 9900070 |
| TOD only: 9900030, 9900051, 9900054    | In TOD only (9900051 flagged "In TOD only, status missing (needs review)")       | Not compared                                                                                                                    |
| **Xen Native** (TOD ID 9900099)        | In CAMS only                                                                     | Not compared                                                                                                                    |

Totals from these trustees: 9 compared, 3 in TOD only, 1 in CAMS only, 6 profile differences; 2
appointments in TOD only, 2 in CAMS only, 3 appointment differences, 1 divisions narrowed, 1 TOD
appointment not translated. SDNY's divisions come from DXTR; if dev lists other than 081, 084 and
087 for 0208, the seeded full-district appointments are also noted as narrowed.

**Causes.** The original load wrote no trustee history, so a difference has a CAMS cause only where
the scenario seeds history (`AUDIT_*` documents in `trustees`, all by the seeded editor **Casey
Clerk**, on 2026-11-25 unless noted). Every other row with a cause reads "Differed since load".

| Trustee                  | Seeded history                                     | Cause shown                                                                      |
| ------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Morgan Caller**        | Casey Clerk changed the phone                      | Phone difference: "Changed in CAMS by Casey Clerk on 11/25/2026"                 |
| **Kai Mover**            | Casey Clerk changed only the email                 | Address difference: "Differed since load" (the email edit is not blamed)         |
| **Noel Mailer**          | The system changed the email                       | Email difference: "Differed since load" (system edits are not CAMS user changes) |
| **Lane Backoffice**      | Casey Clerk changed the Ch 7 appointment status    | Status difference: "Changed in CAMS by Casey Clerk on 11/25/2026"                |
| **Xen Native**           | Casey Clerk created the trustee                    | In CAMS only: "Created in CAMS by Casey Clerk on 11/25/2026"                     |
| **Jamie Firm**           | Casey Clerk changed the company name on 2026-05-15 | Company name difference: "Changed in CAMS by Casey Clerk on 05/15/2026"          |
| Everyone else            | None                                               | "Differed since load"                                                            |
| TOD only, not translated | None                                               | No cause (nothing in CAMS to attribute them to)                                  |

Cause totals from these trustees: 4 changed or created in CAMS (Morgan's phone, Lane's status,
Jamie's company name, Xen) and 9 differed since load (4 other profile differences, 2 appointments in
CAMS only, 2 other appointment differences, 1 divisions narrowed).

**Notification email outcomes.** Each row changed or created in CAMS shows whether the trustee
change notification email to the Office of Oversight was sent. Most outcomes are read from the
dataflows app's logs in Log Analytics (`ANALYTICS_WORKSPACE_CUSTOMER_ID`). Locally, and in Flexion
dev, whose workspace holds no app logs, the run cannot read them: it records that email records were
not available and still completes.

| Row                                                          | Email outcome shown                                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| **Jamie Firm**'s company name                                | "Before emails existed" (changed 2026-05-15; CAMS began sending them on 2026-07-08) |
| **Xen Native**, in CAMS only                                 | "No email is sent for new trustees"                                                 |
| **Morgan Caller**'s phone, **Lane Backoffice**'s Ch 7 status | Read from the logs. With no email records: "Email outcome not available"            |
| Rows that differed since load, TOD only                      | None                                                                                |

Email outcome totals from these trustees with no email records: 1 before emails existed, 1 no email
is sent for new trustees and 2 email outcome not available.

### Trial Attorney Permissions (CAMS-980)

Seeded by `trial-attorney-permissions.ts` into CAMS (`user-role-assignments`). With
`cams-role-assignments` on, the attorneys offered when assigning a case are the users holding Trial
Attorney for the case's office, its region, or all regions. The users are fake (`seed-user-*`); case
assignment does not look them up in Okta, so they can be assigned.

With the flag on, your own roles and offices also come only from your CAMS permissions, not your
login groups (mock login included), and none is seeded for you. First grant yourself Case Assignment
Manager for Region 2 - Manhattan on the Permissions screen (see
[Super User Permission](#super-user-permission) if you cannot open it). Then open the Assign
Attorney modal on any Manhattan (division 081) case.

| User                          | Permission                             | Offered for a Manhattan case |
| ----------------------------- | -------------------------------------- | ---------------------------- |
| **Seed Manhattan Attorney**   | Trial Attorney, Region 2 - Manhattan   | Yes                          |
| **Seed Region 2 Attorney**    | Trial Attorney, Region 2 - All Offices | Yes (also for Buffalo)       |
| **Seed All Regions Attorney** | Trial Attorney, All Regions            | Yes (every office)           |
| **Seed Buffalo Attorney**     | Trial Attorney, Region 2 - Buffalo     | No                           |
| **Seed Manhattan Paralegal**  | Paralegal, Region 2 - Manhattan        | No                           |

Real users granted Trial Attorney on the Permissions screen are offered alongside these.

### Trustee Oversight Staff (CAMS-980)

Not seeded. With `cams-role-assignments` on, the staff offered when assigning oversight staff to a
trustee are the users holding Oversight Attorney, Oversight Auditor or Oversight Paralegal at any
scope. Assigning looks the user up in Okta, so test with real dev users:

1. As a Super User, open **Permissions** and grant a few real dev users Trial Attorney, Auditor or
   Paralegal (any region or office). The oversight roles are the same values as these roles.
2. Open a trustee's staff assignment and choose a role. Each list shows that role's holders, sorted
   by name.
3. Remove one of those permissions; reopen the list and that user is gone. A trustee they were
   already assigned to keeps them.

The Trial Attorney Permissions seed users also appear in the Oversight Attorney list, but assigning
one to a trustee fails because they are not in Okta. Branch deployments share the dev Cosmos
database, so grants made there are visible in dev.

### Privileged Identity Testers in Staff Lists (CAMS-980)

Not seeded. With `cams-role-assignments` and `privileged-identity-management` on, a tester with an
unexpired elevation appears in the staff lists for each elevated role in each elevated office. Their
own permissions list them separately, and the two are never combined. Test with a real dev user who
is in the Privileged Identity AD group:

1. As a Super User, open the **Privileged Identity** admin screen and elevate the tester to Trial
   Attorney for Manhattan, with an expiry of tomorrow. The date picker sends a date only, and an
   elevation ends at 00:00 UTC on its expiry date (the evening before in US time zones), so today is
   rejected.
2. Open **Assigned Staff → Edit** on a Manhattan case (division 081). The tester is offered and can
   be assigned. They are not offered on a Buffalo case.
3. Elevate the tester to Auditor for any office, then open a trustee's staff assignment: they are
   offered as Oversight Auditor.
4. Delete the elevation, or let it pass 00:00 UTC on its expiry date. The tester is no longer
   offered for the elevated pairs.

### Administrative Data

| Scenario                  | Source Script                                    | What It Tests                                                                                                 |
| ------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| **Banks**                 | `admin-data.ts`                                  | Active and inactive banks. Active: "Test Bank of America"                                                     |
| **Bankruptcy Software**   | `admin-data.ts`                                  | Active and inactive bankruptcy software. Active: "BestCase Pro" with associated bank                          |
| **User Groups**           | Synced from production via `sync-user-groups.ts` | Trial Attorney, Auditor, Paralegal roles with real Okta users                                                 |
| **Super User Permission** | Not seeded                                       | Provisioned once per environment with the Compass script; see [Super User Permission](#super-user-permission) |

## Key Test Records

### 4-Level Appointment Sorting

**Trustee:** Patricia Manhattan

### Ch11 Accordion States

**Trustee:** Olivia Ashworth (`seed-trustee-add-025`) — active Ch11 case-by-case appointment
(Manhattan, division 091) and inactive Ch11 case-by-case appointment (Manhattan, division 081, dates
distinct from the 2020-01-01 default)

### Ch7 Elected Accordion States

**Trustee:** Marcus Whitfield (`seed-trustee-add-026`) — active Ch7 Elected appointment (Manhattan,
division 091) and inactive Ch7 Elected appointment (Manhattan, division 081, dates distinct from the
2020-01-01 default)

### Ch11 SubV Accordion States

**Trustee:** Derek Pemberton (`seed-trustee-add-027`) — active Chapter 11 Subchapter V Pool
appointment (Manhattan, division 091) and resigned Out of Pool appointment (Manhattan, division 081,
dates distinct from the 2020-01-01 default)

### Ch13 Standing Key Dates

**Trustees:** Felicia Keydates (`seed-trustee-keydates-ch13-standing-001`) — active appointment with
fully populated key dates across all four Ch13 Standing accordion cards; Gregory Nokeydates
(`seed-trustee-keydates-ch13-standing-empty`) — inactive appointment with no key dates

### Historical Trustee Changes

**Cases:** `091-99-86706`, `091-99-87899`, `091-99-99943`, `091-99-97816`, `091-99-98483`

### Oversight Assignment States

**Trustees:** Oliver Attorneyonly, Paula Auditoronly, Quinn Bothassigned, Rachel Paralegalassigned,
Steven Noassignments

### Trustee Staff

**Trustees:** Emma Singlestaff, Liam Singlestaff, Olivia Twostaff, Noah Twostaff, Sophia Threestaff,
Ethan Nostaff, Ava Nostaff

### Case Notes

**Cases:** `081-26-99476` (SEED Case Assignment Demo)

### Key Dates

**Trustees:** Marcus Keydates, Diana Keydates, Samuel Keydates, Emily Nokeydates, Priya Keydates
(Chapter 11 Subchapter V Pool, Last Monthly Report Received populated), Priya Nokeydates (Chapter 11
Subchapter V Pool, no key dates), Felicia Keydates (Chapter 13 Standing, active, all four accordion
cards populated including Audit and TPR completion-status tags), Gregory Nokeydates (Chapter 13
Standing, inactive appointment, no key dates — tests "No date added" defaults and default-closed
accordion state), Catherine Keydates (Chapter 12 Standing; audit/TPR completion status and Last TPR
Submitted populated for the accordion's Audit and Trustee Performance Report cards)

### 341 Meeting Info

**Trustees:** Stable Trustee, Second Trustee, Patricia Manhattan **Cases:** `091-99-86706`

### Trustee Case List

**Trustees:** Paginated Trustee, Empty Trustee

**Paginated trustee:** `cams-593-paginated` (Paginated Trustee) — 60 cases across chapters 7 (×3),
11 (×1), 13 (×1), court division Buffalo NY. Case IDs are dynamically generated at seed time.
Appointments have distinct `appointedDate` (15th) vs `dateFiled` (1st) for column differentiation.
Each case has 3 docket entries (petition, commencement notice, 341 meeting).

**Empty trustee:** `cams-593-empty` (Empty Trustee) — no active appointments, renders empty state.

### Super User Permission

Super User isn't seeded. With `cams-role-assignments` on, nobody can use Administration >
Permissions until someone holds Super User, so the first one is written directly to the target
database: paste `dev-tools/superuser/provision-super-user.compass.js` into the MongoDB Compass shell
connected to that environment, after setting `USER_ID`, `USER_NAME`, `USER_EMAIL` and `DATABASE` at
the top. It writes one Super User permission and its CREATED audit entry, and does nothing if the
user already holds Super User. It stops without writing if `user-role-assignments` doesn't have its
unique `{userId, activeKey}` index yet; deploy `cosmos-collections.bicep` to the environment first.
The script comes from PR #3353. CAMS caches each session until its token expires, so a person who
was already signed in must sign out of CAMS and sign back in before they hold Super User. Grant
every later permission from the Permissions screen. See
[ADR: Provision the first Super User with a Compass script](../architecture/decision-records/ProvisionFirstSuperUserWithCompassScript.md).

**Removing a Super User.** Use Remove Permission on Administration > Permissions. A Super User can't
remove their own Super User permission, and CAMS refuses a removal that would leave no active Super
User, though that check is best effort (see **No Super User left** below). Never edit or delete a
permission or its audit entries by hand.

**No Super User left.** The last-Super-User check is best effort, not atomic (bead `cams-x52wz.9`):
if two Super Users remove each other's Super User permission at the same moment, both removals can
go through and leave CAMS with none. Nobody can then use Administration > Permissions. To recover,
run the provisioning script above for one person, as when first setting up an environment. That
person signs out of CAMS and signs back in, then grants everything else from the Permissions screen.

### Bank and Software Assignments

**Trustee:** Michael James Brooklyn

## Reseeding Data

Reseed all test data:

```bash
# Local environment
npm run seed:local

# Main/shared dev environment
npm run seed:main
```

Reseed specific scenarios:

```bash
npm run seed:local -- --scenario=trustees-comprehensive
npm run seed:local -- --scenario=oversight-assignments
npm run seed:local -- --scenario=dxtr-historical-trustees
npm run seed:local -- --scenario=trustee-case-list
```

For complete usage instructions, see [dev-tools/README.md](../../dev-tools/README.md).
