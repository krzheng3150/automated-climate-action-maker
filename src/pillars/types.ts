/// <reference types="chrome" />

import type { FeedbackMeta } from '../index';
import type { ClimateTopic } from '../civic/topics';

// ---------------------------------------------------------------------------
// Page context passed to every pillar
// ---------------------------------------------------------------------------

export interface PageContext {
  url: URL;
  hostname: string;
  pathname: string;
  href: string;
  document: Document;
  /** Value from ?acam_scenario= or ?scenario= URL param, if present. */
  forced?: string;
}

// ---------------------------------------------------------------------------
// Trigger configuration — when to call prepare() after match() succeeds
// ---------------------------------------------------------------------------

export type TriggerConfig =
  | { type: 'scroll-or-timeout'; scrollPx: number; timeoutMs: number }
  | { type: 'timeout'; delayMs: number };

// ---------------------------------------------------------------------------
// Card specification returned by prepare() — drives the shared card renderer
// ---------------------------------------------------------------------------

export interface CardSpec {
  badge: { text: string; style: 'active-civic' | 'passive-eco' };
  title: string;
  description: string;
  connector?: string;
  snippet?: string;
  /** Pillar builds its own action area (buttons, lists, etc.) into this container. */
  buildActions: (container: HTMLElement, helpers: CardHelpers) => void;
  /** Optional extras appended after the action row (e.g., frequency dial). */
  buildExtras?: (card: HTMLElement) => void;
  feedback: {
    recId: string;
    recTitle: string;
    meta: FeedbackMeta;
    onVote?: (vote: 'up' | 'down') => void;
  };
  /** Called when the user clicks the close button, before the card is removed. */
  onDismiss?: () => void;
  /** When true the card starts hidden; buildActions is responsible for showing it
   *  (e.g., after an availability pre-flight resolves). */
  startHidden?: boolean;
}

export interface CardHelpers {
  showSuccess: (title: string, sub: string) => void;
  removeCard: () => void;
  cardShownAt: () => number;
}

// ---------------------------------------------------------------------------
// Pillar interface — one module per pillar implements this
// ---------------------------------------------------------------------------

export interface Pillar {
  id: string;
  /** Lower fires first: civic 10, circular 20, food 30, solutions 40, projects 50. */
  priority: number;
  /** Matches ?acam_scenario= value to force this pillar (e.g., 'a', 'c'). */
  forceKey?: string;
  trigger: TriggerConfig;
  /** Optional CSS appended to the shared card stylesheet. */
  extraStyles?: string;

  /** Fast sync check — can this pillar fire on this page?
   *  Return an object with any detection metadata (e.g., { category: 'electronics' }),
   *  or null if this pillar doesn't apply. */
  match(ctx: PageContext): Record<string, unknown> | null;

  /** Async qualification — cooldowns, data fetching, content detection.
   *  Called after the trigger delay/scroll fires.
   *  Return a CardSpec to show the nudge, or null to suppress. */
  prepare(
    matchData: Record<string, unknown>,
    ctx: PageContext,
  ): Promise<CardSpec | null>;
}

// ---------------------------------------------------------------------------
// NudgeItem — the universal shape for AI-classified data source items.
// Pillars that are data-driven (solutions, projects) consume these.
// ---------------------------------------------------------------------------

export type MatchRule =
  | { type: 'host'; patterns: string[] }
  | { type: 'path'; patterns: string[] }
  | { type: 'path-keyword'; words: string[] }
  | { type: 'topic-affinity'; topic: ClimateTopic; min: number }
  | { type: 'page-content'; signal: string }
  | { type: 'host-category'; category: string };

export interface NudgeItem {
  id: string;
  /** Which pillar this item belongs to (AI-assigned at build time). */
  pillar: string;
  source: string;
  title: string;
  description: string;
  actionLabel: string;
  actionUrl: string;
  matchRules: MatchRule[];
  topicWeights: Partial<Record<ClimateTopic, number>>;
  impactScore: number;
  snippet?: string;
  co2Note?: string;
  region?: string;
  expiresAt?: number;
}
