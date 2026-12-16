# Ticket: CAMS-943 (GitHub #3114)
# Beads epic: cams-5phuy
# Total Slices: 3
# Depends on: CAMS-940 (#3110, grant a permission), CAMS-941 (#3111, permission history and removal)
#             and CAMS-980 (#3402, staff lists follow permissions), all merged to main; and the
#             No Region scope (beads epic cams-o1665, test/bdd2/specs/CAMS-943-permission-scope-model.feature),
#             merged to main 2026-12-15.
#
# Feature flag: `cams-role-assignments`. Each scenario states whether it is ON or OFF when it
# matters. With it ON, sign-in reads roles and offices only from active permissions. With it OFF,
# sign-in reads AD groups exactly as on main 2026-12-10.
#
# Vocabulary (from CAMS-940, CAMS-941 and CAMS-980):
#   - A "permission" is one active USER_ROLE_ASSIGNMENT, a role plus a scope. Scopes are written as
#     in the Add Permission picker: "Region 2 - Manhattan", "Region 2 - All Offices", "All Regions".
#   - "No Region" is the scope of a permission granted with Region/Office left blank. It gives the
#     role and no offices at sign-in. A Trial Attorney or Lead Trial Attorney with No Region is
#     offered for case assignment in every office (cams-o1665 decision 3).
#   - An "AD role group" is a group such as "USTP CAMS Trial Attorney". An "AD office group" is a
#     group such as "USTP CAMS Region 2 Office Manhattan".
#   - "AD access" is what AD-based sign-in gives today: each AD role group in every AD office group
#     the user belongs to. Super User has no office.
#   - AD group membership is read from the user-groups collection written by the daily
#     syncOfficeStaff job, not from Okta at run time.
#
# Decisions (2026-12-11, mattstankey); full list with reasons on the epic bead:
#   - The preview (Slice 1) comes before the migration (Slice 2).
#   - One permission per AD role group per AD office group; never collapsed to "All Offices".
#   - Migrated permissions and their audit records name the performer "Initial Migration from AD".
#   - The preview and the migration are dataflows.
#   - Each migration run grants again any migrated permission a Super User has removed.
#   - Privileged Identity elevations stored as AD group names are ignored, not deleted, while the
#     flag is ON.
#   - A user with an AD office group and no AD role group is skipped; every production user with
#     CAMS access has a role (decision 10, James Brooks, 2026-12-11).
#   - A user with AD role groups and no AD office group (other than Super User) receives each role
#     with No Region (decision 11, Kelly Diabagate and James Brooks, 2026-12-11).
Feature: Migrate AD-group roles and offices to CAMS permissions
  As a Super User preparing to turn on CAMS permissions
  I want every user's current AD-group access copied into CAMS permissions after the team reviews it
  So that no one loses or gains access when CAMS stops reading roles and offices from AD groups

  Background:
    Given region "2" includes the "Manhattan" and "Buffalo" offices
    And region "3" includes the "Philadelphia" office
    And AD group membership was synced to CAMS by syncOfficeStaff

  # ---------------------------------------------------------------------------
  # SLICE 1: The team reviews the migration before switching
  # Dependencies: None
  # User Value: The CAMS team can decide whether to run the migration and turn on
  #             `cams-role-assignments` from a report of who will be migrated, who is flagged and
  #             why, and what differs from permissions already granted.
  # Not included: writing any permission (Slice 2); Privileged Identity (Slice 3).
  # ---------------------------------------------------------------------------
  Scenario: Preview shows a user's AD access next to the permissions they would receive
    Given "Alex" is in the AD role groups "Trial Attorney" and "Paralegal"
    And "Alex" is in the AD office groups "Region 2 Office Manhattan" and "Region 2 Office Buffalo"
    When the migration preview runs
    Then the preview lists "Alex" with AD access Trial Attorney and Paralegal in Manhattan and Buffalo
    And the preview shows "Alex" would receive these permissions:
      | Role           | Scope                |
      | Trial Attorney | Region 2 - Manhattan |
      | Trial Attorney | Region 2 - Buffalo   |
      | Paralegal      | Region 2 - Manhattan |
      | Paralegal      | Region 2 - Buffalo   |

  Scenario: A user in every office of a region still receives one permission per office
    Given "Blair" is in the AD role group "Trial Attorney"
    And "Blair" is in the AD office groups "Region 2 Office Manhattan" and "Region 2 Office Buffalo"
    When the migration preview runs
    Then the preview shows "Blair" would receive Trial Attorney for "Region 2 - Manhattan" and "Region 2 - Buffalo"
    And the preview does not show a "Region 2 - All Offices" permission for "Blair"

  Scenario: A Super User who is also in office groups
    Given "Casey" is in the AD role groups "Super User" and "Case Assignment Manager"
    And "Casey" is in the AD office group "Region 3 Office Philadelphia"
    When the migration preview runs
    Then the preview shows "Casey" would receive these permissions:
      | Role                    | Scope                   |
      | Super User              | (no office)             |
      | Case Assignment Manager | Region 3 - Philadelphia |

  Scenario: A user with an office group but no role group is flagged
    Given "Devon" is in the AD office group "Region 2 Office Manhattan"
    And "Devon" is in no AD role group
    When the migration preview runs
    Then the preview flags "Devon" with the reason "office group without a role group"
    And the preview shows no permissions "Devon" would receive

  # Decision 11: a role with no office is program-level work (e.g. Trustee Admin creating trustee
  # profiles), so it migrates as No Region rather than being flagged.
  Scenario: A user with a role group but no office group receives the role with No Region
    Given "Emery" is in the AD role groups "Trial Attorney" and "Trustee Admin"
    And "Emery" is in no AD office group
    When the migration preview runs
    Then the preview shows "Emery" would receive these permissions:
      | Role           | Scope     |
      | Trial Attorney | No Region |
      | Trustee Admin  | No Region |
    And the preview lists "Emery" as an attorney who will be offered for case assignment in every office

  Scenario: Preview reports a permission already granted that covers the migrated one
    Given "Finley" is in the AD role group "Trial Attorney" and the AD office group "Region 2 Office Manhattan"
    And "Finley" already holds the permission Trial Attorney for "Region 2 - All Offices"
    When the migration preview runs
    Then the preview shows Trial Attorney for "Region 2 - Manhattan" for "Finley" as already covered
    And the preview shows that the existing "Region 2 - All Offices" permission will be kept

  Scenario: Preview reports a permission already granted that AD does not give
    Given "Gray" is in the AD role group "Paralegal" and the AD office group "Region 2 Office Buffalo"
    And "Gray" already holds the permission Auditor for "Region 3 - Philadelphia"
    When the migration preview runs
    Then the preview shows the Auditor permission for "Gray" as not coming from AD access

  Scenario: Preview writes nothing
    Given users "Alex", "Blair" and "Casey" have AD access
    When the migration preview runs
    Then no permission is created, changed or removed
    And no permission history record is written

  # ---------------------------------------------------------------------------
  # SLICE 2: Users with clear-cut AD access keep it after the switch
  # Dependencies: Slice 1 (applies the translation and flagging rules the preview reports)
  # User Value: After the migration runs, every user whose AD groups translate cleanly signs in
  #             with the same roles and offices when `cams-role-assignments` is turned on.
  # Not included: Privileged Identity (Slice 3).
  # ---------------------------------------------------------------------------
  Scenario: Migration grants each user the permissions the preview showed
    Given "Alex" is in the AD role groups "Trial Attorney" and "Paralegal"
    And "Alex" is in the AD office groups "Region 2 Office Manhattan" and "Region 2 Office Buffalo"
    When the migration runs
    Then "Alex" holds these permissions:
      | Role           | Scope                |
      | Trial Attorney | Region 2 - Manhattan |
      | Trial Attorney | Region 2 - Buffalo   |
      | Paralegal      | Region 2 - Manhattan |
      | Paralegal      | Region 2 - Buffalo   |

  Scenario: Migrated permissions show they came from the migration
    Given "Alex" has clear-cut AD access
    When the migration runs
    Then each permission granted to "Alex" shows it was granted by "Initial Migration from AD"
    And each entry in the permission history for "Alex" shows it was performed by "Initial Migration from AD"

  Scenario: A migrated user keeps the same access after the switch
    Given "Alex" had AD access Trial Attorney and Paralegal in Manhattan and Buffalo
    And the migration has run
    When the "cams-role-assignments" feature flag is turned on
    And "Alex" signs in
    Then "Alex" has the roles Trial Attorney and Paralegal
    And "Alex" has the offices Manhattan and Buffalo

  Scenario: A Super User keeps Super User and their office roles after the switch
    Given "Casey" had AD access Super User, and Case Assignment Manager in Philadelphia
    And the migration has run
    When the "cams-role-assignments" feature flag is turned on
    And "Casey" signs in
    Then "Casey" has the roles Super User and Case Assignment Manager
    And "Casey" has the office Philadelphia

  Scenario: A user with roles but no office keeps the roles, with no offices, after the switch
    Given "Emery" had AD access Trial Attorney and Trustee Admin, with no AD office group
    And the migration has run
    When the "cams-role-assignments" feature flag is turned on
    And "Emery" signs in
    Then "Emery" has the roles Trial Attorney and Trustee Admin
    And "Emery" has no offices

  Scenario: Flagged users are skipped
    Given "Devon" is in an AD office group but no AD role group
    When the migration runs
    Then no permission is granted to "Devon"
    And the migration summary lists "Devon" as skipped with the reason "office group without a role group"

  Scenario: Migration does not replace a broader permission
    Given "Finley" is in the AD role group "Trial Attorney" and the AD office group "Region 2 Office Manhattan"
    And "Finley" already holds the permission Trial Attorney for "Region 2 - All Offices"
    When the migration runs
    Then "Finley" still holds Trial Attorney for "Region 2 - All Offices"
    And no Trial Attorney permission for "Region 2 - Manhattan" is granted to "Finley"

  Scenario: Running the migration again creates no duplicates
    Given the migration has run for "Alex"
    When the migration runs again
    Then "Alex" holds exactly one permission for each role and office in their AD access
    And no new permission history record is written for "Alex"

  Scenario: Running the migration again restores a removed migrated permission
    Given the migration granted "Alex" Paralegal for "Region 2 - Buffalo"
    And a Super User removed that permission
    And "Alex" is still in the AD groups "Paralegal" and "Region 2 Office Buffalo"
    When the migration runs again
    Then "Alex" holds Paralegal for "Region 2 - Buffalo"
    And the permission history for "Alex" shows it was granted again by "Initial Migration from AD"

  Scenario: The migration ends with a summary
    Given "Alex" and "Casey" have clear-cut AD access
    And "Emery" is in the AD role group "Trial Attorney" and no AD office group
    And "Devon" is flagged
    When the migration runs
    Then the migration summary shows "Alex", "Casey" and "Emery" as migrated, with the permissions granted to each
    And the migration summary lists "Emery" as an attorney offered for case assignment in every office
    And the migration summary shows "Devon" as skipped, with the reason

  Scenario: Turning the flag off restores AD-based access
    Given the migration has run
    And the "cams-role-assignments" feature flag is on
    When the "cams-role-assignments" feature flag is turned off
    And "Alex" signs in
    Then "Alex" has the roles and offices from their AD groups, as on main 2026-12-10

  # ---------------------------------------------------------------------------
  # SLICE 3: Privileged Identity testers keep testing after the switch
  # Dependencies: Slice 2 (the migration grants the Privileged Identity permission)
  # User Value: A tester designated for Privileged Identity can still elevate and test CAMS after
  #             the switch, using CAMS roles and offices.
  # Not included: deleting AD groups (IT, after production confirmation); keeping AD groups and
  #               permissions in sync after the switch; ending permissions when a user leaves
  #               "USTP Cams Users" (#2659).
  # ---------------------------------------------------------------------------
  Scenario: A Super User grants and removes the Privileged Identity permission
    Given I am signed in as a Super User
    When I grant "Harper" the Privileged Identity User permission
    Then "Harper" holds the Privileged Identity User permission
    When I remove that permission
    Then "Harper" no longer holds the Privileged Identity User permission

  Scenario: Migration grants Privileged Identity to current AD group members
    Given "Harper" is in the AD group "USTP CAMS Privileged Identity Management"
    When the migration runs
    Then "Harper" holds the Privileged Identity User permission, granted by "Initial Migration from AD"

  Scenario: With the flag on, eligibility to elevate comes from the permission
    Given the "cams-role-assignments" feature flag is on
    And "Harper" holds the Privileged Identity User permission
    And "Indigo" is in the AD group "USTP CAMS Privileged Identity Management" but holds no Privileged Identity User permission
    When a Super User elevates "Harper" and then "Indigo"
    Then the elevation of "Harper" succeeds
    And the elevation of "Indigo" is refused

  Scenario: With the flag on, an elevation uses CAMS roles and offices
    Given the "cams-role-assignments" feature flag is on
    And "Harper" holds the Privileged Identity User permission
    And "Harper" holds the permission Auditor for "Region 3 - Philadelphia"
    When a Super User elevates "Harper" with Trial Attorney for "Region 2 - Manhattan"
    And "Harper" signs in
    Then "Harper" has the roles Auditor and Trial Attorney
    And "Harper" has the offices Philadelphia and Manhattan

  Scenario: With the flag on, staff lists include an elevated tester
    Given the "cams-role-assignments" feature flag is on
    And "Harper" is elevated with Trial Attorney for "Region 2 - Manhattan"
    When a manager assigns a case in the Manhattan office
    Then "Harper" is offered as an attorney

  Scenario: An elevation stored as AD group names is ignored while the flag is on
    Given "Harper" was elevated before the switch, with AD group names
    And the "cams-role-assignments" feature flag is on
    When "Harper" signs in
    Then "Harper" has only the roles and offices from their own CAMS permissions
    And the stored elevation is not deleted

  Scenario: With the flag off, Privileged Identity works from AD groups
    Given the "cams-role-assignments" feature flag is off
    And "Indigo" is in the AD group "USTP CAMS Privileged Identity Management"
    When a Super User elevates "Indigo" with AD groups
    Then the elevation succeeds and is stored as AD group names, as on main 2026-12-10
    And staff lists include "Indigo" using those AD groups, as on main 2026-12-10
