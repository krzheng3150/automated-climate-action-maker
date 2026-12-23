// Build-time generator: fetches civic actions from public APIs and scrapes,
// then outputs src/civic/data.ts — a static TypeScript module bundled into
// the extension. The extension never makes network calls itself.
//
// Usage: node scripts/fetch-civic-actions.mjs
// Sources: UK Parliament Petitions API, Mobilize US events API, Luma climate events,
//          350.org campaigns page, Leadnow.ca WP API, ourcommons.ca e-Petitions

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';

const __filename = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(__filename), '..');
const OUT_PATH = path.join(projectRoot, 'src', 'civic', 'data.ts');

// Maps keywords → ClimateTopic values from src/civic/topics.ts
const TOPIC_KEYWORDS = {
  energy: ['renewable energy', 'solar', 'wind energy', 'clean electricity', 'nuclear', 'clean energy', 'energy transition'],
  transport: ['electric vehicle', 'cycling', 'public transport', 'aviation emissions', 'ev '],
  'food-land': ['agriculture', 'food waste', 'farming emissions', 'pesticide', 'food'],
  nature: ['biodiversity', 'deforestation', 'wildlife', 'ocean', 'national park', 'conservation', 'nature', 'forest', 'wetland', 'endangered'],
  'industry-materials': ['plastic', 'recycling', 'waste reduction', 'landfill', 'right to repair', 'circular economy', 'reuse', 'mining', 'critical mineral'],
  policy: ['climate', 'net zero', 'carbon tax', 'emissions', 'green new deal', 'regulation', 'greenhouse', 'environment', 'legislation'],
  advocacy: ['petition', 'campaign', 'demand', 'tell', 'sign', 'urge', 'call on', 'write to', 'lobby', 'pipeline', 'fossil fuel', 'oil', 'coal', 'fracking', 'divest'],
  community: ['community', 'local', 'neighbourhood', 'volunteer', 'mutual aid'],
  hands_on: ['tree planting', 'cleanup', 'restoration', 'composting', 'garden'],
};

function inferTopics(title) {
  const lower = title.toLowerCase();
  const result = {};
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
    const key = topic === 'hands_on' ? 'hands-on' : topic;
    let matchCount = 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) matchCount++;
    }
    if (matchCount > 0) {
      result[key] = Math.min(0.9, 0.5 + matchCount * 0.2);
    }
  }
  if (Object.keys(result).length === 0) {
    result.policy = 0.5;
  }
  return result;
}

// ---------------------------------------------------------------------------
// UK Parliament Petitions API (free, no auth, JSON)
// ---------------------------------------------------------------------------

async function fetchUKPetitions() {
  const actions = [];
  const queries = ['climate', 'renewable energy', 'fossil fuel', 'biodiversity', 'pollution', 'transport emissions'];

  for (const q of queries) {
    try {
      const url = `https://petition.parliament.uk/petitions.json?state=open&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url);
      if (!resp.ok) {
        console.warn(`  UK Petitions query "${q}" returned ${resp.status}`);
        continue;
      }
      const json = await resp.json();
      const petitions = json.data || [];
      for (const p of petitions) {
        const attrs = p.attributes || {};
        if (attrs.state !== 'open') continue;
        actions.push({
          id: `uk-${p.id}`,
          title: (attrs.action || '').trim(),
          url: `https://petition.parliament.uk/petitions/${p.id}`,
          platform: 'UK Parliament Petitions',
          region: 'GB',
          topics: inferTopics(attrs.action || ''),
          type: 'petition',
          signatures: attrs.signature_count || 0,
          deadline: attrs.closed_at || undefined,
          fetchedAt: Date.now(),
        });
      }
    } catch (err) {
      console.warn(`  UK Petitions query "${q}" failed:`, err.message);
    }
  }

  return dedup(actions);
}

// ---------------------------------------------------------------------------
// Mobilize (MobilizeAmerica) public API — US civic events
// Free, no auth required, 15 req/sec. Docs: github.com/mobilizeamerica/api
// ---------------------------------------------------------------------------

