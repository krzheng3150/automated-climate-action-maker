/// <reference types="chrome" />

import { FEEDBACK_APPS_SCRIPT_URL, formatFeedbackTSV, recordDiagnostic, resolveNudgeCooldown, STORAGE_KEYS, acamGet, acamSet, type FeedbackMeta } from '../index';
import { buildSearchUrl, openOutbound, partnersInGroup, type OutboundPartner } from '../outbound';
import { detectRecipe } from '../recipe-detect';
import { REWARDS } from '../rewards';
import type { RecipeSuggestionView } from '../food/suggest';
import type { Pillar, PageContext, CardSpec, CardHelpers } from './types';

// ===========================================================================
// Civic
// ===========================================================================

const CIVIC_HOSTNAMES = [
  'theguardian.com',
  'nytimes.com',
  'bbc.co',
  'washingtonpost.com',
  'cnn.com',
  'reuters.com',
  'apnews.com',
  'npr.org',
  'cbc.ca',
  'abcnews.go.com',
  'nbcnews.com',
  'independent.co.uk',
  'theglobeandmail.com',
  'thestar.com',
  'abc.net.au',
  'aljazeera.com',
  'france24.com',
  'dw.com',
  'theverge.com',
  'arstechnica.com',
  'grist.org',
  'insideclimatenews.org',
  'carbonbrief.org',
  'theconversation.com',
  'vox.com',
];

const CIVIC_PATH_KEYWORDS = [
  '/climate',
  '/environment',
  '/sustainability',
  '/energy-transition',
  '/green-energy',
  '/net-zero',
  '/pollution',
  '/renewable',
  '/fossil-fuel',
  '/carbon',
  '/biodiversity',
  '/deforestation',
  '/clean-energy',
  'global-warming',
  'climate-change',
  'climate-crisis',
];

export function matchCivicPage(ctx: PageContext): Record<string, unknown> | null {
  const { hostname, href } = ctx;

  for (const h of CIVIC_HOSTNAMES) {
    if (hostname.includes(h)) return { via: 'hostname', host: h };
  }

  if (hostname.includes('reddit.com')) {
    const climateSubreddits = [
      '/r/climate', '/r/environment', '/r/sustainability',
      '/r/renewableenergy', '/r/zerowaste', '/r/solarpunk',
      '/r/climatechange', '/r/energy', '/r/electricvehicles',
      '/r/conservation', '/r/greeninvestor',
    ];
    for (const sub of climateSubreddits) {
      if (ctx.pathname.includes(sub)) return { via: 'subreddit', subreddit: sub };
    }
  }

  for (const kw of CIVIC_PATH_KEYWORDS) {
    if (href.includes(kw)) return { via: 'keyword', keyword: kw };
  }

  return null;
}

interface PrefetchedCivicResp {
  actions: Array<{
    id: string;
    title: string;
    url: string;
    platform: string;
    type: string;
    signatures?: number;
    frame?: string;
    connector?: string;
  }>;
  region: { country: string; countryName?: string };
}

function recordCivicInteraction(
  action: { id: string; title: string; url: string; platform: string },
  outcome: 'clicked' | 'dismissed',
): void {
  chrome.runtime.sendMessage({
    type: 'RECORD_CIVIC_INTERACTION',
    payload: {
      actionId: action.id,
      actionTitle: action.title,
      actionUrl: action.url,
      platform: action.platform,
      outcome,
      timestamp: Date.now(),
    },
  });
}

