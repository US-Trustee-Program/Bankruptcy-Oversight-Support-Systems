"""Check the people and browser queries in executive-overview.json against fixture data.

Usage: python3 -I check_executive_overview.py [--resource-group RG] [--app APP_INSIGHTS_NAME]

Exits 0 if every check passes, 1 if any check fails, 2 if the script can't run a check.
See README.md in this directory for how it works and how to add a check.
"""
import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

WORKBOOK = Path(__file__).resolve().parent.parent / "executive-overview.json"
PEOPLE_TABLE = "app('{NodeApiAppInsights:name}').customEvents"
BROWSER_TABLES = "union pageViews, customEvents"
PAGE_VIEWS = re.compile(r"\bpageViews\b")


class PageViews(str):
    """A pageViews datatable fixture, for the person-based feature queries that read bare pageViews."""


parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("--resource-group", default="rg-cams-app")
parser.add_argument("--app", default="appi-ustp-cams-node-api")
args = parser.parse_args()


def load_queries():
    queries = {}

    def walk(items):
        for item in items:
            content = item.get("content", {})
            for param in content.get("parameters", []):
                if "query" in param:
                    queries[param["name"]] = param["query"]
            if "query" in content:
                queries[item["name"]] = content["query"]
            walk(content.get("items", []))

    walk(json.loads(WORKBOOK.read_text())["items"])
    return queries


def die(message):
    """Stop with exit code 2: the script couldn't run a check, as opposed to a check failing."""
    print(message, file=sys.stderr)
    sys.exit(2)


QUERIES = load_queries()
failures = []

# The portal expands {TimeRange:start} / {TimeRange:end} to KQL expressions such as ago(30d) or
# datetime(...), so a quoted token (e.g. todatetime("{TimeRange:start}")) is null for relative
# ranges (the bug fixed in PR #3372). A quoted absolute value still parses, so the fixture checks
# below only catch this for relative ranges; this check catches it in every query.
for query_name, query_text in QUERIES.items():
    if '"{TimeRange:' in query_text or "'{TimeRange:" in query_text:
        die(f"Query {query_name} quotes a {{TimeRange:...}} token; use it bare: let RangeStart = {{TimeRange:start}};")

# Workbook items can't share a let, so the Section/Tab route mapping is copied into each feature
# query. The browser copies have no fixture checks, so stop if any copy drifts from the others.
FEATURE_ROUTE_QUERIES = ["feature-adoption-table", "feature-adoption-trend",
                         "browser-feature-adoption-table", "browser-feature-adoption-trend"]


def route_mapping(query):
    return query[query.index("| extend Section"):query.index('| where Section != "Other"')]


if len({route_mapping(QUERIES[n]) for n in FEATURE_ROUTE_QUERIES}) != 1:
    die("The Section/Tab route mapping differs between " + ", ".join(FEATURE_ROUTE_QUERIES) + ".")


def run(name, events, start="2026-12-01T00:00:00Z", end="2026-12-08T00:00:00Z", now=None, section="value::all"):
    """Run the workbook query `name` with `events` in place of its tables.

    `events` is a datatable of CAMS Sign-In events for people queries, a (pageViews, customEvents)
    pair of datatables for browser queries, or a PageViews datatable for the person-based feature
    queries. `now` pins now() for the cohort queries; `section` is the SectionFilter value.
    """
    text = QUERIES[name]
    if isinstance(events, PageViews):
        if BROWSER_TABLES in text or PEOPLE_TABLE in text or not PAGE_VIEWS.search(text):
            die(f"Query {name} does not read bare pageViews alone; update the fixture substitution.")
        text = PAGE_VIEWS.sub(lambda _: f"({events})", text)
    elif isinstance(events, tuple):
        if BROWSER_TABLES not in text:
            die(f"Query {name} does not read {BROWSER_TABLES}; update the fixture substitution.")
        text = text.replace(BROWSER_TABLES, f"union ({events[0]}), ({events[1]})")
    else:
        if PEOPLE_TABLE not in text:
            die(f"Query {name} does not read {PEOPLE_TABLE}; update the fixture substitution.")
        text = text.replace(PEOPLE_TABLE, f"({events})")
    kql = lambda v: v if "(" in v else f"datetime({v})"
    text = text.replace("{SectionFilter}", section)
    text = text.replace("{TimeRange:start}", kql(start)).replace("{TimeRange:end}", kql(end))
    if now:
        if "now()" not in text or "ago(" in text:
            die(f"Query {name} no longer looks back from now() alone, so pinning now() would not fix its clock.")
        text = text.replace("now()", f"datetime({now})")
    try:
        out = subprocess.run(
            ["az", "monitor", "app-insights", "query", "-g", args.resource_group, "--app", args.app,
             "--analytics-query", text, "--offset", "1h", "-o", "json"],
            capture_output=True, text=True, timeout=120,
        )
    except subprocess.TimeoutExpired:
        die(f"Query {name} timed out after 120 seconds.")
    if out.returncode != 0:
        die(f"Query {name} failed:\n{text}\n{out.stderr}")
    table = json.loads(out.stdout)["tables"][0]
    cols = [c["name"] for c in table["columns"]]
    return [dict(zip(cols, row)) for row in table["rows"]]


def check(label, actual, expected):
    ok = actual == expected
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"\n   expected {expected}\n   actual   {actual}"))
    if not ok:
        failures.append(label)


def ev(rows):
    body = ",\n".join(f'    datetime({t}), "{n}", dynamic({d})' for t, n, d in rows)
    return f"datatable(timestamp: datetime, name: string, customDimensions: dynamic) [{body and chr(10) + body + chr(10)}]"


