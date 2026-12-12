#!/usr/bin/env node
/* ============================================================
   GG CLAN — snapshot build  (SQLite  ->  data/public)
   ------------------------------------------------------------
   Turns the store into the exact shapes the browser asks for, so
   assets/js/aoe.js can read a file where it used to make a request.

     node tools/build.mjs

   Pure and offline: it touches no network, so the output can be
   re-shaped as often as you like without going back to the API.

   Two things happen here rather than in the browser:

   1. History. The complete clan feed is saved in one file so the
      browser loads it once and can switch every period locally.
   2. Artwork. The feed carries a single dictionary of map and civ
      URLs. Player files only need the independent profile and ratings.
   ============================================================ */
import { writeFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
import { openStore } from "./store.mjs";
let database;
const PUBLIC = path.join(ROOT, "data", "public");

function readJson(file, fallback) {
  return database.getJson(file, fallback);
}

async function writeJson(file, value) {
  const full = path.join(PUBLIC, file);
  await mkdir(path.dirname(full), { recursive: true });
  const json = JSON.stringify(value);
  await writeFile(full, json + "\n");
  // Script copies make local previews work without enabling file:// fetch.
  // JSON.parse preserves JSON semantics, including keys named __proto__.
  const url = "data/public/" + file.split(path.sep).join("/");
  const encoded = JSON.stringify(json).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  await writeFile(full.replace(/\.json$/, ".js"),
    "window.GG_SNAPSHOT.register(" + JSON.stringify(url) + ", JSON.parse(" + encoded + "));\n");
}

const dateOf = (m) => m.finished || m.started || null;

async function main() {
  const started = Date.now();
  database = await openStore();
  try {

    const meta = await readJson("meta.json");
    const images = await readJson("images.json", { civs: {}, maps: {} });
    const roster = await readJson("roster.json");
    const profiles = await readJson("profiles.json", {});
    const countries = await readJson("countries.json", {});
    const stored = [...database.loadMatches().values()];

    // Rebuilt from scratch every time: a stale page file would be served as truth.
    await rm(PUBLIC, { recursive: true, force: true });

    const counts = new Map(roster.map(m => [m.profileId, 0]));

    // Newest first, restricted to games involving the current roster.
    const clanMatches = stored
      .filter((m) => m.players.some((p) => counts.has(p.profileId)))
      .sort((a, b) => Date.parse(dateOf(b)) - Date.parse(dateOf(a)) || b.matchId - a.matchId);

    for (const match of clanMatches) {
      for (const player of match.players) {
        if (counts.has(player.profileId)) counts.set(player.profileId, counts.get(player.profileId) + 1);
      }
    }
    await writeJson("feed.json", { updatedAt: meta.updatedAt, images, matches: clanMatches });

    let playerFiles = 0;
    let deepest = { name: null, games: 0 };
    for (const member of roster) {
      const detail = await readJson("players/" + member.profileId + ".json", null);
      if (!detail) throw new Error("Missing stored profile for " + member.profileId);
      // The mode picker and roster need the small board records before any
      // player is opened. Keep the much larger rating histories on demand.
      for (const [id, board] of Object.entries(detail.boards || {})) {
        if (!member.ladders[id] && (board.games > 0 || board.rating != null)) member.ladders[id] = board;
      }

      const storedMatches = counts.get(member.profileId);
      await writeJson(path.join("players", member.profileId + ".json"), {
        updatedAt: meta.updatedAt, detail, storedMatches,
        historyComplete: Boolean(meta.players && meta.players[member.profileId] && meta.players[member.profileId].historyComplete)
      });
      playerFiles++;
      if (storedMatches > deepest.games) deepest = { name: member.name, games: storedMatches };
    }

    await writeJson("roster.json", roster);
    await writeJson("profiles.json", profiles);
    await writeJson("countries.json", countries);
    await writeJson("discord.json", readJson("discord.json", null));
    await writeJson("meta.json", {
      clanTag: meta.clanTag,
      ladders: meta.ladders || [],
      /* When the data was PULLED, not when it was reshaped — that is the
         number the page prints, and re-running build must not make a
         week-old snapshot look fresh. */
      updatedAt: meta.updatedAt,
      generatedAt: new Date().toISOString(),
      matches: clanMatches.length,
      members: roster.length,
      historyComplete: roster.every(member => meta.players && meta.players[member.profileId] && meta.players[member.profileId].historyComplete)
    });

    console.log("built data/public · " + clanMatches.length + " clan matches in one feed · " + playerFiles + " player files" +
                (deepest.name ? " · deepest " + deepest.name + " " + deepest.games + " games" : ""));
    console.log("serve it: python -m http.server 4173");
    console.log("(" + ((Date.now() - started) / 1000).toFixed(1) + "s)");
  } finally { database.close(); }
}

main().catch((err) => {
  console.error("build failed: " + err.message);
  process.exit(1);
});
