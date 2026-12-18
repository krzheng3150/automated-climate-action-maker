#!/usr/bin/env node
// Bumps the patch version in manifest.json for data-only refreshes.
// e.g. 1.11.0 → 1.11.1, 1.11.3 → 1.11.4
// Appends a data-refresh line to the current version section in CHANGELOG.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
parts[2] += 1;
manifest.version = parts.join('.');

writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
console.log(`manifest.json: ${oldVersion} → ${manifest.version} (data-only patch bump)`);

// Append data-refresh entry to CHANGELOG.md under the current minor section
const changelog = readFileSync(CHANGELOG_PATH, 'utf-8');
const minorHeader = `## v${parts[0]}.${parts[1]}.0`;
const idx = changelog.indexOf(minorHeader);
if (idx === -1) {
  console.warn(`CHANGELOG.md: could not find section "${minorHeader}" — skipping changelog update`);
} else {
  const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const entry = `- **Data refresh (v${manifest.version}):** Updated civic actions and cities — ${today}`;
  const lineEnd = changelog.indexOf('\n', idx);
  const updated = changelog.slice(0, lineEnd + 1) + entry + '\n' + changelog.slice(lineEnd + 1);
  writeFileSync(CHANGELOG_PATH, updated, 'utf-8');
  console.log(`CHANGELOG.md: added data-refresh entry under ${minorHeader}`);
}
