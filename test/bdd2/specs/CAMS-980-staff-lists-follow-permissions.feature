# Ticket: CAMS-980 (GitHub #3402)
# Beads epic: cams-4qr7q
# Total Slices: 4
# Depends on: CAMS-940 (#3110) and CAMS-941 (#3111, PR #3386, permission removal), both merged to main.
# Needed by: #3114 (migrate AD-group access to CAMS permissions and turn on the switch).
#
# Feature flag: every scenario runs with `cams-role-assignments` ON unless it says OFF. With it OFF,
# every list comes from the daily AD-group sync exactly as on main today.
#
# Vocabulary (from CAMS-940 and CAMS-941): a "permission" is one active USER_ROLE_ASSIGNMENT, a role
# plus a scope. Scopes are written as in the Add Permission picker: "Region 2 - Manhattan",
# "Region 2 - All Offices", "All Regions".
#
# Lists covered:
#   - Attorneys offered when assigning a case (GET /offices/:officeCode/attorneys), and the server's
#     check that a chosen attorney may be assigned (case assignment).
#   - Oversight staff offered when assigning a trustee (GET /staff).
#   - Users allowed to write trustee notes, counted by the trustee notes metrics report.
#
# Decisions (2026-12-04, Prem):
#   - Lists are read from active permissions on each request. Nothing writes OFFICE_STAFF on grant or
#     removal.
#   - Privileged Identity elevations stay in this story (Slice 4), translated from their stored AD
#     group names. #3114 later changes where an elevation's roles and offices come from.
#   - A person who has left the "USTP Cams Users" AD group but still holds a permission still appears
#     in the lists. Ending their permissions is #2659.
Feature: Staff lists for case and trustee assignment follow CAMS permissions
  As a manager assigning cases or trustees
  I want the staff lists to reflect each person's current CAMS permissions
  So that I assign work only to people who can do it

  Background:
    Given the "cams-role-assignments" feature flag is on
    And region "2" includes the "Manhattan" and "Buffalo" offices
    And region "3" includes the "Philadelphia" office

  # ---------------------------------------------------------------------------
  # SLICE 1: Attorneys offered when assigning a case follow permissions
  # Dependencies: None
  # User Value: A manager assigning a case sees exactly the people who hold Trial Attorney for the
  #             case's office, and can assign any of them.
  # Not included: trustee oversight staff (Slice 2); notes metrics (Slice 3); Privileged Identity
  #               testers (Slice 4).
  # ---------------------------------------------------------------------------

  Scenario: A Trial Attorney for the case's office is offered
    Given "Sarah Williams" holds Trial Attorney for "Region 2 - Manhattan"
    When a manager assigns attorneys to a Manhattan case
    Then "Sarah Williams" is offered

  Scenario: A Trial Attorney for the office's whole region is offered
    Given "Sarah Williams" holds Trial Attorney for "Region 2 - All Offices"
    When a manager assigns attorneys to a Manhattan case
    Then "Sarah Williams" is offered
    And she is also offered for a Buffalo case

  Scenario: A Trial Attorney for all regions is offered for every office
    Given "Sarah Williams" holds Trial Attorney for "All Regions"
    When a manager assigns attorneys to a Philadelphia case
    Then "Sarah Williams" is offered

  Scenario: A Trial Attorney for another office is not offered
    Given "Sarah Williams" holds Trial Attorney for "Region 2 - Buffalo" only
    When a manager assigns attorneys to a Manhattan case
    Then "Sarah Williams" is not offered

  Scenario: A person with a different role for the office is not offered
    Given "Sarah Williams" holds Paralegal for "Region 2 - Manhattan" only
    When a manager assigns attorneys to a Manhattan case
    Then "Sarah Williams" is not offered

  Scenario: A new permission is reflected right away
    Given "Sarah Williams" holds no permissions
    And a Super User grants her Trial Attorney for "Region 2 - Manhattan"
    When a manager then assigns attorneys to a Manhattan case
    Then "Sarah Williams" is offered without waiting for the daily staff sync

  Scenario: A removed permission is reflected right away, and existing assignments stay
    Given "Sarah Williams" holds Trial Attorney for "Region 2 - Manhattan"
    And she is assigned to Manhattan case "081-24-12345"
    And a Super User removes her Trial Attorney "Region 2 - Manhattan" permission
    When a manager then assigns attorneys to a Manhattan case
    Then "Sarah Williams" is not offered
    And she is still assigned to case "081-24-12345"

  Scenario: A replaced broader permission does not widen the list
    Given "Sarah Williams" had Trial Attorney for "Region 2 - All Offices"
    And a Super User granted her Trial Attorney for "Region 2 - Manhattan", replacing it
    And the replaced "Region 2 - All Offices" permission is still active because its deactivation failed
    When a manager assigns attorneys to a Buffalo case
    Then "Sarah Williams" is not offered

  Scenario: An offered attorney can be assigned
    Given "Sarah Williams" holds Trial Attorney for "Region 2 - All Offices"
    When a manager assigns "Sarah Williams" to a Manhattan case
    Then the case is assigned to "Sarah Williams"

  Scenario: The server rejects an attorney who does not hold the permission
    Given "John Davis" holds Trial Attorney for "Region 2 - Buffalo" only
    When an assignment request for a Manhattan case names "John Davis"
    Then "John Davis" is not assigned to the case

  Scenario: The list keeps working with no AD-group staff data
    Given "Sarah Williams" holds Trial Attorney for "Region 2 - Manhattan"
    And the daily AD-group staff sync has produced no staff for any office
    When a manager assigns attorneys to a Manhattan case
    Then "Sarah Williams" is offered

  Scenario: With the flag off the list comes from AD groups as today
    Given the "cams-role-assignments" feature flag is off
    And "Sarah Williams" holds Trial Attorney for "Region 2 - Manhattan" but is in no AD role group
    When a manager assigns attorneys to a Manhattan case
    Then "Sarah Williams" is not offered
    And the people offered are those the daily AD-group staff sync placed in Manhattan as Trial Attorney

  # ---------------------------------------------------------------------------
  # SLICE 2: Oversight staff offered when assigning a trustee follow permissions
  # Dependencies: Slice 1
  # User Value: A manager assigning oversight staff to a trustee sees exactly the people who hold an
  #             oversight role.
  # Not included: notes metrics (Slice 3); Privileged Identity testers (Slice 4).
  # Note: the trustee oversight list is not filtered by office today, so a permission at any scope
  #       counts.
  # ---------------------------------------------------------------------------

  Scenario Outline: A holder of an oversight role is offered for that role
    Given "Sarah Williams" holds <role> for "<scope>"
    When a manager assigns oversight staff to a trustee
    Then "Sarah Williams" is offered as <role>

    Examples:
      | role                | scope                  |
      | Oversight Attorney  | Region 2 - Manhattan   |
      | Oversight Auditor   | Region 2 - All Offices |
      | Oversight Paralegal | All Regions            |

  Scenario: A person holding two oversight roles is offered for each, once
    Given "Sarah Williams" holds Oversight Auditor for "Region 2 - Manhattan" and "Region 3 - Philadelphia"
    And she holds Oversight Paralegal for "Region 2 - Manhattan"
    When a manager assigns oversight staff to a trustee
    Then "Sarah Williams" is offered once as Oversight Auditor and once as Oversight Paralegal

  Scenario: A role nobody holds offers no one
    Given nobody holds Oversight Attorney
    When a manager assigns oversight staff to a trustee
    Then no one is offered as Oversight Attorney

  Scenario: Grants and removals are reflected right away, and existing assignments stay
    Given "Sarah Williams" holds Oversight Auditor for "Region 2 - Manhattan"
    And she is assigned as Oversight Auditor to trustee "Jane Trustee"
    And a Super User removes her Oversight Auditor permission
    When a manager then assigns oversight staff to a trustee
    Then "Sarah Williams" is not offered as Oversight Auditor
    And she is still assigned as Oversight Auditor to trustee "Jane Trustee"

  Scenario: The oversight list keeps working with no AD-group data
    Given "Sarah Williams" holds Oversight Attorney for "Region 2 - Manhattan"
    And the daily AD-group sync has stored no AD groups
    When a manager assigns oversight staff to a trustee
    Then "Sarah Williams" is offered as Oversight Attorney

  # ---------------------------------------------------------------------------
  # SLICE 3: Trustee notes metrics count note writers from permissions
  # Dependencies: Slice 1
  # User Value: The engagement share in the trustee notes metrics report is measured against the
  #             people CAMS actually allows to write trustee notes.
  # Not included: Privileged Identity testers (Slice 4).
  # ---------------------------------------------------------------------------

  Scenario: People allowed to write trustee notes are counted once each
    Given "Sarah Williams" holds Oversight Attorney for "Region 2 - Manhattan" and Trustee Admin for "All Regions"
    And "John Davis" holds Oversight Paralegal for "Region 3 - Philadelphia"
    And "Ann Lee" holds Trial Attorney for "Region 2 - Manhattan" only
    When the trustee notes metrics report runs
    Then it counts 2 users allowed to write trustee notes

  Scenario: A removed permission is not counted
    Given "John Davis" held Oversight Paralegal and a Super User removed it
    When the trustee notes metrics report runs
    Then "John Davis" is not counted as allowed to write trustee notes

  Scenario: Engagement is measured against the permission count
    Given 4 users hold a role allowed to write trustee notes
    And 1 of them wrote a trustee note since the last report
    When the trustee notes metrics report runs
    Then user engagement is 25 percent

  Scenario: The report keeps working with no AD-group data
    Given "Sarah Williams" holds Oversight Auditor for "Region 2 - Manhattan"
    And the daily AD-group sync has stored no AD groups
    When the trustee notes metrics report runs
    Then it counts 1 user allowed to write trustee notes

  # ---------------------------------------------------------------------------
  # SLICE 4: Privileged Identity testers appear for their active elevation
  # Dependencies: Slice 2
  # User Value: A tester who elevates to a role and office can be assigned work in that office, as
  #             testers can today.
  # Not included: changing elevations to CAMS roles and offices (#3114).
  # Note: elevations still store AD group names; they are translated to roles and offices the same
  #       way sign-in does, using CAMS configuration only (no call to AD).
  # Rule (2026-12-08, product owner): an elevation is listed for each of its roles in each of its
  #       offices. An elevation with a role but no office is listed nowhere, oversight roles included.
  # ---------------------------------------------------------------------------

  Scenario: A tester elevated to Trial Attorney for an office is offered and assignable there
    Given the "privileged-identity-management" feature flag is on
    And tester "Pat Tester" has an unexpired elevation to Trial Attorney for Manhattan
    When a manager assigns attorneys to a Manhattan case
    Then "Pat Tester" is offered
    And "Pat Tester" can be assigned to the case

  Scenario: A tester elevated to an oversight role is offered for that role
    Given the "privileged-identity-management" feature flag is on
    And tester "Pat Tester" has an unexpired elevation to Oversight Auditor for Manhattan
    When a manager assigns oversight staff to a trustee
    Then "Pat Tester" is offered as Oversight Auditor

  Scenario: An expired elevation adds nothing
    Given the "privileged-identity-management" feature flag is on
    And tester "Pat Tester" holds no permissions
    And their elevation to Trial Attorney for Manhattan has expired
    When a manager assigns attorneys to a Manhattan case
    Then "Pat Tester" is not offered

  Scenario: Elevations add nothing when Privileged Identity is off
    Given the "privileged-identity-management" feature flag is off
    And tester "Pat Tester" holds no permissions
    And they have an unexpired elevation to Trial Attorney for Manhattan
    When a manager assigns attorneys to a Manhattan case
    Then "Pat Tester" is not offered
