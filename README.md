# GG Clan website

A static Age of Empires II site for the `lggl` and `ggʹ` clan tags. Plain HTML, CSS and JavaScript, backed by a SQLite database refreshed on GitHub’s servers. Historical stats, dossiers and Discord read published JSON files. The hosted live match panel connects directly to AoE2 Companion.

## Run and verify

```sh
node tools/build.mjs         # SQLite -> data/public, offline (imports seed on first run)
node tools/package.mjs       # publishable files only -> dist
python3 -m http.server 4173 --directory dist # local preview
node tools/test-data.mjs     # offline browser data checks (build first)
node tools/test-duos.mjs     # offline duo story/form/combination checks
node tools/test-store.mjs --delay=0 --retries=0 # offline updater/database checks
node --check assets/js/main.js
node --check assets/js/aoe.js
```

Use Node 24 or newer for the tools; SQLite and fetch are built in, with no npm installation required. Open `http://localhost:4173`. You can also open `index.html` directly after building. Local `file://` previews load generated script copies of the saved JSON; hosted pages load the JSON files. Both use the same database snapshot, with no live API fallback.

## Data display

The live panel above the roster subscribes directly to AoE2 Companion's ongoing-match WebSocket while the hosted page is visible. It follows public roster IDs independently of historical filters and hides disconnected or finished games. Team lineups start expanded. Public matches link to the installed game through `aoe2de://1/<matchId>`. Optional `CLAN.twitchChannels` entries map profile IDs to confirmed Twitch logins. The panel checks those channels through Companion and links confirmed live streams. File previews remain offline. The daily database and Pages workflow serve historical data independently.

The roster and clan statistics each keep their own game mode and date range. Player profiles start with the roster selection. Duos start with the clan selection. Each detail view keeps its own filters while open.

- **Period controls:** 30 days, 90 days, Year (365 days), All. Each period ends at the server snapshot date. The complete saved clan feed loads once when the page opens, and all four date windows are prepared in memory. Switching periods shows the stored data immediately without another request or a period-loading state. A selection made during the initial history load is applied when that load finishes. Incomplete source history is labelled and a failed history load offers a retry. All means all recorded history available from the source, not guaranteed complete career coverage.
- **Roster:** the default sort is current Elo, highest first. Use the column headings or the mobile sort menu to order by player, country, Elo, Elo change, matches or period win rate. Missing values sort last. Elo comes from the ladder snapshot. The other match figures follow the selected mode and period. Matches include recorded appearances with unknown results. W–L, win rate and last five use decided matches against human players, newest first for form. Elo change sums the recorded adjustments in those decided games. The adjacent sparkline shows up to 20 recorded ratings. Last played uses the ladder's last-match date with a match-history fallback.
- **Player profiles** show total matches alongside the number of decided human games used for the record and win rate. The period also governs Elo change, rating history, the last five results and all breakdowns. Current Elo, peak Elo, career win rate and both ranks describe the selected ladder.
  - **Rating history** starts in By game. Each recorded rating in the selected window gets an equal step. By date shows calendar gaps. Hover or tap to inspect a point. Use the arrow keys to step between ratings, Home and End to jump to the first and last, and Escape to dismiss the readout. The graph samples high and low points for long histories but keeps every rating accessible. The ladder can supply a different number of rating points than the match feed.
  - **Win rate by length** groups timed, decided human games by elapsed time before rounding. The boundaries are 20 and 40 minutes. Time played, average and longest use this same sample. Best win streak includes untimed decisions and counts consecutive wins within the selected period.
  - **GG teammates** counts same-team games with a known team and matching results, grouped by profile ID. A match with two GG teammates counts once for each. On 1v1 ladders the panel instead shows the player's record against each known opposing civilisation.
  - **Show all** expands the three most frequent teammates or opponent civilisations and the eight most played own civilisations or maps. Map and pick totals include all known entries even while folded.
