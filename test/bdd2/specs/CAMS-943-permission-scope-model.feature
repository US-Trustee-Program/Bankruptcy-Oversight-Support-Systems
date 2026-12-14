# Ticket: CAMS-943 (GitHub #3114)
# Beads epic: cams-o1665
# Total Slices: 4
# Blocks: the AD-to-permissions migration (epic cams-5phuy,
#         test/bdd2/specs/CAMS-943-migrate-ad-access-to-permissions.feature on branch
#         CAMS-943-full-feature), which resumes after this feature ships.
#
# Feature flag: `cams-role-assignments`. Every scenario has it ON: sign-in reads roles and offices
# only from active permissions. With it OFF, sign-in reads AD groups as on main 2026-12-11, and
# this feature changes nothing.
#
# Vocabulary (from CAMS-940, CAMS-941 and CAMS-980):
#   - A "permission" is one active USER_ROLE_ASSIGNMENT: a role plus a scope. Scopes are written as
#     in the Add Permission picker: "Region 2 - Manhattan", "Region 2 - All Offices", "All Regions".
#   - "No Region" is the scope this feature adds: a role that is not tied to any office. It does
#     not mean the user works in no office, and it does not mean they work in every office.
#   - A user's "session roles" and "session offices" are what CAMS reads at sign-in to decide which
#     screens and actions the user gets, and which offices those apply to (session.user.roles and
#     session.user.offices).
#   - An "office attorney list" is the list of attorneys offered for case assignment in one office
#     (holdersOfRole, backend/lib/use-cases/user-access/staff-access.ts).
#
# Decisions (2026-12-11); full list with names and reasons on the epic bead:
#   - Every permission has a role. There is no office-only permission.
#   - Region/Office is optional. Left blank, the permission is "No Region", not "All Regions".
#   - "No Region" gives the session the role and no offices, and the holder is offered for case
#     assignment in every office.
#   - "No Region" never replaces, and is never replaced by, another permission for the same role.
#   - Super User keeps its own rule (isUnscopedRole) and is not stored as "No Region".
Feature: Grant a role with no region or office
  As a Super User managing CAMS permissions
  I want to grant a role without choosing a region or office
  So that people whose work is not tied to an office, such as creating trustee profiles, keep
  their role without CAMS treating them as working in any particular office

  Background:
    Given the feature flag "cams-role-assignments" is ON
    And region "2" includes the "Manhattan" and "Buffalo" offices
    And I am signed in as a Super User on the Permissions screen

  # ---------------------------------------------------------------------------
  # SLICE 1: Grant a role with no region
  # Dependencies: None
  # User Value: A Super User can give a user a role, such as Trustee Admin, without choosing an
  #             office. The user gets the role and no offices. A "No Region" attorney can be
  #             assigned to cases in any office.
  # Not included: removing a "No Region" permission (Slice 2); holding "No Region" alongside other
  #               permissions for the same role (Slice 3); the Change History filter (Slice 4).
  # ---------------------------------------------------------------------------
  Scenario: Save is enabled once a role is chosen, with Region/Office left blank
    Given I open Add Permission for "Dana"
    When I choose the role "Trustee Admin"
    And I leave Region/Office blank
    Then Save is enabled

  Scenario: Save stays disabled until a role is chosen
    Given I open Add Permission for "Dana"
    When I choose the Region/Office "Region 2 - Manhattan"
    And I leave the role blank
    Then Save is disabled

  Scenario: A role granted with Region/Office blank is stored as "No Region"
    Given "Dana" holds no permissions
    When I grant "Dana" the role "Trustee Admin" with Region/Office blank
    Then "Dana" holds the permission "Trustee Admin" with the scope "No Region"
    And the CAMS users list shows "Dana" with the role "Trustee Admin" and empty Region and Office
    And Change History shows that I granted "Dana" "Trustee Admin" with no region or office named

  Scenario: A "No Region" permission gives the role and no offices
    Given "Dana" holds only the permission "Trustee Admin" with the scope "No Region"
    When "Dana" signs in
    Then the session roles are "Trustee Admin"
    And the session has no offices

  Scenario Outline: A "No Region" attorney can be assigned to cases in every office
    Given "Evan" holds only the permission "Trial Attorney" with the scope "No Region"
    When a Case Assignment Manager for "Region 2 - <office>" opens the attorney list for a case
    Then "Evan" is offered
    And assigning "Evan" to the case succeeds

    Examples:
      | office    |
      | Manhattan |
      | Buffalo   |

  Scenario: "All Regions" is still granted only when chosen
    Given "Dana" holds no permissions
    When I grant "Dana" the role "Trustee Admin" with the Region/Office "All Regions"
    Then "Dana" holds the permission "Trustee Admin" with the scope "All Regions"
    And when "Dana" signs in the session has every office

  Scenario: Super User is granted as before
    Given "Fran" holds no permissions
    When I grant "Fran" the role "Super User"
    Then "Fran" holds the permission "Super User" as on main 2026-12-11
    And the CAMS users list shows "Fran" with the role "Super User" and empty Region and Office
    And when "Fran" signs in the session roles are "Super User" and the session has no offices

  # ---------------------------------------------------------------------------
  # SLICE 2: Remove a "No Region" permission
  # Dependencies: Slice 1
  # User Value: A Super User can take back a role granted with no region, and Change History
  #             records it.
  # Not included: other permissions for the same role (Slice 3).
  # ---------------------------------------------------------------------------
  Scenario: Removing a "No Region" permission names only the role in the confirmation
    Given "Dana" holds the permission "Trustee Admin" with the scope "No Region"
    When I choose Remove for that permission
    Then the confirmation reads "This will remove Dana's Trustee Admin permissions."

  Scenario: A removed "No Region" permission no longer gives the role
    Given "Dana" holds only the permission "Trustee Admin" with the scope "No Region"
    When I remove that permission
    Then "Dana" holds no permissions
    And Change History shows that I removed "Trustee Admin" from "Dana" with no region or office named
    And when "Dana" signs in the session has no roles

  # ---------------------------------------------------------------------------
  # SLICE 3: "No Region" alongside other permissions for the same role
  # Dependencies: Slice 1
  # User Value: Granting a role with or without an office never takes away a permission the user
  #             already holds for that role, because "No Region" and an office permission mean
  #             different things.
  # Not included: any rule across different roles; each role is handled on its own, as in CAMS-940.
  # ---------------------------------------------------------------------------
  Scenario Outline: Granting a role with a scope keeps the same role with "No Region"
    Given "Evan" holds the permission "Trial Attorney" with the scope "No Region"
    When I grant "Evan" "Trial Attorney" for "<scope>"
    Then "Evan" holds "Trial Attorney - No Region" and "Trial Attorney - <scope>"
    And Change History shows only the grant of "Trial Attorney - <scope>"

    Examples:
      | scope                  |
      | Region 2 - Manhattan   |
      | Region 2 - All Offices |
      | All Regions            |

  Scenario: Granting "No Region" keeps the same role held with a scope
    Given "Evan" holds the permission "Trial Attorney - Region 2 - Manhattan"
    When I grant "Evan" "Trial Attorney" with Region/Office blank
    Then "Evan" holds "Trial Attorney - Region 2 - Manhattan" and "Trial Attorney - No Region"
    And when "Evan" signs in the session offices are "Region 2 - Manhattan"

  Scenario: Granting "No Region" again changes nothing
    Given "Dana" holds the permission "Trustee Admin" with the scope "No Region"
    When I grant "Dana" "Trustee Admin" with Region/Office blank
    Then "Dana" holds the same "Trustee Admin - No Region" permission
    And Change History shows no new change for "Dana"

  # ---------------------------------------------------------------------------
  # SLICE 4: Filter Change History by "No Region"
  # Dependencies: Slice 1
  # User Value: A Super User can find every change to permissions granted with no region.
  # Not included: the CAMS users list, which has no Region and Offices filter.
  # ---------------------------------------------------------------------------
  Scenario: The Region and Offices filter offers "No Region"
    When I open the Region and Offices filter on Change History
    Then "No Region" is one of the options

  Scenario: Filtering by "No Region" keeps only changes to "No Region" permissions
    Given Change History has a grant of "Trustee Admin - No Region" to "Dana"
    And Change History has a grant of "Trial Attorney - Region 2 - Manhattan" to "Evan"
    When I filter Change History by "No Region"
    Then the grant to "Dana" is shown
    And the grant to "Evan" is not shown
