/** Points per check; they add up to 100. */
export const WEIGHTS = {
  title: 8,
  description: 4,
  h1: 4,
  canonical: 5,
  indexing: 12,
  robots: 6,
  sitemap: 5,
  links: 8,
  'ai-crawlers': 2,
  'llms-txt': 0,
  ssl: 14,
  'https-redirect': 8,
  hsts: 5,
  csp: 4,
  'x-frame-options': 4,
  'x-content-type-options': 4,
  'referrer-policy': 2,
  'permissions-policy': 1,
  ttfb: 4,
};

/** Sections of the report, in order. */
export const GROUPS = {
  seo: ['title', 'description', 'h1', 'canonical', 'indexing', 'robots', 'sitemap', 'links', 'ai-crawlers', 'llms-txt'],
  security: ['ssl', 'https-redirect', 'hsts', 'csp', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'],
  speed: ['ttfb'],
};
export const groupOf = (id) => Object.keys(GROUPS).find((name) => GROUPS[name].includes(id));

const EARNED = { pass: 1, warn: 0.5, fail: 0 };

/** Pass earns all points, warn half, fail none. Info is left out of the calculation. */
export function scoreOf(checks) {
  let earned = 0;
  let possible = 0;
  for (const { id, status } of checks) {
    if (!(status in EARNED)) continue;
    possible += WEIGHTS[id];
    earned += WEIGHTS[id] * EARNED[status];
  }
  // Rounded down: 100 means that nothing is left to improve.
  return possible ? Math.floor((earned / possible) * 100) : 0;
}

export function countsOf(checks) {
  const counts = { pass: 0, warn: 0, fail: 0, info: 0 };
  for (const { status } of checks) counts[status]++;
  return counts;
}

/** Why the process should exit with 1: 'level', 'score' or null. */
export function failure({ score, summary }, { failOn, minScore }) {
  if ((failOn === 'fail' && summary.fail > 0) || (failOn === 'warn' && summary.fail + summary.warn > 0)) return 'level';
  return minScore !== null && score < minScore ? 'score' : null;
}