S = "CAMS Sign-In"


def who(email):
    return '{"email": "%s"}' % email


def day(d):
    return f"2026-{d}T00:00:00Z"


# --- People fixtures --------------------------------------------------------------------------
# Counting starts 2026-11-01T10 (pat's first sign-in). pat signs in from two computers on 12-01
# (same email). Two sign-ins have no email (empty string, missing key); one event is not a sign-in.
TIMELINE = [
    ("2026-11-01T10:00:00Z", S, who("pat@example.gov")),
    ("2026-11-25T12:00:00Z", S, who("kim@example.gov")),
    ("2026-11-27T12:00:00Z", S, who("lee@example.gov")),
    ("2026-12-01T09:00:00Z", S, who("pat@example.gov")),
    ("2026-12-01T15:00:00Z", S, who("pat@example.gov")),
    ("2026-12-02T11:00:00Z", S, who("")),
    ("2026-12-02T12:00:00Z", S, "{}"),
    ("2026-12-02T13:00:00Z", "Other Event", who("zed@example.gov")),
    ("2026-12-03T08:00:00Z", S, who("sam@example.gov")),
    ("2026-12-05T08:00:00Z", S, who("kim@example.gov")),
    ("2026-12-08T00:00:00Z", S, who("late@example.gov")),
]
EVENTS = ev(TIMELINE)
EMPTY = ev([])

# --- PeopleCountedFrom --------------------------------------------------------------------------
check("counted-from", run("PeopleCountedFrom", EVENTS), [{"CountedFrom": "People counted from 2026-11-01."}])
check("counted-from, no data", run("PeopleCountedFrom", EMPTY),
      [{"CountedFrom": "No sign-ins have been recorded yet, so person-based counts are empty."}])

# --- Growth Summary (people) ----------------------------------------------------------------------
# Range 12-01..12-08: active = pat (two computers -> 1), sam, kim = 3; zed is not a sign-in;
# late@ is at the exclusive end. Prior 11-24..12-01: kim, lee = 2. Growth = (3-2)/2 = 50%.
# The two no-email sign-ins on 12-02 are noted on the Active tile.
# New = first sign-in in range: sam only = 1. Range start 12-01T00 < 11-01T10 + 30d, so New is overstated.
check("growth summary", run("people-growth-kpis", EVENTS), [
    {"Metric": "Active People (selected period)", "Value": 3.0, "Note": "2 sign-ins had no work email and are not counted"},
    {"Metric": "New People (selected period)", "Value": 1.0,
     "Note": "Overstated: anyone active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": 50.0, "Note": ""},
])
# Range 12-05..12-12 starts after 12-01T10, so New is not overstated.
# Active: kim (12-05), late (12-08) = 2. Prior 11-28..12-05: pat, sam = 2. Growth 0%. New: late = 1.
check("growth, after the 30-day window", run("people-growth-kpis", EVENTS, "2026-12-05T00:00:00Z", "2026-12-12T00:00:00Z"), [
    {"Metric": "Active People (selected period)", "Value": 2.0, "Note": ""},
    {"Metric": "New People (selected period)", "Value": 1.0, "Note": ""},
    {"Metric": "Growth % (vs. prior period)", "Value": 0.0, "Note": ""},
])
# Range 10-25..11-08 starts before counting: prior period 10-11..10-25 is not covered -> no growth.
check("growth, range before counting started", run("people-growth-kpis", EVENTS, "2026-10-25T00:00:00Z", "2026-11-08T00:00:00Z"), [
    {"Metric": "Active People (selected period)", "Value": 1.0, "Note": ""},
    {"Metric": "New People (selected period)", "Value": 1.0,
     "Note": "Overstated: anyone active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": None,
     "Note": "Not available: the prior period starts before people were counted"},
])
ONE_MISSING = ev([r for r in TIMELINE if r[2] != "{}"])
check("growth, one sign-in without email", run("people-growth-kpis", ONE_MISSING)[0],
      {"Metric": "Active People (selected period)", "Value": 3.0, "Note": "1 sign-in had no work email and is not counted"})
check("growth, no data", run("people-growth-kpis", EMPTY), [
    {"Metric": "Active People (selected period)", "Value": 0.0, "Note": ""},
    {"Metric": "New People (selected period)", "Value": 0.0, "Note": ""},
    {"Metric": "Growth % (vs. prior period)", "Value": None,
     "Note": "Not available: the prior period starts before people were counted"},
])
# Range 11-20..11-27: prior 11-13..11-20 starts after counting started (11-01T10) but has no sign-ins.
# Active: kim (11-25) = 1, New: kim = 1 (overstated, range starts before 12-01T10). Growth not available.
check("growth, no one active in prior period", run("people-growth-kpis", EVENTS, "2026-11-20T00:00:00Z", "2026-11-27T00:00:00Z"), [
    {"Metric": "Active People (selected period)", "Value": 1.0, "Note": ""},
    {"Metric": "New People (selected period)", "Value": 1.0,
     "Note": "Overstated: anyone active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": None,
     "Note": "Not available: no one was active in the prior period"},
])
# Range edges (range 12-01..12-08, prior 11-24..12-01). Each person signs in once, exactly on an edge:
# ann at RangeStart counts as active and new; ben at PriorStart counts in the prior period; cy sets
# the counting start (11-01T10) and is in neither period. Active 1, Prior 1 -> Growth 0%.
EDGES = ev([
    ("2026-11-01T10:00:00Z", S, who("cy@example.gov")),
    ("2026-11-24T00:00:00Z", S, who("ben@example.gov")),
    ("2026-12-01T00:00:00Z", S, who("ann@example.gov")),
])
check("growth, sign-ins exactly at the range and prior-period starts", run("people-growth-kpis", EDGES), [
    {"Metric": "Active People (selected period)", "Value": 1.0, "Note": ""},
    {"Metric": "New People (selected period)", "Value": 1.0,
     "Note": "Overstated: anyone active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": 0.0, "Note": ""},
])
check("new vs returning, first sign-in exactly at the range start", run("people-new-returning-pie", EDGES),
      [{"Status": "New", "People": 1}])

