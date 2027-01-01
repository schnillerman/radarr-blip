// Does Dark Reader (with "Detect dark theme") leave Radarr's own dark theme alone?
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

fs.mkdirSync('results-dr', { recursive: true });
const ext = process.env.DR_DIR;
const report = [];
for (const [detect, scheme] of [[false, 'dark'], [true, 'dark'], [true, 'light']]) {
  const context = await chromium.launchPersistentContext('', {
    ...devices['Pixel 7'],
    channel: 'chromium',
    colorScheme: scheme,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await new Promise((r) => setTimeout(r, 5000));
  await worker.evaluate(async (value) => {
    const patch = { detectDarkTheme: value, syncSettings: false };
    await chrome.storage.sync.set(patch);
    await chrome.storage.local.set(patch);
    chrome.runtime.reload();
  }, detect).catch(() => {});
  await new Promise((r) => setTimeout(r, 8000));
  const stored = await (context.serviceWorkers().at(-1)
    ?.evaluate(() => chrome.storage.local.get(['detectDarkTheme', 'enabled'])).catch(() => null));
  for (let load = 1; load <= 3; load++) {
    const page = await context.newPage();
    await page.goto('http://localhost:7878/add/new', { waitUntil: 'networkidle' });
    await page.waitForTimeout(4000);
    const state = await page.evaluate(() => ({
      drStyles: document.querySelectorAll('style.darkreader').length,
      drAttr: document.documentElement.getAttribute('data-darkreader-scheme'),
    }));
    report.push({ detect, scheme, load, stored, ...state });
    await page.locator('[class*="searchContainer"]').last()
      .screenshot({ path: `results-dr/detect-${detect}-${scheme}-${load}.png` });
    await page.close();
  }
  await context.close();
}
console.log(JSON.stringify(report, null, 1));
fs.writeFileSync('results-dr/report.json', JSON.stringify(report, null, 1));