const MOBILIZE_BASE = 'https://api.mobilize.us/v1';

// Known climate/environment org IDs on Mobilize (discovered via API scan).
// Events from these orgs are included without keyword filtering.
const MOBILIZE_CLIMATE_ORG_IDS = [
  1094,   // Food & Water Action
  2425,   // Sunrise Movement
  9147,   // Food & Water Watch
  29504,  // New Jersey League of Conservation Voters
  37003,  // Rock Creek Conservancy Inc.
  37405,  // Minnesota Environmental Justice Table / Zero Burn Coalition
];

const CLIMATE_ORG_NAME_KEYWORDS = [
  'climate', 'sunrise', 'sierra', 'greenpeace', 'earth', 'environ',
  'nature conserv', 'lcv', 'league of conservation', 'clean energy',
  'fossil', 'audubon', 'water watch', 'food & water', 'food and water',
  'nrdc', 'earthjustice', 'defenders of wildlife', 'wilderness',
  'rainforest', 'chesapeake', 'appalachian', 'ocean', 'solar',
  'clean air', 'zero burn', 'conservancy',
];

const CLIMATE_TITLE_KEYWORDS = [
  'climate', 'renewable energy', 'clean energy', 'fossil fuel', 'fracking',
  'carbon', 'net zero', 'green new deal', 'earth day', 'reforestation',
  'tree planting', 'climate strike', 'climate action', 'climate justice',
  'climate march', 'environmental justice', 'clean air', 'clean water',
  'pollution', 'emissions', 'biodiversity', 'deforestation', 'conservation',
  'sustainability', 'recycling', 'ocean cleanup', 'wetland restoration',
  'endangered species', 'wildfire', 'solar', 'wind energy',
];

function isClimateOrg(sponsor) {
  if (!sponsor) return false;
  if (MOBILIZE_CLIMATE_ORG_IDS.includes(sponsor.id)) return true;
  const name = (sponsor.name || '').toLowerCase();
  return CLIMATE_ORG_NAME_KEYWORDS.some((kw) => name.includes(kw));
}

function isClimateTitle(title) {
  const lower = title.toLowerCase();
  return CLIMATE_TITLE_KEYWORDS.some((kw) => lower.includes(kw));
}

function mobilizeTypeToAcam(eventType) {
  if (eventType === 'PETITION' || eventType === 'SIGNATURE_GATHERING') return 'petition';
  if (eventType === 'LETTER_WRITING' || eventType === 'ADVOCACY_CALL') return 'campaign';
  return 'event';
}

function parseMobilizeEvent(ev) {
  const title = (ev.title || '').trim();
  const timeslots = (ev.timeslots || []).filter((ts) => ts.start_date * 1000 > Date.now());
  const nextSlot = timeslots[0];
  const deadline = nextSlot ? new Date(nextSlot.end_date * 1000).toISOString() : undefined;
  const loc = ev.location || {};
  const locality = loc.locality || '';
  const state = loc.region || '';
  const locationLabel = [locality, state].filter(Boolean).join(', ');
  const desc = (ev.description || '').replace(/<[^>]+>/g, ' ').trim();
  const innerLoc = loc.location || {};
  const lat = innerLoc.latitude ?? null;
  const lng = innerLoc.longitude ?? null;

  return {
    id: `mobilize-${ev.id}`,
    title: locationLabel ? `${title} — ${locationLabel}` : title,
    url: ev.browser_url || `https://www.mobilize.us/events/${ev.id}`,
    platform: 'Mobilize',
    region: 'US',
    topics: inferTopics(`${title} ${desc}`),
    type: mobilizeTypeToAcam(ev.event_type || 'OTHER'),
    deadline,
    fetchedAt: Date.now(),
    ...(lat != null && lng != null ? { lat, lng } : {}),
  };
}