# --- DAU / WAU / MAU (people) ---------------------------------------------------------------------
# Active days: pat 11-01, kim 11-25, lee 11-27, pat 12-01, sam 12-03, kim 12-05.
# WAU(d) = people active d-6..d; MAU(d) = people active d-29..d.
#   12-01: DAU pat=1; WAU kim,lee,pat=3; MAU 11-02..12-01 kim,lee,pat=3 (pat 11-01 is outside)
#   12-02: 0; WAU 11-26..12-02 lee,pat=2; MAU 3     12-03: sam=1; WAU lee,pat,sam=3; MAU 4
#   12-04: 0; WAU pat,sam=2; MAU 4                  12-05: kim=1; WAU pat,sam,kim=3; MAU 4
#   12-06: 0; 3; 4                                  12-07: 0; WAU 12-01..12-07 pat,sam,kim=3; MAU 4
exp = [("12-01", 1, 3, 3), ("12-02", 0, 2, 3), ("12-03", 1, 3, 4), ("12-04", 0, 2, 4),
       ("12-05", 1, 3, 4), ("12-06", 0, 3, 4), ("12-07", 0, 3, 4)]
check("dau/wau/mau", run("people-dau-wau-mau-trend", EVENTS), [
    {"Day": day(d), "DAU": a, "WAU": w, "MAU": m, "Stickiness": round(100.0 * a / m, 1)} for d, a, w, m in exp
])
# Range 10-29..11-03: days before counting started (10-29..10-31) are not shown.
check("dau/wau/mau, no back-fill before counting started",
      run("people-dau-wau-mau-trend", EVENTS, "2026-10-29T00:00:00Z", "2026-11-03T00:00:00Z"), [
    {"Day": day("11-01"), "DAU": 1, "WAU": 1, "MAU": 1, "Stickiness": 100.0},
    {"Day": day("11-02"), "DAU": 0, "WAU": 1, "MAU": 1, "Stickiness": 0.0},
])
check("dau/wau/mau, no data", run("people-dau-wau-mau-trend", EMPTY), [])
# MAU window edge: one sign-in on 11-02. 12-01 is 29 days later (inside MAU), 12-02 is 30 (outside).
check("dau/wau/mau, MAU window edge",
      run("people-dau-wau-mau-trend", ev([("2026-11-02T12:00:00Z", S, who("max@example.gov"))]),
          "2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z"), [
    {"Day": day("12-01"), "DAU": 0, "WAU": 0, "MAU": 1, "Stickiness": 0.0},
    {"Day": day("12-02"), "DAU": 0, "WAU": 0, "MAU": 0, "Stickiness": 0.0},
])

# --- Engaged vs. Occasional (people; range 12-01..12-09, end exclusive) -------------------------
# eve: 12-01..12-08 = 8 distinct days (twice on 12-04, still 8) -> Engaged.
# edge: 12-02..12-08 = 7 days in range; 11-30 and 12-09T00 are outside -> Occasional.
# occ: 3 days -> Occasional. No-email sign-ins and the non-sign-in event never count.
eng = [(f"2026-12-0{d}T09:00:00Z", S, who("eve@example.gov")) for d in range(1, 9)]
eng += [("2026-12-04T17:00:00Z", S, who("eve@example.gov"))]
eng += [(f"2026-12-0{d}T09:00:00Z", S, who("edge@example.gov")) for d in range(2, 9)]
eng += [("2026-11-30T09:00:00Z", S, who("edge@example.gov")), ("2026-12-09T00:00:00Z", S, who("edge@example.gov"))]
eng += [(f"2026-12-0{d}T09:00:00Z", S, who("occ@example.gov")) for d in (1, 3, 5)]
eng += [(f"2026-12-0{d}T09:00:00Z", S, who("")) for d in range(1, 9)]
eng += [(f"2026-12-0{d}T09:00:00Z", "Other Event", who("zed@example.gov")) for d in range(1, 9)]
check("engaged vs occasional", run("people-engaged-occasional-pie", ev(eng), "2026-12-01T00:00:00Z", "2026-12-09T00:00:00Z"), [
    {"Segment": "Engaged (8+ active days)", "People": 1},
    {"Segment": "Occasional (1-7 active days)", "People": 2},
])
check("engaged vs occasional, no data", run("people-engaged-occasional-pie", EMPTY), [])

# --- New vs. Returning (people) -------------------------------------------------------------------
# Range 12-01..12-08: pat (first 11-01) and kim (first 11-25) -> Returning 2; sam -> New 1.
check("new vs returning", run("people-new-returning-pie", EVENTS), [
    {"Status": "New", "People": 1}, {"Status": "Returning", "People": 2},
])
# Range 10-25..11-08: only pat, first seen in range -> New 1, no Returning row.
check("new vs returning, range at cutover",
      run("people-new-returning-pie", EVENTS, "2026-10-25T00:00:00Z", "2026-11-08T00:00:00Z"), [{"Status": "New", "People": 1}])
check("new vs returning, no data", run("people-new-returning-pie", EMPTY), [])

