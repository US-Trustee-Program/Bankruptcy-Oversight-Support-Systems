/**
 * HTML template for the trustee change notification email.
 *
 * Inline string constant (rather than a separate .html asset) so the template
 * survives esbuild bundling without any loader configuration. Designers who
 * need to revise the markup can lift this constant into a scratch .html file,
 * edit, and paste it back.
 *
 * Placeholder grammar (substituted by `compileTrusteeChangeTemplate` via plain
 * string `.replace()`):
 *
 *   {{trustee_name}}            — escaped trustee display name
 *   {{chapter_line}}            — pre-rendered <p> line naming the chapter(s)
 *                                 the change pertains to, or empty string if
 *                                 no chapters are known
 *   {{appointment_info_rows}}   — pre-rendered <tr> rows for the Appointment
 *                                 Information section, or empty string if no
 *                                 appointment-section fields changed
 *   {{meeting_info_rows}}       — pre-rendered <tr> rows for the 341 Meeting
 *                                 Information section, or empty string if no
 *                                 meeting-section fields changed
 *
 *   {{author_name}}              — escaped editing user's display name
 *   {{author_email_display}}     — " (email)" with parens, or empty string
 *   {{timestamp}}                — ISO 8601 UTC timestamp of the change
 *   {{profile_link}}             — full URL to the trustee profile page
 *
 * The grammar is intentionally simple — no logic, no loops; the compiler
 * handles all conditional rendering (omitting sections when data is absent).
 *
 * Ported from the prototype at commit 11ea9cc25
 * (backend/trustee-change-notification.html).
 */
export const TRUSTEE_CHANGE_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Trustee Information Change</title>
</head>
<body style="margin: 0; padding: 0; font-family: Arial, sans-serif; font-size: 14px; line-height: 1.4; color: #000000;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin: 0; padding: 0;">
        <tr>
            <td style="padding: 20px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="max-width: 800px; margin: 0 auto;">

                    <!-- Header Text -->
                    <tr>
                        <td style="padding-bottom: 20px;">
                            <p style="margin: 0; font-size: 14px; color: #000000;">Trustee {{trustee_name}}'s information has changed.</p>{{chapter_line}}
                        </td>
                    </tr>

                    <!-- Appointment Information Section -->
                    <tr>
                        <td style="padding-bottom: 15px;">
                            <h2 style="margin: 0 0 15px 0; font-size: 16px; font-weight: bold; color: #000000;">Appointment Information</h2>

                            <table role="presentation" cellspacing="0" cellpadding="8" border="0" width="100%" style="border-collapse: collapse;">
                                <!-- Header Row -->
                                <tr>
                                    <th width="200" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: normal; padding: 8px; width: 200px; min-width: 200px; max-width: 200px;">&nbsp;</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">Previous</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">New</th>
                                </tr>
                                {{appointment_info_rows}}
                            </table>
                        </td>
                    </tr>

                    <!-- 341 Meeting Information Section -->
                    <tr>
                        <td style="padding-top: 20px;">
                            <h2 style="margin: 0 0 15px 0; font-size: 16px; font-weight: bold; color: #000000;">341 Meeting Information</h2>

                            <table role="presentation" cellspacing="0" cellpadding="8" border="0" width="100%" style="border-collapse: collapse;">
                                <!-- Header Row -->
                                <tr>
                                    <th width="200" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: normal; padding: 8px; width: 200px; min-width: 200px; max-width: 200px;">&nbsp;</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">Previous</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">New</th>
                                </tr>
                                {{meeting_info_rows}}
                            </table>
                        </td>
                    </tr>

                    {{author_section}}

                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;

/**
 * HTML template for the daily digest (CAMS-989, CAMS-990): the trustee's whole Zoom and
 * public contact entry, sent when either changed, with the previous value of each item
 * that changed.
 *
 *   {{trustee_name}}          — escaped trustee display name
 *   {{day}}                   — MM/DD/YYYY, the Eastern day the changes were made
 *   {{zoom_rows}}             — pre-rendered <tr> rows, one per Zoom item
 *   {{public_contact_rows}}   — pre-rendered <tr> rows, one per public contact item
 *   {{profile_link_section}}  — pre-rendered profile link row, or empty string
 */
export const TRUSTEE_ZOOM_DIGEST_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Local Section 341 Meeting Information Change</title>
</head>
<body style="margin: 0; padding: 0; font-family: Arial, sans-serif; font-size: 14px; line-height: 1.4; color: #000000;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin: 0; padding: 0;">
        <tr>
            <td style="padding: 20px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="max-width: 800px; margin: 0 auto;">

                    <!-- Header Text -->
                    <tr>
                        <td style="padding-bottom: 20px;">
                            <p style="margin: 0; font-size: 14px; color: #000000;">Trustee {{trustee_name}}'s Local Section 341 meeting information has changed.</p>
                            <p style="margin: 4px 0 0 0; font-size: 14px; color: #000000;">Changes made on {{day}} (Eastern time).</p>
                            <p style="margin: 4px 0 0 0; font-size: 14px; color: #000000;">Offices: {{offices}}</p>
                            <p style="margin: 4px 0 0 0; font-size: 14px; color: #000000;">Chapters: {{chapters}}</p>
                        </td>
                    </tr>

                    <!-- 341 Meeting Information Section -->
                    <tr>
                        <td style="padding-bottom: 15px;">
                            <h2 style="margin: 0 0 15px 0; font-size: 16px; font-weight: bold; color: #000000;">341 Meeting Information</h2>

                            <table role="presentation" cellspacing="0" cellpadding="8" border="0" width="100%" style="border-collapse: collapse;">
                                <tr>
                                    <th width="200" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: normal; padding: 8px; width: 200px; min-width: 200px; max-width: 200px;">&nbsp;</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">Current</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">Previous</th>
                                </tr>
                                {{zoom_rows}}
                            </table>
                        </td>
                    </tr>

                    <!-- Public Contact Information Section -->
                    <tr>
                        <td style="padding-top: 20px;">
                            <h2 style="margin: 0 0 15px 0; font-size: 16px; font-weight: bold; color: #000000;">Public Contact Information</h2>

                            <table role="presentation" cellspacing="0" cellpadding="8" border="0" width="100%" style="border-collapse: collapse;">
                                <tr>
                                    <th width="200" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: normal; padding: 8px; width: 200px; min-width: 200px; max-width: 200px;">&nbsp;</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">Current</th>
                                    <th width="50%" style="border-bottom: 1px solid #000000; background-color: #ffffff; text-align: left; font-weight: bold; padding: 8px;">Previous</th>
                                </tr>
                                {{public_contact_rows}}
                            </table>
                        </td>
                    </tr>

                    {{profile_link_section}}

                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
