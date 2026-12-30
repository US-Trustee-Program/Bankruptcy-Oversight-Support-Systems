# Workbook query checks

`check_executive_overview.py` checks the people and browser queries in the CAMS Executive Usage
Overview workbook (`../executive-overview.json`) against small fixture data sets with hand-worked
expected results. Run it after changing any of these queries:

- Hidden parameters `PeopleCountedFrom`, `PeopleRangeNote` and `PeopleCohortNote`
- Growth Summary, DAU / WAU / MAU, Engaged vs. Occasional, New vs. Returning and Weekly Cohort
  Retention, in both the people version and the _Browser-based history_ version
- _Who is using CAMS_: active people by region, by role, and by office
- The role labels in `../people-usage.json`, which must match the _by role_ query's
- Feature usage per person: hidden parameter `FeaturePeopleCountedFrom`, Tab-Level Adoption, Tab
  Adoption Trend (all sections and one section), and Case Notes Visit Rate

Not covered yet: `PeopleCohortNote` dropping its `isnotempty(who)` filter, and the _Browser-based
feature history_ copies of the feature queries. Those copies share the person-based queries'
Section/Tab route mapping, and the script stops if any of the four copies of that mapping differ.

## How it works

The script reads each query from the workbook JSON by item or parameter name, so it tests what
ships. It replaces the App Insights tables with inline `datatable` fixtures, and replaces the
portal's `{TimeRange:start}` / `{TimeRange:end}` tokens with the KQL expressions the portal
produces: `datetime(...)` for absolute ranges and `ago(30d)` / `now()` for relative ones. The cohort
queries look back from `now()`, so the script pins `now()` to a fixed date. The Tab Adoption Trend's
`{SectionFilter}` token is replaced with `value::all` unless a check passes one section.

Before running anything, the script stops if any query in the workbook quotes a time-range token
(for example `todatetime("{TimeRange:start}")`). The portal's relative ranges expand to `ago(30d)`,
which is null inside quotes; that was the bug fixed in PR #3372.

The queries run on the dev API App Insights only because `az monitor app-insights query` needs a
resource to run KQL. The fixtures are self-contained. The script stops if a query no longer reads
the table it swaps out, but it does not look for other tables, so if you add a data source to a
query, add it to the fixture substitution in `run()` too.

## Running it

Prerequisites: Python 3 and the Azure CLI, set to the Azure Government cloud
(`az cloud set --name AzureUSGovernment`) and signed in (`az login`) with read access to the App
Insights resource.

```sh
python3 -I check_executive_overview.py
```

It defaults to `appi-ustp-cams-node-api` in `rg-cams-app`. Pass `--resource-group` and `--app` to
use another App Insights resource. Each check prints `PASS` or `FAIL` with the expected and actual
rows. A full run takes about four minutes. Exit codes:

- 0: every check passed
- 1: at least one check failed
- 2: the script could not run a check (an `az` error or a 120-second timeout, or a query that no
  longer matches what the script substitutes)

Run one copy at a time; parallel runs can make `az` calls time out.

## Adding a check

Find the item's `name` in the workbook JSON, build a fixture with `ev([...])` (people), a pair of
`pageViews` / `customEvents` datatables (browsers), or `pv([...])` (person-based feature queries,
which read `pageViews` alone and count `user_AuthenticatedId`), and add a `check(...)` call. Work
out the expected rows by hand and write the reasoning in a comment next to the check, as the
existing checks do.
