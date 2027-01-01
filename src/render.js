import { messages as t } from './messages.js';
import { GROUPS } from './score.js';

const COLORS = { pass: 32, warn: 33, fail: 31, info: 36 };
const SYMBOLS = {
  unicode: { pass: '✔', warn: '▲', fail: '✖', info: '●', line: '─', arrow: '→' },
  ascii: { pass: '+', warn: '!', fail: 'x', info: 'i', line: '-', arrow: '->' },
};

/** The classic Windows console often lacks these symbols, so use them only where they are known to work. */
export function supportsUnicode(env = process.env, platform = process.platform) {
  if (platform !== 'win32') return env.TERM !== 'linux' && env.TERM !== 'dumb';
  return Boolean(env.WT_SESSION || env.CI || env.ConEmuTask || env.TERM_PROGRAM === 'vscode' || /^(xterm|alacritty)/.test(env.TERM ?? ''));
}

export function supportsColor(stream, env = process.env) {
  if (env.NO_COLOR) return false;
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY) && env.TERM !== 'dumb';
}

function wrap(text, width) {
  const lines = [''];
  for (let word of text.split(' ')) {
    const last = lines.length - 1;
    if (lines[last] && lines[last].length + 1 + word.length > width) lines.push('');
    else if (lines[last]) lines[last] += ' ';
    while (word.length > width) {
      const room = width - lines.at(-1).length;
      lines[lines.length - 1] += word.slice(0, room);
      word = word.slice(room);
      lines.push('');
    }
    lines[lines.length - 1] += word;
  }
  return lines;
}

export function renderTable(report, { color = false, unicode = true, width = 100 } = {}) {
  const sym = unicode ? SYMBOLS.unicode : SYMBOLS.ascii;
  const paint = (code, text) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
  const col1 = Math.max(t.columns.check.length, ...report.checks.map((c) => c.title.length));
  const col2 = 2 + Math.max(t.columns.status.length - 2, ...Object.values(t.statuses).map((s) => s.length));
  const col3 = Math.max(24, Math.min(width, 140) - col1 - col2 - 6);
  const rule = `  ${sym.line.repeat(col1 + col2 + col3 + 4)}`;

  const out = ['', `  ${paint(1, `radarward  ${report.url}`)}`, ''];
  out.push(`  ${paint(1, `${t.columns.check.padEnd(col1)}  ${t.columns.status.padEnd(col2)}  ${t.columns.detail}`)}`, rule);
  let group;
  for (const check of report.checks) {
    if (check.group !== group) {
      if (group) out.push('');
      group = check.group;
      out.push(`  ${paint(1, t.groups[group])}`);
    }
    const status = `${sym[check.status]} ${t.statuses[check.status]}`.padEnd(col2);
    wrap(check.detail, col3).forEach((line, i) => {
      out.push(
        i === 0
          ? `  ${check.title.padEnd(col1)}  ${paint(COLORS[check.status], status)}  ${line}`
          : `  ${' '.repeat(col1 + col2 + 4)}${line}`,
      );
    });
  }
  const scoreColor = report.score >= 80 ? 32 : report.score >= 50 ? 33 : 31;
  out.push(rule, `  ${paint(1, `${t.score}:`)} ${paint(scoreColor, `${report.score}/100`)}  (${t.counts(report.summary)})`);
  out.push('', `  ${paint(36, ctaText(unicode))}`, '');
  return safeForActions(out.join('\n'));
}

export const ctaText = (unicode) => (unicode ? t.cta : t.cta.replace('→', '->'));

/** In GitHub Actions, text from the checked site must not be read as a workflow command. */
export const safeForActions = (text, env = process.env) =>
  env.GITHUB_ACTIONS ? text.replace(/::/g, ': :').replace(/##\[/g, '# #[') : text;

const ICONS = { pass: '✅', warn: '⚠️', fail: '❌', info: 'ℹ️' };
const escapeMd = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_[\]|~@]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Markdown for the GitHub Actions job summary. */
export function renderMarkdown(report) {
  const head = `### Radarward site check: ${escapeMd(report.url)}\n\n`;
  if (report.error) return `${head}❌ ${escapeMd(report.error.message)}\n\n${report.cta}\n`;
  const row = (c) => `| ${escapeMd(c.title)} | ${ICONS[c.status]} ${t.statuses[c.status]} | ${escapeMd(c.detail)} |`;
  const sections = Object.keys(GROUPS).map((name) => {
    const rows = report.checks.filter((c) => c.group === name).map(row);
    return `#### ${t.groups[name]}\n\n| ${t.columns.check} | ${t.columns.status} | ${t.columns.detail} |\n| --- | --- | --- |\n${rows.join('\n')}\n`;
  });
  return `${head}**${t.score}: ${report.score}/100** (${t.counts(report.summary)})\n\n${sections.join('\n')}\n${report.cta}\n`;
}
