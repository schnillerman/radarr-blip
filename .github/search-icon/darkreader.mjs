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
  // Change the setting the way the popup does, without reloading the extension.
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/ui/popup/index.html`);
  await popup.evaluate((value) => chrome.runtime.sendMessage(
    { type: 'ui-bg-change-settings', data: { detectDarkTheme: value, enabled: true } }), detect);
  await new Promise((r) => setTimeout(r, 2000));
  const stored = await popup.evaluate(async () => ({
    local: await chrome.storage.local.get(['detectDarkTheme', 'enabled']),
    sync: await chrome.storage.sync.get(['detectDarkTheme', 'enabled']),
  }));
  // Control: a plain white page must be changed, otherwise the extension is not active.
  const control = await context.newPage();
  await control.goto('http://localhost:7879/');
  await control.waitForTimeout(4000);
  const active = await control.evaluate(() => document.querySelectorAll('style.darkreader').length);
  report.push({ detect, scheme, controlStyles: active });
  await control.close();
  await popup.close();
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
