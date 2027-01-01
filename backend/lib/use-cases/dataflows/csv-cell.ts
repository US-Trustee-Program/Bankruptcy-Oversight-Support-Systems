// A cell starting with one of these is read as a formula by spreadsheet software.
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Quotes a value for a CSV file, and stops spreadsheet software from running it as a formula. */
export function csvCell(value: string | undefined): string {
  const text = value ?? '';
  const safe = FORMULA_PREFIX.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
