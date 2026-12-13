// Holdout overlap check (F8). Pure date logic, no clock: every date comes from the record.
// A window is two dates: "2021-01-04..2023-12-29", "2021-01 to 2023-12", "2015-2024", "2024/2025".
// A year or a month alone expands to its first day at the start and its last day at the end.

// A month or day must not run into more digits, so "2015-2024" reads as two years.
const TOKEN = /\d{4}(?:-\d{2}(?!\d)(?:-\d{2}(?!\d))?)?/g;
const SEPARATOR = /^\s*(\.\.|to|–|—|-|\/)\s*$/i;
export const WINDOW_EXAMPLE = '2021-01-04..2023-12-29';

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function expand(token, isEnd) {
  const [y, m, d] = token.split('-').map(Number);
  if (m !== undefined && (m < 1 || m > 12)) return null;
  if (d !== undefined && (d < 1 || d > lastDay(y, m))) return null;
  const month = m ?? (isEnd ? 12 : 1);
  const day = d ?? (isEnd ? lastDay(y, month) : 1);
  return `${y}-${pad(month)}-${pad(day)}`;
}

/** { start, end } as YYYY-MM-DD, or null when the text is not exactly two dates in order. */
export function parseWindow(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim();
  const tokens = s.match(TOKEN);
  if (!tokens || tokens.length !== 2) return null;
  const i = s.indexOf(tokens[0]);
  const j = s.indexOf(tokens[1], i + tokens[0].length);
  if (i !== 0 || j + tokens[1].length !== s.length) return null;
  if (!SEPARATOR.test(s.slice(i + tokens[0].length, j))) return null;
  const start = expand(tokens[0], false);
  const end = expand(tokens[1], true);
  if (!start || !end || start > end) return null;
  return { start, end };
}

const dateOf = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : null);

/**
 * Deterministic holdout checks for a candidate. Returns { failures, notes }: each failure is a
 * definitive FAIL reason; notes say what could not be checked.
 *   - the holdout window overlaps the in-sample window;
 *   - the holdout result was entered before the seal;
 *   - the holdout result was entered before its window ended.
 */
export function checkHoldout({ inSampleWindow, holdoutWindow, sealedAt = null, holdoutEnteredAt = null }) {
  const failures = [];
  const notes = [];
  const fit = inSampleWindow ? parseWindow(inSampleWindow) : null;
  const hold = holdoutWindow ? parseWindow(holdoutWindow) : null;

  if (!inSampleWindow) notes.push('No in-sample window recorded, so holdout overlap was not checked.');
  else if (!fit) notes.push(`In-sample window "${inSampleWindow}" is not two dates, so holdout overlap was not checked.`);
  if (holdoutWindow && !hold) notes.push(`Holdout window "${holdoutWindow}" is not two dates, so its dates were not checked.`);

  if (fit && hold && fit.start <= hold.end && hold.start <= fit.end) {
    const from = fit.start > hold.start ? fit.start : hold.start;
    const to = fit.end < hold.end ? fit.end : hold.end;
    failures.push(`Holdout window ${hold.start}..${hold.end} overlaps the in-sample window ${fit.start}..${fit.end} (shared ${from}..${to}). The holdout must be data the strategy was not fitted on.`);
  }
  if (holdoutEnteredAt && sealedAt && holdoutEnteredAt < sealedAt) {
    failures.push(`Holdout result was entered on ${dateOf(holdoutEnteredAt)}, before the criteria were sealed on ${dateOf(sealedAt)}.`);
  }
  if (holdoutEnteredAt && hold && dateOf(holdoutEnteredAt) < hold.end) {
    failures.push(`Holdout result was entered on ${dateOf(holdoutEnteredAt)}, before its window ends on ${hold.end}.`);
  }
  return { failures, notes };
}