export const civicPillar: Pillar = {
  id: 'civic',
  priority: 10,
  forceKey: 'a',
  trigger: { type: 'scroll-or-timeout', scrollPx: 120, timeoutMs: 4000 },

  match(ctx: PageContext): Record<string, unknown> | null {
    return matchCivicPage(ctx);
  },

  async prepare(
    _matchData: Record<string, unknown>,
    _ctx: PageContext,
  ): Promise<CardSpec | null> {
    const resp = await new Promise<PrefetchedCivicResp | null>((resolve) => {
      chrome.runtime.sendMessage({ type: 'GET_CIVIC_ACTIONS', payload: { pageUrl: _ctx.href } }, (r) => {
        if (!r || !r.actions || r.actions.length === 0) {
          resolve(null);
        } else {
          resolve(r as PrefetchedCivicResp);
        }
      });
    });

    if (!resp) {
      recordDiagnostic({ source: 'content', level: 'info', event: 'NUDGE_SUPPRESSED', details: 'No civic actions available' });
      return null;
    }

    const topAction = resp.actions[0];
    const shownAction = {
      id: topAction.id,
      title: topAction.title,
      url: topAction.url,
      platform: topAction.platform,
    };

    const regionLabel = resp.region.countryName || resp.region.country;
    const sigText = topAction.signatures ? ` — ${topAction.signatures.toLocaleString()} signatures` : '';

    return {
      badge: { text: '\u{1F3DB}\u{FE0F} Civic Action Nudge', style: 'active-civic' },
      title: `Climate Action in ${regionLabel}`,
      description: topAction.frame || `${topAction.platform}: Take action on a real ${topAction.type} relevant to your browsing interests.`,
      connector: topAction.connector,
      snippet: `${topAction.title}${sigText}`,
      buildActions(container: HTMLElement, helpers: CardHelpers) {
        const actionBtn = document.createElement('button');
        actionBtn.id = 'action-btn';
        actionBtn.className = 'btn btn-primary';
        actionBtn.textContent = 'Take Action';
        container.appendChild(actionBtn);

        actionBtn.addEventListener('click', () => {
          recordCivicInteraction(shownAction, 'clicked');
          if (topAction.url) {
            openOutbound(topAction.url, { source: 'content', placement: 'civic-action' });
          }
          recordDiagnostic({
            source: 'content',
            level: 'info',
            event: 'ACTION_EXECUTED',
            details: `Civic action opened (+${REWARDS.civicLetter.points} pts)${topAction.url ? '' : ' (generic fallback)'}`,
          });
          chrome.runtime.sendMessage(
            {
              type: 'RECORD_ACTION',
              payload: {
                actionId: 'civic_petition_sent',
                label: 'Civic Action',
                co2SavedKg: REWARDS.civicLetter.co2SavedKg,
                points: REWARDS.civicLetter.points,
              },
            },
            () => {
              helpers.showSuccess('✓ Civic Action Opened!', 'Every signature counts');
            },
          );
        });
      },
      feedback: {
        recId: 'civic_action',
        recTitle: 'Civic Action',
        meta: { type: 'civic' } as FeedbackMeta,
        onVote: (vote) => recordCivicInteraction(shownAction, vote === 'up' ? 'clicked' : 'dismissed'),
      },
    };
  },
};

// ===========================================================================
// Circular
// ===========================================================================

type ProductCategory = 'electronics' | 'fashion' | 'books' | 'home';
type NudgeCooldowns = Partial<Record<ProductCategory, number>>;
type NudgeCategoryOverrides = Partial<Record<ProductCategory, number>>;

const DEFAULT_COOLDOWN_HOURS = 22;

const FREQUENCY_PRESETS = [
  { label: 'Always', hours: 0 },
  { label: '22h', hours: 22 },
  { label: '3d', hours: 72 },
  { label: '7d', hours: 168 },
  { label: '30d', hours: 720 },
  { label: 'Off', hours: -1 },
] as const;

interface CategoryConfig {
  group: NonNullable<OutboundPartner['group']>;
  badge: string;
  title: string;
  description: string;
  co2Note: string;
}

