/**
 * Pillar adapter — thin wrapper that exposes detection logic for contract tests.
 *
 * Imports directly from the built pillar modules so tests verify
 * the actual refactored code, not a parallel reimplementation.
 */

import { matchCivicPage, isProductPage, isTransactionalPage, detectProductCategory as _detectProductCategory, extractCategoryFromTitle as _extractCategoryFromTitle } from '../../dist/pillars/definitions.js';
import { isSuppressed } from '../../dist/pillars/suppression.js';
import { topicsFromUrl as _topicsFromUrl, boostAffinities as _boostAffinities } from '../../dist/civic/topics.js';

// ---------------------------------------------------------------------------
// Detection: delegates to the actual pillar match() logic
// ---------------------------------------------------------------------------

export function detectPillar(rawUrl) {
  let parsed;
  try { parsed = new URL(rawUrl); } catch { return null; }
  const href = rawUrl.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  // Forced scenario (checked first in registry.resolvePillar)
  if (href.includes('acam_scenario=a') || href.includes('scenario=a')) return 'civic';
  if (href.includes('acam_scenario=c') || href.includes('scenario=c')) return 'circular';

  // Civic detection
  const ctx = { url: parsed, hostname, pathname, href, document: {}, forced: undefined };
  if (matchCivicPage(ctx)) return 'civic';

  // Circular detection (product page check)
  if (isProductPage(ctx)) return 'circular';

  return null;
}

// ---------------------------------------------------------------------------
// Product category: delegates to the actual detectProductCategory()
// ---------------------------------------------------------------------------

export function detectProductCategory(hostname, pathname) {
  return _detectProductCategory(hostname.toLowerCase(), pathname.toLowerCase());
}

export function extractCategoryFromTitle(title) {
  return _extractCategoryFromTitle(title);
}

// ---------------------------------------------------------------------------
// Suppression: delegates to the actual isSuppressed()
// ---------------------------------------------------------------------------

export function isRecommendationSite(hostname) {
  return isSuppressed(hostname.toLowerCase());
}

// ---------------------------------------------------------------------------
// Topic extraction & boosting: delegates to the actual functions
// ---------------------------------------------------------------------------

export function topicsFromUrl(url) {
  return _topicsFromUrl(url);
}

export function boostAffinities(base, pageTopics, boost) {
  return _boostAffinities(base, pageTopics, boost);
}