async function fetchMobilizePage(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

async function fetchMobilizeEvents() {
  const actions = [];
  const maxActions = 40;
  const maxPages = 20;
  const seen = new Set();

  // Strategy 1: Fetch events from known climate orgs (high precision)
  for (const orgId of MOBILIZE_CLIMATE_ORG_IDS) {
    try {
      const json = await fetchMobilizePage(
        `${MOBILIZE_BASE}/organizations/${orgId}/events?timeslot_start=gte_now&per_page=25`,
      );
      for (const ev of json.data || []) {
        if (seen.has(ev.id)) continue;
        seen.add(ev.id);
        actions.push(parseMobilizeEvent(ev));
      }
    } catch (err) {
      console.warn(`  Mobilize org ${orgId} failed:`, err.message);
    }
  }

  // Strategy 2: Scan general events feed, include if sponsor is a climate org
  // or event title has strong climate keywords
  let url = `${MOBILIZE_BASE}/events?timeslot_start=gte_now&per_page=100`;
  for (let page = 0; page < maxPages && actions.length < maxActions; page++) {
    try {
      const json = await fetchMobilizePage(url);
      for (const ev of json.data || []) {
        if (seen.has(ev.id)) continue;
        if (!isClimateOrg(ev.sponsor) && !isClimateTitle(ev.title || '')) continue;
        seen.add(ev.id);
        actions.push(parseMobilizeEvent(ev));
      }
      if (!json.next) break;
      url = json.next;
    } catch (err) {
      console.warn(`  Mobilize page ${page + 1} failed:`, err.message);
      break;
    }
  }

  return dedup(actions).slice(0, maxActions);
}

// ---------------------------------------------------------------------------
// Luma (lu.ma) climate events — undocumented internal API, no auth required.
// Category endpoint returns events tagged "Climate" by Luma's curation.
// ---------------------------------------------------------------------------

const LUMA_API = 'https://api.lu.ma';
const LUMA_CLIMATE_CATEGORY = 'cat-climate';

const LUMA_CLIMATE_CALENDARS = [
  'cal-npP5u5y4VjA3n4M', // Out in Climate
  'cal-B9nVwNtKmO3qpiE', // Climate Draft Community Calendar
  'cal-a4nsa8E4FL0FAOd', // The Climate Party
  'cal-Lly65h9vnpM8dp4', // Soapbox Seattle Community
  'cal-dWMNt952eh2WWAh', // Climate Cafe NYC
  'cal-Cv4SfxulyNrsjTM', // Dear Crisis
];

const LUMA_CLIMATE_TITLE_KEYWORDS = [
  'climate', 'clean energy', 'renewable', 'solar', 'wind energy',
  'fossil fuel', 'carbon', 'net zero', 'sustainability', 'sustainable',
  'environmental', 'conservation', 'biodiversity',
  'pollution', 'emissions', 'electric vehicle', 'cleantech', 'climate tech',
  'clean tech', 'circular economy', 'reforestation', 'deforestation',
  'climate justice', 'climate action', 'climate policy', 'climate week',
  'climate change', 'wildlife', 'ocean',
  'climate resilience', 'climate adaptation', 'decarboni',
  'energy transition', 'climate risk', 'esg', 'impact invest',
  'green energy', 'earth day', 'composting', 'zero waste',
];

const COUNTRY_NAME_TO_ISO = {
  'united states': 'US', 'canada': 'CA', 'united kingdom': 'GB',
  'australia': 'AU', 'new zealand': 'NZ', 'germany': 'DE',
  'france': 'FR', 'india': 'IN', 'japan': 'JP', 'brazil': 'BR',
  'mexico': 'MX', 'netherlands': 'NL', 'spain': 'ES', 'italy': 'IT',
  'sweden': 'SE', 'norway': 'NO', 'denmark': 'DK', 'finland': 'FI',
  'switzerland': 'CH', 'austria': 'AT', 'belgium': 'BE',
  'ireland': 'IE', 'portugal': 'PT', 'south africa': 'ZA',
  'kenya': 'KE', 'nigeria': 'NG', 'singapore': 'SG',
  'south korea': 'KR', 'indonesia': 'ID', 'philippines': 'PH',
  'thailand': 'TH', 'vietnam': 'VN', 'colombia': 'CO',
  'argentina': 'AR', 'chile': 'CL', 'peru': 'PE', 'poland': 'PL',
  'czech republic': 'CZ', 'czechia': 'CZ', 'romania': 'RO',
  'hungary': 'HU', 'greece': 'GR', 'turkey': 'TR', 'israel': 'IL',
  'united arab emirates': 'AE', 'saudi arabia': 'SA',
  'egypt': 'EG', 'morocco': 'MA', 'taiwan': 'TW', 'malaysia': 'MY',
  'pakistan': 'PK', 'bangladesh': 'BD', 'sri lanka': 'LK',
  'costa rica': 'CR', 'panama': 'PA', 'jamaica': 'JM',
};

function lumaCountryToISO(country) {
  if (!country) return 'global';
  const lower = country.toLowerCase().trim();
  return COUNTRY_NAME_TO_ISO[lower] || 'global';
}

function isLumaClimateRelevant(title) {
  const lower = title.toLowerCase();
  return LUMA_CLIMATE_TITLE_KEYWORDS.some((kw) => lower.includes(kw));
}

function parseLumaEvent(entry) {
  const ev = entry.event || {};
  const geo = ev.geo_address_info || {};
  const title = (ev.name || '').trim();
  const isVirtual = ev.location_type === 'online' || ev.location_type === 'zoom' || !geo.country;
  const isoFromCode = (geo.country_code || '').toUpperCase();
  const region = isVirtual ? 'global' : (isoFromCode || lumaCountryToISO(geo.country));
  const cityState = geo.city_state || '';
  const coord = geo.place_coordinate || {};
  const lat = coord.latitude ?? null;
  const lng = coord.longitude ?? null;

  return {
    id: `luma-${ev.api_id || ev.url || ''}`,
    title: cityState && !isVirtual ? `${title} — ${cityState}` : title,
    url: `https://lu.ma/${ev.url}`,
    platform: 'Luma',
    region,
    topics: inferTopics(title),
    type: 'event',
    deadline: ev.end_at || undefined,
    fetchedAt: Date.now(),
    ...(lat != null && lng != null ? { lat, lng } : {}),
  };
}

async function fetchLumaEvents() {
  const actions = [];
  const maxActions = 30;
  const seen = new Set();

  // Pass 1: Calendar-targeted (global coverage, high precision)
  for (const calId of LUMA_CLIMATE_CALENDARS) {
    try {
      const url = `${LUMA_API}/calendar/get-items?calendar_api_id=${calId}&period=future&pagination_limit=25`;
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const json = await resp.json();
      for (const entry of json.entries || []) {
        const ev = entry.event || {};
        const id = ev.api_id || ev.url;
        if (!id || seen.has(id)) continue;
        const title = (ev.name || '').trim();
        if (!title || !isLumaClimateRelevant(title)) continue;
        seen.add(id);
        actions.push(parseLumaEvent(entry));
      }
    } catch (err) {
      console.warn(`  Luma calendar ${calId} failed:`, err.message);
    }
  }

  // Pass 2: Category sweep (volume, may be geo-biased)
  // The climate category is loose, so filter by title keywords.
  let cursor = null;
  const maxPages = 10;
  for (let page = 0; page < maxPages && actions.length < maxActions; page++) {
    try {
      let url = `${LUMA_API}/discover/get-paginated-events?category_api_id=${LUMA_CLIMATE_CATEGORY}&period=future&pagination_limit=50`;
      if (cursor) url += `&pagination_cursor=${encodeURIComponent(cursor)}`;
      const resp = await fetch(url);
      if (!resp.ok) break;
      const json = await resp.json();
      for (const entry of json.entries || []) {
        const ev = entry.event || {};
        const id = ev.api_id || ev.url;
        if (!id || seen.has(id)) continue;
        const title = (ev.name || '').trim();
        if (!title || !isLumaClimateRelevant(title)) continue;
        seen.add(id);
        actions.push(parseLumaEvent(entry));
      }
      if (!json.has_more) break;
      cursor = json.next_cursor;
    } catch (err) {
      console.warn(`  Luma category page ${page + 1} failed:`, err.message);
      break;
    }
  }

  // Prioritize region diversity: sort to spread regions, then cap
  const regionBuckets = {};
  for (const a of actions) {
    (regionBuckets[a.region] ??= []).push(a);
  }
  const diverse = [];
  let added = true;
  while (diverse.length < maxActions && added) {
    added = false;
    for (const region of Object.keys(regionBuckets)) {
      if (regionBuckets[region].length > 0 && diverse.length < maxActions) {
        diverse.push(regionBuckets[region].shift());
        added = true;
      }
    }
  }

  return dedup(diverse);
}

// ---------------------------------------------------------------------------
// 350.org campaigns (server-rendered HTML, permissive robots.txt)
// ---------------------------------------------------------------------------

async function fetch350Campaigns() {
  const actions = [];
  try {
    const resp = await fetch('https://350.org/campaigns/');
    if (!resp.ok) {
      console.warn(`  350.org returned ${resp.status}`);
      return actions;
    }
    const html = await resp.text();
    // Parse campaign cards from the HTML — they follow a repeated pattern
    // <h3 class="..."><a href="URL">TITLE</a></h3>
    const cardRegex = /<h[23][^>]*>\s*<a\s+href="(https:\/\/350\.org\/[^"]+)"[^>]*>([^<]+)<\/a>/gi;
    let match;
    while ((match = cardRegex.exec(html)) !== null) {
      const [, url, title] = match;
      const cleanTitle = title.replace(/&#8217;/g, "'").replace(/&#8211;/g, '–').replace(/&amp;/g, '&').trim();
      if (!cleanTitle) continue;
      actions.push({
        id: `350-${url.replace(/[^a-z0-9]/gi, '-').slice(0, 60)}`,
        title: cleanTitle,
        url,
        platform: '350.org',
        region: 'global',
        topics: inferTopics(cleanTitle),
        type: 'campaign',
        fetchedAt: Date.now(),
      });
    }
  } catch (err) {
    console.warn('  350.org scrape failed:', err.message);
  }
  return dedup(actions);
}

