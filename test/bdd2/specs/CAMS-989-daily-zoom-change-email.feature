# Ticket: CAMS-989
# Beads epic: cams-zi4r4
# Total Slices: 3
Feature: Daily Zoom change email for web authors
  As a USTP web author
  I want one email per trustee per day when that trustee's Zoom information changes
  So that I can update the correct office 341 meeting pages

  Background:
    Given the day is the previous Eastern calendar day, midnight to midnight

  Rule: With the flag on, Zoom changes are emailed once a day instead of on every save

    Background:
      Given the daily Zoom change email feature flag is on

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

    Scenario: An added item shows its current value and no previous value
      Given a trustee had no Zoom passcode at the start of the day
      And a passcode was added during the day
      When the daily digest runs
      Then the email shows the current passcode and "None" as the previous passcode

    Scenario: An edit after midnight goes in the next day's email
      Given a trustee's meeting ID was changed from "A" to "B" during the day
      And it was changed to "C" after midnight Eastern, before the digest ran
      When the daily digest runs
      Then the email shows meeting ID "B" as current and "A" as previous
      And the change to "C" is in the next day's email

    Scenario: The digest does not send twice for the same day
      Given the daily digest already ran for the day
      When the daily digest runs again for the same day
      Then no additional emails are sent

    Scenario: The first run covers only the most recent complete day
      Given the daily digest has never run
      And trustees had Zoom changes on several earlier days
      When the daily digest runs
      Then emails are sent only for changes made on the previous day

    Scenario: Missed days are caught up, oldest first
      Given the daily digest did not run for two days
      And a trustee had a Zoom change on each of those days
      When the daily digest runs
      Then one email is sent for each day, oldest day first

    Scenario: A failed send is retried before any later day
      Given the daily digest could not reach the email service for one trustee
      When the daily digest runs again
      Then that trustee's email is sent
      And no later day's emails are sent until it is

    Scenario: A recipient the email service rejects is not retried
      Given the email service rejected one recipient's copy of a trustee's email
      When the daily digest runs again
      Then that trustee's email is not sent again
      And the day is complete

    Scenario: An email with no mailing list is not retried
      Given no mailing list was found for a trustee's email
      When the daily digest runs again
      Then that trustee's email is not sent again
      And the day is complete

    Scenario: A trustee deleted after the change is skipped
      Given a trustee had a Zoom change during the day
      And the trustee was deleted before the daily digest ran
      When the daily digest runs
      Then no email is sent for that trustee
      And emails for other trustees are still sent

    Scenario: A trustee whose email cannot be built is skipped with an alert
      Given one trustee's record cannot be turned into an email
      When the daily digest runs
      Then no email is sent for that trustee and an alert is logged
      And emails for other trustees are still sent
      And the day is complete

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

    Scenario: The digest waits when the USTP offices cannot be read
      Given the USTP office list cannot be read
      When the daily digest runs
      Then no emails are sent
      And the day is retried on the next run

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

  Rule: With the flag off, the per-save Zoom email still sends

    Background:
      Given the daily Zoom change email feature flag is off

    Scenario: The per-save Zoom email sends and the digest sends nothing
      When a trustee's Zoom information is changed and saved
      Then the existing per-save Zoom email is sent
      And the daily digest sends nothing

    Scenario: Days with the flag off are marked done
      Given the flag was off for several days
      When the flag is turned on and the daily digest runs
      Then no emails are sent for the days the flag was off
