import { STORAGE_KEYS } from '../dist/index.js';

console.log('[Test: Storage Sync Routing] Verifying acamGet/acamSet/acamRemove routing...');

let failures = 0;

function assert(condition, message) {
  if (!condition) {
    console.error(`[FAIL] ${message}`);
    failures++;
  } else {
    console.log(`[PASS] ${message}`);
  }
}

// ---------------------------------------------------------------------------
// Mock chrome.storage with separate sync and local stores
// ---------------------------------------------------------------------------
function createMockStorage() {
  const stores = { sync: {}, local: {} };

  function makeArea(name) {
    return {
      get(keys) {
        const store = stores[name];
        if (keys === null) return Promise.resolve({ ...store });
        const keyArr = Array.isArray(keys) ? keys : [keys];
        const result = {};
        for (const k of keyArr) {
          if (k in store) result[k] = store[k];
        }
        return Promise.resolve(result);
      },
      set(items) {
        Object.assign(stores[name], items);
        return Promise.resolve();
      },
      remove(keys) {
        const keyArr = Array.isArray(keys) ? keys : [keys];
        for (const k of keyArr) delete stores[name][k];
        return Promise.resolve();
      },
    };
  }

  return {
    stores,
    chrome: {
      storage: {
        sync: makeArea('sync'),
        local: makeArea('local'),
      },
    },
  };
}

// Install mock globally before importing the module under test
const mock = createMockStorage();
globalThis.chrome = mock.chrome;

// Dynamic import so the module picks up our global chrome mock
const { isSyncKey, acamGet, acamSet, acamRemove } = await import('../dist/index.js');

// ---------------------------------------------------------------------------
// SYNC KEY SET: classification
// ---------------------------------------------------------------------------
console.log('\n--- isSyncKey classification ---');

const EXPECTED_SYNC = [
  STORAGE_KEYS.STATS,
  STORAGE_KEYS.USER_REGION_OVERRIDE,
  STORAGE_KEYS.USER_CITY_OVERRIDE,
  STORAGE_KEYS.NUDGE_GLOBAL_FREQUENCY,
  STORAGE_KEYS.NUDGE_CATEGORY_OVERRIDES,
  STORAGE_KEYS.CIVIC_INTERACTION_LOG,
  STORAGE_KEYS.AUTO_SCAN_ENABLED,
];

const EXPECTED_LOCAL = [
  STORAGE_KEYS.LAST_HISTORY_SCAN,
  STORAGE_KEYS.FOOTPRINT_SNAPSHOT,
  STORAGE_KEYS.LAST_INCREMENTAL_TIMESTAMP,
  STORAGE_KEYS.PENDING_VISITS,
  STORAGE_KEYS.DIAGNOSTICS_LOG,
  STORAGE_KEYS.FEEDBACK_LOG,
  STORAGE_KEYS.SCHEMA_VERSION,
  STORAGE_KEYS.NUDGE_COOLDOWNS,
  STORAGE_KEYS.USER_LOCATION_ESTIMATE,
  STORAGE_KEYS.BROWSING_PROFILE,
];

for (const key of EXPECTED_SYNC) {
  assert(isSyncKey(key), `isSyncKey("${key}") returns true`);
}

for (const key of EXPECTED_LOCAL) {
  assert(!isSyncKey(key), `isSyncKey("${key}") returns false`);
}

// ---------------------------------------------------------------------------
// acamSet: routes to correct store
// ---------------------------------------------------------------------------
console.log('\n--- acamSet routing ---');

// Reset stores
mock.stores.sync = {};
mock.stores.local = {};

await acamSet({
  [STORAGE_KEYS.STATS]: { greetingCount: 5 },
  [STORAGE_KEYS.FOOTPRINT_SNAPSHOT]: { v: 1 },
  [STORAGE_KEYS.USER_CITY_OVERRIDE]: { city: 'Toronto' },
  [STORAGE_KEYS.DIAGNOSTICS_LOG]: [{ entry: 1 }],
});

assert(
  mock.stores.sync[STORAGE_KEYS.STATS]?.greetingCount === 5,
  'STATS written to sync store'
);
assert(
  mock.stores.sync[STORAGE_KEYS.USER_CITY_OVERRIDE]?.city === 'Toronto',
  'USER_CITY_OVERRIDE written to sync store'
);
assert(
  mock.stores.local[STORAGE_KEYS.FOOTPRINT_SNAPSHOT]?.v === 1,
  'FOOTPRINT_SNAPSHOT written to local store'
);
assert(
  Array.isArray(mock.stores.local[STORAGE_KEYS.DIAGNOSTICS_LOG]),
  'DIAGNOSTICS_LOG written to local store'
);
assert(
  !(STORAGE_KEYS.STATS in mock.stores.local),
  'STATS NOT in local store'
);
assert(
  !(STORAGE_KEYS.FOOTPRINT_SNAPSHOT in mock.stores.sync),
  'FOOTPRINT_SNAPSHOT NOT in sync store'
);

