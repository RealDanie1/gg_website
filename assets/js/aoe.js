/* ============================================================
   GG CLAN — stored ladder data
   The scheduled server job fetches external data into SQLite and builds
   data/public/. Browsers read only these published files, including
   dossiers and older games. Missing files fail locally; page loads and
   retries never call an upstream API or trigger an update.
   Plain browser script, with the existing aggregation contracts preserved.
   ============================================================ */
window.AOE = (function () {
  "use strict";

  var MATCH_PAGE = 300;

  /* One in-flight request per URL, and results kept for the session. */
  var cache = new Map();

  function getJson(url, validate) {
    if (!cache.has(url)) {
      var request = window.GG_SNAPSHOT.getJson(url)
        .then(function (value) {
          if (validate) validate(value);
          return value;
        })
        .catch(function (error) {
          // A successful HTTP response can still be a broken snapshot.
          cache.delete(url);
          window.GG_SNAPSHOT.forget(url);
          throw error;
        });
      cache.set(url, request);
    }
    return cache.get(url);
  }

  var SNAPSHOT_BASE = "data/public/";
  var snapshotProbe = null;
  var snapshotResolved = null;
  var usedSnapshot = false;

  function snapshotMeta() {
    if (!snapshotProbe) {
      snapshotProbe = getJson(SNAPSHOT_BASE + "meta.json", function (meta) {
        if (!meta || !Number.isSafeInteger(meta.matches) || meta.matches < 0 ||
            (meta.updatedAt != null && !Number.isFinite(Date.parse(meta.updatedAt)))) {
          throw new Error("Stored data is unavailable");
        }
      }).then(function (meta) {
        snapshotResolved = meta;
        return meta;
      }).catch(function (error) {
        snapshotProbe = null;
        throw error;
      });
    }
    return snapshotProbe;
  }

  function fromSnapshot(read) {
    return snapshotMeta().then(read).then(function (value) {
      usedSnapshot = true;
      return value;
    });
  }

  function validBoards(boards) {
    return boards && typeof boards === "object" && !Array.isArray(boards) &&
      Object.keys(boards).every(function (id) {
        var board = boards[id];
        return board && typeof board === "object" && !Array.isArray(board) &&
          (board.rating == null || Number.isFinite(board.rating));
      });
  }

  function fetchRoster(clanTag, ladderIds) {
    return fromSnapshot(function (meta) {
      if (meta.clanTag !== clanTag) throw new Error("Stored data belongs to another clan");
      var built = (meta.ladders || []).map(function (ladder) { return ladder.id; });
      if (ladderIds.some(function (id) { return built.indexOf(id) === -1; })) {
        throw new Error("Stored data needs a refresh for the configured ladders");
      }
      return getJson(SNAPSHOT_BASE + "roster.json", function (members) {
        var ids = new Set();
        if (!Number.isFinite(Date.parse(meta.updatedAt)) || !Array.isArray(members) || (meta.members != null && members.length !== meta.members) ||
            members.some(function (member) {
              if (!member || !Number.isSafeInteger(member.profileId) || member.profileId < 1 ||
                  ids.has(member.profileId) || typeof member.name !== "string" || !member.name.trim() ||
                  (member.country != null && typeof member.country !== "string") || !validBoards(member.ladders)) return true;
              ids.add(member.profileId);
              return false;
            })) throw new Error("Invalid stored roster");
      });
    }).catch(function (error) {
      // A retry after a broken or partial publish must re-check the manifest.
      cache.delete(SNAPSHOT_BASE + "meta.json");
      window.GG_SNAPSHOT.forget(SNAPSHOT_BASE + "meta.json");
      snapshotProbe = snapshotResolved = null;
      throw error;
    });
  }

  function fetchProfiles(profileIds) {
    if (!profileIds.length) return Promise.resolve(new Map());
    return fromSnapshot(function () {
      return getJson(SNAPSHOT_BASE + "profiles.json").then(function (cards) {
        var out = new Map();
        profileIds.forEach(function (id) { if (cards[id]) out.set(id, cards[id]); });
        return out;
      });
    }).catch(function () { return new Map(); });
  }

  /* Canonical matches -> the two views the ledger wants: one row per
     member APPEARANCE for the tallies, one row per GAME for the cards. */
  function feedFrom(file, wanted, rowsOnly) {
    var rows = [];
    var games = [];
    var images = file.images || {};

    function addMatch(match) {
      var everyone = match.players;
      if (!everyone.some(function (p) { return wanted.has(p.profileId); })) return;
      // Games against the computer shouldn't count towards a win rate.
      var vsAI = everyone.some(function (p) { return p.isAI || (p.name || "").toUpperCase() === "AI"; });
      var date = match.finished || match.started;
      var minutes = durationOf(match);
      var mapImage = match.mapImage || artwork(images.maps, match.map);

      var members = [];
      everyone.forEach(function (p) {
        if (!wanted.has(p.profileId)) return;
        members.push({
          profileId: p.profileId,
          name: p.name,
          team: p.team,
          won: p.won == null ? null : p.won
        });
        rows.push({
          matchId: match.matchId,
          profileId: p.profileId,
          playerName: p.name,
          ladder: match.ladder,
          date: date,
          durationMinutes: minutes,
          map: match.map,
          mapImage: mapImage,
          civ: p.civ,
          civImage: p.civImage || artwork(images.civs, p.civ),
          won: p.won == null ? null : p.won,
          vsAI: vsAI,
          rating: p.rating,
          ratingDiff: p.ratingDiff
        });
      });

      if (!rowsOnly) {
        games.push({
          matchId: match.matchId,
          ladder: match.ladder,
          date: date,
          durationMinutes: minutes,
          map: match.map,
          mapImage: mapImage,
          vsAI: vsAI,
          members: members,
          /* Everyone in the game, opponents included — the expandable
             match card in the ledger shows both full teams, which is the
             one place the non-clan players are worth keeping. `won` stays
             null rather than false when the match records no winner. */
          lineup: everyone.map(function (p) {
            return {
              profileId: p.profileId,
              name: p.name,
              team: p.team,
              /* Opponent countries power the atlas for every period. */
              country: p.country,
              civ: p.civ,
              civImage: p.civImage || artwork(images.civs, p.civ),
              rating: p.rating,
              ratingDiff: p.ratingDiff,
              won: p.won == null ? null : p.won,
              isMember: wanted.has(p.profileId)
            };
          })
        });
      }
    }

    // A long archive can take multiple frames on a phone. Keep navigation
    // responsive while building it, then expose only the complete result.
    var cursor = 0;
    function batch() {
      var end = Math.min(file.matches.length, cursor + 2500);
      while (cursor < end) addMatch(file.matches[cursor++]);
      if (cursor < file.matches.length) return yieldToPage().then(batch);
      return { rows: rows, games: games };
    }
    return file.matches.length > 2500 ? yieldToPage().then(batch) : Promise.resolve(batch());
  }

  function yieldToPage() {
    if (window.scheduler && window.scheduler.yield) return window.scheduler.yield();
    if (!window.setTimeout) return Promise.resolve();
    return new Promise(function (resolve) { window.setTimeout(resolve, 0); });
  }

  function artwork(dictionary, key) {
    return dictionary && key && typeof dictionary[key] === "string" ? dictionary[key] : null;
  }

  function checkVersion(file, meta) {
    if (file && file.updatedAt && file.updatedAt !== meta.updatedAt) {
      var error = new Error("The published snapshot has changed");
      error.name = "SnapshotChanged";
      throw error;
    }
  }

  function savedHistory(meta) {
    return getJson(SNAPSHOT_BASE + "feed.json", function (file) {
      checkVersion(file, meta);
      if (!file || !Array.isArray(file.matches) || file.matches.length !== meta.matches) {
        throw new Error("Stored clan history is incomplete");
      }
      // Check once, before caching. New builds already arrive newest first.
      var seen = new Set(), last = Infinity, sorted = true;
      var participants = new Set();
      file.matches.forEach(function (match) {
        var time = match && Date.parse(match.finished || match.started);
        participants.clear();
        if (!Number.isFinite(time) || !Number.isSafeInteger(match.matchId) || match.matchId < 1 || seen.has(match.matchId) ||
            !Array.isArray(match.players) || !match.players.length || match.players.some(function (p) {
              if (!p || (p.name != null && typeof p.name !== "string") || (p.won != null && typeof p.won !== "boolean") ||
                  (p.profileId != null && !Number.isSafeInteger(p.profileId)) || participants.has(p.profileId)) return true;
              // AI slots can share a placeholder ID, human accounts cannot.
              if (p.profileId > 0) participants.add(p.profileId);
              return false;
            })) throw new Error("Invalid stored match");
        seen.add(match.matchId);
        if (time > last) sorted = false;
        last = time;
      });
      if (!sorted) file.matches.sort(function (a, b) {
        return Date.parse(b.finished || b.started) - Date.parse(a.finished || a.started);
      });
    });
  }

  /* Every period reads the same complete snapshot, loaded once on page open. */
  function fetchClanFeed(profileIds) {
    if (!profileIds.length) return Promise.resolve({ rows: [], games: [], historyComplete: true });
    var wanted = new Set(profileIds);
    return fromSnapshot(function (meta) {
      return savedHistory(meta).then(function (file) {
        return feedFrom(file, wanted);
      }).then(function (feed) {
        feed.historyComplete = meta.historyComplete;
        return feed;
      });
    });
  }

  function durationOf(match) {
    if (!match.started || !match.finished) return null;
    var minutes = (new Date(match.finished) - new Date(match.started)) / 60000;
    return isFinite(minutes) && minutes > 0 ? minutes : null;
  }

  function sharedResult(a, b) {
    return a.team != null && a.team === b.team && a.won != null && a.won === b.won;
  }

  /* Count each partner once per match. In 1v1 the row describes the
     opposing civilisation, but its result is always the selected player's. */
  function playerMatchups(games, profileId, ladder, solo) {
    var counts = new Map();
    function add(key, name, image, won) {
      var row = counts.get(key) || { name: name, profileId: solo ? null : key, image: null, games: 0, wins: 0 };
      row.games++;
      if (won) row.wins++;
      if (!row.image && image) row.image = image;
      counts.set(key, row);
    }
    games.forEach(function (game) {
      if (game.vsAI || game.ladder !== ladder) return;
      var me = game.members.find(function (p) { return p.profileId === profileId; });
      if (!me || me.won == null) return;
      if (solo) {
        if (game.lineup.length !== 2) return;
        var enemy = game.lineup.find(function (p) { return p.profileId !== profileId; });
        if (!enemy || !enemy.civ || (me.team != null && enemy.team === me.team) ||
            (enemy.won != null && enemy.won === me.won)) return;
        add(enemy.civ, enemy.civ, enemy.civImage, me.won);
        return;
      }
      var seen = new Set([profileId]);
      game.members.forEach(function (p) {
        if (seen.has(p.profileId) || !sharedResult(me, p)) return;
        seen.add(p.profileId);
        add(p.profileId, p.name, null, me.won);
      });
    });
    return Array.from(counts.values()).sort(function (a, b) {
      return b.games - a.games || b.wins - a.wins || String(a.name || "").localeCompare(b.name || "");
    });
  }

  /* ------------------------------------------------------------
     Pairs of members who queued on the SAME team, with how that
     went. Every result, map and civ combination uses the same decided
     human-team sample. Player IDs keep partnerships and civ assignments
     stable when names change; chronology drives form and recorded runs.
     ------------------------------------------------------------ */
  function warband(games, minGames, names) {
    var pairs = new Map();

    games.filter(function (game) { return !game.vsAI && game.members.length > 1; }).sort(function (a, b) {
      return new Date(b.date || 0) - new Date(a.date || 0) || b.matchId - a.matchId;
    }).forEach(function (game) {
      for (var i = 0; i < game.members.length; i++) {
        for (var j = i + 1; j < game.members.length; j++) {
          var a = game.members[i], b = game.members[j];
          if (!sharedResult(a, b)) continue;

          var players = [a, b].sort(function (x, y) { return x.profileId - y.profileId; });
          var ids = players.map(function (p) { return p.profileId; });
          var key = ids.join("|");
          var row = pairs.get(key);
          if (!row) {
            // Label partnerships with current roster names. Preserve each
            // historical name on its match and each civ assignment by ID.
            var named = players.map(function (p) {
              return { profileId: p.profileId, name: (names && names.get(p.profileId)) || p.name };
            }).sort(function (x, y) { return String(x.name || "").localeCompare(y.name || ""); });
            row = {
              key: key, ids: ids, a: named[0].name, b: named[1].name, players: named,
              games: 0, wins: 0, results: [], maps: new Map(), combinations: new Map()
            };
            pairs.set(key, row);
          }
          row.games += 1;
          if (a.won) row.wins += 1;
          row.results.push({ matchId: game.matchId, date: game.date, won: a.won, map: game.map });
          if (game.map) {
            var map = row.maps.get(game.map) || { name: game.map, image: game.mapImage, games: 0, wins: 0 };
            map.games += 1;
            if (a.won) map.wins += 1;
            row.maps.set(game.map, map);
          }
          var civs = players.map(function (p) {
            return (game.lineup || []).find(function (q) { return q.profileId === p.profileId; }) || p;
          });
          if (civs.every(function (p) { return Boolean(p.civ); })) {
            var comboKey = JSON.stringify(civs.map(function (p) { return p.civ; }));
            var combo = row.combinations.get(comboKey) || {
              civs: civs.map(function (p) { return { profileId: p.profileId, name: p.civ, image: p.civImage }; }),
              games: 0, wins: 0
            };
            combo.games += 1;
            if (a.won) combo.wins += 1;
            row.combinations.set(comboKey, combo);
          }
        }
      }
    });

    return Array.from(pairs.values())
      .filter(function (row) { return row.games >= (minGames || 2); })
      .map(function (row) {
        row.winRate = Math.round((row.wins / row.games) * 100);
        row.form = row.results.slice(0, 5).map(function (result) { return result.won ? "W" : "L"; });
        row.currentRun = 0;
        row.bestRun = 0;
        var run = 0;
        row.results.forEach(function (result, index) {
          run = result.won ? run + 1 : 0;
          row.bestRun = Math.max(row.bestRun, run);
          if (result.won && index === row.currentRun) row.currentRun += 1;
        });
        function ranked(items) {
          return Array.from(items.values()).map(function (item) {
            item.winRate = Math.round(item.wins / item.games * 100);
            return item;
          }).sort(function (x, y) { return y.games - x.games || y.wins - x.wins; });
        }
        row.maps = ranked(row.maps);
        row.combinations = ranked(row.combinations);
        return row;
      })
      .sort(function (x, y) { return y.games - x.games || y.winRate - x.winRate; });
  }

  /* ------------------------------------------------------------
     How many rated players a country has on a ladder, so a rank
     can be shown as "#19 of 875" instead of a bare number.
     ------------------------------------------------------------ */
  function fetchCountryTotal(ladderId, country) {
    return fromSnapshot(function () {
      return getJson(SNAPSHOT_BASE + "countries.json").then(function (totals) {
        var key = ladderId + "|" + String(country || "").toLowerCase();
        return totals[key] != null ? totals[key] : null;
      });
    }).catch(function () { return null; });
  }

  function snapshotPlayer(profileId, meta) {
    if (!/^\d+$/.test(String(profileId))) return Promise.reject(new Error("Invalid player id"));
    return getJson(SNAPSHOT_BASE + "players/" + profileId + ".json", function (file) {
      checkVersion(file, meta);
      if (!file || !file.detail || (file.detail.profileId != null && file.detail.profileId !== Number(profileId)) ||
          (file.detail.boards != null && !validBoards(file.detail.boards)) ||
          (file.detail.linked != null && (!Array.isArray(file.detail.linked) ||
            file.detail.linked.some(function (alt) { return !alt || typeof alt.name !== "string"; }))) ||
          (!Array.isArray(file.matches) && !(Number.isSafeInteger(file.storedMatches) && file.storedMatches >= 0))) {
        throw new Error("Stored player data unavailable");
      }
      var history = file.detail.historyByLadder || {};
      Object.keys(history).forEach(function (key) {
        if (!Array.isArray(history[key]) || history[key].some(function (point) { return !point; })) {
          throw new Error("Invalid rating history");
        }
      });
    });
  }

  // Keep the original API for consumers of match rows. The site already has
  // those rows in its scoped feed, so opening a profile needs only ratings.
  function fetchFullHistory(profileId, onProgress) {
    return fromSnapshot(function (meta) {
      return snapshotPlayer(profileId, meta).then(function (file) {
        if (Array.isArray(file.matches)) return file.matches;
        return savedHistory(meta).then(function (feed) {
          return feedFrom(feed, new Set([Number(profileId)]), true);
        }).then(function (result) {
          var matches = result.rows;
          if (matches.length !== file.storedMatches) throw new Error("Incomplete player history");
          return matches.map(function (row) {
            return { id: row.matchId, ladder: row.ladder, date: row.date, durationMinutes: row.durationMinutes,
              map: row.map, mapImage: row.mapImage, civ: row.civ, civImage: row.civImage,
              won: row.won, vsAI: row.vsAI, rating: row.rating, ratingDiff: row.ratingDiff };
          });
        });
      }).then(function (matches) {
        if (onProgress) onProgress(matches.length);
        return matches;
      });
    });
  }

  function fetchPlayerProfile(profileId) {
    return fromSnapshot(function (meta) {
      return snapshotPlayer(profileId, meta).then(function (file) {
        var detail = file.detail;
        return {
          name: detail.name,
          country: detail.country,
          countryName: detail.countryName,
          platform: detail.platform,
          allTimeGames: detail.allTimeGames,
          drops: detail.drops,
          boards: detail.boards,
          linked: detail.linked,
          historyByLadder: detail.historyByLadder,
          historyComplete: file.historyComplete,
          storedMatches: Array.isArray(file.matches) ? file.matches.length : file.storedMatches
        };
      });
    });
  }

  function fetchPlayerDetail(profileId) {
    return Promise.all([fetchPlayerProfile(profileId), fetchFullHistory(profileId)]).then(function (result) {
      result[0].matches = result[1].slice(0, MATCH_PAGE);
      return result[0];
    });
  }

  function tally(matches, field, imageField, limit) {
    var totals = new Map();
    matches.forEach(function (match) {
      if (match.won == null || match.vsAI) return;
      var key = match[field];
      if (!key) return;
      var row = totals.get(key) || { name: key, games: 0, wins: 0, image: null };
      row.games += 1;
      if (match.won) row.wins += 1;
      if (!row.image) row.image = match[imageField] || null;
      totals.set(key, row);
    });
    return Array.from(totals.values())
      .map(function (row) {
        row.winRate = Math.round((row.wins / row.games) * 100);
        return row;
      })
      .sort(function (a, b) { return b.games - a.games || b.winRate - a.winRate; })
      .slice(0, limit || 3);
  }

  /* ------------------------------------------------------------
     How long the games actually run. `durationOf` has always been
     computed per match and never used; this is what it feeds.

     Clan feed rows are one per MEMBER APPEARANCE, so a game two
     members played together would otherwise be measured twice and
     drag the average towards whatever the duos happen to play —
     hence the dedupe by match id. Player-detail rows key on `id`.
     ------------------------------------------------------------ */
  function durationStats(matches) {
    var seen = new Set();
    var lengths = [];
    var longest = null;

    matches.forEach(function (match) {
      var minutes = match.durationMinutes;
      if (!Number.isFinite(minutes) || minutes <= 0) return;

      var id = match.matchId != null ? match.matchId : match.id;
      if (id != null) {
        if (seen.has(id)) return;
        seen.add(id);
      }

      lengths.push(minutes);
      if (!longest || minutes > longest.minutes) {
        longest = { minutes: minutes, map: match.map || null };
      }
    });

    if (!lengths.length) return null;

    var sorted = lengths.slice().sort(function (a, b) { return a - b; });
    var middle = Math.floor(sorted.length / 2);
    var total = lengths.reduce(function (sum, n) { return sum + n; }, 0);

    return {
      games: lengths.length,
      total: total,
      average: total / lengths.length,
      median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
      shortest: sorted[0],
      longest: longest.minutes,
      longestMap: longest.map
    };
  }

  /* The caller passes a player's decided human games, newest first.
     Untimed results still count towards a run, never a duration bucket. */
  function playerLengths(decided) {
    var bands = [{ games: 0, wins: 0 }, { games: 0, wins: 0 }, { games: 0, wins: 0 }];
    var best = 0, run = 0;
    decided.forEach(function (row) {
      run = row.won ? run + 1 : 0;
      best = Math.max(best, run);
      var minutes = row.durationMinutes;
      if (!Number.isFinite(minutes) || minutes <= 0) return;
      var band = bands[minutes < 20 ? 0 : minutes < 40 ? 1 : 2];
      band.games++;
      if (row.won) band.wins++;
    });
    return { bands: bands, best: decided.length ? best : null, lengths: durationStats(decided) };
  }

  /* Last N results, newest first, as "W"/"L". */
  function form(matches, count) {
    var results = [];
    for (var i = 0; i < matches.length && results.length < (count || 5); i++) {
      var match = matches[i];
      if (!match.vsAI && typeof match.won === "boolean") results.push(match.won ? "W" : "L");
    }
    return results;
  }

  return {
    /* Freshness always records the server refresh, never the page load. */
    snapshot: snapshotMeta,
    /* The same thing without the wait, for anything rendering after data
       has already arrived — by then the probe has long since settled. */
    snapshotNow: function () { return snapshotResolved; },
    fetchRoster: fetchRoster,
    fetchProfiles: fetchProfiles,
    fetchClanFeed: fetchClanFeed,
    sourceNow: function () { return usedSnapshot ? "snapshot" : "unavailable"; },
    fetchCountryTotal: fetchCountryTotal,
    fetchPlayerProfile: fetchPlayerProfile,
    fetchPlayerDetail: fetchPlayerDetail,
    fetchFullHistory: fetchFullHistory,
    warband: warband,
    playerMatchups: playerMatchups,
    playerLengths: playerLengths,
    tally: tally,
    durationStats: durationStats,
    form: form
  };
})();
