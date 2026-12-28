/**
 * Pillar Contract Tests — behavioral regression net for the content.ts refactor.
 *
 * Tests the detection, priority, product category, and suppression logic
 * that must be preserved when content.ts is split into pillar modules.
 *
 * Before refactor: imports from pillar-adapter which re-exports current logic.
 * After refactor:  pillar-adapter re-points to the new pillar modules.
 * These tests NEVER change — only the adapter does.
 */

import {
  detectPillar,
  detectProductCategory,
  extractCategoryFromTitle,
  isRecommendationSite,
  topicsFromUrl,
  boostAffinities,
} from './lib/pillar-adapter.mjs';

console.log('[Test: Pillar Contract] Verifying detection, priority, and suppression...');

let failures = 0;
let passes = 0;

function assert(condition, message) {
  if (!condition) {
    console.error(`[FAIL] ${message}`);
    failures++;
  } else {
    console.log(`[PASS] ${message}`);
    passes++;
  }
}

// ===========================================================================
// 1. Civic detection
// ===========================================================================
console.log('\n--- Civic Detection ---');

const civicUrls = [
  ['https://www.theguardian.com/environment/climate-crisis', 'civic', 'Guardian climate page'],
  ['https://www.nytimes.com/section/climate', 'civic', 'NYT climate section'],
  ['https://www.bbc.co.uk/news/science/climate-change', 'civic', 'BBC climate path'],
  ['https://www.washingtonpost.com/climate-environment/', 'civic', 'WaPo climate section'],
  ['https://www.reddit.com/r/climate/hot', 'civic', 'Reddit r/climate'],
  ['https://example.com/blog/climate-policy-update', 'civic', 'Generic site with /climate in path'],
  ['https://example.com/global-warming-report', 'civic', 'Generic site with global-warming in URL'],
  // Expanded hostnames
  ['https://www.cnn.com/2026/12/climate-report', 'civic', 'CNN climate article'],
  ['https://www.reuters.com/business/environment/', 'civic', 'Reuters environment section'],
  ['https://www.npr.org/sections/climate', 'civic', 'NPR climate section'],
  ['https://www.cbc.ca/news/climate', 'civic', 'CBC climate news'],
  ['https://grist.org/energy/', 'civic', 'Grist energy article'],
  ['https://insideclimatenews.org/article', 'civic', 'Inside Climate News'],
  ['https://www.aljazeera.com/tag/climate-crisis', 'civic', 'Al Jazeera climate'],
  // Expanded path keywords
  ['https://example.com/news/environment/water-crisis', 'civic', 'Generic /environment path'],
  ['https://example.com/sustainability/report', 'civic', 'Generic /sustainability path'],
  ['https://example.com/net-zero-plan', 'civic', 'Generic net-zero path'],
  ['https://example.com/fossil-fuel-divestment', 'civic', 'Generic fossil-fuel path'],
  ['https://example.com/climate-change-impacts', 'civic', 'Generic climate-change path'],
  ['https://example.com/climate-crisis-2026', 'civic', 'Generic climate-crisis path'],
  // Expanded Reddit subreddits
  ['https://www.reddit.com/r/environment/top', 'civic', 'Reddit r/environment'],
  ['https://www.reddit.com/r/sustainability/', 'civic', 'Reddit r/sustainability'],
  ['https://www.reddit.com/r/renewableenergy/new', 'civic', 'Reddit r/renewableenergy'],
  ['https://www.reddit.com/r/zerowaste/', 'civic', 'Reddit r/zerowaste'],
];

for (const [url, expected, label] of civicUrls) {
  assert(detectPillar(url) === expected, `${label}: ${url} → ${expected}`);
}

// Civic negative cases
const notCivicUrls = [
  ['https://www.reddit.com/r/programming', 'Reddit non-climate sub'],
  ['https://www.theguardian.com/sport/football', 'Guardian non-climate section — still triggers because hostname match'],
];
// Note: theguardian.com triggers civic on ANY page due to hostname match — this IS current behavior
assert(detectPillar('https://www.reddit.com/r/programming') === null, 'Reddit non-climate sub: no match');
assert(detectPillar('https://www.theguardian.com/sport/football') === 'civic', 'Guardian non-climate page: still civic (hostname match)');

