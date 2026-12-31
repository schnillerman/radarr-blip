// Measures what happens when a suggestion of the header movie search is chosen.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { SourceMapConsumer } from 'source-map';

const {
  BASE_URL,
  UI_DIR,
  UI_LABEL = 'unknown',
  OUT_DIR = 'results',
  ATTEMPTS = '20',
  GITHUB_STEP_SUMMARY,
  ENGINE,
} = process.env;

const attemptsPerScenario = Number(ATTEMPTS) || 20;

const ENGINES = [
  { name: 'chromium', type: chromium, device: devices['Pixel 7'] },
  { name: 'webkit', type: webkit, device: devices['iPhone 13'] },
];

// "matrix" matches library movies. The other term matches nothing, so the
// "Existing Movies" section only exists while the search worker is busy and
// the "Add New Movie" row moves when its result arrives.
const MATCH_TERM = 'matrix';
const NO_MATCH_TERM = 'qzxvw';

function buildScenarios(engine) {
  const scenarios = [];
  const add = (scenario) => scenarios.push(scenario);
  // Finger movement and long touches need the Chrome DevTools Protocol.
  const cdp = engine === 'chromium';

  for (const term of [MATCH_TERM, NO_MATCH_TERM]) {
    const addNew = (id, options) => add({ id: `${id} [${term}]`, term, target: 'addNew', ...options });

    addNew('tap, settled', { input: 'tap', timing: 'settled' });
    addNew('tap, immediately', { input: 'tap', timing: 'immediate' });
    addNew('tap, 150-450 ms after typing', { input: 'tap', timing: 'swept' });

    if (cdp) {
      addNew('tap held 350 ms', { input: 'tap', timing: 'immediate', hold: 350 });
      addNew('tap held 350 ms, 3 px move', { input: 'tap', timing: 'immediate', hold: 350, move: 3 });
      addNew('tap, 3 px move, settled', { input: 'tap', timing: 'settled', move: 3 });
      addNew('tap, 3 px move, immediately', { input: 'tap', timing: 'immediate', move: 3 });
      addNew('tap, 10 px move, settled', { input: 'tap', timing: 'settled', move: 10 });
    }

    addNew('tap, second search without reload', { input: 'tap', timing: 'settled', second: true });
    addNew('control: click, settled', { input: 'click', timing: 'settled' });
    addNew('control: click, immediately', { input: 'click', timing: 'immediate' });
    addNew('control: Enter, settled', {
      input: 'enter',
      timing: 'settled',
      // Enter without a highlighted row opens the first library match.
      target: term === MATCH_TERM ? 'movie' : 'addNew',
    });
    addNew('control: Enter, immediately', {
      input: 'enter',
      timing: 'immediate',
      // Depends on whether the worker has answered yet.
      target: term === MATCH_TERM ? 'either' : 'addNew',
    });
  }

  const movie = (id, options) => add({ id: `${id} [${MATCH_TERM}]`, term: MATCH_TERM, target: 'movie', ...options });
  movie('existing movie: tap, settled', { input: 'tap', timing: 'settled' });
  movie('existing movie: tap, immediately', { input: 'tap', timing: 'immediate' });
  movie('existing movie: control click', { input: 'click', timing: 'settled' });

  return scenarios;
}

// Records the order of input events and the dropdown state at each of them.
function recordEvents() {
  window.__events = [];

  const types = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click', 'focusout'];

  for (const type of types) {
    document.addEventListener(
      type,
      (event) => {
        const row = event.target.closest?.('li[data-suggestion-index]');
        const rows = [...document.querySelectorAll('li[data-section-index]')];

        window.__events.push({
          type,
          ms: Math.round(performance.now()),
          section: row?.getAttribute('data-section-index') ?? null,
          index: row?.getAttribute('data-suggestion-index') ?? null,
          sections: new Set(rows.map((r) => r.getAttribute('data-section-index'))).size,
        });
      },
      { capture: true, passive: true }
    );
  }
}

const consumers = new Map();

// Translates minified stack frames with the source maps of the build under test.
async function mapStack(stack = '') {
  const frames = [];

  for (const line of stack.split('\n').slice(0, 25)) {
    const match = line.match(/\/([^/?\s():]+\.js)(?:\?[^:\s]*)?:(\d+):(\d+)/);

    if (!match) {
      frames.push(line.trim());
      continue;
    }

    const [, file, row, column] = match;

    try {
      if (!consumers.has(file)) {
        const map = JSON.parse(readFileSync(join(UI_DIR, `${file}.map`), 'utf8'));
        consumers.set(file, await new SourceMapConsumer(map));
      }

      const position = consumers.get(file).originalPositionFor({ line: Number(row), column: Number(column) - 1 });

      frames.push(
        position.source
          ? `at ${position.name ?? '?'} (${position.source.replace(/^webpack:\/\/[^/]*\//, '')}:${position.line})`
          : line.trim()
      );
    } catch {
      frames.push(line.trim());
    }
  }

  return frames.join('\n');
}

