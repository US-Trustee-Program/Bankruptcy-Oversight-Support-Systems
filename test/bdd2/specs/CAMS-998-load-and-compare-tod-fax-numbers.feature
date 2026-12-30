# Ticket: CAMS-998
# Beads epic: cams-2ptla
# Total Slices: 2
Feature: Load trustee fax numbers from TOD and compare them in the trustee data report
  As an Office of Oversight staff member
  I want the fax numbers in TOD loaded into CAMS and included in the trustee data report
  So that I can trust that trustee fax numbers in CAMS are complete and agree with TOD

  # TOD is the Trustee Oversight Database, the older system CAMS trustees were first loaded from.
  # A usable TOD fax number has 10 digits that are not all zeros, after punctuation and spaces are
  # removed and a leading 1 is dropped from an 11-digit number. An unusable one counts as no number.
  # The closest TOD record is the one, of those linked to a CAMS trustee, that best matches the
  # trustee's CAMS profile. The report and the load choose it the same way.

  # SLICE 1: The report compares fax numbers
  # Dependencies: None
  # User Value: People who use the report can see where CAMS and TOD fax numbers disagree
  Scenario: Fax differences stay out of the report until fax numbers are released
    Given fax numbers are not yet released to users
    And a trustee's public Fax number differs between CAMS and TOD
    When the trustee data report is run
    Then no list or count in the report includes a fax difference
    And the rest of the report is the same as before

  Scenario: Report a fax number that differs
    Given fax numbers are released to users
    And a trustee's public Fax number in CAMS differs from the fax number in TOD
    When the trustee data report is run
    Then the report lists a fax difference with the CAMS number and the TOD number

  Scenario Outline: Report a fax number that only one system has
    Given fax numbers are released to users
    And only <system> has a usable fax number for a trustee
    When the trustee data report is run
    Then the report lists a fax difference showing the number from <system>

    Examples:
      | system |
      | CAMS   |
      | TOD    |

  Scenario Outline: Ignore fax numbers that differ only in how they are written
    Given fax numbers are released to users
    And a trustee's public Fax number in CAMS is "212-555-0199"
    And the trustee's fax number in TOD is "<tod fax>"
    When the trustee data report is run
    Then the report lists no fax difference for the trustee

    Examples:
      | tod fax         |
      | (212) 555-0199  |
      | 2125550199      |
      | 1-212-555-0199  |

  Scenario Outline: Ignore unusable TOD fax numbers
    Given fax numbers are released to users
    And a trustee has no public Fax number in CAMS
    And the trustee's fax number in TOD is "<tod fax>"
    When the trustee data report is run
    Then the report lists no fax difference for the trustee

    Examples:
      | tod fax          |
      |                  |
      | 000-000-0000     |
      | 555-0199         |
      | 212-555-0199 204 |

  Scenario: Compare a trustee who has several TOD records with the closest one
    Given fax numbers are released to users
    And a trustee is linked to several TOD records with different fax numbers
    And the trustee's CAMS profile and Fax number match one of those records
    When the trustee data report is run
    Then the report lists no fax difference for the trustee

  Scenario: Show who changed a fax number and whether the Office of Oversight was emailed
    Given fax numbers are released to users
    And a CAMS user changed a trustee's public Fax number so that it no longer matches TOD
    When the trustee data report is run
    Then the fax difference shows who changed the number and when
    And it shows whether the notification email to the Office of Oversight was sent

  Scenario: Office numbers are compared as before
    Given a trustee's public Office number in CAMS differs from the phone number in TOD
    When the trustee data report is run
    Then the report lists a phone difference for the trustee

  # SLICE 2: Load fax numbers from TOD once
  # Dependencies: Slice 1
  # User Value: The Office of Oversight does not have to retype fax numbers TOD already holds
  Scenario Outline: Fill in an empty Fax number
    Given a trustee first loaded from TOD has no public Fax number in CAMS
    And the trustee's fax number in TOD is "<tod fax>"
    When the fax numbers are loaded
    Then the trustee's public Fax number in CAMS is "212-555-0199"
    And the trustee's other contact information is unchanged

    Examples:
      | tod fax         |
      | 212-555-0199    |
      | (212) 555-0199  |
      | 2125550199      |
      | 1-212-555-0199  |

  Scenario: A loaded Fax number does not get in the way of editing the profile
    Given a trustee's public Fax number was loaded from TOD
    When a user changes the trustee's public email and saves
    Then the change is saved without a phone or fax error
    And the Fax number is unchanged

  Scenario: Keep a Fax number already in CAMS
    Given a trustee already has a public Fax number in CAMS
    And the trustee has a different fax number in TOD
    When the fax numbers are loaded
    Then the trustee's Fax number in CAMS is unchanged

  Scenario Outline: Skip unusable TOD fax numbers
    Given a trustee has no public Fax number in CAMS
    And the trustee's only fax number in TOD is "<tod fax>"
    When the fax numbers are loaded
    Then the trustee still has no public Fax number in CAMS
    And the trustee is counted as skipped because the TOD number is unusable

    Examples:
      | tod fax          |
      | 000-000-0000     |
      | 555-0199         |
      | 212-555-0199 204 |

  Scenario: Skip trustees that did not come from TOD
    Given a trustee was added in CAMS and is not linked to a TOD record
    When the fax numbers are loaded
    Then the trustee is unchanged

  Scenario: Use the closest TOD record when a trustee has several
    Given a trustee is linked to several TOD records with different fax numbers
    And no TOD record matches the trustee's CAMS profile exactly
    When the fax numbers are loaded
    Then the trustee's Fax number comes from the closest TOD record

  Scenario: Flag a trustee whose closest TOD record has no usable fax number
    Given a trustee is linked to several TOD records
    And the closest one has no usable fax number
    And another one has a usable fax number
    When the fax numbers are loaded
    Then the trustee still has no public Fax number in CAMS
    And the trustee is listed for review

  Scenario: Flag a trustee whose closest TOD records disagree
    Given a trustee has no public Fax number in CAMS
    And two linked TOD records match the CAMS profile equally well
    And they have different usable fax numbers
    When the fax numbers are loaded
    Then the trustee still has no public Fax number in CAMS
    And the trustee is listed for review

  Scenario: Change history shows where the number came from
    Given a trustee's public Fax number was loaded from TOD
    When a user views the trustee's change history
    Then it shows the Fax number was added by "TOD fax load", and when

  Scenario: The report does not treat a loaded number as a user's change
    Given fax numbers are released to users
    And a trustee's public Fax number was loaded from TOD
    And the fax number in TOD was changed afterward
    When the trustee data report is run
    Then the report lists a fax difference that is not attributed to a CAMS user

  Scenario: The load does not email the Office of Oversight or change TOD
    When the fax numbers are loaded
    Then no notification email is sent to the Office of Oversight
    And the data in TOD is unchanged

  Scenario: Results can be shared after the load
    When the fax numbers are loaded
    Then the team can see how many numbers were loaded
    And how many were skipped as unusable
    And how many were skipped because CAMS already had one
    And which trustees are listed for review

  Scenario: Find out why the load stopped and finish it
    Given the load stopped before every trustee was handled
    When the team checks the logs
    Then the logs show why it stopped
    And running the load again finishes it without changing numbers already loaded