- **Clan statistics** puts one record above the breakdown table and paginated match history. The default team view compares duos by matches, W–L, win rate and recent form. Solo ladders open on maps. The other breakdowns cover civilisation picks, game formats and opponent countries. The activity bars divide the selected range into 24 equal intervals.
- **Duos** open with the clan’s mode and period. Changing either filter in a duo updates its record, best win streak, activity, breakdowns and shared match history. All duos returns to the clan selection and its table order. The civilisation pairing table has one column per player. Headline matches and win rate count between values on a filter change. The match rows expand to show both teams.
- **Motion:** Switching a filter keeps the current stats visible until the selected data is ready. Roster rows, player profiles and clan tables transition locally over 260 ms. Rapid selections settle on the latest choice, and reduced motion applies the ready results immediately. Folding a long list or switching to a lower row keeps the activated control in view.
- The roster and clan statistics display the selected date range. Period and chart windows end at the last successful server refresh.
- **Cities** supports arrows, swiping and keyboard navigation. The city title opens the picker. Click the screen or press F with the gallery focused to switch to the front row. The most recent selection takes priority while images load.

## Counting rules

`state.games` contains unique matches; `state.feed` contains roster-account appearances.

- Match win rate and duration exclude AI, unknown clan outcomes and split clan outcomes. Four members winning together count as one clan win.
- Clan maps and formats count each eligible match once. Civilisations count one pick per clan member in those matches. A duo contributes one assigned civilisation combination per match when both picks are known. Player tables count one player’s games.
- Formats count decided, balanced, two-sided matches once each.
- Pair results require a known shared team and matching non-null results; AI games are excluded. Keys use profile IDs so name changes do not split partnerships. A pair appears after its first decided game. Sorting by win rate requires ten matches or picks.
- Opponent-country totals deduplicate profile IDs across selected games and exclude non-clan teammates, AI games, unknown teams and unknown countries. The share column is the percentage of unique opponents with a known country.
- Latest games preserves unknown and split outcomes with neutral markers. Missing results remain null throughout clan and player data paths.

## Files and editable content

| File | Purpose |
| --- | --- |
| `index.html` | Structure and explanatory copy |
| `assets/css/styles.css` | Colour/type tokens and responsive layout |
| `assets/css/roster.css`, `player-profile.css`, `clan-stats.css`, `cinema.css` | Section layouts and controls |
| `assets/js/data.js` | Clan tag, Discord links, gallery captions, player notes and other copy |
| `assets/js/snapshot.js` | Shared JSON reader with direct-file snapshot loading |
| `assets/js/aoe.js` | Published snapshot reads and aggregations |
| `assets/js/main.js` | Rendering and interactions |
| `assets/js/discord.js` | Stored Discord widget |
| `tools/update.mjs` | Server-only incremental API -> SQLite; `--full` rechecks all history |
| `tools/build.mjs` | SQLite -> public JSON with a shared match feed and artwork dictionary |
| `tools/store.mjs` | SQLite schema, seed migration and atomic commits |
| `tools/package.mjs` | Publishable assets and JSON -> `dist/` |
| `tools/test-store.mjs` | Offline refresh, failure and transaction checks |
| `.github/workflows/pages.yml` | Daily server refresh, persistence, validation and Pages deployment |
| `tools/test-data.mjs` | Offline regression checks |
| `tools/test-duos.mjs` | Duo form, win runs, map records and assigned civ-combination checks |
| `tools/test-player-scope.mjs` | Roster, player and duo filters, deferred history and displayed statistics |