// ===========================================================================
// 2. Circular detection
// ===========================================================================
console.log('\n--- Circular Detection ---');

const circularUrls = [
  // Electronics
  ['https://www.amazon.com/dp/B09V3KXJPB', 'circular', 'Amazon product page'],
  ['https://www.bestbuy.com/site/product/12345', 'circular', 'Best Buy product page'],
  ['https://www.newegg.com/p/N82E16834', 'circular', 'Newegg product page'],
  // Fashion
  ['https://www.nordstrom.com/s/item/12345', 'circular', 'Nordstrom product page'],
  ['https://www.zara.com/us/en/p/shirt-123.html', 'circular', 'Zara product page'],
  // Books
  ['https://www.barnesandnoble.com/w/book-title-subtitle/123', 'circular', 'B&N product page (3-word slug)'],
  // Home
  ['https://www.ikea.com/us/en/p/chair-12345', 'circular', 'IKEA product page'],
  ['https://www.wayfair.com/furniture/product-name.html', 'circular', 'Wayfair product page'],
  // Generic product path signals
  ['https://www.walmart.com/ip/item-name/12345', 'circular', 'Walmart /ip/ path'],
  ['https://www.target.com/p/item-name', 'circular', 'Target /p/ path'],
  ['https://www.amazon.com/gp/product/B09V3KXJPB', 'circular', 'Amazon /gp/product path'],
];

for (const [url, expected, label] of circularUrls) {
  assert(detectPillar(url) === expected, `${label}: ${url} → ${expected}`);
}

// Circular negative: homepages and landing pages (no product path signal)
const notCircularHomepages = [
  ['https://www.amazon.com/', 'Amazon homepage'],
  ['https://www.bestbuy.com/', 'Best Buy homepage'],
  ['https://www.ikea.com/', 'IKEA homepage'],
  ['https://www.walmart.com/browse/electronics', 'Walmart browse page'],
];

for (const [url, label] of notCircularHomepages) {
  assert(detectPillar(url) === null, `${label}: no product path → null`);
}

// Circular negative: transactional pages (checkout, cart, basket, etc.)
const transactionalPages = [
  ['https://www.amazon.com/cart', 'Amazon cart'],
  ['https://www.walmart.com/checkout', 'Walmart checkout'],
  ['https://www.bestbuy.com/checkout/r/fast-track', 'Best Buy checkout subpath'],
  ['https://www.target.com/co-basket', 'Target basket'],
  ['https://www.ikea.com/us/en/order/confirmation', 'IKEA order confirmation'],
  ['https://shop.app/checkout/17041809/cn/abc123', 'Shop Pay checkout'],
  ['https://www.nordstrom.com/receipt/12345', 'Nordstrom receipt'],
  ['https://www.amazon.com/gp/buy/thankyou', 'Amazon thank-you'],
];

for (const [url, label] of transactionalPages) {
  assert(detectPillar(url) === null, `${label}: transactional page → null`);
}

// ===========================================================================
// 3. Priority: civic beats circular
// ===========================================================================
console.log('\n--- Priority ---');

// A URL that matches BOTH civic (has /climate) and circular (has /product)
assert(
  detectPillar('https://www.theguardian.com/climate/product-review/12345') === 'civic',
  'Civic beats circular: guardian.com with /climate AND /product → civic wins'
);

// A URL on a news site with a product path pattern — civic host wins
assert(
  detectPillar('https://www.nytimes.com/shopping/dp/best-products') === 'civic',
  'NYT with /dp/ path → civic wins (host match)'
);

// Shopping site with /climate in path — civic check runs first on full URL
assert(
  detectPillar('https://www.amazon.com/climate-books') === 'civic',
  'Amazon /climate-books: url.includes("/climate") fires civic before shopping check'
);