# --- PeopleRangeNote: "yes" while the range starts before 12-01T10 (counting start + 30d) -------
check("range note, 10 days after counting started",
      run("PeopleRangeNote", EVENTS, "2026-11-11T00:00:00Z", "2026-12-11T00:00:00Z"), [{"Show": "yes"}])
check("range note, start 12-01T00 (just inside 30 days)", run("PeopleRangeNote", EVENTS), [{"Show": "yes"}])
check("range note, 40 days after counting started",
      run("PeopleRangeNote", EVENTS, "2026-12-11T00:00:00Z", "2027-01-10T00:00:00Z"), [{"Show": "no"}])
# The portal's relative form, ago(30d), uses the real clock, so this fixture is built from it too:
# counting starts yesterday, so the answer is always "yes". A query that quotes the token
# (the bug fixed in PR #3372) gets null for ago(30d) and answers "no".
yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
check("range note, relative range (portal form)",
      run("PeopleRangeNote", ev([(yesterday, S, who("pat@example.gov"))]), "ago(30d)", "now()"), [{"Show": "yes"}])
check("range note, no data", run("PeopleRangeNote", EMPTY), [{"Show": "no"}])

# --- Weekly Cohort Retention (people; now = 2026-12-20T12, cohorts must start after 10-11T12) --
# Weeks start Sunday: 11-01, 11-22, 11-29, 12-06.
#   pat: cohort 11-01; active weeks 11-01 (w0) and 11-29 (w4).
#   kim: cohort 11-22; active 11-22 (w0) and 11-29 (w1). lee: cohort 11-22, w0 only -> w1 is 50%.
#   sam: cohort 11-29, w0.  late: cohort 12-06, w0.
#   old: first 2026-09-01 -> cohort 08-30, outside the 70-day window, so not shown even though
#        old signs in again on 12-01.
NOW = "2026-12-20T12:00:00Z"
EVENTS_OLD = ev([("2026-09-01T10:00:00Z", S, who("old@example.gov")), ("2026-12-01T10:00:00Z", S, who("old@example.gov"))] + TIMELINE)
cohorts = [
    {"CohortWeek": "2026-11-01", "WeekNumber": 0, "RetentionPercent": 100.0},
    {"CohortWeek": "2026-11-01", "WeekNumber": 4, "RetentionPercent": 100.0},
    {"CohortWeek": "2026-11-22", "WeekNumber": 0, "RetentionPercent": 100.0},
    {"CohortWeek": "2026-11-22", "WeekNumber": 1, "RetentionPercent": 50.0},
    {"CohortWeek": "2026-11-29", "WeekNumber": 0, "RetentionPercent": 100.0},
    {"CohortWeek": "2026-12-06", "WeekNumber": 0, "RetentionPercent": 100.0},
]
check("cohort retention", run("people-retention-cohort-trend", EVENTS, now=NOW), cohorts)
check("cohort retention, older cohort not shown", run("people-retention-cohort-trend", EVENTS_OLD, now=NOW), cohorts)
check("cohort retention, no data", run("people-retention-cohort-trend", EMPTY, now=NOW), [])
# 70-day window edge: dee's cohort week starts 2026-10-11T00. With now 12-19T23, now - 70d is
# 10-10T23, so the cohort is shown; with now 12-20T01, now - 70d is 10-11T01, so it is not.
DEE = ev([("2026-10-12T09:00:00Z", S, who("dee@example.gov"))])
check("cohort retention, cohort just inside 70 days", run("people-retention-cohort-trend", DEE, now="2026-12-19T23:00:00Z"),
      [{"CohortWeek": "2026-10-11", "WeekNumber": 0, "RetentionPercent": 100.0}])
check("cohort retention, cohort just outside 70 days", run("people-retention-cohort-trend", DEE, now="2026-12-20T01:00:00Z"), [])

# --- PeopleCohortNote: "yes" while the earliest cohort shown starts before counting start + 30d --
check("cohort note, early cohort", run("PeopleCohortNote", EVENTS, now=NOW), [{"Show": "yes"}])
# EVENTS_OLD: counting started 09-01; earliest cohort shown 11-01 >= 10-01T10 -> no note.
check("cohort note, cohorts 30+ days after counting started", run("PeopleCohortNote", EVENTS_OLD, now=NOW), [{"Show": "no"}])
# now 2027-02-20: window starts 12-12; no cohorts in window -> no note.
check("cohort note, no cohorts in window", run("PeopleCohortNote", EVENTS, now="2027-02-20T12:00:00Z"), [{"Show": "no"}])
check("cohort note, no data", run("PeopleCohortNote", EMPTY, now=NOW), [{"Show": "no"}])

# --- Only sign-ins with a work email count ----------------------------------------------------------
# EVENTS plus a non-sign-in event on 09-20 (before counting started), and a non-sign-in event and a
# no-email sign-in on 11-10 (their own cohort week, 11-08). Every result matches EVENTS; if a query
# stopped filtering, counting would start 09-20 or a new 11-08 cohort would appear.
# Not covered: PeopleCohortNote dropping isnotempty(who), which needs a fixture of its own.
FILTERED = ev([
    ("2026-09-20T10:00:00Z", "Other Event", who("zed@example.gov")),
    ("2026-11-10T09:00:00Z", "Other Event", who("nia@example.gov")),
    ("2026-11-10T10:00:00Z", S, who("")),
] + TIMELINE)
check("counted-from, ignores other events", run("PeopleCountedFrom", FILTERED), [{"CountedFrom": "People counted from 2026-11-01."}])
check("range note, ignores other events", run("PeopleRangeNote", FILTERED), [{"Show": "yes"}])
check("cohort retention, ignores other events and no-email sign-ins",
      run("people-retention-cohort-trend", FILTERED, now=NOW), cohorts)
