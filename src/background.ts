/// <reference types="chrome" />

import {
  DEFAULT_SCAN_CONFIG,
  STORAGE_KEYS,
  acamGet,
  acamSet,
  acamRemove,
  isSyncKey,
  aggregateIncrementalVisits,
  appendCivicInteraction,
  appendFeedbackEntry,
  createDigitalFootprintSnapshot,
  createHistorySlot,
  migrateStorageState,
  recordDiagnostic,
  type DigitalFootprintSnapshot,
  type DomainFrequency,
  type ExtensionMessage,
  type FeedbackMeta,
  type HelloStats,
  type HistoryScanResult,
  type IngestionMode,
  type CivicInteractionEntry,
  type RecommendationFeedback,
  type StreamStep,
  type VisitedDomainDelta,
} from './index';
import { checkFoodData } from './food/emissions';
import { suggestForRecipe } from './food/suggest';
import { resolveRegion, computeTopicAffinities, topicsFromUrl, boostAffinities, topTopics, matchCivicActions, getFallbackPlatforms, COUNTRY_NAMES, pickFrame, dominantMotivator } from './civic';
import type { RankedCivicAction } from './civic';
import { CIVIC_ACTIONS } from './civic/data';
import { estimateUserLocation } from './civic/location';
import { extractBrowsingProfile } from './browsing';
import type { ToneTag } from './browsing/profile';
import { REWARDS } from './rewards';
import { openExtensionPage, partnersInGroup } from './outbound';
import { checkPartnerAvailability } from './availability';

/**
 * Automated Climate Action Maker (ACAM) - Background Service Worker
 * Manages privacy-preserving on-device browsing analysis, trace streaming, and impact state.
 */

export interface ACAMStats extends HelloStats {
  totalCo2SavedKg: number;
  civicPoints: number;
  actionsCount: number;
}

interface RecordActionPayload {
  actionId: string;
  label: string;
  co2SavedKg: number;
  points: number;
}

/** Proves on every install/startup that the bundled food emission table is present and usable. */
function reportFoodDataStatus(): void {
  const status = checkFoodData();
  recordDiagnostic({
    source: 'background',
    level: status.ok ? 'info' : 'error',
    event: status.ok ? 'FOOD_DATA_READY' : 'FOOD_DATA_INVALID',
    details: status.ok
      ? `AGRIBALYSE ${status.version}: ${status.count} foods loaded`
      : `Food emission table unusable: ${status.reason}`,
  });
}

async function runStorageMigration(): Promise<void> {
  try {
    const allData = await acamGet(null);
    const { updatedState, result } = migrateStorageState(allData);
    if (result.migrated) {
      await acamSet(updatedState);
      recordDiagnostic({
        source: 'background',
        level: 'info',
        event: 'STORAGE_MIGRATED',
        details: `Migrated schema v${result.fromVersion} -> v${result.toVersion} (${result.keysUpdated.length} keys)`,
      });
    }

    // One-time: promote sync-eligible keys from local to sync storage
    const localData = await chrome.storage.local.get(null);
    const syncPromotion: Record<string, unknown> = {};
    for (const key of Object.keys(localData)) {
      if (isSyncKey(key) && localData[key] !== undefined) {
        syncPromotion[key] = localData[key];
      }
    }
    if (Object.keys(syncPromotion).length > 0) {
      await chrome.storage.sync.set(syncPromotion);
      await chrome.storage.local.remove(Object.keys(syncPromotion));
      recordDiagnostic({
        source: 'background',
        level: 'info',
        event: 'SYNC_PROMOTION',
        details: `Promoted ${Object.keys(syncPromotion).length} keys to sync storage`,
      });
    }
  } catch (err) {
    recordDiagnostic({
      source: 'background',
      level: 'error',
      event: 'STORAGE_MIGRATION_ERROR',
      details: err instanceof Error ? err.message : String(err),
    });
  }
}

