# Changelog

## v1.15.0 — Dec 23, 2026
- **Data refresh (v1.15.2):** Updated civic actions and cities — Dec 28, 2026
- **Data refresh (v1.15.1):** Updated civic actions and cities — Dec 28, 2026
- **Improved:** Civic actions are now classified by topic using AI (Haiku 5.5) at build time — "Sustainability Book Club" now surfaces for learning instead of generic policy, and every action gets more accurate topic tags
- **Improved:** Civic nudges now trigger on 25 news sites (up from 4), 16 climate path keywords (up from 2), and 11 Reddit subreddits (up from 1)
- **Improved:** Shopping nudges correctly identify 28 fashion and 10 home retailers — sites like J.Crew, Adidas, and Restoration Hardware no longer show electronics messaging
- **New:** Amazon, Walmart, and Target product pages detect the correct department from the page title — a book on Amazon now shows "Buy Used" with ThriftBooks, not "Find Refurbished" with Back Market

## v1.14.0 — Dec 23, 2026
- **New:** Settings and preferences now sync across Chrome browsers via your Google account — city, region, nudge frequency, and civic interaction history carry over automatically
- **Improved:** Civic action data refreshes weekly, ensuring expired events and closed petitions are never shown
- **Fixed:** Stale events that had already passed were included in the data bundle — now stripped at build time

## v1.13.0 — Dec 23, 2026
- **New:** Civic actions now match the topic of the page you're reading — an article about solar surfaces energy petitions, not generic ones
- **New:** Nudge cards explain why they appeared ("Since you're reading about climate", "Related to what you're reading")
- **New:** Nudges are suppressed when you're already on a recommendation destination (e.g., Back Market, ThredUp, petition sites)
- **Fixed:** Food swap card rendering on recipe pages

## v1.12.0 — Dec 17, 2026
- **New:** Set your city for more relevant local civic actions — auto-detected from your timezone, or search from 4,100+ cities worldwide
- **New:** Welcome page now offers one-tap location detection for city setup
- **New:** City display in settings with quick Edit button to change anytime

## v1.11.0 — Dec 1, 2026
- **Changed:** Cleaner popup — removed the points counter
- **Improved:** Civic actions now load instantly when a nudge appears
- **New:** Canadian users see civic actions from Leadnow and ourcommons.ca
- **Changed:** "Purge Local Cache" renamed to "Reset Extension Data" with confirmation step

## v1.10.0 — Nov 30, 2026
- **Improved:** Chrome Web Store updates now deploy reliably

## v1.9.0 — Nov 30, 2026
- **New:** Civic action history — see which actions you've engaged with
- **Improved:** Actions you've already acted on won't reappear in future nudges

## v1.8.0 — Nov 28, 2026
- **New:** Your feedback on recommendations is now shared with the developer to improve suggestions
- **New:** Swap cards show evidence sources and upfront emissions data
- **New:** "Not for me" option on swap recommendations

## v1.7.0 — Nov 28, 2026
- **Changed:** Simplified popup — removed footprint panels and auto-scan toggle
- **Improved:** Nudge frequency dial now correctly reflects your setting
- **Improved:** Clearer civic action categories

## v1.6.0 — Nov 27, 2026
- **New:** Extension checks partner sites for available refurbished listings before showing nudges — no more dead-end suggestions

## v1.5.0 — Nov 26, 2026
- **New:** Smarter nudges — the extension learns your browsing interests to personalize suggestions
- **New:** Secondhand nudges only appear when your browsing profile suggests you're open to them
- **New:** Civic action cards are framed around what motivates you (savings, impact, community)
- **New:** Global frequency dial — control how often nudges appear across all categories
- **New:** Nudge cards stay visible after you click an action, so you can still give feedback
- **New:** Welcome page shown on first install to help you get started
- **Improved:** Nudge cooldown only starts after you dismiss or act, not on first sight

## v1.4.0 — Nov 26, 2026
- **New:** Luma climate events added as a civic action source
- **New:** Events ranked by proximity to your city

## v1.3.0 — Nov 26, 2026
- **New:** Mobilize US events added as a civic action source

## v1.2.0 — Nov 20, 2026
- **New:** Category-specific secondhand nudges for fashion, books, and home goods
- **New:** Per-category nudge cooldown with frequency dial

## v1.1.0 — Nov 7, 2026
- **New:** Civic actions localized to your region
- **Improved:** CWS release pipeline and OAuth setup

## v1.0.0 — Oct 11, 2026
- **Launch:** First Chrome Web Store release
- **New:** On-device browsing footprint analysis — 100% local, zero telemetry
- **New:** Secondhand shopping nudges when browsing retail sites
- **New:** Evidence-backed product swap suggestions with emissions data (AGRIBALYSE)
- **New:** Outbound link safety with partner URL tagging
- **New:** Privacy policy and store assets

## v0.1.0 — Oct 2, 2026
- **Internal:** Initial prototype — hello world extension, demo of climate nudge concept
