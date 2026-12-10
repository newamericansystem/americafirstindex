import { toMapDistKey } from './districts.js';

/**
 * Parse a single CSV line, respecting double-quoted fields ("" is an escaped quote).
 * Fields cannot span lines.
 * @param {string} line
 * @returns {string[]}
 */
export function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

/** Lower-cased CSV header → RatingRow field. */
const COLUMNS = {
  district: 'district',
  role: 'role',
  immigration: 'immigration',
  economy: 'economy',
  social: 'social',
  foreign: 'foreign',
  aggregate: 'aggregate',
  adjustment: 'adjustment',
  final: 'final',
};
const REQUIRED = ['district', 'final'];

const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/** Blank or "-" → null; otherwise a finite decimal or an error message. */
function parseDecimal(raw, { min, max }) {
  if (raw === '' || raw === '-') return { value: null };
  if (!DECIMAL.test(raw)) return { error: `"${raw}" is not a number` };
  const value = Number(raw);
  if (value < min || value > max) return { error: `${raw} is outside ${min}–${max}` };
  return { value };
}

function parseScore(raw) {
  if (raw === '') return { value: null };
  if (!/^\d+$/.test(raw)) return { error: `"${raw}" is not a whole number` };
  const value = Number(raw);
  if (value > 100) return { error: `${raw} is outside 0–100` };
  return { value };
}

/**
 * Parse a House ratings CSV (`District,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final`).
 * Line numbers are 1-based physical lines, so they match what an editor shows.
 * @param {string} text
 * @returns {import('./index.d.ts').RatingsCsvResult}
 */
export function parseRatingsCsv(text) {
  /** @type {import('./index.d.ts').RatingRow[]} */
  const rows = [];
  const errors = [];
  const warnings = [];

  const lines = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((content, i) => ({ line: i + 1, content }))
    .filter((l) => l.content.trim() !== '');

  const header = lines.shift();
  if (!header) {
    errors.push({ line: 1, message: 'File is empty' });
    return { rows, errors, warnings };
  }

  const headers = parseCsvLine(header.content).map((h) => h.trim());
  /** @type {Record<string, number>} */
  const index = {};
  headers.forEach((h, i) => {
    const field = COLUMNS[h.toLowerCase()];
    if (!field) {
      warnings.push({ line: header.line, message: `Unknown column "${h}" ignored` });
    } else if (field in index) {
      errors.push({ line: header.line, message: `Duplicate column "${h}"` });
    } else {
      index[field] = i;
    }
  });
  for (const field of REQUIRED) {
    if (!(field in index)) errors.push({ line: header.line, message: `Missing required column "${field === 'district' ? 'District' : 'Final'}"` });
  }
  if (errors.length) return { rows, errors, warnings };
  if (lines.length === 0) {
    errors.push({ line: header.line, message: 'No rating rows found' });
    return { rows, errors, warnings };
  }

  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const { line, content } of lines) {
    const cells = parseCsvLine(content).map((c) => c.trim());
    if (cells.length !== headers.length) {
      errors.push({ line, message: `Expected ${headers.length} columns, found ${cells.length} (quote values that contain commas)` });
      continue;
    }
    const cell = (field) => (field in index ? cells[index[field]] : '');
    const fail = (message) => errors.push({ line, message });

    const district = cell('district');
    const distKey = toMapDistKey(district);
    if (!distKey) {
      fail(`Invalid district "${district}"`);
      continue;
    }
    if (seen.has(distKey)) {
      fail(`Duplicate district ${distKey} (first on line ${seen.get(distKey)})`);
      continue;
    }
    seen.set(distKey, line);

    let ok = true;
    const take = (field, result) => {
      if ('error' in result) {
        fail(`${field[0].toUpperCase()}${field.slice(1)}: ${result.error}`);
        ok = false;
        return null;
      }
      return result.value;
    };

    const row = {
      line,
      distKey,
      role: cell('role') || null,
      immigration: take('immigration', parseScore(cell('immigration'))),
      economy: take('economy', parseScore(cell('economy'))),
      social: take('social', parseScore(cell('social'))),
      foreign: take('foreign', parseScore(cell('foreign'))),
      aggregate: take('aggregate', parseDecimal(cell('aggregate'), { min: 0, max: 1 })),
      adjustment: take('adjustment', parseDecimal(cell('adjustment'), { min: -1, max: 1 })),
      final: take('final', parseDecimal(cell('final'), { min: 0, max: 1 })),
    };
    if (ok) rows.push(row);
  }

  return { rows, errors, warnings };
}