async function typeTerm(page, input, term) {
  const box = page.locator('input[name="movieSearch"]');

  if (input === 'tap') {
    await box.tap();
  } else {
    await box.click();
  }

  if (await box.inputValue()) {
    await box.fill('');
  }

  await box.pressSequentially(term, { delay: 80 });
}

function rowFor(page, scenario, term) {
  return scenario.target === 'movie'
    ? page.locator('li[role="option"][data-section-index="0"]').filter({ hasText: 'The Matrix' }).first()
    : page.locator('li[role="option"]').filter({ hasText: `Search for ${term}` });
}

async function choose(page, cdpSession, scenario, term, attempt) {
  await typeTerm(page, scenario.input, term);

  let delay = 0;

  if (scenario.timing === 'settled') {
    delay = 1200;
  } else if (scenario.timing === 'swept') {
    delay = 150 + (attempt % 13) * 25;
  }

  await page.waitForTimeout(delay);

  if (scenario.input === 'enter') {
    await page.keyboard.press('Enter');
    return { delay };
  }

  const row = rowFor(page, scenario, term);
  await row.waitFor({ timeout: 5000 });

  const box = await row.boundingBox();

  if (!box) {
    throw new Error('suggestion row has no bounding box');
  }

  const x = Math.round(box.x + Math.min(box.width / 2, 60));
  const y = Math.round(box.y + box.height / 2);

  if (scenario.input === 'click') {
    await page.mouse.click(x, y);
  } else if (scenario.hold || scenario.move) {
    await cdpSession.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.waitForTimeout(scenario.hold ?? 30);

    if (scenario.move) {
      await cdpSession.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + scenario.move, y: y + scenario.move }],
      });
      await page.waitForTimeout(30);
    }

    await cdpSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.touchscreen.tap(x, y);
  }

  return { delay, x, y };
}

function classify(scenario, term, before, state, lookups) {
  if (state.blank) {
    return 'blank';
  }

  if (state.url === before) {
    return 'noNavigation';
  }

  const url = new URL(state.url);
  const isMovie = url.pathname.startsWith('/movie/');

  if (scenario.target === 'movie' || (scenario.target === 'either' && isMovie)) {
    return isMovie ? 'ok' : 'wrongTarget';
  }

  if (url.pathname !== '/add/new' || url.searchParams.get('term') !== term) {
    return 'wrongTarget';
  }

  // The address is right: did the page render and start the search?
  return state.lookupValue === term && lookups.includes(term) ? 'ok' : 'notSearched';
}

async function collectErrors(sink) {
  return {
    pageErrors: await Promise.all(sink.pageErrors.map(async (e) => ({ message: e.message, stack: await mapStack(e.stack) }))),
    consoleErrors: await Promise.all(sink.consoleErrors.map((message) => mapStack(message))),
  };
}

async function runAttempt(context, page, cdpSession, scenario, attempt, sink) {
  const moviesLoaded = page.waitForResponse((r) => /\/api\/v3\/movie(\?|$)/.test(r.url()), { timeout: 30000 });
  moviesLoaded.catch(() => {});

  await page.goto(`${BASE_URL}/`);
  await moviesLoaded;
  await page.locator('input[name="movieSearch"]').waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);

  if (scenario.second) {
    const first = { ...scenario, second: false };
    await choose(page, cdpSession, first, 'alien', attempt);
    await page.waitForURL(/\/add\/new/, { timeout: 5000 });
    await page.waitForTimeout(1000);
  }

  sink.pageErrors.length = 0;
  sink.consoleErrors.length = 0;
  sink.lookups.length = 0;
  await page.evaluate(() => (window.__events = []));

  const before = page.url();
  const action = await choose(page, cdpSession, scenario, scenario.term, attempt);

  await page
    .waitForFunction((url) => location.href !== url || !document.getElementById('root')?.childElementCount, before, {
      timeout: 3000,
    })
    .catch(() => {});
  await page.waitForTimeout(1200);

  const state = await page.evaluate(() => {
    const root = document.getElementById('root');

    return {
      url: location.href,
      blank: !root || root.childElementCount === 0 || root.innerText.trim() === '',
      lookupValue: document.querySelector('input[name="movieLookup"]')?.value ?? null,
      events: window.__events ?? [],
    };
  });

  return {
    attempt,
    outcome: classify(scenario, scenario.term, before, state, sink.lookups),
    url: state.url.replace(BASE_URL, ''),
    blank: state.blank,
    ...action,
    events: state.events,
    ...(await collectErrors(sink)),
  };
}

