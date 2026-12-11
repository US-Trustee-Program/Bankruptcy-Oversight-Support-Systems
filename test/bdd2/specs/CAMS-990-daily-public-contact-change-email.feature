# Ticket: CAMS-990
# Beads epic: cams-1ybl9
# Total Slices: 2
# Builds on: CAMS-989 (test/bdd2/specs/CAMS-989-daily-zoom-change-email.feature)
Feature: Daily email to web authors also covers public contact changes
  As a USTP web author
  I want to be told when a trustee's public contact information changes
  So that I can keep trustee contact details on office 341 meeting pages current

  Background:
    Given the daily Zoom change email feature flag is on
    And the day is the previous Eastern calendar day, midnight to midnight

  # SLICE 1: Public contact changes send the daily email
  # Dependencies: None (CAMS-989 is merged)
  # User Value: Web authors learn about changes to a trustee's name, company, address, phone, email or website without having to watch CAMS
  Scenario Outline: A change to a public contact item produces one email that day
    Given a trustee's public contact <item> was changed during the day
    And the trustee's Zoom information did not change
    When the daily digest runs
    Then one email is sent to the 341 Meeting Oversight list
    And the email shows <item> as changed

    Examples:
      | item         |
      | name         |
      | company name |
      | address      |
      | phone        |
      | email        |
      | website      |

  Scenario: Several public contact changes in a day arrive in one email
    Given a trustee's public phone and public email were each changed during the day
    When the daily digest runs
    Then one email is sent for that trustee

  Scenario: A public contact change and a Zoom change on the same day arrive in one email
    Given a trustee's public address was changed during the day
    And the same trustee's Zoom meeting ID was changed during the day
    When the daily digest runs
    Then one email is sent for that trustee
    And the email shows the address and the meeting ID as changed

  Scenario: The email shows all current public contact and Zoom items
    Given a trustee's public phone was changed during the day
    When the daily digest runs
    Then the email shows the current public contact name, company name, address, phone, email and website
    And the email shows the current Zoom link, phone, meeting ID, passcode and account email
    And the passcode is shown in full

  Scenario: A changed public contact item shows the value from before the day's first change
    Given a trustee's public phone was changed from "A" to "B" and then to "C" during the day
    When the daily digest runs
    Then the email shows phone "C" as current and "A" as previous

  Scenario: A public contact item added during the day shows "None" as previous
    Given a trustee had no public website at the start of the day
    And a website was added during the day
    When the daily digest runs
    Then the email shows the current website and "None" as the previous website

  Scenario: A public contact item removed during the day shows no current value
    Given a trustee's public website was removed during the day
    When the daily digest runs
    Then the email shows the previous website and no current website

  Scenario: The email for a public contact change lists offices and chapters
    Given a trustee's public email was changed during the day
    And the trustee has active appointments in chapters 7 and 13 in one USTP office
    When the daily digest runs
    Then the email lists that USTP office
    And the email lists chapters 7 and 13

  Scenario: Changes outside the public contact card and Zoom send nothing
    Given a trustee's internal contact, banks, software, staff or appointments changed during the day
    And the trustee's public contact and Zoom information did not change
    When the daily digest runs
    Then no email is sent for that trustee

  Scenario: The email is titled for Local Section 341 meeting information
    Given a trustee's public phone was changed during the day
    When the daily digest runs
    Then the email subject is "Local Section 341 Meeting Information Change: <trustee name>"

  Scenario: A public contact item changed and changed back sends nothing
    Given a trustee's public phone was changed from "A" to "B" and back to "A" during the day
    And the trustee's Zoom information did not change
    When the daily digest runs
    Then no email is sent for that trustee

  Scenario: A public contact item that cancels out does not hide a Zoom change
    Given a trustee's public phone was changed and changed back during the day
    And the trustee's Zoom passcode was changed during the day
    When the daily digest runs
    Then the email shows the passcode as changed
    And the email does not show the phone as changed

  Scenario: A public contact edit after midnight goes in the next day's email
    Given a trustee's public phone was changed from "A" to "B" during the day
    And it was changed to "C" after midnight Eastern, before the digest ran
    When the daily digest runs
    Then the email shows phone "B" as current and "A" as previous
    And the change to "C" is in the next day's email

  Scenario: The per-save profile email to the chapter oversight lists still sends
    When a trustee's public contact information is changed and saved
    Then the existing per-save profile change email is sent to the chapter oversight lists

  # SLICE 2: End-of-day values for items with no change that day
  # Dependencies: Slice 1
  # User Value: The email reports every public contact and Zoom item exactly as it stood at the end of the reported day, even when it was edited again before the digest ran
  Scenario: An unchanged public contact item shows its end-of-day value
    Given a trustee's Zoom meeting ID was changed during the day
    And the trustee's public email was changed after midnight Eastern, before the digest ran
    When the daily digest runs
    Then the email shows the public email as it was at the end of the day
    And the public email is not shown as changed

  Scenario: An unchanged Zoom item shows its end-of-day value
    Given a trustee's public address was changed during the day
    And the trustee's Zoom link was changed after midnight Eastern, before the digest ran
    When the daily digest runs
    Then the email shows the Zoom link as it was at the end of the day
    And the Zoom link is not shown as changed