// Storage-backed visit buffer for activity-driven batching
const FLUSH_BATCH_SIZE = 10;
const CONSERVATIVE_ALARM_NAME = 'acam-conservative-sync';

async function getPendingVisits(): Promise<VisitedDomainDelta[]> {
  try {
    const data = await acamGet(STORAGE_KEYS.PENDING_VISITS);
    const visits = data[STORAGE_KEYS.PENDING_VISITS];
    return Array.isArray(visits) ? (visits as VisitedDomainDelta[]) : [];
  } catch {
    return [];
  }
}

async function appendPendingVisit(visit: VisitedDomainDelta): Promise<number> {
  const current = await getPendingVisits();
  current.push(visit);
  await acamSet({ [STORAGE_KEYS.PENDING_VISITS]: current });
  return current.length;
}

async function clearPendingVisits(): Promise<void> {
  await acamRemove(STORAGE_KEYS.PENDING_VISITS);
}

async function configureConservativeAlarm(enabled: boolean): Promise<void> {
  if (enabled) {
    chrome.alarms.create(CONSERVATIVE_ALARM_NAME, {
      periodInMinutes: 720, // 12-hour conservative fallback
    });
  } else {
    await chrome.alarms.clear(CONSERVATIVE_ALARM_NAME);
  }
}

async function flushPendingVisits(mode: IngestionMode = 'event_driven_stream'): Promise<void> {
  const batchToProcess = await getPendingVisits();
  if (batchToProcess.length === 0) return;

  // Clear pending buffer in storage before processing
  await clearPendingVisits();

  try {
    const data = await acamGet([
      STORAGE_KEYS.FOOTPRINT_SNAPSHOT,
      STORAGE_KEYS.AUTO_SCAN_ENABLED,
    ]);

    const autoScanEnabled = data[STORAGE_KEYS.AUTO_SCAN_ENABLED] !== false;
    if (!autoScanEnabled) return;

    let snapshot = data[STORAGE_KEYS.FOOTPRINT_SNAPSHOT] as DigitalFootprintSnapshot | undefined;
    if (!snapshot) {
      snapshot = createDigitalFootprintSnapshot({
        ingestionMode: mode,
        clientPlatform: 'chromium',
        extensionVersion: '1.0.0',
      });
    }

    const currentHistorySlot = snapshot.sources?.history ?? {
      sourceKey: 'history',
      strategy: 'delta',
      collectedAt: Date.now(),
      durationMs: 0,
      recordCount: 0,
      confidenceScore: 0.9,
      lookbackDays: 7,
      googleCount: 0,
      nonGoogleCount: 0,
      totalHits: 0,
      topDomains: [],
    };

    // Layer 1 pure aggregation (<2ms, decoupled from recommendations)
    const updatedSlot = aggregateIncrementalVisits(currentHistorySlot, batchToProcess);
    snapshot.sources.history = updatedSlot;
    snapshot.platform.ingestionMode = mode;

    await acamSet({
      [STORAGE_KEYS.FOOTPRINT_SNAPSHOT]: snapshot,
      [STORAGE_KEYS.LAST_INCREMENTAL_TIMESTAMP]: Date.now(),
    });

    recordDiagnostic({
      source: 'background',
      level: 'info',
      event: 'PENDING_VISITS_FLUSHED',
      details: `Processed ${batchToProcess.length} visits into on-device footprint (${mode})`,
    });
  } catch (err) {
    console.error('[ACAM] Failed to flush pending visits:', err);
  }
}

// Activity-Driven Trigger: Listen to new visits in real time
chrome.history.onVisited.addListener(async (item) => {
  if (!item.url) return;
  try {
    const parsed = new URL(item.url);
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname) return;

    const bufferCount = await appendPendingVisit({
      domain: hostname,
      isGoogle: isGoogleDomain(hostname),
    });

    if (bufferCount >= FLUSH_BATCH_SIZE) {
      await flushPendingVisits('event_driven_stream');
    }
  } catch {
    // Ignore internal or unparseable URLs
  }
});