async function runScenario(browser, engine, scenario, slug) {
  const context = await browser.newContext({ ...engine.device, locale: 'en-US' });
  await context.addInitScript(recordEvents);
  await context.tracing.start({ screenshots: true, snapshots: true });

  const page = await context.newPage();
  page.setDefaultTimeout(10000);

  const sink = { pageErrors: [], consoleErrors: [], lookups: [] };
  page.on('pageerror', (error) => sink.pageErrors.push(error));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      sink.consoleErrors.push(message.text().slice(0, 2000));
    }
  });

  // Answer lookups locally so hundreds of attempts do not hit the metadata service.
  await page.route(/\/api\/v3\/movie\/lookup\?/, async (route) => {
    sink.lookups.push(new URL(route.request().url()).searchParams.get('term'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  const cdpSession = engine.name === 'chromium' ? await context.newCDPSession(page) : null;
  const results = [];
  let saved = 0;

  for (let attempt = 0; attempt < attemptsPerScenario; attempt++) {
    await context.tracing.startChunk();
    let result;
    sink.pageErrors.length = 0;
    sink.consoleErrors.length = 0;

    try {
      result = await runAttempt(context, page, cdpSession, scenario, attempt, sink);
    } catch (error) {
      // A crash can also remove the dropdown before the script gets to it.
      const blank = await page
        .evaluate(() => document.getElementById('root')?.childElementCount === 0)
        .catch(() => false);

      result = {
        attempt,
        outcome: blank ? 'blank' : 'harness',
        url: page.url().replace(BASE_URL, ''),
        message: error.message.split('\n')[0],
        ...(await collectErrors(sink)),
      };
    }

    const bad = result.outcome !== 'ok' || result.pageErrors.length > 0;
    const keep = bad && saved < 2;
    const name = `${slug}-${attempt}`;

    if (keep || attempt === 0) {
      await page.screenshot({ path: join(OUT_DIR, 'screenshots', `${name}-${result.outcome}.png`) }).catch(() => {});
    }

    await context.tracing.stopChunk(keep ? { path: join(OUT_DIR, 'traces', `${name}.zip`) } : {});
    saved += keep ? 1 : 0;
    results.push(result);
  }

  await context.close();

  return results;
}

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');

function report(text) {
  console.log(text);

  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(GITHUB_STEP_SUMMARY, `${text}\n`);
  }
}

mkdirSync(join(OUT_DIR, 'screenshots'), { recursive: true });
mkdirSync(join(OUT_DIR, 'traces'), { recursive: true });

const all = [];
const stacks = new Map();

report(`## Header search suggestions: UI from \`${UI_LABEL}\``);

for (const engine of ENGINES.filter((e) => !ENGINE || e.name === ENGINE)) {
  const browser = await engine.type.launch();

  report(`\n### ${engine.name} ${browser.version()}\n`);
  report('| Scenario | Attempts | OK | Blank | Wrong target | Not searched | No navigation | With errors | Harness failure |');
  report('|---|--:|--:|--:|--:|--:|--:|--:|--:|');

  for (const [index, scenario] of buildScenarios(engine.name).entries()) {
    const results = await runScenario(browser, engine, scenario, `${engine.name}-${index}`);
    const count = (outcome) => results.filter((r) => r.outcome === outcome).length;
    const withErrors = results.filter((r) => r.pageErrors.length || r.consoleErrors.length).length;

    report(
      `| ${cell(scenario.id)} | ${results.length} | ${count('ok')} | ${count('blank')} | ${count('wrongTarget')} | ` +
        `${count('notSearched')} | ${count('noNavigation')} | ${withErrors} | ${count('harness')} |`
    );

    for (const result of results) {
      const errors = [
        ...result.pageErrors,
        ...result.consoleErrors.map((message) => ({ message, stack: '' })),
      ];

      if (result.outcome === 'harness') {
        errors.push({ message: `harness: ${result.message}`, stack: '' });
      }

      for (const error of errors) {
        const key = error.message.slice(0, 300);
        const entry = stacks.get(key) ?? { count: 0, scenario: `${engine.name}: ${scenario.id}`, stack: error.stack };
        entry.count++;
        entry.stack ||= error.stack;
        stacks.set(key, entry);
      }
    }

    all.push({ engine: engine.name, scenario, results });
    writeFileSync(join(OUT_DIR, 'results.json'), JSON.stringify(all, null, 1));
  }

  await browser.close();
}

report('\n### Distinct errors\n');

if (!stacks.size) {
  report('No page errors, console errors or harness failures.');
}

for (const [message, entry] of [...stacks].slice(0, 20)) {
  report(`**${entry.count}x** (first in ${entry.scenario})\n\n\`\`\`\n${message}\n${entry.stack.slice(0, 3000)}\n\`\`\`\n`);
}

const results = all.flatMap((s) => s.results);
const failed = results.filter((r) => r.outcome === 'harness').length;

// The job only fails when the measurement itself did not run.
if (!results.length || failed > results.length / 2) {
  report(`\nMeasurement invalid: ${failed} of ${results.length} attempts failed in the harness.`);
  process.exit(1);
}