const CATEGORY_CONFIG: Record<ProductCategory, CategoryConfig> = {
  electronics: {
    group: 'circular_marketplace',
    badge: '♻️ Compare Circular Options',
    title: 'Find Refurbished Alternatives',
    description: 'Manufacturing accounts for ~80% of electronics emissions. Compare verified second-life options to avoid high factory carbon.',
    co2Note: 'Save up to ~65 kg CO₂e',
  },
  fashion: {
    group: 'secondhand_fashion',
    badge: '♻️ Shop Secondhand',
    title: 'Find Pre-Loved Alternatives',
    description: 'The fashion industry produces ~10% of global carbon emissions. Buying secondhand extends garment life and skips new production.',
    co2Note: 'Save up to ~20 kg CO₂e per garment',
  },
  books: {
    group: 'used_books',
    badge: '📚 Buy Used',
    title: 'Find Used Copies',
    description: 'A new book produces ~7 kg CO₂e in paper, printing, and shipping. Used books skip all of that.',
    co2Note: 'Save up to ~7 kg CO₂e',
  },
  home: {
    group: 'secondhand_home',
    badge: '♻️ Shop Pre-Owned',
    title: 'Find Secondhand Alternatives',
    description: 'Furniture manufacturing has a significant carbon footprint. Pre-owned pieces skip the factory entirely.',
    co2Note: 'Avoid manufacturing emissions',
  },
};

const PRODUCT_PATH_PATTERNS = [
  '/dp/', '/ip/', '/product', '/item', '/gp/product',
  '/shop/', '/buy/', '/p/',
];

const TRANSACTIONAL_PATH_PATTERNS = [
  '/cart', '/checkout', '/basket', '/order', '/payment',
  '/pay/', '/receipt', '/confirmation', '/thank-you', '/thankyou',
];

const PRODUCT_PATH_RE = /\/[a-z]+-[a-z]+-[a-z]+\/\d/;

export function isTransactionalPage(ctx: PageContext): boolean {
  const { pathname } = ctx;
  for (const p of TRANSACTIONAL_PATH_PATTERNS) {
    if (pathname.includes(p)) return true;
  }
  return false;
}

export function isProductPage(ctx: PageContext): boolean {
  if (isTransactionalPage(ctx)) return false;
  const { pathname } = ctx;
  for (const p of PRODUCT_PATH_PATTERNS) {
    if (pathname.includes(p)) return true;
  }
  return PRODUCT_PATH_RE.test(pathname);
}

export function detectProductCategory(hostname: string, pathname: string): ProductCategory {
  if (hostname.includes('bestbuy.com') || hostname.includes('apple.com') ||
      hostname.includes('newegg.com') || hostname.includes('bhphotovideo.com')) {
    return 'electronics';
  }
  if (hostname.includes('nordstrom.com') || hostname.includes('macys.com') ||
      hostname.includes('hm.com') || hostname.includes('zara.com') ||
      hostname.includes('nike.com') || hostname.includes('gap.com') ||
      hostname.includes('oldnavy.com') || hostname.includes('asos.com') ||
      hostname.includes('shein.com') || hostname.includes('uniqlo.com') ||
      hostname.includes('forever21.com') || hostname.includes('lululemon.com') ||
      hostname.includes('jcrew.com') || hostname.includes('bananarepublic.com') ||
      hostname.includes('urbanoutfitters.com') || hostname.includes('anthropologie.com') ||
      hostname.includes('freepeople.com') || hostname.includes('abercrombie.com') ||
      hostname.includes('ae.com') || hostname.includes('express.com') ||
      hostname.includes('mango.com') || hostname.includes('adidas.com') ||
      hostname.includes('puma.com') || hostname.includes('underarmour.com') ||
      hostname.includes('newbalance.com') || hostname.includes('reebok.com') ||
      hostname.includes('brooksbrothers.com') || hostname.includes('rei.com')) {
    return 'fashion';
  }
  if (hostname.includes('barnesandnoble.com')) return 'books';
  if (hostname.includes('wayfair.com') || hostname.includes('ikea.com') ||
      hostname.includes('potterybarn.com') || hostname.includes('crateandbarrel.com') ||
      hostname.includes('westelm.com') || hostname.includes('overstock.com') ||
      hostname.includes('restorationhardware.com') || hostname.includes('cb2.com') ||
      hostname.includes('article.com') || hostname.includes('worldmarket.com')) {
    return 'home';
  }

  if (/\/(?:clothing|fashion|shoes|apparel|womens|mens)(?:\/|$)/.test(pathname)) return 'fashion';
  if (/\/(?:books|kindle|audiobooks)(?:\/|$)/.test(pathname)) return 'books';
  if (/\/(?:furniture|home-?decor|patio|bed-bath)(?:\/|$)/.test(pathname)) return 'home';

  return 'electronics';
}

