# Privacy Policy for Automated Climate Action Maker (ACAM)

*Last updated: November 2026*

ACAM is a local-first Chrome extension. Your browsing data stays in your browser, and we don't run servers to collect it. This policy explains exactly what ACAM does and doesn't do with your information.

---

## 1. Your Data Stays on Your Device

ACAM never sends your browsing history, visited URLs, interest profiles, location estimates, or any personal identifiers to any server. Period.

- **No servers:** We don't operate telemetry servers, analytics collectors, or cloud databases.
- **No tracking libraries:** No Google Analytics, no Mixpanel, no Sentry, no third-party scripts of any kind.
- **Sandboxed execution:** The extension's Content Security Policy locks script execution to `'self'`. No third-party code runs inside ACAM.

---

## 2. What ACAM Does on Your Device

Everything below happens locally in your browser. None of it is sent anywhere.

### A. Browsing Profile
- **What it reads:** When you trigger a scan or have auto-scan on, ACAM reads your local Chrome history.
- **Interests:** It classifies your browsing into broad categories (food, travel, fitness, etc.) and figures out what motivates you (cost savings, health, community) to pick relevant nudges.
- **What it stores:** Only aggregated scores and category tallies go into `chrome.storage.local`. Full URLs are processed in memory and thrown away.

### B. Location Estimate
- ACAM guesses your approximate city from your browsing patterns (local news sites, city-specific domains) to show nearby climate events. This guess stays on your device.

### C. Impact Metrics & Preferences
- Your point tallies (CO₂ avoided, civic actions), nudge frequency settings, and preferences are stored locally in `chrome.storage.local`.

---

## 3. Chrome Permissions

ACAM only requests permissions it actually needs:

| Permission | Justification |
| :--- | :--- |
| `history` | Needed to read your browsing history locally for profile building and recommendations. |
| `storage` | Needed to save your profile scores, impact metrics, and settings in local browser storage. |
| `alarms` | Needed to schedule periodic profile refreshes without running a constant background timer. |
| `host_permissions` (10 partner sites) | Needed to link you to refurbished and secondhand alternatives on these sites: Back Market, eBay, Swappa, ThredUp, Poshmark, Depop, ThriftBooks, Better World Books, Chairish, and AptDeco. Also used to check whether listings exist before showing a link. |

---

## 4. Your Controls

- **Purge Local Cache:** Hit "Purge Local Cache" in the popup to wipe all stored data instantly.
- **Nudge Frequency:** Control how often ACAM shows recommendations with the frequency dial.
- **Uninstall:** Removing the extension deletes everything it stored.

---

## 5. Chrome Web Store Limited Use Disclosure

ACAM complies with the Chrome Web Store **User Data Policy** and **Limited Use** requirements:

1. Your data is only used to show you climate nudges and recommendations on your own screen.
2. Your data is never sold, shared with third parties, or used for advertising.
3. No human ever sees your browsing data.

---

## 6. Open Source

ACAM is open source. You can verify everything in this policy by reading the [source code](https://github.com/krzheng3150/automated-climate-action-maker). Questions or concerns? [Open an issue](https://github.com/krzheng3150/automated-climate-action-maker/issues).

---

## 7. Frequently Asked Questions

### Does ACAM connect to the internet?

Only to check whether refurbished or secondhand products are available before showing you a link. These requests contain a product search term — never your browsing history, identity, or profile. Responses are cached in temporary session storage (5-minute TTL) and are never written to disk.

### Does ACAM know my location?

ACAM estimates your approximate city from your browsing patterns (e.g., visiting local news or city-specific sites) so it can rank nearby climate events higher. This estimate is computed entirely on your device and is never sent anywhere.

### What does ACAM learn about my interests?

ACAM classifies your browsing into broad categories like food, travel, fitness, and community to personalize which nudges it shows you. This profile is built and stored entirely in your browser. No one else — including us — ever sees it.

### Will ACAM ever use affiliate links?

The infrastructure to support affiliate tagging exists in the codebase but is currently disabled for all partners. If enabled in the future, tags would be static and public — never personalized per user or per install. This policy will be updated to reflect any change.