assert(
  detectPillar('https://www.amazon.com/s?k=climate') === null,
  'Amazon search for "climate": query param not in path, no product path → null'
);

// ===========================================================================
// 4. Product category detection
// ===========================================================================
console.log('\n--- Product Category ---');

const categoryTests = [
  // Electronics (by domain)
  ['bestbuy.com', '/product/123', 'electronics'],
  ['apple.com', '/shop/buy-mac', 'electronics'],
  ['newegg.com', '/p/N82E16834', 'electronics'],
  ['bhphotovideo.com', '/c/product/123', 'electronics'],
  // Fashion (by domain)
  ['nordstrom.com', '/s/dress-123', 'fashion'],
  ['macys.com', '/shop/product', 'fashion'],
  ['hm.com', '/en/product/123', 'fashion'],
  ['zara.com', '/p/shirt', 'fashion'],
  ['nike.com', '/t/shoe-123', 'fashion'],
  ['gap.com', '/browse/product', 'fashion'],
  ['oldnavy.com', '/shop/p/item', 'fashion'],
  ['asos.com', '/product/123', 'fashion'],
  ['shein.com', '/product/item', 'fashion'],
  ['uniqlo.com', '/us/product/123', 'fashion'],
  ['forever21.com', '/product/item', 'fashion'],
  ['lululemon.com', '/shop/p/item', 'fashion'],
  // Fashion (expanded)
  ['jcrew.com', '/p/shirt-123', 'fashion'],
  ['bananarepublic.com', '/product/dress', 'fashion'],
  ['urbanoutfitters.com', '/shop/product-name', 'fashion'],
  ['anthropologie.com', '/shop/product-name', 'fashion'],
  ['freepeople.com', '/shop/product', 'fashion'],
  ['abercrombie.com', '/shop/us/p/item', 'fashion'],
  ['ae.com', '/product/shirt', 'fashion'],
  ['express.com', '/product/item', 'fashion'],
  ['mango.com', '/us/product-name', 'fashion'],
  ['adidas.com', '/product-name.html', 'fashion'],
  ['puma.com', '/us/en/product/shoes', 'fashion'],
  ['underarmour.com', '/p/shoes/item', 'fashion'],
  ['newbalance.com', '/product/shoe', 'fashion'],
  ['reebok.com', '/product/item', 'fashion'],
  ['brooksbrothers.com', '/product/shirt', 'fashion'],
  ['rei.com', '/product/123/jacket', 'fashion'],
  // Books (by domain)
  ['barnesandnoble.com', '/w/book', 'books'],
  // Home (by domain)
  ['wayfair.com', '/furniture/product', 'home'],
  ['ikea.com', '/product/shelf', 'home'],
  ['potterybarn.com', '/product/item', 'home'],
  ['crateandbarrel.com', '/product/item', 'home'],
  ['westelm.com', '/product/item', 'home'],
  ['overstock.com', '/product/item', 'home'],
  // Home (expanded)
  ['restorationhardware.com', '/catalog/product/item', 'home'],
  ['cb2.com', '/product/item', 'home'],
  ['article.com', '/product/sofa', 'home'],
  ['worldmarket.com', '/product/item', 'home'],
  // Path-based fallbacks (generic domains like amazon)
  ['amazon.com', '/clothing/womens/dress', 'fashion'],
  ['amazon.com', '/books/kindle/item', 'books'],
  ['amazon.com', '/furniture/bed-bath/item', 'home'],
  ['amazon.com', '/dp/B09V3KXJPB', 'electronics'],  // default
  ['walmart.com', '/ip/something', 'electronics'],    // default
];

for (const [host, path, expected] of categoryTests) {
  const result = detectProductCategory(host, path);
  assert(result === expected, `${host}${path} → ${expected} (got ${result})`);
}

// ===========================================================================
// 4b. Title-based category refinement (Amazon/Walmart/Target)
// ===========================================================================
console.log('\n--- Title Category Extraction ---');