const TITLE_CATEGORY_KEYWORDS: Record<string, ProductCategory> = {
  'electronics': 'electronics',
  'cell phones': 'electronics',
  'computers': 'electronics',
  'camera': 'electronics',
  'video games': 'electronics',
  'clothing': 'fashion',
  'shoes': 'fashion',
  'jewelry': 'fashion',
  'sports': 'fashion',
  'outdoors': 'fashion',
  'books': 'books',
  'kindle': 'books',
  'audible': 'books',
  'home': 'home',
  'kitchen': 'home',
  'furniture': 'home',
  'garden': 'home',
  'patio': 'home',
  'tools': 'home',
};

const MULTI_CATEGORY_HOSTS = ['amazon.com', 'walmart.com', 'target.com'];

export function extractCategoryFromTitle(title: string): ProductCategory | null {
  const suffix = title.split(':').pop()?.trim().toLowerCase();
  if (!suffix) return null;
  for (const [keyword, category] of Object.entries(TITLE_CATEGORY_KEYWORDS)) {
    if (suffix.includes(keyword)) return category;
  }
  return null;
}

const CIRCULAR_EXTRA_STYLES = `
  .circular-btn {
    background: #ecfdf5;
    color: #065f46;
    border: 1px solid #10b981;
    flex: 1;
    text-align: center;
    padding: 8px 6px;
    font-size: 11px;
  }
  .circular-btn:hover { background: #059669; color: #ffffff; }
  .circular-btn.clicked {
    background: #059669; color: #ffffff;
    cursor: default; opacity: 0.8;
  }
  .circular-btn.clicked:hover { opacity: 0.8; }
  .frequency-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid #e5e7eb;
  }
  .frequency-label {
    font-size: 10px;
    color: #9ca3af;
    white-space: nowrap;
  }
  .frequency-dial {
    display: flex;
    gap: 4px;
    flex: 1;
  }
  .freq-btn {
    flex: 1;
    padding: 3px 0;
    border: 1px solid #e5e7eb;
    border-radius: 4px;
    background: #f9fafb;
    color: #6b7280;
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
    text-align: center;
    transition: all 0.15s ease;
  }
  .freq-btn:hover { background: #f3f4f6; border-color: #d1d5db; }
  .freq-btn.active {
    background: #ecfdf5;
    border-color: #10b981;
    color: #065f46;
  }
  .freq-btn.off { color: #ef4444; }
  .freq-btn.off.active {
    background: #fef2f2;
    border-color: #f87171;
    color: #dc2626;
  }
`;

function extractProductTitle(): string {
  const urlParams = new URLSearchParams(window.location.search);
  const demoItem = urlParams.get('item');
  if (demoItem) return demoItem;

  const ldJsonScripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of ldJsonScripts) {
    try {
      const data = JSON.parse(script.textContent || '');
      if (data['@type'] === 'Product' && data.name) {
        return cleanProductTitle(String(data.name));
      }
    } catch { /* ignore invalid JSON-LD */ }
  }

  const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
  if (ogTitle) return cleanProductTitle(ogTitle);

  const rawTitle = document.title ? document.title.split(/[-|:–]/)[0].trim() : '';
  return cleanProductTitle(rawTitle) || 'MacBook Pro M3';
}

function cleanProductTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/(with\s+.*|for\s+.*)/i, '')
    .replace(/(free shipping|brand new|latest model|oem|renewed|refurbished)/gi, '')
    .replace(/,\s*.*/, '')
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join(' ');
}

async function checkCooldown(category: ProductCategory): Promise<boolean> {
  const data = await acamGet([
    STORAGE_KEYS.NUDGE_COOLDOWNS,
    STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES,
    STORAGE_KEYS.NUDGE_GLOBAL_FREQUENCY,
  ]);
  return resolveNudgeCooldown({
    category,
    now: Date.now(),
    cooldowns: data[STORAGE_KEYS.NUDGE_COOLDOWNS] ?? {},
    overrides: data[STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES] ?? {},
    globalFrequencyHours: data[STORAGE_KEYS.NUDGE_GLOBAL_FREQUENCY],
  });
}

