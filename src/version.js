import { readFileSync } from 'node:fs';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
export const PRODUCT = 'radarward-cli';
export const USER_AGENT = `${PRODUCT}/${VERSION} (+https://github.com/Radarwardbot/radarward-cli)`;