const titleTests = [
  // Amazon department suffixes
  ['Amazon.com: Apple AirPods Pro 2 : Electronics', 'electronics'],
  ['Amazon.com: Samsung Galaxy S24 : Cell Phones & Accessories', 'electronics'],
  ['Amazon.com: ThinkPad T14 : Computers & Accessories', 'electronics'],
  ['Amazon.com: Levi\'s 501 Jeans : Clothing, Shoes & Jewelry', 'fashion'],
  ['Amazon.com: Nike Air Max 90 : Sports & Outdoors', 'fashion'],
  ['Amazon.com: Project Hail Mary : Books', 'books'],
  ['Amazon.com: Kindle Paperwhite : Kindle Store', 'books'],
  ['Amazon.com: KitchenAid Mixer : Home & Kitchen', 'home'],
  ['Amazon.com: IKEA KALLAX Shelf : Furniture', 'home'],
  ['Amazon.com: Weber Grill : Patio, Lawn & Garden', 'home'],
  ['Amazon.com: DeWalt Drill : Tools & Home Improvement', 'home'],
  // No category suffix
  ['Amazon.com', null],
  ['', null],
  ['Some Random Page Title', null],
  // Non-matching departments stay null (caller keeps default)
  ['Amazon.com: Fisher-Price Toy : Toys & Games', null],
  ['Amazon.com: Centrum Vitamins : Health & Household', null],
];

for (const [title, expected] of titleTests) {
  const result = extractCategoryFromTitle(title);
  assert(result === expected, `title "${title.slice(0, 40)}..." → ${expected} (got ${result})`);
}

// ===========================================================================
// 5. Recommendation-site suppression
// ===========================================================================
console.log('\n--- Recommendation Site Suppression ---');

// Partner sites — should be suppressed
const suppressedHosts = [
  ['backmarket.com', 'Back Market (partner)'],
  ['www.backmarket.com', 'Back Market with www'],
  ['swappa.com', 'Swappa (partner)'],
  ['thredup.com', 'ThredUp (partner)'],
  ['poshmark.com', 'Poshmark (partner)'],
  ['depop.com', 'Depop (partner)'],
  ['thriftbooks.com', 'ThriftBooks (partner)'],
  ['betterworldbooks.com', 'Better World Books (partner)'],
  ['chairish.com', 'Chairish (partner)'],
  ['aptdeco.com', 'AptDeco (partner)'],
];

for (const [host, label] of suppressedHosts) {
  assert(isRecommendationSite(host) === true, `${label}: ${host} → suppressed`);
}

// Civic fallback platforms — should be suppressed
const civicSuppressed = [
  ['350.org', '350.org'],
  ['www.sierraclub.org', 'Sierra Club'],
  ['leadnow.ca', 'Leadnow'],
  ['petition.parliament.uk', 'UK Parliament Petitions'],
  ['secure.avaaz.org', 'Avaaz'],
];

for (const [host, label] of civicSuppressed) {
  assert(isRecommendationSite(host) === true, `${label}: ${host} → suppressed`);
}

// Payment intermediary hosts — should be suppressed
const checkoutHosts = [
  ['shop.app', 'Shop Pay'],
  ['checkout.shopify.com', 'Shopify Checkout'],
  ['pay.google.com', 'Google Pay'],
  ['afterpay.com', 'Afterpay'],
  ['klarna.com', 'Klarna'],
  ['affirm.com', 'Affirm'],
  ['paypal.com', 'PayPal'],
];

for (const [host, label] of checkoutHosts) {
  assert(isRecommendationSite(host) === true, `${label}: ${host} → suppressed`);
}