function checkFlexibility(category: ProductCategory): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: 'CHECK_SECONDHAND_NUDGE', payload: { category } },
      (resp) => {
        if (chrome.runtime.lastError || !resp) {
          resolve(true);
          return;
        }
        resolve(resp.show);
      },
    );
  });
}

async function recordNudgeShown(category: ProductCategory): Promise<void> {
  const data = await acamGet(STORAGE_KEYS.NUDGE_COOLDOWNS);
  const cooldowns: NudgeCooldowns = data[STORAGE_KEYS.NUDGE_COOLDOWNS] ?? {};
  cooldowns[category] = Date.now();
  await acamSet({ [STORAGE_KEYS.NUDGE_COOLDOWNS]: cooldowns });
}

async function setFrequencyOverride(category: ProductCategory, hours: number): Promise<void> {
  const data = await acamGet(STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES);
  const overrides: NudgeCategoryOverrides = data[STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES] ?? {};
  overrides[category] = hours;
  await acamSet({ [STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES]: overrides });
}

function buildFrequencyDial(category: ProductCategory, onDismiss: () => void): HTMLElement {
  const row = document.createElement('div');
  row.className = 'frequency-row';

  const label = document.createElement('span');
  label.className = 'frequency-label';
  label.textContent = 'Notify every';
  row.appendChild(label);

  const dial = document.createElement('div');
  dial.className = 'frequency-dial';

  const loadActive = async () => {
    const data = await acamGet([
      STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES,
      STORAGE_KEYS.NUDGE_GLOBAL_FREQUENCY,
    ]);
    const overrides: NudgeCategoryOverrides = data[STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES] ?? {};
    return overrides[category] ?? data[STORAGE_KEYS.NUDGE_GLOBAL_FREQUENCY] ?? DEFAULT_COOLDOWN_HOURS;
  };

  for (const preset of FREQUENCY_PRESETS) {
    const btn = document.createElement('button');
    btn.className = `freq-btn${preset.hours === -1 ? ' off' : ''}`;
    btn.textContent = preset.label;

    loadActive().then((active) => {
      if (preset.hours === active) btn.classList.add('active');
    });

    btn.addEventListener('click', () => {
      for (const sibling of dial.querySelectorAll('.freq-btn')) {
        sibling.classList.remove('active');
      }
      btn.classList.add('active');
      setFrequencyOverride(category, preset.hours);
      recordDiagnostic({
        source: 'content',
        level: 'info',
        event: 'NUDGE_FREQUENCY_CHANGED',
        details: `Category: ${category}, set to: ${preset.label} (${preset.hours}h)`,
      });
      if (preset.hours === -1) {
        setTimeout(() => onDismiss(), 600);
      }
    });

    dial.appendChild(btn);
  }

  row.appendChild(dial);
  return row;
}

