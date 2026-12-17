// Saves hero.html as docs/hero.png, at twice its size so it stays sharp on
// high-density screens. Run `node brand/hero/render.ts` from the repo's root.
// Set CHROME to the browser's path if it isn't in one of the usual places.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const places = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const chrome = places.find((place) => place && existsSync(place));
if (!chrome) {
  throw new Error("Chrome wasn't found. Set CHROME to its path.");
}

const page = pathToFileURL(fileURLToPath(new URL('hero.html', import.meta.url)));
const image = fileURLToPath(new URL('../../docs/hero.png', import.meta.url));

execFileSync(chrome, [
  '--headless',
  '--disable-gpu',
  '--hide-scrollbars',
  '--allow-file-access-from-files',
  '--force-device-scale-factor=2',
  '--window-size=1280,400',
  '--virtual-time-budget=2000',
  `--screenshot=${image}`,
  page.href,
]);
console.log(`Saved ${image}`);