// Trigger sites — should NOT be suppressed (they trigger nudges, not receive them)
const notSuppressed = [
  ['amazon.com', 'Amazon (trigger site)'],
  ['www.amazon.com', 'Amazon with www'],
  ['bestbuy.com', 'Best Buy (trigger site)'],
  ['theguardian.com', 'Guardian (trigger site)'],
  ['google.com', 'Google (unrelated)'],
  ['github.com', 'GitHub (unrelated)'],
  ['walmart.com', 'Walmart (trigger site)'],
  ['nytimes.com', 'NYT (trigger site)'],
];

for (const [host, label] of notSuppressed) {
  assert(isRecommendationSite(host) === false, `${label}: ${host} → NOT suppressed`);
}

// Subdomain matching
assert(isRecommendationSite('shop.backmarket.com') === true, 'Subdomain of partner: suppressed');
assert(isRecommendationSite('evilbackmarket.com') === false, 'Lookalike of partner: NOT suppressed');

// ===========================================================================
// 6. Forced scenarios
// ===========================================================================
console.log('\n--- Forced Scenarios ---');

assert(
  detectPillar('https://example.com/?acam_scenario=a') === 'civic',
  'Forced scenario=a on generic page → civic'
);
assert(
  detectPillar('https://example.com/?acam_scenario=c') === 'circular',
  'Forced scenario=c on generic page → circular'
);
assert(
  detectPillar('https://www.amazon.com/?scenario=a') === 'civic',
  'Forced scenario=a on shopping page → civic (force overrides)'
);
assert(
  detectPillar('https://www.theguardian.com/climate?scenario=c') === 'circular',
  'Forced scenario=c on civic page → circular (force overrides)'
);

// ===========================================================================
// 7. Food detection (match-all, suppressed by other pillars)
// ===========================================================================
console.log('\n--- Food Eligibility ---');

// Food's match() returns {} for ANY page — it's always eligible
// But it only fires when no other pillar matched
// These cases represent pages where food COULD fire (no civic/circular match)
assert(
  detectPillar('https://www.allrecipes.com/recipe/chili') === null,
  'Recipe site with no civic/circular match → null (food detection is content-based, not URL)'
);

// Food fires on these pages IF recipe content is detected, but that's a prepare() concern, not match()

// ===========================================================================
// 8. Topic extraction from URL
// ===========================================================================
console.log('\n--- Topic Extraction ---');

// Domain-based topics
const domainTopicTests = [
  ['https://electrek.co/2024/ev-sales', ['transport', 'energy'], 'Electrek → transport + energy'],
  ['https://www.nationalgeographic.com/animals/article/endangered-species', ['nature', 'learning'], 'NatGeo → nature + learning'],
  ['https://www.sierraclub.org/campaign/forests', ['nature', 'advocacy'], 'Sierra Club → nature + advocacy'],
  ['https://www.iea.org/reports/renewables-2024', ['policy', 'energy', 'learning'], 'IEA → policy + energy + learning'],
  ['https://www.ifixit.com/Guide/MacBook+Pro', ['industry-materials', 'hands-on'], 'iFixit → industry-materials + hands-on'],
  ['https://www.allrecipes.com/recipe/chili', ['food-land'], 'AllRecipes → food-land'],
];

for (const [url, expectedTopics, label] of domainTopicTests) {
  const result = topicsFromUrl(url);
  for (const topic of expectedTopics) {
    assert(result.includes(topic), `${label}: includes '${topic}'`);
  }
}

// Path-keyword-based topics
const pathTopicTests = [
  ['https://example.com/article/solar-farm-subsidies', ['energy'], 'solar keyword → energy'],
  ['https://example.com/news/deforestation-crisis', ['nature'], 'deforest keyword → nature'],
  ['https://example.com/blog/plant-based-diet-tips', ['food-land'], 'plant-based keyword → food-land'],
  ['https://example.com/report/carbon-tax-proposal', ['policy', 'energy'], 'carbon keyword → policy + energy'],
  ['https://example.com/guide/heat-pump-install', ['built-environment', 'energy'], 'heat-pump keyword → built-env + energy'],
  ['https://example.com/story/plastic-pollution-ocean', ['industry-materials', 'nature'], 'plastic keyword → industry-materials + nature'],
  ['https://example.com/ev-transition-guide', ['transport'], 'ev keyword → transport'],
  ['https://example.com/circular-economy-report', ['industry-materials'], 'circular-economy keyword → industry-materials'],
];