The visual identity uses black, bone and red. [Bebas Neue](https://github.com/google/fonts/tree/main/ofl/bebasneue) headings, [Inter](https://github.com/google/fonts/tree/main/ofl/inter) text and [IBM Plex Mono](https://github.com/google/fonts/tree/main/ofl/ibmplexmono) labels use local WOFF2 subsets from Google Fonts. Each family in `assets/fonts/` includes its own `OFL.txt`. Win/loss indicators include W/L text.

Player notes in `data.js` accept an `"id:12345"` key or an exact in-game name. IDs take precedence and keep notes with a renamed player. Duos use current roster names and match details retain historical names. Gallery stories are flavour copy, not verified build credits.

About us uses the supplied gameplay screenshot in `assets/img/about-battle.webp`, with a light CSS blur and dark fades behind the copy. The four values form open columns on desktop, a two-column layout on tablets and numbered rows on mobile.

## Database and daily refresh

```sh
node tools/update.mjs       # fetch new data on the server
node tools/build.mjs        # export the database, offline
node tools/package.mjs      # prepare the publishable website
```

`data/gg.sqlite` is the durable database. It contains deduplicated matches and JSON documents for roster, identities, player details, artwork, countries, metadata and the Discord widget. Existing committed `data/raw/` files seed the first database offline, preserving 9,038 saved matches and their original September 4, 2026 timestamp. Seed files are migration input, not the ongoing store. Override the database location with `GG_DATABASE_PATH` when needed.

Updates merge paginated ladders for both tags by profile ID, load cards in batches and check each player's profile. Each account's match walk stops at a page of completed games already saved for that player before the refresh. New members get a complete recorded-history walk. An older response cannot reopen a finished match. Requests use timeouts and retry with backoff. An incomplete ladder, repeated page, malformed required response or history page limit aborts the refresh before its single SQLite transaction. Optional country totals may be omitted and Discord can retain its separately dated snapshot. A failed scheduled run leaves the previous site available.

`data/public/` contains JSON files and matching `.js` copies for direct-file previews. The browser loads `feed.json` once and prepares the date windows locally. Each match is stored once and uses a shared dictionary for map and civilisation artwork. Opening a dossier calls `AOE.fetchPlayerProfile` for the player's details and ratings. `AOE.fetchPlayerDetail` and `AOE.fetchFullHistory` reconstruct the original match rows from the same feed.

The browser drops failed or malformed responses so a retry can read the corrected file. A feed or player timestamp from a different refresh prompts a page reload to avoid combining two snapshots. Packaging checks the timestamps, roster and match counts before replacing the previous preview.

`data/public/` and `dist/` are generated and ignored by Git. Only `dist/` is published. It contains `index.html`, assets and public snapshot files, excluding the SQLite database, raw seed, source tools and Git files.

## GitHub Pages publication

The workflow `.github/workflows/pages.yml` validates pull requests offline. A push to `main` builds and publishes from the existing database without fetching new API data. The daily schedule runs at **04:17 UTC** (06:17 Europe/Prague during summer time, 05:17 in winter). GitHub schedules can be delayed and may be disabled after extended repository inactivity; check the Actions tab for failures or disabled schedules. See [GitHub’s schedule documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

The database is restored from and saved to the dedicated `data-store` branch on every production run. It survives runner shutdown and does not depend on an expiring Actions cache or artifact. Each database commit keeps the previous commit as a parent, allowing recovery. Production jobs are serialized to avoid competing database writes. The branch is never included in the Pages deployment. Do not delete it unless you intend to reset the database to the committed seed.

To publish for the first time:

1. Create the public `RealDanie1/gg_website` GitHub repository and push this checkout’s `main` branch.
2. In repository **Settings → Pages → Build and deployment**, select **GitHub Actions** as the source. See [GitHub’s Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
3. Let **Publish website and refresh daily** finish. If the first push ran before Pages was enabled, rerun the workflow.
4. In **Actions**, run that workflow manually with **Fetch fresh data before publishing** enabled to replace the seed immediately. Subsequent daily runs refresh automatically. **Recheck all recorded match history** is optional and slower; it implies selecting refresh too.

The normal project URL is `https://realdanie1.github.io/gg_website/` after deployment succeeds. There are no API keys or external database subscriptions. The workflow needs repository-content writes for its database branch, Pages writes and the Pages identity token, matching [GitHub’s custom Pages workflow requirements](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

To use the hosted database locally after scheduled updates:

```sh
git fetch origin data-store
git show origin/data-store:gg.sqlite > data/gg.sqlite
node tools/build.mjs
node tools/package.mjs
```

If a published file is missing, show unavailable/incomplete data and allow local-file retry. Never fall back to external APIs or trigger refresh from a visitor request. The join button uses the Discord invite configured in `data.js`.

## Source limitations

AoE2 Companion supplies public ladder, profile and match data. The plural profiles endpoint provides lightweight identity cards; the server saves singular profile histories during scheduled refreshes, while browsers load those saved player files when a dossier opens. The Companion profile links are configured in `data.js`; the AoE2 Insights URL pattern remains unverified behind its bot check. The Discord widget may publish an invite different from the configured clan invite.

Previously investigated sources to avoid: aoe2insights.com blocks automated access, aoestats.io lacks usable CORS, the matches API ignores singular `leaderboard_id`, `rankLevel` is not useful, and `/api/civilizations` refers to AoE IV rather than AoE II.