// ---------------------------------------------------------------------------
// acamGet: single sync key
// ---------------------------------------------------------------------------
console.log('\n--- acamGet routing ---');

const statsResult = await acamGet(STORAGE_KEYS.STATS);
assert(
  statsResult[STORAGE_KEYS.STATS]?.greetingCount === 5,
  'acamGet(STATS) reads from sync'
);

// Single local key
const snapResult = await acamGet(STORAGE_KEYS.FOOTPRINT_SNAPSHOT);
assert(
  snapResult[STORAGE_KEYS.FOOTPRINT_SNAPSHOT]?.v === 1,
  'acamGet(FOOTPRINT_SNAPSHOT) reads from local'
);

// ---------------------------------------------------------------------------
// acamGet: mixed batch
// ---------------------------------------------------------------------------
console.log('\n--- acamGet mixed batch ---');

const mixedResult = await acamGet([
  STORAGE_KEYS.STATS,
  STORAGE_KEYS.FOOTPRINT_SNAPSHOT,
  STORAGE_KEYS.USER_CITY_OVERRIDE,
  STORAGE_KEYS.DIAGNOSTICS_LOG,
]);

assert(
  mixedResult[STORAGE_KEYS.STATS]?.greetingCount === 5,
  'Mixed batch: STATS from sync'
);
assert(
  mixedResult[STORAGE_KEYS.FOOTPRINT_SNAPSHOT]?.v === 1,
  'Mixed batch: FOOTPRINT_SNAPSHOT from local'
);
assert(
  mixedResult[STORAGE_KEYS.USER_CITY_OVERRIDE]?.city === 'Toronto',
  'Mixed batch: USER_CITY_OVERRIDE from sync'
);
assert(
  Array.isArray(mixedResult[STORAGE_KEYS.DIAGNOSTICS_LOG]),
  'Mixed batch: DIAGNOSTICS_LOG from local'
);

// ---------------------------------------------------------------------------
// acamGet(null): full merge with sync priority
// ---------------------------------------------------------------------------
console.log('\n--- acamGet(null) full merge ---');

// Put a conflicting key in local to test sync priority
mock.stores.local[STORAGE_KEYS.STATS] = { greetingCount: 999 };

const allData = await acamGet(null);
assert(
  allData[STORAGE_KEYS.STATS]?.greetingCount === 5,
  'acamGet(null) sync value takes priority over local'
);
assert(
  allData[STORAGE_KEYS.FOOTPRINT_SNAPSHOT]?.v === 1,
  'acamGet(null) includes local-only keys'
);

// Clean up the conflicting local entry
delete mock.stores.local[STORAGE_KEYS.STATS];

// ---------------------------------------------------------------------------
// acamGet: missing key returns empty object
// ---------------------------------------------------------------------------
console.log('\n--- acamGet missing key ---');

const missingResult = await acamGet('nonexistent_key');
assert(
  Object.keys(missingResult).length === 0,
  'Missing key returns empty object'
);

// ---------------------------------------------------------------------------
// acamRemove: routes to correct store
// ---------------------------------------------------------------------------
console.log('\n--- acamRemove routing ---');

await acamRemove([STORAGE_KEYS.STATS, STORAGE_KEYS.FOOTPRINT_SNAPSHOT]);

assert(
  !(STORAGE_KEYS.STATS in mock.stores.sync),
  'acamRemove removes STATS from sync'
);
assert(
  !(STORAGE_KEYS.FOOTPRINT_SNAPSHOT in mock.stores.local),
  'acamRemove removes FOOTPRINT_SNAPSHOT from local'
);

// Remaining keys still present
assert(
  mock.stores.sync[STORAGE_KEYS.USER_CITY_OVERRIDE]?.city === 'Toronto',
  'acamRemove preserves other sync keys'
);
assert(
  Array.isArray(mock.stores.local[STORAGE_KEYS.DIAGNOSTICS_LOG]),
  'acamRemove preserves other local keys'
);

// ---------------------------------------------------------------------------
// acamRemove: single string key
// ---------------------------------------------------------------------------
console.log('\n--- acamRemove single key ---');

await acamRemove(STORAGE_KEYS.USER_CITY_OVERRIDE);
assert(
  !(STORAGE_KEYS.USER_CITY_OVERRIDE in mock.stores.sync),
  'acamRemove single sync key works'
);

// ---------------------------------------------------------------------------
// acamSet: sync-only batch
// ---------------------------------------------------------------------------
console.log('\n--- acamSet sync-only batch ---');

mock.stores.sync = {};
mock.stores.local = {};

