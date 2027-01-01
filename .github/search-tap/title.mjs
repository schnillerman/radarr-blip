// The "Existing Movies" title must only show while the section has rows or loads.
import { chromium, devices, webkit } from 'playwright';

const { BASE_URL, ENGINE } = process.env;
const engine = ENGINE === 'webkit' ? webkit : chromium;
const device = ENGINE === 'webkit' ? devices['iPhone 13'] : devices['Pixel 7'];
const browser = await engine.launch();
const page = await (await browser.newContext({ ...device, locale: 'en-US' })).newPage();
let failed = false;

for (const [term, expected] of [['qzxvw', 0], ['matrix', 1]]) {
  await page.goto(`${BASE_URL}/`);
  const box = page.locator('input[name="movieSearch"]');
  await box.tap();
  await box.pressSequentially(term, { delay: 80 });
  await page.waitForTimeout(3000);
  const rows = await page.locator('[role="option"]').count();
  const titles = await page.getByText('Existing Movie(s)', { exact: true }).count();
  console.log(`${ENGINE} "${term}": ${rows} rows, ${titles} "Existing Movie(s)" title(s), expected ${expected}`);
  failed ||= titles !== expected || rows === 0;
}

await browser.close();
process.exit(failed ? 1 : 0);
