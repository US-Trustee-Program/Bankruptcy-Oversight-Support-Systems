# Ticket: CAMS-990
# Beads epic: cams-1ybl9
# Total Slices: 4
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

  # Slice 4 makes appointment changes send the email.
  Scenario: Changes outside the public contact card and Zoom send nothing
    Given a trustee's internal contact, banks, software, staff or appointments changed during the day
    And the trustee's public contact and Zoom information did not change
    When the daily digest runs
    Then no email is sent for that trustee

  # Slice 3 replaces this subject with "Daily Trustee Change Summary: <trustee name>".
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

  # SLICE 3: The email says what changed, where the trustee serves, and who made each change
  # Dependencies: Slice 2
  # User Value: Web authors see at a glance which sections changed, which office, district and chapter pages to update, and whom to ask about a change
  # Design: UX design in Figma (Trustee Information, "Web authors email updates"), agreed 2026-12-23
  Scenario: The email is titled as a daily trustee change summary
    Given a trustee's public phone was changed during the day
    When the daily digest runs
    Then the email subject is "Daily Trustee Change Summary: <trustee name>"
    And the email opens with "Changes to trustee <trustee name>'s information on <weekday, month day, year>."
    And the email says it covers changes made from 12:00 AM through 11:59 PM Eastern time, each item shown as it stood at the end of the day

  Scenario: The email lists the offices and districts the trustee serves
    Given a trustee's public email was changed during the day
    And the trustee has active appointments in two districts served by different USTP offices
    When the daily digest runs
    Then the email lists each office with the district it serves for this trustee
    And the email lists the chapters of those appointments

  Scenario: A division with no USTP office is listed as office unknown
    Given a trustee's public email was changed during the day
    And the trustee has an active appointment in a division that maps to no USTP office
    When the daily digest runs
    Then the email lists that district with "Office unknown"

  Scenario: A summary counts the changes and names them by section
    Given a trustee's Zoom meeting ID and passcode were changed during the day
    And the trustee's public contact information did not change
    When the daily digest runs
    Then the email says "2 changes on <date>"
    And the summary lists 341 Meeting Information with Meeting ID and Passcode
    And the summary does not list Public Contact Information

  Scenario: A section with no changes is marked as shown for reference
    Given a trustee's Zoom passcode was changed during the day
    And the trustee's public contact information did not change
    When the daily digest runs
    Then the Public Contact Information section says "No changes on <date>."
    And the Public Contact Information section shows its current values with no previous values

  Scenario: A changed section names the people who changed it
    Given a trustee's public email was changed during the day by one user
    And the trustee's public phone was changed later that day by a second user
    When the daily digest runs
    Then the Public Contact Information section says the changes were made by both users on that date
    And each user is named once, in the order of their first change that day

  Scenario: Changes that cancel out name no one
    Given a trustee's public phone was changed and changed back during the day
    And the trustee's Zoom passcode was changed during the day
    When the daily digest runs
    Then the Public Contact Information section says "No changes on <date>."

  Scenario: Each appointment is shown on its own
    Given a trustee's public email was changed during the day
    And the trustee has active appointments for chapters 7 and 11 Subchapter V in one district
    When the daily digest runs
    Then the Appointments section shows one entry per appointment, headed by its district, divisions and chapter
    And each entry shows the district, divisions, chapter, type, appointment date, status and status effective date
    And each entry says "No changes on <date>."

  Scenario: A trustee with no active appointments
    Given a trustee's public email was changed during the day
    And the trustee has no active appointments
    When the daily digest runs
    Then the Appointments section says "No active appointments."

  # SLICE 4: Appointment changes send the daily email
  # Dependencies: Slice 3
  # User Value: Web authors learn when a trustee is appointed, leaves an appointment, or changes district, division, chapter or type, so they can update the right office page
  Scenario Outline: An appointment change produces the daily email
    Given a trustee's appointment <change> during the day
    And the trustee's public contact and Zoom information did not change
    When the daily digest runs
    Then one email is sent to the 341 Meeting Oversight list
    And the appointment's entry shows what changed, with its previous value
    And the entry names the people who made the change

    Examples:
      | change                         |
      | changed status                 |
      | changed district or divisions  |
      | changed chapter                |
      | changed appointment type       |

  Scenario: A new appointment is shown as added
    Given a trustee was given a new appointment during the day
    When the daily digest runs
    Then the appointment's entry says who added it on that date
    And every item in the entry is marked changed with "None" as the previous value
    And the summary lists the appointment as "Added"

  Scenario: Summary lines tell apart appointments in the same district
    Given a trustee's two appointments in one district were changed during the day
    When the daily digest runs
    Then each appointment has its own summary line naming its district, divisions and chapter

  Scenario: Changed appointments are shown before unchanged ones
    Given a trustee has three appointments and one of them changed during the day
    When the daily digest runs
    Then the changed appointment is shown first

  Scenario: An appointment that became inactive is shown on that day only
    Given a trustee resigned a Chapter 11 Subchapter V appointment during the day
    When the daily digest runs
    Then the email lists Chapter 11 Subchapter V and that appointment's office and district
    And the appointment's entry shows its status as Resigned, with Active as the previous status
    And later days' emails do not list that appointment

  Scenario: A change to only an appointment's dates sends nothing
    Given a trustee's appointment date or status effective date changed during the day
    And nothing else about the trustee changed
    When the daily digest runs
    Then no email is sent for that trustee

  Scenario: An appointment change that cancels out sends nothing
    Given a trustee's appointment type was changed and changed back during the day
    And nothing else about the trustee changed
    When the daily digest runs
    Then no email is sent for that trustee