check("cohort note, ignores other events", run("PeopleCohortNote", FILTERED, now=NOW), [{"Show": "yes"}])

# --- Who is using CAMS: active people by region, role, and office ----------------------------------
# Sign-in properties are built like buildSignInEventProperties in
# backend/lib/use-cases/user-session/user-session.ts: roles, officeCodes, officeNames, regionIds and
# regionNames are JSON arrays stored as strings, offices sorted by code, each region listed once.
# regionIds says which regions a person held but not which office is in which region, so the office
# query reads each office's region from its code (USTP_CAMS_Region_<n>_Office_<name>, built by
# buildOfficeCode in backend/lib/use-cases/offices/offices.ts).
MAN = ("USTP_CAMS_Region_2_Office_Manhattan", "Manhattan", "2", "NEW YORK")
BUF = ("USTP_CAMS_Region_2_Office_Buffalo", "Buffalo", "2", "NEW YORK")
WIL = ("USTP_CAMS_Region_3_Office_Wilmington", "Wilmington", "3", "PHILADELPHIA")
SEA = ("USTP_CAMS_Region_18_Office_Seattle", "Seattle", "18", "SEATTLE")


def signin(email, roles, offices):
    offices = sorted(offices)
    regions = dict(sorted({(o[2], o[3]) for o in offices}, key=lambda r: int(r[0])))
    props = {"roles": sorted(set(roles)), "officeCodes": [o[0] for o in offices],
             "officeNames": [o[1] for o in offices], "regionIds": list(regions), "regionNames": list(regions.values())}
    dims = {k: json.dumps(v) for k, v in props.items()}
    if email is not None:
        dims = {"email": email, **dims}
    return json.dumps(dims)


# Range 12-01..12-08 (end exclusive). Counted:
#   ann at exactly the range start: Paralegal, Manhattan.
#   lee twice (12-02, 12-04): Trial Attorney and Data Verifier, Manhattan (Region 2) and Wilmington (Region 3).
#   sam: Trial Attorney from before Privileged Identity was retired, with temporary access to Buffalo: PrivilegedIdentityUser, Manhattan, Buffalo.
#   bo: a role CAMS doesn't label yet, Seattle (Region 18, to prove numeric order: 18 after 3).
# Not counted (each would add an Auditor row and raise Wilmington or Seattle or Buffalo): a sign-in with
# an empty email, one with no email key, one just before the range, one exactly at the range end, and a
# non-sign-in event.
GROUPS = ev([
    ("2026-11-30T23:59:59Z", S, signin("early@example.gov", ["Auditor"], [WIL])),
    ("2026-12-01T00:00:00Z", S, signin("ann@example.gov", ["Paralegal"], [MAN])),
    ("2026-12-02T09:00:00Z", S, signin("lee@example.gov", ["TrialAttorney", "DataVerifier"], [MAN, WIL])),
    ("2026-12-02T10:00:00Z", S, signin("", ["Auditor"], [WIL])),
    ("2026-12-02T11:00:00Z", S, signin(None, ["Auditor"], [SEA])),
    ("2026-12-02T12:00:00Z", "Other Event", signin("zed@example.gov", ["Auditor"], [WIL])),
    ("2026-12-03T09:00:00Z", S, signin("sam@example.gov", ["TrialAttorney", "PrivilegedIdentityUser"], [MAN, BUF])),
    ("2026-12-04T09:00:00Z", S, signin("lee@example.gov", ["TrialAttorney", "DataVerifier"], [MAN, WIL])),
    ("2026-12-05T09:00:00Z", S, signin("bo@example.gov", ["FutureRole"], [SEA])),
    ("2026-12-08T00:00:00Z", S, signin("late@example.gov", ["Auditor"], [BUF])),
])
# Region 2: ann, lee, sam = 3. Region 3: lee = 1. Region 18: bo = 1.
check("people by region", run("people-by-region", GROUPS), [
    {"Region": "Region 2 (NEW YORK)", "People": 3},
    {"Region": "Region 3 (PHILADELPHIA)", "People": 1},
    {"Region": "Region 18 (SEATTLE)", "People": 1},
])
# Trial Attorney: lee, sam = 2; one each for the rest, by label. FutureRole has no label, so it shows as is.
check("people by role", run("people-by-role", GROUPS), [
    {"Role": "Trial Attorney", "People": 2},
    {"Role": "Data Verifier", "People": 1},
    {"Role": "FutureRole", "People": 1},
    {"Role": "Paralegal", "People": 1},
    {"Role": "Privileged Identity (retired)", "People": 1},
])
# Manhattan: ann, lee, sam = 3. Buffalo (sam's temporary office), Seattle, Wilmington: 1 each, by name.
check("people by office", run("people-by-office", GROUPS), [
    {"Office": "Manhattan (Region 2)", "People": 3},
    {"Office": "Buffalo (Region 2)", "People": 1},
    {"Office": "Seattle (Region 18)", "People": 1},
    {"Office": "Wilmington (Region 3)", "People": 1},
])
# The per-person usage list (people-usage.json) has no fixture checks, so hold its role labels to
# the ones checked above.
def role_labels(query):
    return query[query.index("let roleLabels"):query.index("];", query.index("let roleLabels"))]


PEOPLE_USAGE = WORKBOOK.parent / "people-usage.json"
usage_queries = [item["content"]["query"] for item in json.loads(PEOPLE_USAGE.read_text())["items"]
                 if "let roleLabels" in item["content"].get("query", "")]