export const circularPillar: Pillar = {
  id: 'circular',
  priority: 20,
  forceKey: 'c',
  trigger: { type: 'timeout', delayMs: 1200 },
  extraStyles: CIRCULAR_EXTRA_STYLES,

  match(ctx: PageContext): Record<string, unknown> | null {
    if (!isProductPage(ctx)) return null;
    const category = detectProductCategory(ctx.hostname, ctx.pathname);
    return { category };
  },

  async prepare(
    matchData: Record<string, unknown>,
    ctx: PageContext,
  ): Promise<CardSpec | null> {
    let category = (matchData['category'] as ProductCategory | undefined)
      ?? detectProductCategory(ctx.hostname, ctx.pathname);
    if (category === 'electronics' && MULTI_CATEGORY_HOSTS.some((h) => ctx.hostname.includes(h))) {
      category = extractCategoryFromTitle(document.title) ?? category;
    }
    const catConfig = CATEGORY_CONFIG[category];
    const isForced = !!matchData['forced'];

    if (!isForced) {
      const allowed = await checkCooldown(category);
      if (!allowed) {
        recordDiagnostic({ source: 'content', level: 'info', event: 'NUDGE_SUPPRESSED', details: `Cooldown active for ${category}` });
        return null;
      }
      const flexible = await checkFlexibility(category);
      if (!flexible) {
        recordDiagnostic({ source: 'content', level: 'info', event: 'NUDGE_SUPPRESSED', details: `Low flexibility for ${category}` });
        return null;
      }
    }

    const productTitle = extractProductTitle();
    const group = catConfig.group;
    const partners = partnersInGroup(group);

    recordDiagnostic({ source: 'content', level: 'info', event: 'NUDGE_SHOWN', details: `Category: ${category}` });

    return {
      badge: { text: catConfig.badge, style: 'passive-eco' },
      title: catConfig.title,
      description: catConfig.description,
      snippet: `Target: ${productTitle} (${catConfig.co2Note})`,
      startHidden: !isForced,
      buildActions(container: HTMLElement, helpers: CardHelpers) {
        const btnMap: Record<string, HTMLButtonElement> = {};
        for (const provider of partners) {
          const btn = document.createElement('button');
          btn.className = 'btn circular-btn';
          btn.textContent = provider.name;
          const targetUrl = buildSearchUrl(provider, productTitle);

          btn.addEventListener('click', () => {
            if (btn.classList.contains('clicked')) return;
            recordNudgeShown(category);
            recordDiagnostic({
              source: 'content',
              level: 'info',
              event: 'NUDGE_CLICKED',
              details: `Category: ${category}, partner: ${provider.name}`,
            });
            btn.classList.add('clicked');
            btn.textContent = `✓ ${provider.name}`;

            recordDiagnostic({
              source: 'content',
              level: 'info',
              event: 'CIRCULAR_REDIRECT',
              details: `Dispatched circular marketplace redirect: ${provider.name} (+${REWARDS.circularSearch.points} pts)`,
            });
            if (targetUrl) {
              openOutbound(targetUrl, { source: 'content', placement: 'in-page' });
            }
            chrome.runtime.sendMessage({
              type: 'RECORD_ACTION',
              payload: {
                actionId: 'circular_marketplace_search',
                label: `${provider.name} Search`,
                co2SavedKg: REWARDS.circularSearch.co2SavedKg,
                points: REWARDS.circularSearch.points,
              },
            });
          });
          container.appendChild(btn);
          btnMap[provider.id] = btn;
        }

        if (!isForced) {
          chrome.runtime.sendMessage(
            { type: 'CHECK_AVAILABILITY', payload: { group, query: productTitle } },
            (resp) => {
              const avail: Record<string, boolean> = resp?.availability ?? {};
              let anyVisible = false;
              for (const [id, btn] of Object.entries(btnMap)) {
                if (avail[id] === true) {
                  anyVisible = true;
                } else {
                  btn.style.display = 'none';
                }
              }
              if (!anyVisible) {
                helpers.removeCard();
                return;
              }
              const card = container.closest('.acam-card') as HTMLElement | null;
              if (card) card.style.display = '';
            },
          );
        }
      },
      buildExtras(card: HTMLElement) {
        card.appendChild(buildFrequencyDial(category, () => {
          card.closest('#acam-overlay-host')?.remove();
        }));
      },
      feedback: {
        recId: `circular_${category}`,
        recTitle: `${category} Nudge`,
        meta: { type: 'circular', category } as FeedbackMeta,
      },
      onDismiss() {
        recordNudgeShown(category);
        recordDiagnostic({
          source: 'content',
          level: 'info',
          event: 'NUDGE_DISMISSED',
          details: `Category: ${category}`,
        });
      },
    };
  },
};

// ===========================================================================
// Food
// ===========================================================================

