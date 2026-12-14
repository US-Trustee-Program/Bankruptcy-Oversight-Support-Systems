# Heal Sentinel Case Appointments — Paging

Regression harness for the cursor that pages `HealSentinelCaseAppointmentsUseCase.healPage`
(`backend/lib/use-cases/dataflows/heal-sentinel-case-appointments.ts`) through the sentinel
population. Runs against a **real** local MongoDB, in-process: no mocks, no Functions host, no
queues.

It exists because the unit tests mock the repository, so nothing else runs the continuation cursor
through real `_id` ordering. It proves the continuation never returns a page it already returned,
and that a long run of unresolvable sentinels at the front of the collection cannot stall progress.

Every cursor is passed through the same `JSON.stringify`/`JSON.parse` round trip the queue hop
performs, because the driver returns `_id` as an `ObjectId` (typed `string`).

## Fixtures

60 sentinel appointments seeded into both partitions in ascending `_id` order: 30 unresolvable first
(no linked `trustee-professional-ids` record — more than one page of 25), then 30 resolvable.

| Stage | Checks                                                                                                         |
| ----- | -------------------------------------------------------------------------------------------------------------- |
| 1     | Raw `findSentinelAppointments` walk: pages 25/25/10/0, no repeated `_id`, ascending, cursor is a 24-hex string |
| 2     | `healPage` loop: pages 25/25/10/0, healed 0/20/10/0, resolvable rows healed in both partitions, rest untouched |
| 3     | Re-run: only the 30 unresolvable remain, pages 25/5/0, nothing healed                                          |
| 4     | Resolution cache at the handler's page size (500): one `findAll` read, shared/ambiguous/conflict ids           |

Stage 4 appends 7 sentinels (3 sharing one linked ACMS id, 2 on an ambiguous id with two linked
records, 2 on a `conflict`-disposition id) and runs one `healPage` loop at `HANDLER_PAGE_SIZE`. It
checks that the `trustee-professional-ids` mapping is read exactly once, only the 3 shared-id
sentinels heal (in both partitions), ambiguous and conflict sentinels stay, and the conflict id is
logged once.

Sanity check: with the repository's `_id > lastId` filter disabled, this harness fails with pages of
`[25,25,25,…]` and a loop that never terminates.

## Run

```bash
cd test/integration/heal-sentinel-case-appointments-paging/scripts && ./start-services.sh
```

Create `heal-sentinel-case-appointments-paging/.env.local` (gitignored):

```
MONGO_CONNECTION_STRING=mongodb://localhost:27017/cams-heal-sentinel-paging-integration?retrywrites=false
COSMOS_DATABASE_NAME=cams-heal-sentinel-paging-integration
```

```bash
cd test/integration
npm run heal-sentinel-case-appointments-paging -- run     # exit code 1 on any failed assertion
npm run heal-sentinel-case-appointments-paging -- clean
cd heal-sentinel-case-appointments-paging/scripts && ./stop-services.sh
```

`HANDLER_PAGE_SIZE` mirrors `HEAL_PAGE_SIZE` in
`backend/function-apps/dataflows/heal-sentinel-case-appointments.ts` (not exported); stage 4 only
needs it to cover the 37 remaining sentinels. `PAGE_SIZE` (25) drives stages 1-3 and must stay below
the 30 unresolvable rows, so a cursor that fails to advance is detectable.