check("per-person usage list has the same role labels", [role_labels(q) for q in usage_queries],
      [role_labels(QUERIES["people-by-role"])])
# Lee counts once overall too: ann, lee, sam, bo = 4.
check("people by group, overall total counts each person once", run("people-growth-kpis", GROUPS)[0],
      {"Metric": "Active People (selected period)", "Value": 4.0, "Note": "2 sign-ins had no work email and are not counted"})
# An office code not in the USTP_CAMS_Region_<n>_Office_ form shows its name alone; a region with no
# name shows its number alone.
ODD = ev([("2026-12-02T09:00:00Z", S, signin("odd@example.gov", ["Auditor"], [("LegacyGroup", "Legacy", "7", "")]))])
check("people by office, code without a region", run("people-by-office", ODD), [{"Office": "Legacy", "People": 1}])
check("people by region, region without a name", run("people-by-region", ODD), [{"Region": "Region 7", "People": 1}])
for name in ("people-by-region", "people-by-role", "people-by-office"):
    check(f"{name}, no data", run(name, EMPTY), [])
    check(f"{name}, no sign-ins in range", run(name, GROUPS, "2026-12-10T00:00:00Z", "2026-12-17T00:00:00Z"), [])

# --- Browser versions (Browser-based history group) ----------------------------------------------
# Same timeline keyed by user_Id. pat used two browsers (b-pat-1, b-pat-2); the empty user_Id row
# is ignored; rows are split across pageViews and customEvents to prove the union.
PV = """datatable(timestamp: datetime, user_Id: string) [
    datetime(2026-11-01T10:00:00Z), "b-pat-1",
    datetime(2026-11-25T12:00:00Z), "b-kim",
    datetime(2026-12-01T09:00:00Z), "b-pat-1",
    datetime(2026-12-02T11:00:00Z), "",
    datetime(2026-12-05T08:00:00Z), "b-kim"
]"""
CE = """datatable(timestamp: datetime, user_Id: string) [
    datetime(2026-11-27T12:00:00Z), "b-lee",
    datetime(2026-12-01T15:00:00Z), "b-pat-2",
    datetime(2026-12-03T08:00:00Z), "b-sam",
    datetime(2026-12-08T00:00:00Z), "b-late"
]"""
BROWSERS = (PV, CE)
EMPTY_B = ("datatable(timestamp: datetime, user_Id: string) []",) * 2

# Range 12-01..12-08: active b-pat-1, b-pat-2, b-sam, b-kim = 4. Prior 11-24..12-01: b-kim, b-lee = 2.
# Growth (4-2)/2 = 100%. New: b-pat-2, b-sam = 2.
check("browser growth summary", run("growth-kpis", BROWSERS), [
    {"Metric": "Active Users (selected period)", "Value": 4.0, "Note": ""},
    {"Metric": "New Users (selected period)", "Value": 2.0,
     "Note": "Overstated: any browser active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": 100.0, "Note": ""},
])
check("browser growth, range before oldest telemetry",
      run("growth-kpis", BROWSERS, "2026-10-25T00:00:00Z", "2026-11-08T00:00:00Z"), [
    {"Metric": "Active Users (selected period)", "Value": 1.0, "Note": ""},
    {"Metric": "New Users (selected period)", "Value": 1.0,
     "Note": "Overstated: any browser active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": None,
     "Note": "Not available: the prior period starts before the oldest telemetry still kept"},
])
check("browser growth, no data", run("growth-kpis", EMPTY_B), [
    {"Metric": "Active Users (selected period)", "Value": 0.0, "Note": ""},
    {"Metric": "New Users (selected period)", "Value": 0.0, "Note": ""},
    {"Metric": "Growth % (vs. prior period)", "Value": None,
     "Note": "Not available: the prior period starts before the oldest telemetry still kept"},
])
# Range 11-20..11-27: prior 11-13..11-20 is covered but empty. Active: b-kim (11-25) = 1, New 1;
# b-lee's 11-27T12 visit is after the range end.
check("browser growth, no one active in prior period", run("growth-kpis", BROWSERS, "2026-11-20T00:00:00Z", "2026-11-27T00:00:00Z"), [
    {"Metric": "Active Users (selected period)", "Value": 1.0, "Note": ""},
    {"Metric": "New Users (selected period)", "Value": 1.0,
     "Note": "Overstated: any browser active before 2026-11-01 counts as new"},
    {"Metric": "Growth % (vs. prior period)", "Value": None,
     "Note": "Not available: no one was active in the prior period"},
])
# Browser active days: b-pat-1 11-01, b-kim 11-25, b-lee 11-27, b-pat-1 + b-pat-2 12-01, b-sam 12-03, b-kim 12-05.
#   12-01: DAU 2; WAU kim,lee,pat-1,pat-2 = 4; MAU 4    12-02: 0; WAU lee,pat-1,pat-2 = 3; MAU 4
#   12-03: 1; WAU 4; MAU 5    12-04: 0; 3; 5    12-05: 1; 4; 5    12-06: 0; 4; 5    12-07: 0; 4; 5
bexp = [("12-01", 2, 4, 4), ("12-02", 0, 3, 4), ("12-03", 1, 4, 5), ("12-04", 0, 3, 5),
        ("12-05", 1, 4, 5), ("12-06", 0, 4, 5), ("12-07", 0, 4, 5)]
