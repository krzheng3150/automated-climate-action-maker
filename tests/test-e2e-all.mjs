import puppeteer from 'puppeteer';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepBrowserOffline, newOfflinePage } from './lib/offline.mjs';

const __filename = fileURLToPath(import.meta.url);
const testsDir = path.dirname(__filename);
const projectRoot = path.resolve(testsDir, '..');
const extensionPath = path.join(projectRoot, 'dist');

console.log('[E2E Regression Check] Testing all extension subsystems...');

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 60000,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--no-sandbox',
    '--disable-setuid-sandbox',
  ],
});

keepBrowserOffline(browser);

try {
  // 1. Discover service worker target
  const workerTarget = await browser.waitForTarget(
    (t) => t.type() === 'service_worker' && t.url().includes('chrome-extension://'),
    { timeout: 5000 }
  );
  const extensionId = new URL(workerTarget.url()).host;
  console.log('[1/4] Background worker active with ID:', extensionId);

  // Close the welcome tab the extension opens on install
  try {
    const welcomeTarget = await browser.waitForTarget(
      (t) => t.url().includes('welcome.html'),
      { timeout: 5000 }
    );
    const welcomePage = await welcomeTarget.asPage();
    if (welcomePage) await welcomePage.close();
  } catch {}
  // Also close any stray about:blank tabs
  for (const p of await browser.pages()) {
    if (p.url() === 'about:blank') await p.close().catch(() => {});
  }

  // 2. Test Scenario A (Civic Action Overlay)
  const pageA = await newOfflinePage(browser);
  await pageA.goto('https://example.com/?scenario=a', { waitUntil: 'domcontentloaded' });
  await pageA.waitForSelector('#acam-overlay-host', { timeout: 6000 });

  const hostA = await pageA.$('#acam-overlay-host');
  const shadowA = await hostA.evaluateHandle((el) => el.shadowRoot);
  const actionBtn = await shadowA.$('#action-btn');
  if (!actionBtn) throw new Error('Action button missing in Scenario A');
  await actionBtn.click();

  await pageA.waitForFunction(
    () => {
      const h = document.getElementById('acam-overlay-host');
      return Boolean(h?.shadowRoot?.querySelector('.success-title'));
    },
    { timeout: 4000 }
  );
  const successA = await shadowA.$eval('.success-title', (el) => el.textContent);
  console.log('[2/4] Scenario A interaction succeeded:', successA);

  // 3. Test Scenario C (Shopping Refurbished Circular Overlay)
  const pageC = await newOfflinePage(browser);
  await pageC.goto('https://example.com/?scenario=c&item=ThinkPad+T14', { waitUntil: 'domcontentloaded' });
  await pageC.waitForSelector('#acam-overlay-host', { timeout: 6000 });

  const hostC = await pageC.$('#acam-overlay-host');
  const shadowC = await hostC.evaluateHandle((el) => el.shadowRoot);
  const snippetText = await shadowC.$eval('.snippet-box', (el) => el.textContent);
  if (!snippetText.includes('ThinkPad T14')) {
    throw new Error('Dynamic product title not sanitized/displayed in snippet');
  }

  const hasCircularBtn = await shadowC.evaluate((root) => {
    const btn = root.querySelector('.circular-btn');
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (!hasCircularBtn) throw new Error('Circular button missing in Scenario C');

  await pageC.waitForFunction(
    () => {
      const h = document.getElementById('acam-overlay-host');
      return Boolean(h?.shadowRoot?.querySelector('.circular-btn.clicked'));
    },
    { timeout: 4000 }
  );
  const clickedText = await shadowC.$eval('.circular-btn.clicked', (el) => el.textContent);
  console.log('[3/4] Scenario C circular interaction succeeded:', clickedText);

  // Capture the Back Market tab soon after the click. The tab opens via window.open
  // with noopener, so its URL starts as about:blank until request interception serves
  // the stub page. waitForTarget polls until the URL settles.
  const outboundTab = await browser
    .waitForTarget((t) => t.url().includes('backmarket.com'), { timeout: 10000 })
    .catch(() => null);

  // 3b. Food: a recipe page gets one swap card, computed in the background from the page's own text
  const fixture = (name) => readFileSync(path.join(testsDir, 'fixtures', 'pages', name), 'utf8');
  const recipePages = {
    'https://recipes.test/chili': fixture('chili.html'),
    'https://recipes.test/salad': fixture('salad.html'),
    'https://recipes.test/bolognese': fixture('microdata-bolognese.html'),
  };

  const chiliPage = await newOfflinePage(browser, recipePages);
  await chiliPage.goto('https://recipes.test/chili', { waitUntil: 'domcontentloaded' });
  await chiliPage.waitForSelector('#acam-overlay-host', { timeout: 8000 });
  const chiliShadow = await (await chiliPage.$('#acam-overlay-host')).evaluateHandle((el) => el.shadowRoot);
  const amounts = await chiliShadow.$$eval('#swap-amounts li', (items) => items.map((li) => li.textContent));
  if (!/ground beef: 905 g → 610 g/.test(amounts[0] ?? '') || !/add 300 g/.test(amounts[1] ?? '')) {
    throw new Error(`Unexpected swap amounts on the chili page: ${JSON.stringify(amounts)}`);
  }
  if (!/% less CO₂e/.test(amounts[2] ?? '')) throw new Error('Swap card shows no reduction figure');
  const exposed = await chiliPage.evaluate(() => Boolean(document.querySelector('#swap-amounts, #swap-accept-btn')));
  if (exposed) throw new Error('Food card leaked outside its Shadow DOM');
  await (await chiliShadow.$('#swap-accept-btn')).click();
  await chiliPage.waitForFunction(
    () => Boolean(document.getElementById('acam-overlay-host')?.shadowRoot?.querySelector('.success-title')),
    { timeout: 4000 }
  );
  console.log('[3b] Chili page showed a computed swap and accepted it:', amounts.join(' | '));

  const bologneseTab = await newOfflinePage(browser, recipePages);
  await bologneseTab.goto('https://recipes.test/bolognese', { waitUntil: 'domcontentloaded' });
  await bologneseTab.waitForSelector('#acam-overlay-host', { timeout: 8000 });
  console.log('[3b] Microdata-only recipe page (no JSON-LD) also detected');

  const saladPage = await newOfflinePage(browser, recipePages);
  await saladPage.goto('https://recipes.test/salad', { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 3500));
  if (await saladPage.$('#acam-overlay-host')) throw new Error('A recipe with no fitting swap must stay silent');
  console.log('[3b] Salad recipe stayed silent');

  // 4. Test Background Storage & Popup Trace Stream
  const popupPage = await browser.newPage();
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  await popupPage.goto(popupUrl, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 800));

  // Verify stored points from interactions (stats may be in sync or local)
  const storageData = await Promise.race([
    popupPage.evaluate(async () => {
      const sync = await chrome.storage.sync.get('stats');
      if (sync.stats) return sync;
      return await chrome.storage.local.get('stats');
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('storage get timed out')), 15000)),
  ]);
  const stats = storageData.stats || {};
  console.log(`[4/4] Impact stats in storage: Civic Points = ${stats.civicPoints}, CO2 Saved = ${stats.totalCo2SavedKg} kg`);

  if ((stats.civicPoints || 0) < 50) throw new Error('Civic points not recorded');
  if (!(stats.actionsCount >= 3)) throw new Error('Food swap acceptance not counted as an action');
  if ((stats.totalCo2SavedKg || 0) < 65) throw new Error('CO2 savings not recorded');

  // Outbound helper: the circular click must have opened its tab through openOutbound()
  if (!outboundTab) throw new Error('Back Market tab was not opened by the circular button');
  const outboundUrl = new URL(outboundTab.url());
  if (outboundUrl.searchParams.get('q') !== 'ThinkPad T14') {
    throw new Error(`Outbound URL lost the product query: ${outboundTab.url()}`);
  }
  const diagnostics = await Promise.race([
    popupPage.evaluate(async () => {
      return (await chrome.storage.local.get('diagnosticsLog')).diagnosticsLog || [];
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('diagnosticsLog read timed out')), 15000)),
  ]);
  const outboundMarkers = diagnostics.filter((d) => d.event === 'OUTBOUND_OPEN');
  if (!outboundMarkers.some((d) => d.details.includes('partner=backmarket') && d.details.includes('host=www.backmarket.com'))) {
    throw new Error('Opened tab has no matching OUTBOUND_OPEN marker: it bypassed the helper');
  }
  if (diagnostics.some((d) => d.event === 'OUTBOUND_REFUSED')) {
    throw new Error('Outbound helper refused a URL (malformed or non-http)');
  }
  console.log('[Outbound] Circular redirect opened via helper with marker:', outboundMarkers[0].details);

  // Food emission table: the background worker must report the bundled AGRIBALYSE table as loaded
  const foodReady = diagnostics.find((d) => d.event === 'FOOD_DATA_READY');
  if (!foodReady) throw new Error('Background worker never reported FOOD_DATA_READY: the food table is not loaded in the extension');
  if (diagnostics.some((d) => d.event === 'FOOD_DATA_INVALID')) throw new Error('Background worker reported FOOD_DATA_INVALID');
  console.log('[Food data] Background loaded the bundled table:', foodReady.details);

  // Trigger history scan in popup
  await popupPage.click('#scan-btn');
  await popupPage.waitForFunction(
    () => {
      const title = document.getElementById('step-title')?.textContent || '';
      return title.includes('Complete');
    },
    { timeout: 8000 }
  );

  const stepDetail = await popupPage.$eval('#step-detail', (el) => el.textContent);
  console.log(`[Popup Stream] Scan complete: ${stepDetail}`);

  console.log('\n[VERIFIED] All plugin subsystems (Background, Content Scripts A & C, Popup Stream, Storage) are fully functional with 0 regressions!');
} catch (err) {
  console.error('[Regression Failure]', err);
  process.exitCode = 1;
} finally {
  await browser.close();
}
