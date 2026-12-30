# load-tod-fax-numbers — Integration Harness

Runs the one-time load of fax numbers from TOD (CAMS-998, `LOAD-TOD-FAX-NUMBERS`) on real local
infrastructure: a start message on the real queue, the real dataflows function app, SQL Edge as TOD,
MongoDB as CAMS and Azurite for the queue and the review list. Nothing is stubbed.

Manual dev tooling, not run in CI. **Local only:** it replaces every trustee and every TOD row in
the local containers.

## Running

It uses the containers of the [trustee-data-report harness](../trustee-data-report/README.md).
Follow that README's prerequisites first. If you made `local.settings.integration.json` before
CAMS-998, copy the template again: the load has to be listed in `CAMS_ENABLED_DATAFLOWS`.

```shell
cd test/integration/trustee-data-report/scripts && ./start-services.sh
cd ../.. && npm run load-tod-fax-numbers
cd trustee-data-report/scripts && ./stop-services.sh
```

`start-services.sh` rebuilds the function app image, so run it again after changing the load. The
two harnesses can run in either order against the same containers. This one removes its CAMS
trustees when it ends; run the report's with `run`, which seeds its own data.

The command exits non-zero if a check fails.

## What it checks

1. **Before the phone migration.** With one trustee stored in the phone shape used before CAMS-997,
   the load stops, logs why and changes nothing.
2. **First run.** For each scenario below, the Fax is as expected and nothing else on the trustee
   changed, including `updatedOn`. History by "TOD fax load", the counts in the log and the review
   list are exactly right.
3. **Second run.** Nothing changes, and loaded numbers count as loaded earlier.
4. **Recovery.** A missing history entry is added. A loaded number that was then removed in CAMS is
   listed for review, not loaded again.
5. **TOD** is unchanged by all four runs.

| ID  | Given                                                                        | Then                       |
| --- | ---------------------------------------------------------------------------- | -------------------------- |
| F01 | Empty Fax, one TOD record                                                    | Loaded                     |
| F02 | TOD fax with parentheses                                                     | Loaded                     |
| F03 | TOD fax with a leading 1                                                     | Loaded without the 1       |
| F04 | Two TOD records, neither an exact match                                      | Loaded from the closer one |
| F05 | Two TOD records match equally well with the same number, written differently | Loaded                     |
| F06 | Two TOD records match equally well with different numbers                    | Listed for review          |
| F07 | The closest TOD record has no fax, another linked one does                   | Listed for review          |
| F08 | A user already entered a different Fax in CAMS                               | Kept                       |
| F09 | A user already entered the same Fax in CAMS                                  | Kept, no history added     |
| F10 | TOD fax is all zeros                                                         | Unusable                   |
| F11 | TOD fax is too short                                                         | Unusable                   |
| F12 | TOD fax has extra digits                                                     | Unusable                   |
| F13 | TOD fax is null                                                              | No fax in TOD              |
| F14 | TOD fax is blank                                                             | No fax in TOD              |
| F15 | Not linked to TOD                                                            | Not from TOD               |
| F16 | The only linked TOD record no longer exists                                  | TOD record missing         |
| F17 | One linked TOD record no longer exists; the other has a fax                  | Loaded                     |

## Not covered

- **Throttling and continuations.** MongoDB does not rate limit as Cosmos DB does. The use case's
  unit tests cover both.
- **A user saving a trustee during the load.** The timing cannot be controlled here. Unit tests
  cover it.
