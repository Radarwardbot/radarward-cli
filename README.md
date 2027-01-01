# Radarward CLI

[![CI](https://github.com/Radarwardbot/radarward-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/Radarwardbot/radarward-cli/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 18+](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)

Check any website from your terminal: on-page SEO, broken links, SSL, security headers and speed. One command, no signup, no API key, no dependencies.

```bash
npx github:Radarwardbot/radarward-cli check example.com
```

On npm 12 or newer, allow packages from Git for this one command:

```bash
npx --allow-git=root github:Radarwardbot/radarward-cli check example.com
```

> The package isn't on npm yet. Until this note is gone, use the commands above and not `npx radarward`.

You need Node.js 18 or newer, and Git.

## Sample output

Real output for `example.com`, taken on 1 January 2027:

```text
radarward  https://example.com/

Check                      Status  Detail
──────────────────────────────────────────────────────────────────────────────────────────────────
SEO
Page title                 ✔ PASS  "Example Domain" (14 characters)
Meta description           ▲ WARN  Missing. Search engines pick a text from the page instead.
Main heading (h1)          ▲ WARN  The page has no h1 heading.
Canonical                  ▲ WARN  Missing. It tells search engines which address is the main one.
Indexing (noindex)         ✔ PASS  No noindex found; search engines may index the page.
robots.txt                 ▲ WARN  Not found (HTTP 404). Crawlers assume everything is allowed.
Sitemap                    ▲ WARN  Not declared in robots.txt and not found at /sitemap.xml.
Broken links               ● INFO  The page has no links to other pages of the site in its HTML.
AI crawler access          ✔ PASS  All 11 checked AI crawlers are allowed by robots.txt.
llms.txt                   ● INFO  Not found. The file is optional.

Security
SSL certificate            ✔ PASS  Valid and trusted, expires on 2027-02-22 (52 days left), issued
                                   by SSL Corporation.
HTTP to HTTPS redirect     ✖ FAIL  http:// does not redirect to https:// (HTTP 200).
Strict-Transport-Security  ✖ FAIL  The header is missing. Browsers may still try the insecure
                                   address first.
Content-Security-Policy    ▲ WARN  The header is missing.
X-Frame-Options            ▲ WARN  Missing, and there is no CSP frame-ancestors. Other sites can
                                   embed the page in a frame.
X-Content-Type-Options     ▲ WARN  The header is missing.
Referrer-Policy            ▲ WARN  The header is missing.
Permissions-Policy         ▲ WARN  The header is missing.

Speed
Server response (TTFB)     ✔ PASS  First byte after 165 ms, 1 KB of HTML.
──────────────────────────────────────────────────────────────────────────────────────────────────
Score: 64/100  (5 passed, 10 warnings, 2 failed, 2 info)

Monitor this 24/7 for free → https://radarward.com/?utm_source=cli&utm_medium=terminal&utm_campaign=check
```

## What does it check?

| Group | Checks |
| --- | --- |
| SEO | Page title, meta description, h1, canonical, noindex (meta tag and `X-Robots-Tag`), robots.txt, sitemap, broken links, AI crawler access in robots.txt, llms.txt |
| Security | SSL certificate and its expiry date, HTTP to HTTPS redirect, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` |
| Speed | Time to first byte and the size of the HTML |

The on-page checks look at the address you enter. To find broken links, the tool opens up to 25 pages of the same site, or up to 50 with `--pages`.

What it doesn't do:

- It doesn't run JavaScript. Titles or links that a script adds later are not seen.
- It doesn't open links to other websites.
- Answers such as 403 or 429 often mean "no robots", so they aren't counted as broken links.
- The speed check is one measurement from your computer, not a full performance test.

## Options

| Option | Meaning | Default |
| --- | --- | --- |
| `--json` | Print the result as JSON | Table |
| `--ci` | Exit with 1 on at least one FAIL. The same as `--fail-on fail` | Off |
| `--fail-on <fail\|warn>` | Exit with 1 on at least one FAIL (`fail`), or on at least one WARN or FAIL (`warn`) | Off |
| `--min-score <0-100>` | Exit with 1 if the score is lower | Off |
| `--pages <1-50>` | Pages to open when looking for broken links. `1` turns it off | `25` |
| `--timeout <ms>` | Time limit per request | `10000` |
| `--no-color` | Turn colors off. The `NO_COLOR` variable works too | Colors in a terminal |
| `-h`, `--help` and `-v`, `--version` | Show the help or the version | |

| Exit code | Meaning |
| --- | --- |
| `0` | The check ran and no condition was met |
| `1` | `--ci`, `--fail-on` or `--min-score` was met |
| `2` | Wrong usage, or the site could not be checked |

## In CI

```bash
npx --yes github:Radarwardbot/radarward-cli check https://staging.example.com --ci --min-score 80
```

With npm 12 or newer, add `--allow-git=root` after `--yes`.

On GitHub, [radarward-action](https://github.com/Radarwardbot/radarward-action) ([GitHub Marketplace](https://github.com/marketplace/actions/radarward-site-check)) does the same and can write the result as a pull request comment.

## JSON

```json
{
  "url": "https://example.com/",
  "checkedAt": "2027-01-01T15:10:00.000Z",
  "score": 64,
  "summary": { "pass": 5, "warn": 10, "fail": 2, "info": 2 },
  "checks": [
    {
      "id": "https-redirect",
      "group": "security",
      "status": "fail",
      "title": "HTTP to HTTPS redirect",
      "detail": "http:// does not redirect to https:// (HTTP 200)."
    }
  ]
}
```

Use `id` and `status` in your code; `title` and `detail` are meant for people and can change. Many checks also have a `data` object, for example the list of broken links with the page each one was found on. If the site could not be checked, `score` is `null` and there is an `error` object.

The same check works from code:

```js
import { buildReport, checkSite } from 'radarward';

const report = buildReport(await checkSite('example.com', { pages: 10 }));
```

## Score

PASS earns all points of a check, WARN half and FAIL none; INFO is left out. The weights are in [src/score.js](src/score.js). The score is a quick overview. A site with `noindex` can score well and still be missing from search, so read the FAIL lines first.

## Privacy

Requests go from your computer straight to the site you check. Nothing is sent to Radarward, and there is no tracking. The tool only sends normal GET requests, follows robots.txt when it opens further pages, and skips links that look like sign-out or cart actions.

## The CLI and Radarward

The CLI looks once and forgets. [Radarward](https://radarward.com/?utm_source=github&utm_medium=readme&utm_campaign=cli) keeps watching: uptime checks, scheduled scans, history, alerts and AI search visibility. The free plan covers one site. If you only want to look now and then, this tool is enough.

To ask Claude or Cursor about your monitored sites, connect the [MCP server](https://github.com/Radarwardbot/radarward-mcp). You sign in with your Radarward account, without a key. All the ways to start are in [Get started in 2 minutes](https://radarward.com/api-docs#quickstart).

## Development

```bash
git clone https://github.com/Radarwardbot/radarward-cli.git
cd radarward-cli
npm test
```

There is nothing to install or build. The tests use local servers and need `openssl`. Issues and pull requests are welcome.

## Support and security

Found a bug? Open an issue in this repository. For a vulnerability, follow the [security policy](https://github.com/Radarwardbot/radarward/blob/main/SECURITY.md) instead of opening a public issue. Other ways to reach us are in [Support](https://github.com/Radarwardbot/radarward/blob/main/SUPPORT.md).

## License

[MIT](LICENSE)
