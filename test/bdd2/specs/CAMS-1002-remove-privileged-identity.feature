# Ticket: CAMS-1002 (GitHub #3532)
# Beads epic: cams-ph5gm
# Total Slices: 3
#
# Feature flag: every scenario runs with `cams-role-assignments` ON. Release waits until CAMS-943 is
# running in production and the product owner decides CAMS will not go back to AD groups.
#
# Vocabulary:
#   - Elevation: a temporary set of roles and offices given to a Privileged Identity tester.
#   - Cleanup: the one-time removal of the Privileged Identity User permission from everyone.
#
# [DOUBLE-CHECK] marks behavior based on an unconfirmed working answer (W1-W8 on the epic).
Feature: Remove Privileged Identity
  As a Super User
  I want CAMS permissions to be the only way to give someone access
  So that there is one way to control access instead of two

  # SLICE 1: Nobody holds Privileged Identity or can be given it
  # Dependencies: None
  # User Value: Access that came from elevations ends, and each removal is on record.
  # Not included: removing the screen, API and elevation code (Slice 2); dashboards (Slice 3).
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

  # [DOUBLE-CHECK] W3 and W6: the role name and performer shown in Change History.
  Scenario: Each removal is in the permission history as made by the cleanup
    Given "Harper" holds the Privileged Identity User permission
    When the cleanup runs
    Then Change History shows Privileged Identity User removed from "Harper"
    And the change was made by "System — Privileged Identity retired"

  Scenario: An active elevation ends with the cleanup
    Given "Harper" holds Privileged Identity User, and Auditor for "Region 3 - Philadelphia"
    And "Harper" has an active elevation to Trial Attorney for "Region 2 - Manhattan"
    And "Harper" is signed in
    When the cleanup runs
    Then the next thing "Harper" does in CAMS uses only Auditor for "Region 3 - Philadelphia"
    And "Harper" is not offered for case assignment in "Region 2 - Manhattan"

  Scenario: Nobody can be elevated after the cleanup
    Given the cleanup has run
    When a Super User tries to elevate "Harper"
    Then the elevation is refused

  # [DOUBLE-CHECK] W4
  Scenario: One failed removal does not stop the others
    Given "Harper" and "Indigo" hold the Privileged Identity User permission
    And the removal for "Harper" will fail
    When the cleanup runs
    Then "Indigo" does not hold the Privileged Identity User permission
    And the cleanup reports that one removal failed, identifying "Harper" by user id

  Scenario: Running the cleanup again finishes the work without repeating it
    Given the cleanup removed the permission from "Indigo" but failed for "Harper"
    When the cleanup runs again
    Then "Harper" does not hold the Privileged Identity User permission
    And Change History shows one removal for "Indigo"

  # SLICE 2: Privileged Identity is gone from CAMS
  # Dependencies: Slice 1, with the cleanup complete and nobody holding the permission in every
  #               environment.
  # User Value: Super Users no longer see a screen that does nothing, and access comes from CAMS
  #             permissions alone.
  # Not included: AD-group sign-in code and the `cams-role-assignments` flag ([DOUBLE-CHECK] W2).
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

  # [DOUBLE-CHECK] W7
  Scenario: No stored elevations remain
    Given elevations were stored before Slice 1
    When this slice has been released
    Then CAMS holds no stored elevations

  # [DOUBLE-CHECK] W3
  Scenario: Past changes stay readable
    Given Change History has entries for Privileged Identity User
    When I open Change History
    Then those entries still show "Privileged Identity User"

  Scenario: Local sign-in still covers every role
    Given I am running CAMS locally
    When I choose a user to sign in as
    Then I can sign in with any role and office I need
    And no user has the Privileged Identity User role

  # SLICE 3: Usage dashboards show Privileged Identity as retired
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