check("browser dau/wau/mau", run("dau-wau-mau-trend", BROWSERS), [
    {"Day": day(d), "DAU": a, "WAU": w, "MAU": m, "Stickiness": round(100.0 * a / m, 1)} for d, a, w, m in bexp
])
# Range 12-01..12-08: b-pat-1 (first 11-01) and b-kim -> Returning 2; b-pat-2, b-sam -> New 2.
check("browser new vs returning", run("new-returning-pie", BROWSERS), [
    {"Status": "New", "Users": 2}, {"Status": "Returning", "Users": 2},
])
# Engaged vs. Occasional (browsers; range 12-01..12-09, end exclusive), rows split across both tables.
#   b-eve: 12-01..12-08 = 8 distinct days (twice on 12-04, still 8) -> Engaged.
#   b-edge: 12-02..12-08 = 7 days in range; 11-30 and 12-09T00 are outside -> Occasional.
#   b-occ: 3 days -> Occasional. The empty user_Id is active on all 8 days and would add a second
#   Engaged "user" if it were counted.
def browser_rows(rows):
    body = ",\n".join(f'    datetime(2026-{d}:00:00Z), "{b}"' for d, b in rows)
    return f"datatable(timestamp: datetime, user_Id: string) [\n{body}\n]"


beng_pv = [(f"12-0{d}T09", "b-eve") for d in range(1, 9)] + [("12-04T17", "b-eve")]
beng_pv += [(f"12-0{d}T09", "b-occ") for d in (1, 3, 5)]
beng_ce = [(f"12-0{d}T09", "b-edge") for d in range(2, 9)] + [("11-30T09", "b-edge"), ("12-09T00", "b-edge")]
beng_ce += [(f"12-0{d}T09", "") for d in range(1, 9)]
check("browser engaged vs occasional, ignores empty user_Id",
      run("engaged-occasional-pie", (browser_rows(beng_pv), browser_rows(beng_ce)), "2026-12-01T00:00:00Z", "2026-12-09T00:00:00Z"), [
    {"Segment": "Engaged (8+ active days)", "Users": 1},
    {"Segment": "Occasional (1-7 active days)", "Users": 2},
])
check("browser engaged vs occasional, no data", run("engaged-occasional-pie", EMPTY_B), [])
# Cohorts: 11-01 {b-pat-1}: w0, w4. 11-22 {b-kim, b-lee}: w0 100, w1 50. 11-29 {b-pat-2, b-sam}: w0. 12-06 {b-late}: w0.
check("browser cohort retention", run("retention-cohort-trend", BROWSERS, now=NOW), cohorts)
# An empty user_Id on 11-10 would form its own 11-08 cohort if it were counted.
PV_EMPTY_ID = PV.replace("[\n", '[\n    datetime(2026-11-10T09:00:00Z), "",\n', 1)
check("browser cohort retention, ignores empty user_Id", run("retention-cohort-trend", (PV_EMPTY_ID, CE), now=NOW), cohorts)
check("browser dau/wau/mau, no data", run("dau-wau-mau-trend", EMPTY_B), [])
check("browser new vs returning, no data", run("new-returning-pie", EMPTY_B), [])
check("browser cohort retention, no data", run("retention-cohort-trend", EMPTY_B, now=NOW), [])

# --- Feature usage per person (webapp pageViews, user_AuthenticatedId) ---------------------------
# Range 12-01..12-08 (end exclusive). Weeks start on Sunday: 11-29 and 12-06.
#   u-pat opens Case Notes from two browsers on 12-01 and 12-02, and again on 12-06 (week 12-06).
#   u-lee opens Case Notes on 12-03. u-p3..u-p6 open the Trustees list; u-p3's visit is exactly at
#   the range start, so it counts. u-p7..u-p10 use one other tab each.
#   That is 10 people with identified page views; 4 of them opened the Trustees list = 40.0%.
#   Not counted: anonymous page views (empty user_AuthenticatedId) on the Trustees list and Case
#   Notes; u-late, exactly at the range end; u-early, before the range; and u-p10's /admin visit
#   (section "Other"; the OTHER_ONLY checks below cover a person seen only on such pages).
def pv(rows):
    body = ",\n".join(f'    datetime({t}), "https://cams.example.gov{u}", "{b}", "{a}"' for t, u, b, a in rows)
    return PageViews(
        "datatable(timestamp: datetime, url: string, user_Id: string, user_AuthenticatedId: string) ["
        + (body and "\n" + body + "\n") + "]")


NOTES = "/case-detail/081-26-00001/notes"
FEATURE_VIEWS = [
    ("2026-11-15T09:00:00Z", "/trustees", "b-anon", ""),
    ("2026-11-20T09:00:00Z", "/trustees", "b-early", "u-early"),
    ("2026-12-01T00:00:00Z", "/trustees", "b-p3", "u-p3"),
    ("2026-12-01T09:00:00Z", NOTES, "b-pat-1", "u-pat"),
    ("2026-12-02T10:00:00Z", NOTES, "b-pat-2", "u-pat"),
    ("2026-12-02T11:00:00Z", "/trustees", "b-anon", ""),
    ("2026-12-02T12:00:00Z", NOTES, "b-anon", ""),
    ("2026-12-03T08:00:00Z", NOTES, "b-lee", "u-lee"),
    ("2026-12-03T09:00:00Z", "/trustees", "b-p4", "u-p4"),
    ("2026-12-03T10:00:00Z", "/trustees", "b-p5", "u-p5"),
    ("2026-12-04T09:00:00Z", "/trustees", "b-p6", "u-p6"),
    ("2026-12-04T10:00:00Z", "/my-cases", "b-p7", "u-p7"),
    ("2026-12-04T11:00:00Z", "/case-detail/081-26-00002", "b-p8", "u-p8"),
    ("2026-12-05T09:00:00Z", "/data-verification", "b-p9", "u-p9"),
    ("2026-12-05T10:00:00Z", "/staff-assignment", "b-p10", "u-p10"),
    ("2026-12-05T11:00:00Z", "/admin", "b-p10", "u-p10"),
    ("2026-12-06T09:00:00Z", NOTES, "b-pat-1", "u-pat"),
    ("2026-12-08T00:00:00Z", "/trustees", "b-late", "u-late"),
]
VIEWS = pv(FEATURE_VIEWS)
EMPTY_PV = pv([])

