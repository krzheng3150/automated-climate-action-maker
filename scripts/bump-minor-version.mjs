#!/usr/bin/env node
// Bumps the minor version in manifest.json (e.g. 1.11.0 → 1.12.0)
// and prepends a new CHANGELOG.md section with audience-centric notes
// generated from git commits since the previous minor bump.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const MANIFEST_PATH = join(ROOT, 'manifest.json');
const CHANGELOG_PATH = join(ROOT, 'CHANGELOG.md');

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'));
const parts = manifest.version.split('.').map(Number);

if (parts.length !== 3 || parts.some(isNaN)) {
  console.error(`Invalid version format: ${manifest.version} (expected MAJOR.MINOR.PATCH)`);
  process.exit(1);
}

const oldVersion = manifest.version;
parts[1] += 1;
parts[2] = 0;
const newVersion = parts.join('.');

// Find the commit that bumped to the current minor version
const currentMinor = `${oldVersion.split('.')[0]}.${oldVersion.split('.')[1]}.0`;
let sinceCommit = '';
try {
  const log = execSync(
    `git log --all --oneline --grep="bump to v${currentMinor}" --grep="(v${currentMinor})" --format=%H`,
    { cwd: ROOT, encoding: 'utf-8' }
  ).trim();
  sinceCommit = log.split('\n')[0] || '';
} catch { /* no match */ }

// Collect commits since that point
let commits = [];
try {
  const range = sinceCommit ? `${sinceCommit}..HEAD` : 'HEAD~20..HEAD';
  const raw = execSync(`git log ${range} --format=%s`, { cwd: ROOT, encoding: 'utf-8' }).trim();
  commits = raw ? raw.split('\n') : [];
} catch { /* empty */ }

// Skip infra-only commits
const SKIP = /^(fix ci|fix e2e|agent agnostic|r e f a c t o r|update cws|merge)/i;
const filtered = commits.filter(c => !SKIP.test(c));

// Categorize into audience-centric language
function categorize(msg) {
  const lower = msg.toLowerCase();
  if (/^fix\b/.test(lower)) return 'Improved';
  if (/^add\b/.test(lower)) return 'New';
  if (/\bremove\b|\brename\b|\breplace\b|\bsimplify\b/.test(lower)) return 'Changed';
  if (/^hide\b/.test(lower)) return 'Changed';
  if (/\bupdate\b|\brefresh\b/.test(lower)) return 'Improved';
  return 'New';
}

function humanize(msg) {
  // Strip version suffixes and leading verbs for cleaner notes
  return msg
    .replace(/,?\s*bump to v[\d.]+/i, '')
    .replace(/\s*\(v[\d.]+\)/i, '')
    .replace(/^(add|fix|wire|gate|keep|defer|require|enrich|replace|rename|hide|simplify|remove|update|record)\s+/i, '')
    .replace(/^./, c => c.toUpperCase());
}

const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
let section = `## v${newVersion} — ${today}\n`;

if (filtered.length === 0) {
  section += `- **New:** (describe changes here)\n`;
} else {
  for (const msg of filtered) {
    const cat = categorize(msg);
    const text = humanize(msg);
    section += `- **${cat}:** ${text}\n`;
  }
}

// Bump manifest
manifest.version = newVersion;
writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
console.log(`manifest.json: ${oldVersion} → ${newVersion}`);

// Prepend to changelog
const changelog = readFileSync(CHANGELOG_PATH, 'utf-8');
const headerEnd = changelog.indexOf('\n') + 1; // after "# Changelog\n"
const updated = changelog.slice(0, headerEnd) + '\n' + section + '\n' + changelog.slice(headerEnd);
writeFileSync(CHANGELOG_PATH, updated, 'utf-8');
console.log(`CHANGELOG.md: prepended v${newVersion} section with ${filtered.length} entries`);
console.log('\nReview CHANGELOG.md and edit notes to be audience-friendly before committing.');