const LOCATION_ALARM_NAME = 'acam-location-estimate';

async function refreshLocationEstimate(): Promise<void> {
  try {
    const estimate = await estimateUserLocation();
    if (estimate) {
      await acamSet({ [STORAGE_KEYS.USER_LOCATION_ESTIMATE]: estimate });
      recordDiagnostic({
        source: 'background',
        level: 'info',
        event: 'LOCATION_ESTIMATED',
        details: `city=${estimate.city} country=${estimate.country} lat=${estimate.lat.toFixed(2)} lng=${estimate.lng.toFixed(2)} confidence=${estimate.confidence.toFixed(2)} sources=${estimate.sources}`,
      });
    }
  } catch (err) {
    console.error('[ACAM] Location estimate failed:', err);
  }
}

async function refreshBrowsingProfile(): Promise<void> {
  try {
    const profile = await extractBrowsingProfile();
    await acamSet({ [STORAGE_KEYS.BROWSING_PROFILE]: profile });

    const sp = profile.shoppingProfile;
    const topTopicEntries = (Object.entries(profile.topicSignals) as [string, number][])
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ');
    const topMotivEntries = (Object.entries(profile.motivators) as [string, number][])
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}=${v}`)
      .join(' ');

    recordDiagnostic({
      source: 'background',
      level: 'info',
      event: 'BROWSING_PROFILE_UPDATED',
      details: `urls=${profile.totalUniqueUrls} days=${profile.lookbackDays} topics=[${topTopicEntries}] motivators=[${topMotivEntries}] tones=[${Object.entries(profile.tones).filter(([, v]) => v > 0).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([k, v]) => `${k}=${v}`).join(' ')}] interests=[${Object.entries(profile.interests).filter(([, v]) => v > 0).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([k, v]) => `${k}=${v}`).join(' ')}] flexibility=${sp.traitFlexibility} comparison=${sp.comparisonSitesCount} secondhand=${sp.secondhandSitesCount} retailers=${sp.retailerDiversity} categories=[${sp.recentCategories.join(',')}]`,
    });
  } catch (err) {
    console.error('[ACAM] Browsing profile extraction failed:', err);
  }
}

// Conservative Fallback Alarm Listener
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === CONSERVATIVE_ALARM_NAME) {
    await flushPendingVisits('scheduled_incremental');
  }
  if (alarm.name === LOCATION_ALARM_NAME) {
    await refreshLocationEstimate();
    await refreshBrowsingProfile();
  }
});

// React immediately to Auto-Scan toggle changes from popup
chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if ((areaName === 'local' || areaName === 'sync') && changes[STORAGE_KEYS.AUTO_SCAN_ENABLED]) {
    const isEnabled = changes[STORAGE_KEYS.AUTO_SCAN_ENABLED].newValue !== false;
    await configureConservativeAlarm(isEnabled);
    if (!isEnabled) {
      await clearPendingVisits();
    }
  }
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    openExtensionPage('welcome.html');
  }
  reportFoodDataStatus();
  await runStorageMigration();
  const stored = await acamGet(STORAGE_KEYS.AUTO_SCAN_ENABLED);
  const autoScanEnabled = stored[STORAGE_KEYS.AUTO_SCAN_ENABLED] !== false;
  await configureConservativeAlarm(autoScanEnabled);
  chrome.alarms.create(LOCATION_ALARM_NAME, { delayInMinutes: 2, periodInMinutes: 360 });
  recordDiagnostic({
    source: 'background',
    level: 'info',
    event: 'SERVICE_WORKER_INSTALLED',
    details: `Service worker installed. Auto-scan: ${autoScanEnabled ? 'enabled' : 'disabled'}`,
  });
});

chrome.runtime.onStartup.addListener(async () => {
  reportFoodDataStatus();
  await runStorageMigration();
  const stored = await acamGet(STORAGE_KEYS.AUTO_SCAN_ENABLED);
  const autoScanEnabled = stored[STORAGE_KEYS.AUTO_SCAN_ENABLED] !== false;
  await configureConservativeAlarm(autoScanEnabled);
  chrome.alarms.create(LOCATION_ALARM_NAME, { delayInMinutes: 2, periodInMinutes: 360 });
});

// Helper for smooth, observable streaming steps
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isGoogleDomain(hostname: string): boolean {
  const cleanHost = hostname.toLowerCase();
  return (
    cleanHost === 'google.com' ||
    cleanHost.endsWith('.google.com') ||
    cleanHost === 'youtube.com' ||
    cleanHost.endsWith('.youtube.com') ||
    cleanHost === 'gmail.com' ||
    cleanHost.endsWith('.gmail.com') ||
    cleanHost.endsWith('.googlevideo.com') ||
    cleanHost.endsWith('.gstatic.com') ||
    cleanHost.endsWith('.googleusercontent.com')
  );
}

// Trace streaming port listener for foreground UI
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'acam-trace-stream') return;

  port.onMessage.addListener(async (msg: { action: string; timeframeDays?: number; maxResults?: number }) => {
    if (msg.action !== 'start') return;

    const timeframeDays = msg.timeframeDays ?? DEFAULT_SCAN_CONFIG.timeframeDays;
    const maxResults = msg.maxResults ?? DEFAULT_SCAN_CONFIG.maxResults;

    try {
      const hasHistory = await chrome.permissions.contains({ permissions: ['history'] });
      if (!hasHistory) {
        port.postMessage({
          step: -1,
          title: 'Permission Required',
          detail: 'Local history permission is not granted. Please click "Grant Local Access" in the popup.',
          progress: 0,
          error: 'PERMISSION_NOT_GRANTED',
        } satisfies StreamStep);
        return;
      }

      // STEP 1: Storage / DB initialization
      port.postMessage({
        step: 1,
        title: 'Accessing Local Storage',
        detail: 'Connecting to Chromium on-device history SQLite database (0 network traffic)...',
        progress: 15,
      } satisfies StreamStep);

      await delay(250);

      const startTime = Date.now() - timeframeDays * 24 * 60 * 60 * 1000;

      // STEP 2: Query history items into memory
      port.postMessage({
        step: 2,
        title: 'Memory Ingestion',
        detail: `Querying history from the past ${timeframeDays} days (capped at ${maxResults} records)...`,
        progress: 40,
      } satisfies StreamStep);

      const historyItems = await chrome.history.search({
        text: '',
        startTime,
        maxResults,
      });

      await delay(300);

      port.postMessage({
        step: 2,
        title: 'Memory Ingestion',
        detail: `Loaded ${historyItems.length} records into local RAM. Initiating regex & hostname evaluation...`,
        progress: 55,
      } satisfies StreamStep);

      await delay(250);

      // STEP 3: Domain Classification
      let googleCount = 0;
      let nonGoogleCount = 0;
      const domainMap: Record<string, number> = {};

      for (const item of historyItems) {
        if (!item.url) continue;
        try {
          const parsed = new URL(item.url);
          const hostname = parsed.hostname.toLowerCase();
          if (!hostname) continue;

          domainMap[hostname] = (domainMap[hostname] || 0) + (item.visitCount || 1);

          if (isGoogleDomain(hostname)) {
            googleCount++;
          } else {
            nonGoogleCount++;
          }
        } catch {
          // Ignore unparseable or internal pseudo-URLs (e.g. chrome://)
        }
      }

      const topDomains: DomainFrequency[] = Object.entries(domainMap)
        .map(([domain, count]) => ({ domain, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);

      port.postMessage({
        step: 3,
        title: 'Domain Classification',
        detail: `Evaluated ${historyItems.length} items: ${googleCount} Google vs ${nonGoogleCount} non-Google across ${Object.keys(domainMap).length} distinct hostnames.`,
        progress: 80,
      } satisfies StreamStep);

      await delay(300);

      // STEP 4: Store results locally and dispatch completion
      const result: HistoryScanResult = {
        googleCount,
        nonGoogleCount,
        total: googleCount + nonGoogleCount,
        topDomains,
        timestamp: Date.now(),
        timeframeDays,
      };

      const historySlot = createHistorySlot(result, { durationMs: 1100 });
      const footprintSnapshot = createDigitalFootprintSnapshot({
        ingestionMode: 'manual_deep_audit',
        clientPlatform: 'chromium',
        sources: {
          history: historySlot,
        },
        extensionVersion: '1.0.0',
      });

      await acamSet({
        [STORAGE_KEYS.LAST_HISTORY_SCAN]: result,
        [STORAGE_KEYS.FOOTPRINT_SNAPSHOT]: footprintSnapshot,
      });

      recordDiagnostic({
        source: 'background',
        level: 'info',
        event: 'HISTORY_STREAM_COMPLETE',
        details: `Classified ${result.total} visits (${result.googleCount} Google vs ${result.nonGoogleCount} non-Google across ${result.topDomains.length} top domains)`,
      });

      port.postMessage({
        step: 4,
        title: 'Computation Complete',
        detail: 'Analysis stored in local storage sandbox. Zero data transmitted externally.',
        progress: 100,
        done: true,
        payload: result,
      } satisfies StreamStep);
    } catch (err) {
      console.error('[ACAM] History stream failed:', err);
      port.postMessage({
        step: -1,
        title: 'Analysis Error',
        detail: err instanceof Error ? err.message : 'Unknown execution error',
        progress: 100,
        error: String(err),
      } satisfies StreamStep);
    }
  });
});

// Regular runtime message dispatcher for content script interventions and stats
chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void
  ) => {
    if (message.type === 'HELLO') {
      handleGreeting().then((updatedStats) => {
        sendResponse({ success: true, message: 'Hello, World!', stats: updatedStats });
      });
      return true;
    }

    const msg = message as any;

    // Recipe text collected by a content script; only tabs may ask, and nothing is stored.
    if (msg.type === 'ANALYZE_RECIPE') {
      if (!_sender.tab) return false;
      let suggestion = null;
      try {
        suggestion = suggestForRecipe(msg.payload);
      } catch (err) {
        recordDiagnostic({
          source: 'background',
          level: 'error',
          event: 'RECIPE_ANALYSIS_ERROR',
          details: err instanceof Error ? err.message : String(err),
        });
      }
      recordDiagnostic({
        source: 'background',
        level: 'info',
        event: suggestion ? 'RECIPE_SUGGESTION_READY' : 'RECIPE_NO_SUGGESTION',
        details: suggestion ? `rule=${suggestion.ruleId} saving=${suggestion.co2eSavedKg}kg` : 'no swap fits this recipe',
      });
      sendResponse({ suggestion });
      return false;
    }

    if (msg.type === 'RECORD_ACTION') {
      recordClimateAction(msg.payload).then((updatedStats) => {
        sendResponse({ success: true, stats: updatedStats });
      });
      return true;
    }

    if (msg.type === 'RECORD_FEEDBACK') {
      recordFeedback(msg.payload).then((updatedStats) => {
        sendResponse({ success: true, stats: updatedStats });
      });
      return true;
    }

    if (msg.type === 'GET_CIVIC_ACTIONS') {
      const pageUrl = (msg.payload as { pageUrl?: string } | undefined)?.pageUrl ?? null;
      getCivicActionsForUser(pageUrl).then((result) => {
        sendResponse(result);
      });
      return true;
    }

    if (msg.type === 'RECORD_CIVIC_INTERACTION') {
      recordCivicInteraction(msg.payload as CivicInteractionEntry).then(() => {
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'CHECK_SECONDHAND_NUDGE') {
      checkSecondhandNudge(msg.payload?.category).then((result) => {
        sendResponse(result);
      });
      return true;
    }

    if (msg.type === 'CHECK_AVAILABILITY') {
      const { group, query } = msg.payload ?? {};
      if (group && query) {
        const partners = partnersInGroup(group);
        checkPartnerAvailability(partners, query).then((availability) => {
          sendResponse({ availability });
        });
      } else {
        sendResponse({ availability: {} });
      }
      return true;
    }

    if (message.type === 'GET_STATUS') {
      flushPendingVisits().then(() => {
        acamGet([
            STORAGE_KEYS.STATS,
            STORAGE_KEYS.LAST_HISTORY_SCAN,
            STORAGE_KEYS.FOOTPRINT_SNAPSHOT,
            STORAGE_KEYS.AUTO_SCAN_ENABLED,
          ]).then((data) => {
            sendResponse({
              status: 'active',
              stats: data[STORAGE_KEYS.STATS] || { greetingCount: 0, totalCo2SavedKg: 0, civicPoints: 0, actionsCount: 0 },
              lastHistoryScan: data[STORAGE_KEYS.LAST_HISTORY_SCAN] || null,
              footprintSnapshot: data[STORAGE_KEYS.FOOTPRINT_SNAPSHOT] || null,
              autoScanEnabled: data[STORAGE_KEYS.AUTO_SCAN_ENABLED] !== false,
            });
          });
      });
      return true;
    }

    return false;
  }
);

async function recordClimateAction(payload: RecordActionPayload): Promise<ACAMStats> {
  const data = await acamGet(STORAGE_KEYS.STATS);
  const stats: ACAMStats = data[STORAGE_KEYS.STATS] || {
    greetingCount: 0,
    totalCo2SavedKg: 0,
    civicPoints: 0,
    actionsCount: 0,
  };

  stats.totalCo2SavedKg = Number((stats.totalCo2SavedKg + (payload.co2SavedKg || 0)).toFixed(2));
  stats.civicPoints += payload.points || 0;
  stats.actionsCount += 1;
  stats.greetingCount += 1;

  await acamSet({ [STORAGE_KEYS.STATS]: stats });

  recordDiagnostic({
    source: 'background',
    level: 'info',
    event: 'ACTION_RECORDED',
    details: `${payload.label}: +${payload.points} pts, +${payload.co2SavedKg} kg CO2 (Total: ${stats.civicPoints} pts)`,
  });

  return stats;
}

async function handleGreeting(): Promise<HelloStats> {
  return recordClimateAction({
    actionId: 'greeting',
    label: 'Greeting',
    co2SavedKg: 0,
    points: 1,
  });
}

interface RecordFeedbackPayload {
  recId: string;
  recTitle: string;
  vote: 'up' | 'down';
  comment: string;
  meta?: FeedbackMeta;
}

async function recordFeedback(payload: RecordFeedbackPayload): Promise<ACAMStats> {
  const data = await acamGet([STORAGE_KEYS.FEEDBACK_LOG, STORAGE_KEYS.STATS]);
  const existing: RecommendationFeedback[] = Array.isArray(data[STORAGE_KEYS.FEEDBACK_LOG])
    ? data[STORAGE_KEYS.FEEDBACK_LOG]
    : [];

  const entry: RecommendationFeedback = {
    recId: payload.recId,
    recTitle: payload.recTitle,
    vote: payload.vote,
    comment: payload.comment,
    timestamp: Date.now(),
    ...(payload.meta ? { meta: payload.meta } : {}),
  };

  const updated = appendFeedbackEntry(existing, entry);
  await acamSet({ [STORAGE_KEYS.FEEDBACK_LOG]: updated });

  const stats = await recordClimateAction({
    actionId: `feedback_${payload.recId}`,
    label: `Feedback: ${payload.recTitle}`,
    co2SavedKg: REWARDS.feedbackVote.co2SavedKg,
    points: REWARDS.feedbackVote.points,
  });

  recordDiagnostic({
    source: 'background',
    level: 'info',
    event: 'FEEDBACK_RECORDED',
    details: `${payload.recTitle}: ${payload.vote}${payload.comment ? ' + comment' : ''} (+${REWARDS.feedbackVote.points} pts)`,
  });

  return stats;
}

async function recordCivicInteraction(entry: CivicInteractionEntry): Promise<void> {
  const data = await acamGet(STORAGE_KEYS.CIVIC_INTERACTION_LOG);
  const existing: CivicInteractionEntry[] = Array.isArray(data[STORAGE_KEYS.CIVIC_INTERACTION_LOG])
    ? data[STORAGE_KEYS.CIVIC_INTERACTION_LOG]
    : [];
  const updated = appendCivicInteraction(existing, entry);
  await acamSet({ [STORAGE_KEYS.CIVIC_INTERACTION_LOG]: updated });

  recordDiagnostic({
    source: 'background',
    level: 'info',
    event: 'CIVIC_INTERACTION_LOGGED',
    details: `${entry.actionTitle}: ${entry.outcome}`,
  });
}

async function getInteractedCivicIds(): Promise<Set<string>> {
  const data = await acamGet(STORAGE_KEYS.CIVIC_INTERACTION_LOG);
  const log: CivicInteractionEntry[] = Array.isArray(data[STORAGE_KEYS.CIVIC_INTERACTION_LOG])
    ? data[STORAGE_KEYS.CIVIC_INTERACTION_LOG]
    : [];
  return new Set(log.map((e) => e.actionId));
}

interface CivicActionsResult {
  region: { country: string; countryName: string; subdivision: string | null; confidence: number };
  actions: RankedCivicAction[];
  fallbackPlatforms: { name: string; url: string }[];
}

async function getCivicActionsForUser(pageUrl: string | null = null): Promise<CivicActionsResult> {
  const data = await acamGet([
    STORAGE_KEYS.FOOTPRINT_SNAPSHOT,
    STORAGE_KEYS.USER_REGION_OVERRIDE,
    STORAGE_KEYS.USER_LOCATION_ESTIMATE,
    STORAGE_KEYS.USER_CITY_OVERRIDE,
    STORAGE_KEYS.BROWSING_PROFILE,
  ]);

  const snapshot = data[STORAGE_KEYS.FOOTPRINT_SNAPSHOT] as DigitalFootprintSnapshot | null;
  const override = (data[STORAGE_KEYS.USER_REGION_OVERRIDE] as string) || null;
  const topDomains = snapshot?.sources?.history?.topDomains ?? [];
  const cityOverride = data[STORAGE_KEYS.USER_CITY_OVERRIDE] as
    { lat: number; lng: number } | undefined;
  const locationEstimate = data[STORAGE_KEYS.USER_LOCATION_ESTIMATE] as
    { lat: number; lng: number } | undefined;
  const userCoords = cityOverride
    ? { lat: cityOverride.lat, lng: cityOverride.lng }
    : locationEstimate ? { lat: locationEstimate.lat, lng: locationEstimate.lng } : null;
  const browsingProfile = data[STORAGE_KEYS.BROWSING_PROFILE] as
    import('./browsing/profile').BrowsingProfile | undefined;

  const detected = resolveRegion(topDomains, override);
  const baseAffinities = computeTopicAffinities(snapshot, false, browsingProfile?.topicSignals);
  const pageTopics = pageUrl ? topicsFromUrl(pageUrl) : [];
  const affinities = pageTopics.length > 0
    ? boostAffinities(baseAffinities, pageTopics)
    : baseAffinities;
  const interactedIds = await getInteractedCivicIds();
  const allRanked = matchCivicActions(detected.country, affinities, CIVIC_ACTIONS, 20, userCoords);
  const ranked = allRanked
    .filter((a) => !interactedIds.has(a.id))
    .slice(0, 3);
  const fallbacks = getFallbackPlatforms(detected.country);

  // Attach motivator-based frames
  const defaultTones: Record<ToneTag, number> = { urgent: 0, social: 0, practical: 1, emotional: 0, action: 0 };
  const userMotivator = browsingProfile
    ? dominantMotivator(browsingProfile.motivators)
    : 'identity' as const;
  const userTones = browsingProfile?.tones ?? defaultTones;
  const now = Date.now();

  for (const action of ranked) {
    const daysLeft = action.deadline
      ? Math.ceil((new Date(action.deadline).getTime() - now) / (1000 * 60 * 60 * 24))
      : undefined;
    const result = pickFrame(action, {
      motivator: userMotivator,
      tones: userTones,
      daysLeft,
      distanceMi: action.distanceMi,
      pageTopics,
    });
    action.frame = result.full;
    action.connector = result.connector;
  }

  const topAff = topTopics(affinities, 5)
    .map((t) => `${t}=${affinities[t].toFixed(2)}`)
    .join(' ');
  const rankedSummary = ranked
    .map((a) => `${a.title.slice(0, 30)}(${a.score.toFixed(2)}${a.distanceMi != null ? ` ${Math.round(a.distanceMi)}mi` : ''})`)
    .join(', ');

  recordDiagnostic({
    source: 'background',
    level: 'info',
    event: 'CIVIC_ACTIONS_COMPUTED',
    details: `region=${detected.country}(${detected.confidence.toFixed(2)}) coords=${userCoords ? `${userCoords.lat.toFixed(1)},${userCoords.lng.toFixed(1)}` : 'none'} motivator=${userMotivator} tones=[${Object.entries(userTones).filter(([, v]) => v > 0).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([k, v]) => `${k}=${v}`).join(' ')}]${pageTopics.length > 0 ? ` page-topics=[${pageTopics.join(',')}]` : ''} affinities=[${topAff}] results=${ranked.length}: ${rankedSummary}`,
  });

  return {
    region: {
      country: detected.country,
      countryName: COUNTRY_NAMES[detected.country] || detected.country,
      subdivision: detected.subdivision,
      confidence: detected.confidence,
    },
    actions: ranked,
    fallbackPlatforms: fallbacks,
  };
}

const FLEXIBILITY_THRESHOLD = 0.3;
const FLEXIBILITY_THRESHOLD_ACTIVE_CATEGORY = 0.15;

async function checkSecondhandNudge(category?: string): Promise<{ show: boolean; flexibility: number }> {
  const data = await acamGet(STORAGE_KEYS.BROWSING_PROFILE);
  const profile = data[STORAGE_KEYS.BROWSING_PROFILE] as
    import('./browsing/profile').BrowsingProfile | undefined;

  if (!profile) {
    recordDiagnostic({
      source: 'background',
      level: 'info',
      event: 'SECONDHAND_CHECK',
      details: `category=${category ?? 'none'} profile=absent defaulting=show flexibility=0.35(baseline)`,
    });
    return { show: true, flexibility: 0.35 };
  }

  const sp = profile.shoppingProfile;
  const flexibility = sp.traitFlexibility;
  const activeCategories = sp.recentCategories;
  const categoryActive = !!(category && activeCategories.includes(category));
  const threshold = categoryActive
    ? FLEXIBILITY_THRESHOLD_ACTIVE_CATEGORY
    : FLEXIBILITY_THRESHOLD;
  const show = flexibility >= threshold;

  recordDiagnostic({
    source: 'background',
    level: 'info',
    event: 'SECONDHAND_CHECK',
    details: `category=${category ?? 'none'} flexibility=${flexibility} threshold=${threshold}${categoryActive ? '(active-category)' : ''} comparison=${sp.comparisonSitesCount} secondhand=${sp.secondhandSitesCount} retailers=${sp.retailerDiversity} activeCategories=[${activeCategories.join(',')}] → ${show ? 'SHOW' : 'SUPPRESS'}`,
  });

  return { show, flexibility };
}
