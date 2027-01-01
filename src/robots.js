// robots.txt parsing and matching according to RFC 9309 (and Google's documentation).

const MAX_SIZE = 500 * 1024;

/** @returns {{groups: {agents: string[], rules: {allow: boolean, path: string}[]}[], sitemaps: string[]}} */
export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let group = null;
  let collectingAgents = false;

  for (const rawLine of text.slice(0, MAX_SIZE).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, '');
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (!collectingAgents) {
        group = { agents: [], rules: [] };
        groups.push(group);
        collectingAgents = true;
      }
      // Only the product token counts: "Googlebot/2.1" is "googlebot".
      const token = value.match(/^[^\s/]+/)?.[0].toLowerCase();
      if (token) group.agents.push(token);
    } else if (key === 'allow' || key === 'disallow') {
      collectingAgents = false;
      // An empty value matches nothing. Rules before the first user-agent line are ignored.
      if (group && value) group.rules.push({ allow: key === 'allow', path: value });
    } else if (key === 'sitemap' && value) {
      sitemaps.push(value);
    }
  }
  return { groups, sitemaps };
}

/** Rules for a crawler: all groups naming it, otherwise all "*" groups. */
export function rulesFor(robots, agent) {
  const name = agent.toLowerCase();
  const own = robots.groups.filter((g) => g.agents.includes(name));
  const groups = own.length ? own : robots.groups.filter((g) => g.agents.includes('*'));
  return groups.flatMap((g) => g.rules);
}

const normalize = (path) =>
  path
    .replace(/[^\x21-\x7e]+/g, (s) => encodeURIComponent(s.toWellFormed?.() ?? s))
    .replace(/%[0-9a-f]{2}/gi, (s) => s.toUpperCase());

/** Prefix match with "*" (any characters) and a final "$" (end of the path). Linear, no regex. */
export function pathMatches(path, pattern) {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  if (parts.length === 1) return !anchored || pos === path.length;

  const last = parts.pop();
  for (const part of parts.slice(1)) {
    const found = path.indexOf(part, pos);
    if (found < 0) return false;
    pos = found + part.length;
  }
  if (anchored) return path.length - last.length >= pos && path.endsWith(last);
  return path.indexOf(last, pos) >= 0;
}

/** Longest matching rule wins; Allow wins a tie; no matching rule means allowed. */
export function isAllowed(robots, agent, path = '/') {
  const target = normalize(path);
  let best = { allow: true, length: -1 };
  for (const rule of rulesFor(robots, agent)) {
    const pattern = normalize(rule.path);
    if (!pathMatches(target, pattern)) continue;
    if (pattern.length > best.length || (pattern.length === best.length && rule.allow)) {
      best = { allow: rule.allow, length: pattern.length };
    }
  }
  return best.allow;
}
