import type { ColumnDesignation } from '../types/origin';

/**
 * Matches integer strings with leading zeros such as "001", "007", "-0012",
 * while NOT matching "0", "-0", "0.5", "-0.05", or "0e2".
 */
const LEADING_ZERO_TEXT_RE = /^[+-]?0\d+$/;

/**
 * Strict finite scientific/decimal numeric syntax (rejects hex/octal/binary/Infinity/blank).
 */
const SCIENTIFIC_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseRepresentableNumber(text: string): number | null {
  if (!SCIENTIFIC_NUMBER_RE.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || (/^[+-]?\d+$/.test(text) && !Number.isSafeInteger(value))) return null;
  if (value === 0 && /[1-9]/.test(text.split(/[eE]/)[0])) return null;
  return value;
}

/**
 * Parse a cell value committed by the user on blur / Enter in OriginWorkbookView.
 * Preserves decimals, scientific notation, leading-zero text IDs ("001"),
 * Label columns as text, and distinguishes empty string "" vs missing null.
 */
export function parseEditedCellValue(
  raw: string,
  previousValue: number | string | null | undefined,
  designation: ColumnDesignation
): number | string | null {
  if (raw === '') {
    return previousValue === '' ? '' : null;
  }

  if (designation === 'Label') {
    return raw;
  }

  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }

  if (LEADING_ZERO_TEXT_RE.test(trimmed)) {
    return raw;
  }

  const num = parseRepresentableNumber(trimmed);
  if (num !== null) return num;

  return raw;
}

/**
 * Parse a cell value pasted from TSV/CSV clipboard or imported from tabular files.
 * Empty cells and Origin missing-value sentinel "--" become null; leading-zero text
 * IDs ("001") stay strings.
 */
export function parseTabularCellValue(
  raw: string | number | boolean | null | undefined,
  designation: ColumnDesignation = 'Y'
): number | string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'boolean') {
    return String(raw);
  }

  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '--') {
    return null;
  }

  if (designation === 'Label' || LEADING_ZERO_TEXT_RE.test(trimmed)) {
    return raw;
  }

  const num = parseRepresentableNumber(trimmed);
  if (num !== null) return num;

  return raw;
}

/** RFC-4180 CSV field escaping. */
export function formatCsvCell(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (text.includes(',') || text.includes('"') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}
