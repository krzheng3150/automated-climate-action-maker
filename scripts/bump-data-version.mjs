#!/usr/bin/env node
// Bumps the patch version in manifest.json for data-only refreshes.
// e.g. 1.11.0 → 1.11.1, 1.11.3 → 1.11.4
// Feature releases bump minor (1.12.0) and are done manually.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = join(__dirname, '..', 'manifest.json');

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
