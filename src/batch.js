// Bulk trial import: parse and validate a whole batch before anything is written.
// Accepts CSV (header params,dataWindow,sharpeAnn,observations,tradeCount,costsIncluded, any order)
// or a JSON array of trial objects. All-or-nothing: any bad row rejects the batch.
// Pure: no storage, no I/O.

import { parseTrial, ValidationError } from './service.js';

export const BATCH_MAX_ROWS = 1000;
export const BATCH_MAX_CHARS = 500_000;
export const TRIAL_COLUMNS = ['params', 'dataWindow', 'sharpeAnn', 'observations', 'tradeCount', 'costsIncluded'];
const MAX_REPORTED = 20;

export class BatchValidationError extends ValidationError {
  constructor(errors) {
    const shown = errors.slice(0, MAX_REPORTED).map((e) => e.message);
    const more = errors.length > MAX_REPORTED ? ` …and ${errors.length - MAX_REPORTED} more.` : '';
    super(`Nothing was imported. Fix ${errors.length === 1 ? 'this error' : `these ${errors.length} errors`} and import again: ${shown.join(' ')}${more}`);
    this.errors = errors;
  }
}

/**
 * Minimal RFC 4180 CSV reader. Returns records with the physical line number each starts on.
 * Quoted fields may contain commas, doubled quotes and newlines.
 */
export function readCsv(text) {
  const records = [];
  let field = '';
  let fields = [];
  let line = 1;
  let startLine = 1;
  let inQuotes = false;
  let quotedField = false;
  const endField = () => { fields.push(quotedField ? field : field.trim()); field = ''; quotedField = false; };
  const endRecord = () => {
    endField();
    if (!(fields.length === 1 && fields[0] === '')) records.push({ line: startLine, fields });
    fields = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.trim() === '') { inQuotes = true; quotedField = true; field = ''; continue; }
    if (ch === ',') { endField(); continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { endRecord(); line++; startLine = line; continue; }
    field += ch;
  }
  if (inQuotes) throw new BatchValidationError([{ line: startLine, message: `Line ${startLine}: a quoted field is never closed.` }]);
  if (field !== '' || fields.length) endRecord();
  return records;
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0']);

/** Strict boolean for imports: a typo must not silently become "costs not included". */
function strictBool(value) {
  if (value === true || value === false) return value;
  const s = String(value ?? '').trim().toLowerCase();
  if (TRUE_WORDS.has(s)) return true;
  if (FALSE_WORDS.has(s)) return false;
  throw new ValidationError('Costs included must be true or false.');
}

function validateRow(raw, where, errors) {
  try {
    const costsIncluded = strictBool(raw.costsIncluded);
    return parseTrial({ ...raw, costsIncluded });
  } catch (e) {
    if (!(e instanceof ValidationError)) throw e;
    errors.push({ ...where, message: `${where.label}: ${e.message}` });
    return null;
  }
}

function fromCsv(text) {
  const records = readCsv(text);
  if (!records.length) throw new BatchValidationError([{ line: 1, message: 'The CSV is empty.' }]);
  const [header, ...rows] = records;
  const cols = header.fields.map((f) => f.trim());
  const errors = [];
  const missing = TRIAL_COLUMNS.filter((c) => !cols.includes(c));
  const unknown = cols.filter((c) => !TRIAL_COLUMNS.includes(c));
  const dupes = cols.filter((c, i) => cols.indexOf(c) !== i);
  if (missing.length || unknown.length || dupes.length) {
    const parts = [];
    if (missing.length) parts.push(`missing ${missing.join(', ')}`);
    if (unknown.length) parts.push(`unknown ${unknown.join(', ')}`);
    if (dupes.length) parts.push(`repeated ${dupes.join(', ')}`);
    throw new BatchValidationError([{ line: header.line, message: `Line ${header.line}: the header must be ${TRIAL_COLUMNS.join(',')} (${parts.join('; ')}).` }]);
  }
  if (!rows.length) throw new BatchValidationError([{ line: header.line, message: 'The CSV has a header but no trial rows.' }]);
  if (rows.length > BATCH_MAX_ROWS) {
    throw new BatchValidationError([{ line: rows[BATCH_MAX_ROWS].line, message: `At most ${BATCH_MAX_ROWS} rows per import; this has ${rows.length}. Split it into several imports.` }]);
  }
  const trials = rows.map((r, i) => {
    const where = { line: r.line, row: i + 1, label: `Line ${r.line}` };
    if (r.fields.length !== cols.length) {
      errors.push({ ...where, message: `Line ${r.line}: expected ${cols.length} values, found ${r.fields.length}.` });
      return null;
    }
    const raw = Object.fromEntries(cols.map((c, j) => [c, r.fields[j]]));
    return validateRow(raw, where, errors);
  });
  if (errors.length) throw new BatchValidationError(errors);
  return trials;
}

function fromJson(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) {
    throw new BatchValidationError([{ item: 0, message: 'The trials are not valid JSON.' }]);
  }
  if (!Array.isArray(data)) throw new BatchValidationError([{ item: 0, message: 'JSON trials must be an array of trial objects.' }]);
  if (!data.length) throw new BatchValidationError([{ item: 0, message: 'The trial list is empty.' }]);
  if (data.length > BATCH_MAX_ROWS) {
    throw new BatchValidationError([{ item: BATCH_MAX_ROWS + 1, message: `At most ${BATCH_MAX_ROWS} trials per call; this has ${data.length}. Split it into several calls.` }]);
  }
  const errors = [];
  const trials = data.map((raw, i) => {
    const where = { item: i + 1, row: i + 1, label: `Trial ${i + 1}` };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push({ ...where, message: `Trial ${i + 1}: must be an object with ${TRIAL_COLUMNS.join(', ')}.` });
      return null;
    }
    return validateRow(raw, where, errors);
  });
  if (errors.length) throw new BatchValidationError(errors);
  return trials;
}

/** Parse and validate a batch (CSV text, JSON array text, or an array). Throws BatchValidationError. */
export function parseTrialBatch(input) {
  if (Array.isArray(input)) return fromJson(JSON.stringify(input));
  const text = String(input ?? '');
  if (!text.trim()) throw new BatchValidationError([{ line: 1, message: 'Paste a CSV with a header row, or pass a JSON array of trials.' }]);
  if (text.length > BATCH_MAX_CHARS) {
    throw new BatchValidationError([{ line: 1, message: `The import is too large (${text.length} characters; at most ${BATCH_MAX_CHARS}).` }]);
  }
  return text.trim().startsWith('[') ? fromJson(text.trim()) : fromCsv(text.replace(/^﻿/, ''));
}
