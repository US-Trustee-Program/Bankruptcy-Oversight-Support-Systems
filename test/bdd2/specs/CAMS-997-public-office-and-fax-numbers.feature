# Ticket: CAMS-997
# Beads epic: cams-scfqm
# Total Slices: 3
# Released with: CAMS-998 (GitHub #3500) and CAMS-999 (GitHub #3501), behind one feature flag
Feature: Office and Fax numbers on a trustee's public contact information
  As a U.S. Trustee Program staff member who maintains trustee profiles
  I want to add an Office number and a Fax number to a trustee's public contact information
  So that I can keep a complete, correctly labeled set of public numbers for the trustee

  # SLICE 1: The existing public number becomes the Office number
  # Dependencies: None
  # User Value: Every trustee's public number is labeled Office, and nothing that relies on that number gives a different result
  Scenario: An existing public phone number becomes the Office number
    Given a trustee's public contact information has the phone number "202-555-0100" with extension "12"
    When the change to typed public numbers is released
    Then the trustee's public contact information has an Office number "202-555-0100" with extension "12"
    And it has no other public numbers

  Scenario: The profile labels the public number as Office when the feature flag is on
    Given the public Office and Fax numbers feature flag is on
    And a trustee has a public Office number "202-555-0100"
    When I view the trustee's profile
    Then the public contact information shows "Office" with "202-555-0100"

  Scenario: Users see no change while the feature flag is off
    Given the public Office and Fax numbers feature flag is off
    And a trustee has a public Office number "202-555-0100"
    When I view the trustee's profile
    Then the public contact information shows "202-555-0100" without a type label
    And I can edit that number the same way I can today

  Scenario: Change history recorded before the release still shows the old public phone number
    Given a trustee's public phone number was changed before the release
    When I view the trustee's change history
    Then that entry shows the before and after phone numbers

  Scenario Outline: Features that read the public phone number give the same results with the Office number
    Given a trustee's public phone number "202-555-0100" has become the Office number
    When <feature> runs for that trustee
    Then it gives the same result it gave before the release

    Examples:
      | feature                             |
      | trustee matching                    |
      | Data Verification                   |
      | the CAMS-to-TOD differences report  |
      | trustee search                      |

  Scenario: Changing the Office number notifies OO and web authors as a phone change does today
    Given a trustee has a public Office number "202-555-0100"
    When I change the Office number to "202-555-0199"
    Then OO is sent the notification email that a public phone change sends today
    And the daily web-author digest lists the change as it lists a public phone change today

  # SLICE 2: Staff can add, change, and remove a Fax number
  # Dependencies: Slice 1
  # User Value: OO can record a trustee's fax number on the public profile
  # Every scenario in this slice assumes the public Office and Fax numbers feature flag is on

  Scenario: Add a Fax number
    Given a trustee has a public Office number "202-555-0100" and no Fax number
    When I add a number with the type "Fax", the number "202-555-0101", and the extension "3"
    And I save the public contact information
    Then the profile shows "Office" with "202-555-0100" and "Fax" with "202-555-0101, ext. 3"

  Scenario: Change a Fax number
    Given a trustee has a public Fax number "202-555-0101"
    When I change the Fax number to "202-555-0102" and save
    Then the profile shows "Fax" with "202-555-0102"

  Scenario: Remove a Fax number
    Given a trustee has a public Fax number "202-555-0101"
    When I remove the Fax number and save
    Then the profile shows no Fax number

  Scenario: Change the Office number and its extension
    Given a trustee has a public Office number "202-555-0100" with no extension
    When I change the Office number to "202-555-0199" with extension "7" and save
    Then the profile shows "Office" with "202-555-0199, ext. 7"

  Scenario: Adding a public number works the same way as adding an internal number
    When I edit the trustee's public contact information
    Then I add a number and choose its type the same way I do on the trustee's internal contact information

  Scenario: Only Office and Fax can be chosen
    When I choose the type for a public number
    Then the only types offered are "Office" and "Fax"

  Scenario: No more numbers can be added once a trustee has both
    Given a trustee has a public Office number and a public Fax number
    When I edit the trustee's public contact information
    Then I am not offered a way to add another number

  Scenario: A second number of the same type can't be saved
    Given a trustee has a public Office number and a public Fax number
    When I change the type of the Office number to "Fax"
    Then I can't save the public contact information
    And I am told that only one Fax number is allowed

  Scenario: Public contact information can't be saved without an Office number
    Given a trustee has a public Office number and a public Fax number
    When I remove the Office number
    Then I can't save the public contact information
    And I am told that an Office number is required

  Scenario Outline: Fax changes appear in the trustee's change history
    Given a trustee's public Fax number was <action> by "Jane Doe" on December 1, 2026
    When I view the trustee's change history
    Then the entry shows the Fax number <action>, labeled "Fax", by "Jane Doe" on December 1, 2026

    Examples:
      | action  |
      | added   |
      | changed |
      | removed |

  Scenario: Only people who can edit public contact information can change these numbers
    Given I cannot edit a trustee's public contact information
    Then I cannot add, change, or remove the trustee's public Office or Fax number

  # SLICE 3: OO and web authors are told about Fax changes
  # Dependencies: Slice 2; CAMS-990 (GitHub #3465, PR #3504) merged for the digest scenarios
  # User Value: OO can update TOD, and web authors can update office pages, when a trustee's fax number changes
  Scenario Outline: A Fax change sends OO the public contact notification email
    Given a trustee's public Fax number was <action>
    Then OO is sent the same notification email that a public phone change sends
    And the email labels the number "Fax"

    Examples:
      | action  |
      | added   |
      | changed |
      | removed |

  Scenario: The OO email labels Office and Fax changes separately
    Given a trustee's public Office number and public Fax number were both changed in one save
    Then OO is sent one notification email
    And the email shows the Office change and the Fax change on separate labeled lines

  Scenario: A Fax change appears in the daily web-author digest
    Given a trustee's public Fax number was changed during the day
    When the daily digest runs
    Then the digest lists the Fax change for that trustee, labeled "Fax"

  Scenario Outline: Adding a Fax number doesn't change features that read the Office number
    Given a trustee has a public Office number "202-555-0100"
    And a public Fax number "202-555-0101" is added
    When <feature> runs for that trustee
    Then it gives the same result it gave before the Fax number was added

    Examples:
      | feature                             |
      | trustee matching                    |
      | Data Verification                   |
      | the CAMS-to-TOD differences report  |