await acamSet({
  [STORAGE_KEYS.STATS]: { greetingCount: 10 },
  [STORAGE_KEYS.CIVIC_INTERACTION_LOG]: [{ id: 'abc' }],
});

assert(
  Object.keys(mock.stores.local).length === 0,
  'Sync-only batch writes nothing to local'
);
assert(
  mock.stores.sync[STORAGE_KEYS.STATS]?.greetingCount === 10,
  'Sync-only batch: STATS in sync'
);
assert(
  Array.isArray(mock.stores.sync[STORAGE_KEYS.CIVIC_INTERACTION_LOG]),
  'Sync-only batch: CIVIC_INTERACTION_LOG in sync'
);

// ---------------------------------------------------------------------------
// acamSet: local-only batch
// ---------------------------------------------------------------------------
console.log('\n--- acamSet local-only batch ---');

mock.stores.sync = {};
mock.stores.local = {};

await acamSet({
  [STORAGE_KEYS.DIAGNOSTICS_LOG]: [],
  [STORAGE_KEYS.PENDING_VISITS]: [],
});

assert(
  Object.keys(mock.stores.sync).length === 0,
  'Local-only batch writes nothing to sync'
);
assert(
  Array.isArray(mock.stores.local[STORAGE_KEYS.DIAGNOSTICS_LOG]),
  'Local-only batch: DIAGNOSTICS_LOG in local'
);

// ---------------------------------------------------------------------------
// Sync promotion simulation
// ---------------------------------------------------------------------------
console.log('\n--- Sync promotion (upgrade path) ---');

mock.stores.sync = {};
mock.stores.local = {
  [STORAGE_KEYS.STATS]: { greetingCount: 42, totalCo2SavedKg: 10 },
  [STORAGE_KEYS.USER_REGION_OVERRIDE]: 'CA',
  [STORAGE_KEYS.CIVIC_INTERACTION_LOG]: [{ actionId: 'e-1234' }],
  [STORAGE_KEYS.FOOTPRINT_SNAPSHOT]: { v: 1 },
  [STORAGE_KEYS.DIAGNOSTICS_LOG]: [{ event: 'test' }],
};

// Simulate what runStorageMigration's sync promotion does:
const localData = { ...mock.stores.local };
const syncPromotion = {};
for (const key of Object.keys(localData)) {
  if (isSyncKey(key) && localData[key] !== undefined) {
    syncPromotion[key] = localData[key];
  }
}

await mock.chrome.storage.sync.set(syncPromotion);
await mock.chrome.storage.local.remove(Object.keys(syncPromotion));

assert(
  mock.stores.sync[STORAGE_KEYS.STATS]?.greetingCount === 42,
  'Promotion: STATS copied to sync'
);
assert(
  mock.stores.sync[STORAGE_KEYS.USER_REGION_OVERRIDE] === 'CA',
  'Promotion: USER_REGION_OVERRIDE copied to sync'
);
assert(
  Array.isArray(mock.stores.sync[STORAGE_KEYS.CIVIC_INTERACTION_LOG]),
  'Promotion: CIVIC_INTERACTION_LOG copied to sync'
);
assert(
  !(STORAGE_KEYS.STATS in mock.stores.local),
  'Promotion: STATS removed from local'
);
assert(
  !(STORAGE_KEYS.USER_REGION_OVERRIDE in mock.stores.local),
  'Promotion: USER_REGION_OVERRIDE removed from local'
);
assert(
  mock.stores.local[STORAGE_KEYS.FOOTPRINT_SNAPSHOT]?.v === 1,
  'Promotion: FOOTPRINT_SNAPSHOT stays in local'
);
assert(
  Array.isArray(mock.stores.local[STORAGE_KEYS.DIAGNOSTICS_LOG]),
  'Promotion: DIAGNOSTICS_LOG stays in local'
);

// After promotion, acamGet reads from the right place
const postPromoStats = await acamGet(STORAGE_KEYS.STATS);
assert(
  postPromoStats[STORAGE_KEYS.STATS]?.greetingCount === 42,
  'Post-promotion: acamGet(STATS) finds data in sync'
);

const postPromoSnap = await acamGet(STORAGE_KEYS.FOOTPRINT_SNAPSHOT);
assert(
  postPromoSnap[STORAGE_KEYS.FOOTPRINT_SNAPSHOT]?.v === 1,
  'Post-promotion: acamGet(FOOTPRINT_SNAPSHOT) finds data in local'
);

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('\n' + '='.join ? '=' : '='.repeat(52));
if (failures > 0) {
  console.error(`\n[Storage Sync] ${failures} test(s) FAILED`);
  process.exit(1);
} else {
  console.log(`\n[Storage Sync] ALL TESTS PASSED`);
}