for (const [url, expectedTopics, label] of pathTopicTests) {
  const result = topicsFromUrl(url);
  for (const topic of expectedTopics) {
    assert(result.includes(topic), `${label}: includes '${topic}'`);
  }
}

// Combined: domain + path keywords
{
  const result = topicsFromUrl('https://www.grist.org/article/renewable-energy-policy');
  assert(result.includes('policy'), 'Grist + renewable path: includes policy');
  assert(result.includes('energy'), 'Grist + renewable path: includes energy');
}

// No topics for unrelated pages
// Hostname keyword extraction (only keywords >= 5 chars match in hostname)
{
  const result = topicsFromUrl('https://solar-panels.example.com/');
  assert(result.includes('energy'), 'solar-panels.example.com: hostname "solar" → includes energy');
}
assert(!topicsFromUrl('https://developer.mozilla.org/').includes('transport'), 'developer.mozilla.org: "ev" in hostname ignored (too short)');
assert(!topicsFromUrl('https://events.google.com/').includes('transport'), 'events.google.com: "ev" in hostname ignored (too short)');
assert(!topicsFromUrl('https://climate.weather.gc.ca/').includes('policy'), 'climate.weather.gc.ca: no specific topics (civic match handles relevance)');
// Short keywords still match in paths
assert(topicsFromUrl('https://example.com/ev-guide').includes('transport'), 'ev in path still matches');

// No topics for unrelated pages
assert(topicsFromUrl('https://google.com/search?q=cats').length === 0, 'Google cats search → no topics');
assert(topicsFromUrl('https://github.com/user/repo').length === 0, 'GitHub repo → no topics');
assert(topicsFromUrl('invalid-url').length === 0, 'Invalid URL → no topics');

// ===========================================================================
// 9. Topic affinity boosting
// ===========================================================================
console.log('\n--- Affinity Boosting ---');

const zeroes = {
  'energy': 0, 'transport': 0, 'built-environment': 0, 'food-land': 0,
  'nature': 0, 'industry-materials': 0, 'policy': 0,
  'community': 0, 'professional': 0, 'hands-on': 0, 'advocacy': 0,
  'learning': 0, 'creative': 0,
};

{
  const boosted = boostAffinities({ ...zeroes, energy: 0.2 }, ['energy']);
  assert(boosted.energy >= 0.8, `Boost energy from 0.2: ${boosted.energy} >= 0.8`);
  assert(boosted.transport === 0, 'Unboosted transport stays 0');
}

{
  const boosted = boostAffinities({ ...zeroes, nature: 0.5 }, ['nature'], 0.6);
  assert(boosted.nature <= 1.0, `Boost capped at 1.0: ${boosted.nature}`);
  assert(boosted.nature >= 1.0, `0.5 + 0.6 clamps to 1.0: ${boosted.nature}`);
}

{
  const boosted = boostAffinities({ ...zeroes }, ['energy', 'policy']);
  assert(boosted.energy >= 0.6, 'Multi-topic boost: energy >= 0.6');
  assert(boosted.policy >= 0.6, 'Multi-topic boost: policy >= 0.6');
  assert(boosted.nature === 0, 'Unboosted nature stays 0');
}

{
  const original = { ...zeroes, energy: 0.3 };
  boostAffinities(original, ['energy']);
  assert(original.energy === 0.3, 'boostAffinities does not mutate input');
}

// ===========================================================================
// Summary
// ===========================================================================
console.log(`\n${'='.repeat(60)}`);
console.log(`Pillar Contract: ${passes} passed, ${failures} failed`);
if (failures > 0) {
  console.error('CONTRACT VIOLATIONS — fix before continuing refactor');
  process.exit(1);
}
console.log('All behavioral contracts verified.\n');
