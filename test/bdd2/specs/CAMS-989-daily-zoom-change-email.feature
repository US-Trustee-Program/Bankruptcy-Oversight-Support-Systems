# Ticket: CAMS-989
# Beads epic: cams-zi4r4
# Total Slices: 3
Feature: Daily Zoom change email for web authors
  As a USTP web author
  I want one email per trustee per day when that trustee's Zoom information changes
  So that I can update the correct office 341 meeting pages

  Background:
    Given the daily Zoom change email feature flag is on
    And the day is the previous Eastern calendar day, midnight to midnight

  # SLICE 1: Daily digest replaces the per-save Zoom email
  # Dependencies: None
  # User Value: Web authors get one email per trustee per day showing the trustee's whole current Zoom and public contact entry, with what changed
  Scenario: A Zoom change produces one email at the next midnight Eastern
    Given a trustee's Zoom meeting ID was changed during the day
    When the daily digest runs at midnight Eastern
    Then one email is sent to the 341 Meeting Oversight list
    And no email was sent when the change was saved

  Scenario: Several changes to one trustee in a day arrive in one email
    Given a trustee's Zoom passcode and phone were each changed during the day
    When the daily digest runs
    Then one email is sent for that trustee

  Scenario: Changes to different trustees arrive in separate emails
    Given two trustees each had a Zoom change during the day
    When the daily digest runs
    Then two separate emails are sent

  Scenario: The email shows all current Zoom and public contact information
    Given a trustee's Zoom link was changed during the day
    When the daily digest runs
    Then the email shows the current link, phone, meeting ID, passcode and account email
    And the email shows the current public contact name, address, email and phone
    And the passcode is shown in full

  Scenario: A changed item shows the value from before the day's first change
    Given a trustee's meeting ID was changed from "A" to "B" and then to "C" during the day
    When the daily digest runs
    Then the email shows meeting ID "C" as current and "A" as previous

  Scenario: A removed item shows its previous value and no current value
    Given a trustee's Zoom phone was removed during the day
    When the daily digest runs
    Then the email shows the previous phone and no current phone

  Scenario: The digest does not send twice for the same day
    Given the daily digest already ran for the day
    When the daily digest runs again for the same day
    Then no additional emails are sent

  Scenario: With the flag off the per-save Zoom email still sends
    Given the daily Zoom change email feature flag is off
    When a trustee's Zoom information is changed and saved
    Then the existing per-save Zoom email is sent
    And the daily digest sends nothing

  # SLICE 2: Offices and chapters
  # Dependencies: Slice 1
  # User Value: Web authors know which USTP office pages to update and which chapters the trustee serves
  Scenario: The email lists the USTP offices with current appointments
    Given a trustee has active appointments in courts and divisions belonging to two USTP offices
    When the daily digest runs
    Then the email lists both USTP offices

  Scenario: An office is listed once when several appointments belong to it
    Given a trustee has two active appointments that both belong to one USTP office
    When the daily digest runs
    Then the email lists that USTP office once

  Scenario: Ended appointments do not count
    Given a trustee has one active appointment and one appointment that is not active
    When the daily digest runs
    Then the email lists only the USTP office of the active appointment

  Scenario: A trustee with no current appointments shows the office as unknown
    Given a trustee has no active appointments
    When the daily digest runs
    Then the email says the office is unknown

  Scenario: The email lists the trustee's chapters
    Given a trustee has appointments in chapters 7 and 13
    When the daily digest runs
    Then the email lists chapters 7 and 13

  Scenario: Changing only chapters or appointments sends nothing
    Given a trustee's appointments or chapters changed during the day
    And the trustee's Zoom information did not change
    When the daily digest runs
    Then no email is sent for that trustee

  # SLICE 3: Net-zero suppression
  # Dependencies: Slice 2
  # User Value: Web authors are not emailed when a day's changes cancel out and there is nothing to update
  Scenario: An item added and removed the same day sends nothing
    Given a trustee had no Zoom passcode at the start of the day
    And a passcode was added and then removed during the day
    When the daily digest runs
    Then no email is sent for that trustee

  Scenario: An item changed and changed back sends nothing
    Given a trustee's meeting ID was changed from "A" to "B" and back to "A" during the day
    When the daily digest runs
    Then no email is sent for that trustee

  Scenario: One item cancelling out does not hide another item's change
    Given a trustee's meeting ID was changed and changed back during the day
    And the trustee's phone was changed during the day
    When the daily digest runs
    Then the email shows the phone as changed
    And the email does not show the meeting ID as changed
