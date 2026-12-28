# Ticket: CAMS-942 (GitHub #3112)
# Beads epic: cams-n5u7r.2
# Total Slices: 2
# Figma: "Admin" file, node 248-151514 (Permissions page, CAMS Users list)
#
# Feature flag: every scenario runs with `cams-role-assignments` ON. With it OFF the Permissions
# screen is not offered. No new flag.
#
# Vocabulary: a "permission" is one role plus a scope. Scopes are written as in the Region and
# Offices filter: "Region 2 - Manhattan", "Region 2 - All Offices", "All Regions", "No Region".
# Super User and Privileged Identity User are stored with no region or office, and the filter's
# "All Regions" matches them, as on the Change History tab.
Feature: Super User filters CAMS Users by region, office and role
  As a Super User
  I want to filter the CAMS Users list by region and office, and by role
  So that I can see who holds access in a part of the program, or who holds a particular permission

  Background:
    Given "Maria Garcia" is a Super User
    And region "2" includes the "Manhattan" and "White Plains" offices
    And these members of the "USTP Cams Users" AD group hold these permissions:
      | name           | role            | scope                  |
      | Albert Ames    | Trial Attorney  | Region 2 - Manhattan   |
      | Albert Ames    | Paralegal       | Region 3 - Wilmington  |
      | Ricardo Alva   | Paralegal       | Region 2 - White Plains |
      | Isabelle Ander | Trial Attorney  | Region 2 - All Offices |
      | Bjorn Bailey   | Auditor         | All Regions            |
      | Naomi Barber   | Trustee Admin   | No Region              |
      | Maria Garcia   | Super User      |                        |
    And "Kenji Berger" is a member of the "USTP Cams Users" AD group with no permissions

  # ---------------------------------------------------------------------------
  # SLICE 1: Filter by region and office
  # Dependencies: None
  # User Value: A Super User can see who holds access in a region or office.
  # Not included: the Roles filter (Slice 2).
  # ---------------------------------------------------------------------------

  Scenario: The Region and Offices filter offers the same choices as Change History
    When Maria opens the CAMS Users tab
    Then a "Region and Offices" filter offers "All Regions", "No Region", each region with more than one office as a whole, and each office

  Scenario: Choosing an office matches only permissions for exactly that office
    When Maria chooses "Region 2 - Manhattan"
    Then only "Albert Ames" is listed
    And his row shows only Trial Attorney "Region 2 - Manhattan"
    And the count reads "1 CAMS User"

  Scenario: Several choices match any of them
    When Maria chooses "Region 2 - Manhattan", "Region 2 - All Offices" and "All Regions"
    Then "Albert Ames", "Isabelle Ander", "Bjorn Bailey" and "Maria Garcia" are listed
    And each row shows only the permissions for the chosen scopes
    And the count reads "4 CAMS Users"

  Scenario: No Region lists permissions not tied to any region or office
    When Maria chooses "No Region"
    Then only "Naomi Barber" is listed

  Scenario: The region and office filter combines with name and email
    Given Maria has chosen "Region 2 - Manhattan" and "Region 2 - White Plains"
    When Maria searches for the name "Alva"
    Then only "Ricardo Alva" is listed

  Scenario: Filtering covers every page of users
    Given more than 20 members hold a permission for "Region 2 - Manhattan", spread across the unfiltered pages
    When Maria chooses "Region 2 - Manhattan"
    Then the first page lists 20 of them
    And the count and page numbers reflect only the matching users

  Scenario: Changing a filter returns to the first page
    Given Maria is on page 2 of the list
    When Maria chooses "Region 2 - Manhattan"
    Then page 1 of the matching users is shown

  Scenario: Selections are shown as pills and can be removed one at a time
    Given Maria has chosen "Region 2 - Manhattan" and "Region 2 - White Plains"
    Then a pill is shown for each choice
    When Maria removes the "Region 2 - White Plains" pill
    Then the list reflects only "Region 2 - Manhattan"

  Scenario: Clearing the region and office filter
    Given Maria has chosen "Region 2 - Manhattan" and searched for the name "Al"
    When Maria chooses "Clear" on the Region and Offices filter
    Then the name search still applies
    And each listed user shows all of their permissions

  Scenario: Nothing matches
    When Maria chooses "Region 2 - Manhattan" and searches for the name "Bailey"
    Then the list says "No CAMS users match your search criteria."
    And the count reads "0 CAMS Users"

  Scenario: Adding a permission that does not match the filter
    Given Maria has chosen "Region 2 - Manhattan"
    When Maria adds Data Verifier "Region 3 - Wilmington" to Albert
    Then the success message is shown
    And Albert's row still shows only Trial Attorney "Region 2 - Manhattan"

  Scenario: Removing a user's last matching permission
    Given Maria has chosen "Region 2 - Manhattan"
    When Maria removes Albert's Trial Attorney "Region 2 - Manhattan" permission
    Then the success message is shown
    And Albert is no longer listed
    And the count reflects the change

  Scenario: Adding a permission that matches the filter
    Given Maria has chosen "Region 2 - Manhattan"
    When Maria adds Data Verifier "Region 2 - Manhattan" to Albert
    Then the success message is shown
    And Albert's row shows Trial Attorney and Data Verifier for "Region 2 - Manhattan"

  Scenario: Removing the only person on the last page
    Given 21 members match "Region 2 - Manhattan" and Maria is on page 2
    When Maria removes the matching permission of the person on page 2
    Then page 1 is shown with 20 users
    And the count reads "20 CAMS Users"

  Scenario: Office names cannot be loaded
    Given loading the offices fails
    When Maria opens the CAMS Users tab
    Then the Region and Offices filter is disabled
    And the list of CAMS users is still shown

  # ---------------------------------------------------------------------------
  # SLICE 2: Filter by role
  # Dependencies: Slice 1
  # User Value: A Super User can see who holds a particular permission, such as every Super User.
  # ---------------------------------------------------------------------------

  # Replaced in part by CAMS-1002: Privileged Identity User can no longer be granted, so neither
  # list offers it.
  Scenario: The Roles filter offers every role a Super User can grant
    When Maria opens the CAMS Users tab
    Then a "Roles" filter offers the same roles as Add Permission, including "Privileged Identity User"

  Scenario: Listing every Super User
    When Maria chooses the role "Super User"
    Then only "Maria Garcia" is listed
    And the count reads "1 CAMS User"

  Scenario: Several roles match any of them
    When Maria chooses the roles "Auditor" and "Trustee Admin"
    Then only "Bjorn Bailey" and "Naomi Barber" are listed

  Scenario: Role and region filters must match on the same permission
    When Maria chooses "Region 2 - Manhattan" and the role "Paralegal"
    Then no users are listed
    # Albert holds Paralegal, and holds a Manhattan permission, but not as one permission.

  Scenario: All filters together
    When Maria chooses "Region 2 - Manhattan", the role "Trial Attorney", and searches for the email of "Albert Ames"
    Then only "Albert Ames" is listed
    And his row shows only Trial Attorney "Region 2 - Manhattan"

  Scenario: Selected roles are shown as pills
    Given Maria has chosen the roles "Auditor" and "Paralegal"
    Then a pill is shown for each role, in the same row as the region and office pills
    When Maria removes the "Auditor" pill
    Then the list reflects only "Paralegal"

  Scenario: Each filter is cleared on its own
    Given Maria has chosen "Region 2 - Manhattan" and the role "Trial Attorney"
    When Maria chooses "Clear" on the Roles filter
    Then the region and office filter still applies
    When Maria chooses "Clear" on the Region and Offices filter
    Then every CAMS user is listed with all of their permissions, including "Kenji Berger"
