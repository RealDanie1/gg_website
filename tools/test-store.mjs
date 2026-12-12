/* Offline integration checks: seed migration, atomic rollback and an
   incremental refresh using API fixtures. Real upstream fetches are forbidden. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openStore } from "./store.mjs";
import { main as update } from "./update.mjs";

const temporary = await mkdtemp(path.join(tmpdir(), "gg-store-test-"));
const databasePath = path.join(temporary, "gg.sqlite");
try {
  let store = await openStore(databasePath);
  const originalMeta = store.getJson("meta.json");
  const originalMatches = store.loadMatches();
  assert.equal(originalMatches.size, originalMeta.matches, "Import must preserve the saved match count");
  const changed = new Map(originalMatches);
  changed.set("invalid", { players: [] });
  assert.throws(() => store.commit({ "meta.json": { updatedAt: "invalid" } }, changed), /Invalid stored match/);
  assert.deepEqual(store.getJson("meta.json"), originalMeta, "Metadata rolls back with invalid matches");
  assert.equal(store.loadMatches().size, originalMatches.size);
  const roster = store.getJson("roster.json");
  const first = roster[0];
  const second = roster[1];
  const cards = store.getJson("profiles.json");
  store.close();

  // Failure after the updater has obtained a new roster and profile must
  // leave BOTH its freshness and matches identical to the prior database.
  const failureFetch = async url => {
    const parsed = new URL(url);
    if (parsed.pathname.includes("/leaderboards/")) return response({ players: [entry(first)] });
    if (parsed.pathname.endsWith("/profiles")) return response({ profiles: [profile(first)] });
    if (parsed.pathname.includes("/profiles/")) return response(profile(first));
    throw new Error("Fixture match outage");
  };
  await assert.rejects(update({ databasePath, fetcher: failureFetch }), /Fixture match outage/);
  store = await openStore(databasePath);
  assert.deepEqual(store.getJson("meta.json"), originalMeta, "Failed refresh must preserve last successful timestamp");
  assert.deepEqual([...store.loadMatches()], [...originalMatches], "Failed refresh must preserve every match");
  store.close();

  const newMatchId = 999999999999;
  const newMatch = {
    matchId: newMatchId,
    leaderboardId: "rm_team",
    started: "2026-10-01T08:00:00Z",
    finished: "2026-10-01T08:30:00Z",
    mapName: "Arabia",
    teams: [{ players: [first, second].map(member => ({ profileId: member.profileId, name: member.name, team: 1, won: null, civName: "Malians" })) }]
  };
  const badMatch = async url => new URL(url).pathname.endsWith('/matches')
    ? response({ matches: [{ ...newMatch, teams: [{ players: [{ profileId: first.profileId, won: "false" }] }] }] })
    : failureFetch(url);
  await assert.rejects(update({ databasePath, fetcher: badMatch }), /Invalid result/);
  const badRoster = async () => response({ players: [entry(first)], total: 2 });
  await assert.rejects(update({ databasePath, fetcher: badRoster }), /Incomplete leaderboard/);
  const shortRoster = async () => response({ players: [entry(first)], perPage: 1 });
  await assert.rejects(update({ databasePath, fetcher: shortRoster }), /Incomplete leaderboard/);
  const loopingMatches = async url => new URL(url).pathname.endsWith('/matches')
    ? response({ perPage: 1, matches: [newMatch] }) : failureFetch(url);
  await assert.rejects(update({ databasePath, fetcher: loopingMatches }), /Repeated match page/);
  store = await openStore(databasePath);
  assert.deepEqual(store.getJson("meta.json"), originalMeta, "A malformed response cannot advance the snapshot");
  store.close();
  const requests = [];
  const sharedPage = Array.from({ length: 300 }, (_, index) => ({ ...newMatch, matchId: newMatchId + index }));
  const exclusiveMatch = { ...newMatch, matchId: newMatchId + 300, teams: [
    { teamId: 3, players: [{ ...newMatch.teams[0].players[1], team: undefined, ratingDiff: "0" }] },
    { players: [{ profileId: -1, name: "Computer", status: "ai" }] }
  ] };
  const successFetch = async url => {
    requests.push(url);
    const parsed = new URL(url);
    if (parsed.hostname === "discord.com") return { ok: false, status: 403 };
    if (parsed.pathname.includes("/leaderboards/")) {
      if (parsed.searchParams.has("country")) return response({ total: 123 });
      const tag = parsed.searchParams.get("clan");
      assert.ok(["lggl", "ggʹ"].includes(tag));
      if (tag === "ggʹ") {
        const member = parsed.searchParams.get("page") === "1" ? first : second;
        return response({ players: [{ ...entry(member), profileId: String(member.profileId) }], total: 2 });
      }
      return response({ players: roster.filter(member => member !== second).map(entry) });
    }
    if (parsed.pathname.endsWith("/profiles")) return response({ profiles: roster.map(profile) });
    if (parsed.pathname.includes("/profiles/")) return response(profile(roster.find(member => String(member.profileId) === parsed.pathname.split("/").pop())));
    if (parsed.pathname.endsWith("/matches")) {
      const id = Number(parsed.searchParams.get("profile_ids"));
      const page = Number(parsed.searchParams.get("page"));
      if (id === first.profileId && page === 1) return response({ matches: sharedPage });
      if (id === second.profileId && page === 1) {
        return response({ perPage: 2, matches: sharedPage.slice(0, 2).map(match => ({ ...match, finished: null })) });
      }
      return response({ matches: id === second.profileId && page === 2 ? [exclusiveMatch] : [] });
    }
    throw new Error("Unexpected fixture URL: " + url);
  };
  await update({ databasePath, fetcher: successFetch });
  store = await openStore(databasePath);
  assert.equal(store.loadMatches().size, originalMatches.size + 301, "Shared matches are stored once, and later exclusive matches are retained");
  assert.deepEqual(new Set(store.getJson("roster.json").map(member => member.profileId)), new Set(roster.map(member => member.profileId)));
  assert.equal(store.loadMatches().get(String(newMatchId)).players[0].won, null, "Unknown results survive SQLite round trips");
  assert.equal(store.loadMatches().get(String(newMatchId)).finished, newMatch.finished, "An older response cannot reopen a finished game");
  const exclusive = store.loadMatches().get(String(exclusiveMatch.matchId));
  assert.equal(exclusive.players[0].team, 3, "Use a supplied team id when the player omits it");
  assert.equal(exclusive.players[0].ratingDiff, 0);
  assert.equal(exclusive.players[1].team, null, "An array position is not a recorded team");
  assert.equal(exclusive.players[1].isAI, true, "AI status is independent of the displayed name");
  assert.equal(requests.filter(url => url.includes("/leaderboards/") && url.includes("page=2&")).length, 3);
  assert.notEqual(store.getJson("meta.json").updatedAt, originalMeta.updatedAt);
  assert.ok(Object.values(store.getJson("meta.json").players).every(player => player.historyComplete));
  assert.equal(store.getJson("discord.json").payload, null, "Disabled widgets clear stale presence");
  const savedBoard = store.getJson("players/" + first.profileId + ".json").boards.qp_rm_team;
  assert.equal(savedBoard.winRate, 0, "A recorded zero wins is a valid rate");
  assert.equal(savedBoard.peak, 1200);
  assert.equal(savedBoard.rankCountry, 4);
  assert.equal(store.getJson("roster.json")[0].ladders.rm_team.winRate, null, "An unknown win count cannot yield a zero win rate");
  store.close();
  assert.equal(requests.filter(url => url.includes("/matches?")).length, roster.length + 2, "Matches fetched for another player cannot prematurely stop this player's pagination");
  assert.ok(cards[first.profileId], "Seed includes identity cards");
  console.log("PASS: SQLite migration, transaction rollback, failed-refresh preservation and incremental deduplication.");
} finally {
  await rm(temporary, { recursive: true, force: true });
}

function response(value) { return { ok: true, json: async () => value }; }
function profile(member) {
  return { ...member, games: 10, ratings: [], linkedProfiles: [],
    leaderboards: [{ leaderboardId: "qp_rm_team", games: 10, wins: 0, maxRating: 1200, rankCountry: 4 }] };
}
function entry(member) {
  return { profileId: member.profileId, name: member.name, country: member.country, clan: member.clan, rating: 1000, games: 10, wins: null, losses: 5 };
}