const FOOD_EXTRA_STYLES = `
  .detail-list {
    margin: 0 0 12px 0;
    padding: 0 0 0 16px;
    font-size: 11px;
    color: #374151;
    line-height: 1.5;
  }
  .fine-print {
    font-size: 10px;
    color: #6b7280;
    line-height: 1.4;
    margin: 0 0 4px 0;
  }
  .evidence-sources { margin-bottom: 12px; }
  .evidence-link {
    color: #2563eb;
    text-decoration: underline;
    cursor: pointer;
  }
  .evidence-link:hover { color: #1d4ed8; }
  .btn-quiet {
    background: transparent;
    color: #6b7280;
    border: 1px solid #e5e7eb;
  }
  .btn-quiet:hover { background: #f3f4f6; }
`;

export const foodPillar: Pillar = {
  id: 'food',
  priority: 30,
  trigger: { type: 'timeout', delayMs: 1500 },
  extraStyles: FOOD_EXTRA_STYLES,

  match(_ctx: PageContext): Record<string, unknown> | null {
    // Always match — recipe detection is deferred to prepare() so the page
    // has time to render its markup (the trigger delay provides that window).
    return {};
  },

  async prepare(
    _matchData: Record<string, unknown>,
    _ctx: PageContext,
  ): Promise<CardSpec | null> {
    const recipe = detectRecipe(document);
    if (!recipe) return null;
    recordDiagnostic({
      source: 'content',
      level: 'info',
      event: 'RECIPE_DETECTED',
      details: `via=${recipe.via} ingredients=${recipe.ingredients.length}`,
    });

    const view = await new Promise<RecipeSuggestionView | null>((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'ANALYZE_RECIPE',
          payload: {
            name: recipe.name,
            ingredients: recipe.ingredients,
            recipeYield: recipe.recipeYield,
            keywords: recipe.keywords,
            category: recipe.category,
            cuisine: recipe.cuisine,
          },
        },
        (response?: { suggestion?: RecipeSuggestionView | null }) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response?.suggestion ?? null);
        },
      );
    });

    if (!view) return null;

    return buildFoodCardSpec(view);
  },
};

function buildFoodCardSpec(view: RecipeSuggestionView): CardSpec {
  const lines = [
    `${view.fromLabel}: ${view.fromGramsBefore} g → ${view.fromGramsAfter} g`,
    `${view.toLabel}: add ${view.toGrams} g`,
    view.dishReductionPercent !== null
      ? `Whole recipe: about ${view.dishReductionPercent}% less CO₂e`
      : `Those ingredients: about ${view.lineReductionPercent}% less CO₂e`,
    `Saves about ${view.co2eSavedKg} kg CO₂e`,
  ];

  return {
    badge: { text: '🥗 Lower-carbon swap', style: 'passive-eco' },
    title: view.title,
    description: view.summary,
    buildActions(container: HTMLElement, helpers: CardHelpers) {
      const card = container.closest('.acam-card');
      if (card) {
        const list = document.createElement('ul');
        list.className = 'detail-list';
        list.id = 'swap-amounts';
        for (const line of lines) {
          const item = document.createElement('li');
          item.textContent = line;
          list.appendChild(item);
        }

        const fine = document.createElement('p');
        fine.className = 'fine-print';
        fine.textContent = `${view.caveat ?? ''} Estimates only.`.trim();

        card.insertBefore(list, container);
        card.insertBefore(fine, container);

        if (view.evidence.length > 0) {
          const sourceLine = document.createElement('p');
          sourceLine.className = 'fine-print evidence-sources';
          sourceLine.appendChild(document.createTextNode('Based on: '));
          view.evidence.forEach((e, i) => {
            if (i > 0) sourceLine.appendChild(document.createTextNode(', '));
            const link = document.createElement('span');
            link.className = 'evidence-link';
            link.textContent = e.source;
            link.addEventListener('click', () => {
              openOutbound(e.url, { source: 'content', placement: 'evidence-link' });
            });
            sourceLine.appendChild(link);
          });
          card.insertBefore(sourceLine, container);
        }
      }

      const acceptBtn = document.createElement('button');
      acceptBtn.id = 'swap-accept-btn';
      acceptBtn.className = 'btn btn-primary';
      acceptBtn.textContent = "I'll cook it this way";
      acceptBtn.addEventListener('click', () => {
        recordDiagnostic({
          source: 'content',
          level: 'info',
          event: 'ACTION_EXECUTED',
          details: `Food swap accepted: ${view.ruleId}`,
        });
        chrome.runtime.sendMessage(
          {
            type: 'RECORD_ACTION',
            payload: {
              actionId: `food_swap_${view.ruleId}`,
              label: view.title,
              co2SavedKg: view.co2eSavedKg,
              points: REWARDS.foodSwap.points,
            },
          },
          () => {
            helpers.showSuccess(
              '✓ Nice swap!',
              `About ${view.co2eSavedKg} kg CO₂e saved`,
            );
          },
        );
      });

      const skipBtn = document.createElement('button');
      skipBtn.id = 'swap-skip-btn';
      skipBtn.className = 'btn btn-quiet';
      skipBtn.textContent = 'Not for me';
      skipBtn.addEventListener('click', () => {
        showRejectFeedback(view, container, helpers);
      });

      container.append(acceptBtn, skipBtn);
    },
    feedback: {
      recId: `food_swap_${view.ruleId}`,
      recTitle: view.title,
      meta: {
        type: 'food_swap',
        ruleId: view.ruleId,
        dishDetected: view.dishDetected ?? undefined,
        evidenceCount: view.evidenceCount,
        replaceFraction: view.replaceFraction,
        co2eSavedKg: view.co2eSavedKg,
      } as FeedbackMeta,
    },
  };
}