# Case Notes: u-pat (counted once across two browsers and three visits) and u-lee = 2 of 10 = 20.0.
check("feature adoption table, people", run("feature-adoption-table", VIEWS), [
    {"Section": "Cases", "Tab": "Case Notes", "People": 2, "% of People": 20.0},
    {"Section": "Cases", "Tab": "My Cases (list)", "People": 1, "% of People": 10.0},
    {"Section": "Cases", "Tab": "Overview", "People": 1, "% of People": 10.0},
    {"Section": "Data Verification", "Tab": "Data Verification", "People": 1, "% of People": 10.0},
    {"Section": "Staff Assignment", "Tab": "Staff Assignment", "People": 1, "% of People": 10.0},
    {"Section": "Trustees", "Tab": "Trustees List", "People": 4, "% of People": 40.0},
])
check("feature adoption table, no data", run("feature-adoption-table", EMPTY_PV), [])
# u-a opens the Trustees list; u-b is seen only on /admin (section "Other"). Both count in the
# denominator, which is everyone with an identified page view: 1 of 2 = 50.0.
OTHER_ONLY = pv([
    ("2026-12-02T09:00:00Z", "/trustees", "b-a", "u-a"),
    ("2026-12-02T10:00:00Z", "/admin", "b-b", "u-b"),
])
check("feature adoption table, a person seen only on other pages still counts",
      run("feature-adoption-table", OTHER_ONLY),
      [{"Section": "Trustees", "Tab": "Trustees List", "People": 1, "% of People": 50.0}])
check("feature adoption trend, a person seen only on other pages still counts",
      run("feature-adoption-trend", OTHER_ONLY),
      [{"Tab": "Trustees List", "Week": "2026-11-29T00:00:00Z", "People": 1, "% of People": 50.0}])
# Week 11-29 holds every visit but u-pat's 12-06 one; u-pat counts once in each week. The
# denominator stays the whole range's 10 people.
WEEK1, WEEK2 = "2026-11-29T00:00:00Z", "2026-12-06T00:00:00Z"
check("feature adoption trend, people", run("feature-adoption-trend", VIEWS), [
    {"Tab": "Case Notes", "Week": WEEK1, "People": 2, "% of People": 20.0},
    {"Tab": "Data Verification", "Week": WEEK1, "People": 1, "% of People": 10.0},
    {"Tab": "My Cases (list)", "Week": WEEK1, "People": 1, "% of People": 10.0},
    {"Tab": "Overview", "Week": WEEK1, "People": 1, "% of People": 10.0},
    {"Tab": "Staff Assignment", "Week": WEEK1, "People": 1, "% of People": 10.0},
    {"Tab": "Trustees List", "Week": WEEK1, "People": 4, "% of People": 40.0},
    {"Tab": "Case Notes", "Week": WEEK2, "People": 1, "% of People": 10.0},
])
check("feature adoption trend, Trustees section", run("feature-adoption-trend", VIEWS, section="Trustees"), [
    {"Tab": "Trustees List", "Week": WEEK1, "People": 4, "% of People": 40.0},
])
check("feature adoption trend, no data", run("feature-adoption-trend", EMPTY_PV), [])
# Case detail: u-pat, u-lee, u-p8 = 3; of those, u-pat and u-lee opened Case Notes = 66.7%.
check("case notes visit rate, people", run("case-notes-visit-rate", VIEWS), [
    {"Case Detail People": 3, "People Visiting Case Notes Tab": 2, "Case Notes Visit Rate %": 66.7},
])
# Range edges: u-in opens Case Notes exactly at the range start (counts); u-out opens a case
# exactly at the range end (does not). 1 case-detail person, 1 on Case Notes = 100.0%.
EDGES = pv([
    ("2026-12-01T00:00:00Z", NOTES, "b-in", "u-in"),
    ("2026-12-08T00:00:00Z", "/case-detail/081-26-00003", "b-out", "u-out"),
])
check("case notes visit rate, range edges", run("case-notes-visit-rate", EDGES), [
    {"Case Detail People": 1, "People Visiting Case Notes Tab": 1, "Case Notes Visit Rate %": 100.0},
])
check("case notes visit rate, no data", run("case-notes-visit-rate", EMPTY_PV), [
    {"Case Detail People": 0, "People Visiting Case Notes Tab": 0, "Case Notes Visit Rate %": 0.0},
])
# The first identified page view is u-early's (11-20); the anonymous 11-15 one does not count.
check("feature counted-from", run("FeaturePeopleCountedFrom", VIEWS),
      [{"CountedFrom": "People counted from 2026-11-20."}])
NO_IDS = pv([row for row in FEATURE_VIEWS if row[3] == ""])
for label, fixture in (("only anonymous page views", NO_IDS), ("no data", EMPTY_PV)):
    check(f"feature counted-from, {label}", run("FeaturePeopleCountedFrom", fixture),
          [{"CountedFrom": "No identified page views yet, so person-based feature counts are empty."}])

print("\nAll fixture checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
