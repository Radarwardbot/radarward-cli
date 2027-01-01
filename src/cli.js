import { CheckError, checkSite } from './run.js';
import { buildErrorReport, buildReport, errorMessage } from './report.js';
import { ctaText, renderTable, safeForActions, supportsColor, supportsUnicode } from './render.js';
import { messages as t } from './messages.js';
import { failure } from './score.js';
import { DEFAULT_PAGES, MAX_PAGES } from './links.js';
import { VERSION } from './version.js';

const FLAGS = { '--json': 'json', '--ci': 'ci', '--no-color': 'noColor', '--help': 'help', '-h': 'help', '--version': 'version', '-v': 'version' };
const VALUES = {
  '--fail-on': 'failOn', '--min-score': 'minScore', '--pages': 'pages', '--timeout': 'timeout',
};

/** @returns {{options: object, errors: [string, ...string[]][]}} */
export function parseArgs(argv) {
  const options = { failOn: null, minScore: null, pages: DEFAULT_PAGES, timeout: 10000, sites: [] };
  const errors = [];
  for (let i = 0; i < argv.length; i++) {
    const [, name, inline] = argv[i].match(/^(--[^=]+)=(.*)$/s) ?? [null, argv[i]];
    if (name in FLAGS && inline === undefined) options[FLAGS[name]] = true;
    else if (name in VALUES) options[VALUES[name]] = inline ?? argv[++i] ?? '';
    else if (name.startsWith('-')) errors.push(['unknown', name]);
    else options.sites.push(name);
  }
  // `radarward example.com` works too; a bare word other than "check" is a typo, not a site.
  if (options.sites[0] === 'check') options.sites.shift();
  else if (/^[a-z-]+$/i.test(options.sites[0] ?? '') && options.sites[0] !== 'localhost') errors.push(['command', options.sites[0]]);
  options.failOn ??= options.ci ? 'fail' : 'none';
  if (!['none', 'fail', 'warn'].includes(options.failOn)) errors.push(['value', '--fail-on', 'fail, warn']);
  const timeout = Number(options.timeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 600000) errors.push(['value', '--timeout', t.positive]);
  options.timeout = timeout;
  const whole = (name, flag, min, max, text) => {
    if (options[name] === null) return;
    const value = /^\d+$/.test(options[name]) ? Number(options[name]) : NaN;
    if (!(value >= min && value <= max)) errors.push(['value', flag, text]);
    options[name] = value;
  };
  whole('pages', '--pages', 1, MAX_PAGES, t.pages);
  whole('minScore', '--min-score', 0, 100, t.scoreRange);
  if (options.sites.length !== 1) errors.push(['one']);
  return { options, errors };
}

/** Never throws for a site that cannot be checked: returns a report with `error` instead. */
export async function createReport(site, { timeout, pages }) {
  try {
    return { report: buildReport(await checkSite(site, { timeout, pages })) };
  } catch (err) {
    const error = err instanceof CheckError ? err : new CheckError('internal', { message: String(err?.message ?? err) });
    return { report: buildErrorReport(site, error), error };
  }
}

/** Runs the command and returns the exit code. */
export async function main(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  const { options, errors } = parseArgs(argv);
  const unicode = supportsUnicode(env);
  const cta = ctaText(unicode);

  if (options.help) {
    stdout.write(`${t.help}\n${cta}\n`);
    return 0;
  }
  if (options.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (errors.length) {
    const [key, ...params] = errors[0];
    stderr.write(`${t.error}: ${t.usage[key](...params)}\n${t.usage.hint}\n`);
    return 2;
  }

  const { report, error } = await createReport(options.sites[0], options);
  if (options.json) {
    stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (error) {
    stderr.write(safeForActions(`${t.error}: ${errorMessage(error)}\n\n${cta}\n`, env));
  } else {
    const color = !options.noColor && supportsColor(stdout, env);
    stdout.write(`${renderTable(report, { color, unicode, width: stdout.columns || 100 })}\n`);
  }
  if (error) return 2;
  const reason = failure(report, options);
  if (reason === 'score') stderr.write(`${t.belowScore(report.score, options.minScore)}\n`);
  return reason ? 1 : 0;
}