// ---------------------------------------------------------------------------
// Leadnow.ca — WordPress REST API (CA climate campaigns, no auth)
// ---------------------------------------------------------------------------

const LEADNOW_CLIMATE_DEDUPE_KEYWORDS = [
  'pipeline', 'emissions cap', 'fossil fuel', 'big oil', 'budget',
  'rbc', 'bmo', 'clean water', 'breathable air',
];

function leadnowDedupeKey(title) {
  const lower = title.toLowerCase();
  for (const kw of LEADNOW_CLIMATE_DEDUPE_KEYWORDS) {
    if (lower.includes(kw)) return kw;
  }
  return lower.slice(0, 40);
}

async function fetchLeadnowCampaigns() {
  const actions = [];
  try {
    const resp = await fetch(
      'https://leadnow.ca/wp-json/wp/v2/campaign?impact_goals=53&per_page=100&_fields=id,title,link,date,slug',
    );
    if (!resp.ok) {
      console.warn(`  Leadnow returned ${resp.status}`);
      return actions;
    }
    const campaigns = await resp.json();

    const themesSeen = new Set();
    for (const c of campaigns) {
      const title = (c.title?.rendered || '')
        .replace(/&#8217;/g, '’')
        .replace(/&#8211;/g, '–')
        .replace(/&amp;/g, '&')
        .trim();
      if (!title) continue;
      const key = leadnowDedupeKey(title);
      if (themesSeen.has(key)) continue;
      themesSeen.add(key);

      actions.push({
        id: `leadnow-${c.id}`,
        title,
        url: c.link,
        platform: 'Leadnow',
        region: 'CA',
        topics: inferTopics(title),
        type: 'campaign',
        fetchedAt: Date.now(),
      });
    }
  } catch (err) {
    console.warn('  Leadnow fetch failed:', err.message);
  }
  return dedup(actions);
}

// ---------------------------------------------------------------------------
// House of Commons e-Petitions (CA, JSON-wrapped HTML, no auth for open list)
// ---------------------------------------------------------------------------

const OURCOMMONS_CLIMATE_TOPICS = [
  'greenhouse', 'climate', 'emission', 'carbon', 'environment', 'renewable',
  'fossil', 'conservation', 'biodiversity', 'pollution', 'energy',
  'forest fire', 'wildfire', 'electric vehicle', 'nature conservation',
  'clean air', 'clean water', 'sustainability', 'net zero',
];

async function fetchOurCommonsPetitions() {
  const actions = [];
  const maxPages = 6;

  for (let page = 1; page <= maxPages; page++) {
    try {
      const resp = await fetch(
        `https://www.ourcommons.ca/petitions/en/Petition/SearchAsync?category=Open&order=Recent&parl=Latest&RPP=20&Page=${page}`,
        {
          method: 'POST',
          headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'reCaptchaAction=SEARCH',
        },
      );
      if (!resp.ok) {
        console.warn(`  ourcommons page ${page} returned ${resp.status}`);
        break;
      }
      const json = await resp.json();
      if (!json.success) break;
      const html = json.html || '';
      if (!html.includes('<tr')) break;

      const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
      for (const row of rows) {
        const idMatch = row.match(/Petition=(e-\d+)/);
        if (!idMatch) continue;
        const pid = idMatch[1];
        const topic = row.replace(/<[^>]+>/g, ' ').toLowerCase();
        if (!OURCOMMONS_CLIMATE_TOPICS.some((kw) => topic.includes(kw))) continue;

        const titleCells = row.match(/<td[\s\S]*?<\/td>/g) || [];
        const topicText = (titleCells[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

        actions.push({
          id: `ourcommons-${pid}`,
          title: `Petition ${pid}: ${topicText}`,
          url: `https://www.ourcommons.ca/petitions/en/Petition/Details?Petition=${pid}`,
          platform: 'House of Commons e-Petitions',
          region: 'CA',
          topics: inferTopics(topicText),
          type: 'petition',
          fetchedAt: Date.now(),
        });
      }
    } catch (err) {
      console.warn(`  ourcommons page ${page} failed:`, err.message);
      break;
    }
  }

  return dedup(actions);
}

// ---------------------------------------------------------------------------
// Curated fallback actions (for regions without API sources)
// These ensure every supported region has at least some actions
// ---------------------------------------------------------------------------

function curated(id, title, url, platform, region, type) {
  return { id, title, url, platform, region, topics: inferTopics(title), type, fetchedAt: Date.now() };
}

function getCuratedActions() {
  return [
    curated('curated-us-epa', 'Comment on EPA Clean Air & Climate Rules', 'https://www.regulations.gov/search?filter=EPA%20climate', 'Regulations.gov', 'US', 'comment'),
    curated('curated-us-sierra', 'Support Clean Energy Legislation', 'https://www.sierraclub.org/take-action', 'Sierra Club', 'US', 'campaign'),
    curated('curated-us-fossil', 'Sign the Fossil Fuel Non-Proliferation Treaty', 'https://fossilfueltreaty.org/sign-the-treaty', 'Fossil Fuel Treaty', 'US', 'petition'),
    // Canada — now covered by Leadnow API + ourcommons scrapers
    // Australia
    curated('curated-au-getup', 'Join GetUp Climate Action Campaigns', 'https://www.getup.org.au/campaigns', 'GetUp', 'AU', 'campaign'),
    curated('curated-au-acf', 'Protect Australian Nature & Climate', 'https://www.acf.org.au/take-action', 'ACF', 'AU', 'campaign'),
    // New Zealand
    curated('curated-nz-350', 'Join 350 Aotearoa Climate Action', 'https://350.org.nz/', '350 Aotearoa', 'NZ', 'campaign'),
    // EU / Germany
    curated('curated-de-campact', 'Support Campact Climate Campaigns', 'https://www.campact.de/kampagnen/', 'Campact', 'DE', 'campaign'),
    // India
    curated('curated-in-gp', 'Take Climate Action with Greenpeace India', 'https://www.greenpeace.org/india/en/act/', 'Greenpeace India', 'IN', 'campaign'),
  ];
}

// ---------------------------------------------------------------------------
// AI-powered topic classification (Haiku 5.5, build-time only)
// ---------------------------------------------------------------------------

const TOPIC_TAXONOMY = [
  'energy', 'transport', 'built-environment', 'food-land', 'nature',
  'industry-materials', 'policy', 'community', 'professional',
  'hands-on', 'advocacy', 'learning', 'creative',
];

const CLASSIFY_SYSTEM = `You classify civic actions into climate topics.
Given a numbered list of action titles, return a JSON array where each element
is an object with "index" (the number) and "topics" (1-3 topics from this list):
${TOPIC_TAXONOMY.join(', ')}

Pick the most specific topics. "advocacy" = petitions/campaigns urging action.
"policy" = government regulation/legislation. Both can co-occur.
Return ONLY the JSON array, no other text.`;

async function classifyBatch(client, titles) {
  const numbered = titles.map((t, i) => `${i + 1}. ${t}`).join('\n');
  const response = await client.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 2000,
    system: CLASSIFY_SYSTEM,
    messages: [{ role: 'user', content: numbered }],
  });
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock) throw new Error('No text block in response');
  const text = textBlock.text.trim();
  const jsonMatch = text.match(/\[[\s\S]*\]/);
  if (!jsonMatch) throw new Error('No JSON array in response');
  return JSON.parse(jsonMatch[0]);
}

async function classifyActionsWithAI(actions) {
  let client;
  try {
    client = new Anthropic();
  } catch {
    console.warn('  AI classify: no Anthropic credentials, using keyword fallback');
    return;
  }

  const BATCH_SIZE = 25;
  let classified = 0;

  for (let i = 0; i < actions.length; i += BATCH_SIZE) {
    const batch = actions.slice(i, i + BATCH_SIZE);
    const titles = batch.map((a) => a.title);
    try {
      const results = await classifyBatch(client, titles);
      for (const r of results) {
        const idx = r.index - 1;
        if (idx < 0 || idx >= batch.length) continue;
        const validTopics = (r.topics || []).filter((t) => TOPIC_TAXONOMY.includes(t));
        if (validTopics.length === 0) continue;
        const topicMap = {};
        validTopics.forEach((t, rank) => {
          topicMap[t] = Number((0.9 - rank * 0.15).toFixed(2));
        });
        batch[idx].topics = topicMap;
        classified++;
      }
    } catch (err) {
      console.warn(`  AI classify batch ${Math.floor(i / BATCH_SIZE) + 1} failed: ${err.message}`);
    }
  }

  console.log(`  AI classified ${classified}/${actions.length} actions`);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dedup(actions) {
  const seen = new Set();
  return actions.filter((a) => {
    if (seen.has(a.url)) return false;
    seen.add(a.url);
    return true;
  });
}

function escapeTs(str) {
  return str.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
}

function generateModule(actions) {
  const sorted = [...actions].sort((a, b) => {
    if (a.region !== b.region) return a.region.localeCompare(b.region);
    return (b.signatures || 0) - (a.signatures || 0);
  });

  const now = new Date().toISOString().slice(0, 10);
  const regions = [...new Set(sorted.map((a) => a.region))].sort();
  const platforms = [...new Set(sorted.map((a) => a.platform))].sort();

  let ts = `// GENERATED FILE - do not edit by hand. Regenerate with: node scripts/fetch-civic-actions.mjs\n`;
  ts += `// Data fetched ${now}. Regions: ${regions.join(', ')}. Platforms: ${platforms.join(', ')}.\n\n`;
  ts += `import type { CivicAction } from './recommend';\n\n`;
  ts += `export const CIVIC_DATA_META = {\n`;
  ts += `  fetchedAt: '${now}',\n`;
  ts += `  actionCount: ${sorted.length},\n`;
  ts += `  regions: [${regions.map((r) => `'${r}'`).join(', ')}],\n`;
  ts += `  platforms: [${platforms.map((p) => `'${escapeTs(p)}'`).join(', ')}],\n`;
  ts += `} as const;\n\n`;
  ts += `export const CIVIC_ACTIONS: CivicAction[] = [\n`;

  for (const a of sorted) {
    ts += `  {\n`;
    ts += `    id: '${escapeTs(a.id)}',\n`;
    ts += `    title: '${escapeTs(a.title)}',\n`;
    ts += `    url: '${escapeTs(a.url)}',\n`;
    ts += `    platform: '${escapeTs(a.platform)}',\n`;
    ts += `    region: '${escapeTs(a.region)}',\n`;
    const topicEntries = Object.entries(a.topics).map(([k, v]) => k.includes('-') ? `'${k}': ${v}` : `${k}: ${v}`);
    ts += `    topics: { ${topicEntries.join(', ')} },\n`;
    ts += `    type: '${a.type}',\n`;
    if (a.signatures) ts += `    signatures: ${a.signatures},\n`;
    if (a.deadline) ts += `    deadline: '${a.deadline}',\n`;
    if (a.lat != null && a.lng != null) {
      ts += `    lat: ${a.lat},\n`;
      ts += `    lng: ${a.lng},\n`;
    }
    ts += `    fetchedAt: ${a.fetchedAt},\n`;
    ts += `  },\n`;
  }

  ts += `];\n`;
  return ts;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('Fetching civic actions...');

  const results = await Promise.allSettled([
    fetchUKPetitions().then((r) => { console.log(`  UK Parliament: ${r.length} petitions`); return r; }),
    fetchMobilizeEvents().then((r) => { console.log(`  Mobilize: ${r.length} US events`); return r; }),
    fetchLumaEvents().then((r) => { console.log(`  Luma: ${r.length} climate events`); return r; }),
    fetch350Campaigns().then((r) => { console.log(`  350.org: ${r.length} campaigns`); return r; }),
    fetchLeadnowCampaigns().then((r) => { console.log(`  Leadnow: ${r.length} CA campaigns`); return r; }),
    fetchOurCommonsPetitions().then((r) => { console.log(`  ourcommons: ${r.length} CA petitions`); return r; }),
  ]);

  const allActions = [];
  for (const r of results) {
    if (r.status === 'fulfilled') allActions.push(...r.value);
  }

  // Add curated fallbacks
  const curated = getCuratedActions();
  console.log(`  Curated fallbacks: ${curated.length} actions`);
  allActions.push(...curated);

  // Final dedup across all sources
  const deduped = dedup(allActions);

  // Strip actions whose deadline has already passed
  const now = Date.now();
  const fresh = deduped.filter((a) => {
    if (a.deadline && new Date(a.deadline).getTime() < now) return false;
    return true;
  });
  const staleCount = deduped.length - fresh.length;
  if (staleCount > 0) {
    console.log(`  Stripped ${staleCount} already-expired action(s)`);
  }

  console.log(`\nTotal: ${fresh.length} unique civic actions`);

  // AI-powered topic classification (gracefully falls back to keyword matching)
  await classifyActionsWithAI(fresh);

  const moduleSource = generateModule(fresh);
  writeFileSync(OUT_PATH, moduleSource, 'utf-8');
  console.log(`Written to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
