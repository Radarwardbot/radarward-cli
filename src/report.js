import { messages as t } from './messages.js';
import { countsOf, groupOf, scoreOf } from './score.js';

// Titles and details can contain text sent by the checked site. Control characters
// could otherwise move the cursor or recolor the terminal.
const clean = (text, max = 300) => {
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
};

/** Turns raw results into the public (JSON) report. */
export function buildReport({ url, checkedAt, results }) {
  const checks = results.map(({ id, status, msg: [key, params], data }) => ({
    id,
    group: groupOf(id),
    status,
    title: t.titles[id],
    detail: clean(t.details[key](params)),
    ...(data && { data }),
  }));
  return { url, checkedAt, score: scoreOf(checks), summary: countsOf(checks), checks, cta: t.cta };
}

/** Same shape as a report, for a check that could not run. */
export function buildErrorReport(input, error) {
  return {
    url: input,
    checkedAt: new Date().toISOString(),
    score: null,
    summary: { pass: 0, warn: 0, fail: 0, info: 0 },
    checks: [],
    error: { code: error.code, message: errorMessage(error) },
    cta: t.cta,
  };
}

export const errorMessage = (error) => clean(t.errors[error.code](error.params));