function showRejectFeedback(
  view: RecipeSuggestionView,
  container: HTMLElement,
  helpers: CardHelpers,
): void {
  container.replaceChildren();
  container.className = 'reject-feedback';

  const prompt = document.createElement('div');
  prompt.className = 'feedback-label';
  prompt.textContent = 'Why not? (optional)';

  const input = document.createElement('textarea');
  input.className = 'feedback-comment';
  input.placeholder = "e.g. I don't like lentils, dietary restriction...";
  input.rows = 2;

  const btnRow = document.createElement('div');
  btnRow.className = 'action-row';

  const submitBtn = document.createElement('button');
  submitBtn.className = 'btn btn-primary';
  submitBtn.textContent = 'Share with developer';
  submitBtn.addEventListener('click', () => {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';
    const comment = input.value.trim();
    const meta: FeedbackMeta = {
      type: 'food_swap',
      ruleId: view.ruleId,
      dishDetected: view.dishDetected ?? undefined,
      evidenceCount: view.evidenceCount,
      replaceFraction: view.replaceFraction,
      co2eSavedKg: view.co2eSavedKg,
      cardVisibleMs: helpers.cardShownAt() ? Date.now() - helpers.cardShownAt() : undefined,
    };
    chrome.runtime.sendMessage(
      {
        type: 'RECORD_FEEDBACK',
        payload: {
          recId: `food_swap_${view.ruleId}`,
          recTitle: view.title,
          vote: 'down' as const,
          comment,
          meta,
        },
      },
      () => {
        if (FEEDBACK_APPS_SCRIPT_URL) {
          const entry = {
            recId: `food_swap_${view.ruleId}`,
            recTitle: view.title,
            vote: 'down' as const,
            comment,
            timestamp: Date.now(),
            meta,
          };
          const tsv = formatFeedbackTSV([entry]);
          const encoded = encodeURIComponent(tsv.slice(0, 1800));
          openOutbound(`${FEEDBACK_APPS_SCRIPT_URL}?feedback=${encoded}`, { source: 'content', placement: 'share-feedback' });
        }
        container.replaceChildren();
        const thanks = document.createElement('div');
        thanks.className = 'success-title';
        thanks.textContent = '✓ Thanks for the feedback!';
        container.appendChild(thanks);
        setTimeout(() => helpers.removeCard(), 1500);
      },
    );
  });

  const skipBtn = document.createElement('button');
  skipBtn.className = 'btn btn-quiet';
  skipBtn.textContent = 'Skip';
  skipBtn.addEventListener('click', () => helpers.removeCard());

  btnRow.append(submitBtn, skipBtn);
  container.append(prompt, input, btnRow);
  input.focus();
}
