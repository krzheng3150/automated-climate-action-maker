/**
 * Pillar adapter — thin wrapper that exposes detection logic for contract tests.
 *
 * BEFORE REFACTOR: re-implements the detection logic from content.ts as pure functions.
 *   (content.ts methods are instance methods on ACAMContentScript and can't be imported.)
 *
 * AFTER REFACTOR: replace with imports from the new pillar modules:
 *   import { civicPillar } from '../../dist/pillars/civic.js';
 *   import { circularPillar } from '../../dist/pillars/circular.js';
 *   etc.
 */

import { OUTBOUND_PARTNERS } from '../../dist/outbound.js';
import { FALLBACK_PLATFORMS } from '../../dist/civic/recommend.js';

// ---------------------------------------------------------------------------
// Detection: mirrors content.ts detectScenario() exactly
// ---------------------------------------------------------------------------

export function detectPillar(rawUrl) {
  const url = rawUrl.toLowerCase();
  let parsed;
  try { parsed = new URL(rawUrl); } catch { return null; }
  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  // Forced scenario (checked first in content.ts constructor)
  if (url.includes('acam_scenario=a') || url.includes('scenario=a')) return 'civic';
  if (url.includes('acam_scenario=c') || url.includes('scenario=c')) return 'circular';

  // Scenario A: civic/climate news
  const isClimateNews =
    hostname.includes('theguardian.com') ||
    hostname.includes('nytimes.com') ||
    hostname.includes('bbc.co') ||
    hostname.includes('washingtonpost.com') ||
    (hostname.includes('reddit.com') && pathname.includes('/r/climate')) ||
    url.includes('/climate') ||
    url.includes('global-warming');

  if (isClimateNews) return 'civic';

  // Scenario C: shopping product pages
  const isProductPath =
    pathname.includes('/dp/') ||
    pathname.includes('/ip/') ||
    pathname.includes('/product') ||
    pathname.includes('/item') ||
    pathname.includes('/gp/product') ||
    pathname.includes('/cart') ||
    pathname.includes('/checkout') ||
    pathname.includes('/basket') ||
    /\/[a-z]+-[a-z]+-[a-z]+\/\d/.test(pathname) ||
    pathname.includes('/shop/') ||
    pathname.includes('/buy/') ||
    pathname.includes('/p/');

  if (isProductPath) return 'circular';

  return null;
}

// ---------------------------------------------------------------------------
// Product category: mirrors content.ts detectProductCategory() exactly
// ---------------------------------------------------------------------------

export function detectProductCategory(hostname, pathname) {
  const h = hostname.toLowerCase();
  const p = pathname.toLowerCase();

  if (h.includes('bestbuy.com') || h.includes('apple.com') ||
      h.includes('newegg.com') || h.includes('bhphotovideo.com')) {
    return 'electronics';
  }
  if (h.includes('nordstrom.com') || h.includes('macys.com') ||
      h.includes('hm.com') || h.includes('zara.com') ||
      h.includes('nike.com') || h.includes('gap.com') ||
      h.includes('oldnavy.com') || h.includes('asos.com') ||
      h.includes('shein.com') || h.includes('uniqlo.com') ||
      h.includes('forever21.com') || h.includes('lululemon.com')) {
    return 'fashion';
  }
  if (h.includes('barnesandnoble.com')) return 'books';
  if (h.includes('wayfair.com') || h.includes('ikea.com') ||
      h.includes('potterybarn.com') || h.includes('crateandbarrel.com') ||
      h.includes('westelm.com') || h.includes('overstock.com')) {
    return 'home';
  }

  if (/\/(?:clothing|fashion|shoes|apparel|womens|mens)(?:\/|$)/.test(p)) return 'fashion';
  if (/\/(?:books|kindle|audiobooks)(?:\/|$)/.test(p)) return 'books';
  if (/\/(?:furniture|home-?decor|patio|bed-bath)(?:\/|$)/.test(p)) return 'home';

  return 'electronics';
}

// ---------------------------------------------------------------------------
// Suppression: recommendation sites the user is already on
// ---------------------------------------------------------------------------

function buildRecommendationHostSet() {
  const hosts = new Set();

  // Partner destinations
  for (const partner of OUTBOUND_PARTNERS) {
    for (const h of partner.hosts) {
      hosts.add(h.toLowerCase());
    }
  }

  // Civic fallback platform destinations
  for (const platforms of Object.values(FALLBACK_PLATFORMS)) {
    for (const p of platforms) {
      try {
        const h = new URL(p.url).hostname.toLowerCase().replace(/^www\./, '');
        hosts.add(h);
      } catch {}
    }
  }

  return hosts;
}

export const RECOMMENDATION_HOSTS = buildRecommendationHostSet();

export function isRecommendationSite(hostname) {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  if (RECOMMENDATION_HOSTS.has(h)) return true;
  // Subdomain matching: check if h ends with .registrable for any registrable in the set
  for (const registrable of RECOMMENDATION_HOSTS) {
    if (h !== registrable && h.endsWith(`.${registrable}`)) return true;
  }
  return false;
}
