# Ticket: CAMS-1002 (GitHub #3532)
# Beads epic: cams-ph5gm
# Total Slices: 2
#
# Feature flag: every scenario runs with `cams-role-assignments` ON. `privileged-identity-management`
# is removed. Release waits until CAMS-943 is running in production and the product owner decides CAMS
# will not go back to AD groups.
#
# Vocabulary:
#   - Elevation: a temporary set of roles and offices given to a Privileged Identity tester.
#   - Cleanup script: dev-tools/db_scripts/cams/remove-privileged-identity.mongosh.js, run by hand in
#     each environment. No dataflow deletes anything.
#
# Revised 2026-12-28 (Jose Alba): Privileged Identity is removed completely in one slice (the former
# Slices 1 and 2), and CAMS keeps no Change History for it.
#
# [DOUBLE-CHECK] marks behavior based on an unconfirmed working answer on the epic.
Feature: Remove Privileged Identity
  As a Super User
  I want CAMS permissions to be the only way to give someone access
  So that there is one way to control access instead of two

  # SLICE 1: Privileged Identity is gone from CAMS
  # Dependencies: None
  # User Value: Access comes from CAMS permissions alone.
  # Not included: AD-group sign-in code and the `cams-role-assignments` flag; dashboards (Slice 2).
  Scenario: Privileged Identity is not offered when adding a permission
    Given I am a Super User
    When I add a permission for "Harper"
    Then "Privileged Identity User" is not one of the roles I can choose

  Scenario: A request to grant Privileged Identity is refused
    Given I am a Super User
    When I request the Privileged Identity User permission for "Harper" without using the screen
    Then the request is refused
    And "Harper" does not hold the Privileged Identity User permission

  Scenario: The AD migration does not grant Privileged Identity
    Given "Harper" is in the AD group "USTP CAMS Privileged Identity Management"
    When the AD migration runs
    Then "Harper" does not hold the Privileged Identity User permission

  Scenario: The cleanup removes Privileged Identity and keeps everything else
    Given "Harper" holds Privileged Identity User, and Auditor for "Region 3 - Philadelphia"
    When the cleanup runs
    Then "Harper" does not hold the Privileged Identity User permission
    And "Harper" still holds Auditor for "Region 3 - Philadelphia"

  Scenario: The Admin area has no Privileged Identity page
    Given I am a Super User
    When I open the Admin area
    Then there is no "Privileged Identity" link
    And its old address does not show a Privileged Identity page

  Scenario: The Privileged Identity API no longer exists
    Given I am a Super User
    When I send a request to the old Privileged Identity API
    Then the response is "not found"

  Scenario: Sign-in uses only CAMS permissions
    Given "Harper" holds Auditor for "Region 3 - Philadelphia"
    When "Harper" signs in
    Then "Harper" has the role Auditor and the office Philadelphia, and nothing else

  Scenario: Staff lists use only CAMS permissions
    Given "Alex" holds Trial Attorney for "Region 2 - Manhattan"
    When I assign staff to a case in "Region 2 - Manhattan"
    Then I am offered "Alex"
    And I am offered only people whose CAMS permissions cover that office

  Scenario: The AD group gives no access
    Given "Harper" is in the AD group "USTP CAMS Privileged Identity Management"
    When "Harper" signs in
    Then "Harper" gets no role from that group

  Scenario: The office staff sync runs while the AD group still exists
    Given the AD group "USTP CAMS Privileged Identity Management" still exists in Okta
    And "Harper" is in that group and in the office group for "Region 2 - Manhattan"
    And "Indigo" is only in that group
    When the office staff sync runs
    Then the sync completes with no failures
    And "Harper" is office staff for "Region 2 - Manhattan" with no role from that group
    And "Indigo" gets no role or office

  Scenario: Stored Privileged Identity data is ignored before the cleanup script runs
    Given "Harper" holds a stored Privileged Identity User permission and an active elevation
    When this slice has been released
    Then "Harper" has only the access of their other permissions
    And the CAMS Users list and Change History open without errors

  Scenario: Change History does not show Privileged Identity
    Given Change History has stored entries for Privileged Identity User
    When I open Change History
    Then those entries are not listed

  Scenario: The cleanup script is a dry run until someone turns that off
    Given "Harper" holds a stored Privileged Identity User permission
    When someone runs the cleanup script as written
    Then it reports what it would delete
    And nothing is changed

  Scenario: The cleanup script removes the stored data and keeps everything else
    Given "Harper" holds Privileged Identity User, and Auditor for "Region 3 - Philadelphia"
    And "Harper" has a stored elevation and a signed-in session
    When someone runs the cleanup script with the dry run turned off
    Then CAMS holds no Privileged Identity permission, elevation or session for "Harper"
    And "Harper" still holds Auditor for "Region 3 - Philadelphia"

  Scenario: Local sign-in still covers every role
    Given I am running CAMS locally
    When I choose a user to sign in as
    Then I can sign in with any role and office I need
    And no user has the Privileged Identity User role

  # SLICE 2: Usage dashboards show Privileged Identity as retired
  # Dependencies: Slice 1
  # User Value: Leadership sees current roles without losing past usage.
  # [DOUBLE-CHECK] W5: the "retired" label.
  Scenario: A time range after the cleanup does not show Privileged Identity
    Given everyone has signed in again since the cleanup
    When I view people by role for a time range after that
    Then Privileged Identity is not listed

  Scenario: A time range before the cleanup shows it as retired
    Given "Harper" signed in with Privileged Identity before the cleanup
    When I view people by role for a time range that includes that sign-in
    Then the role is listed as "Privileged Identity (retired)"
    And the per-person usage list shows the same label for "Harper"
