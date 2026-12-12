/* Only the live panel subscribes to Companion. History and filters keep using
   the published snapshot. An empty subscription never occupies roster space. */
window.GG_LIVE = (function () {
  "use strict";
  function node(tag, cls, label) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label != null) el.textContent = label;
    return el;
  }
  function sidesOf(players, ids) {
    var sides = new Map();
    players.forEach(function (player) {
      var key = player.team > 0 ? player.team : "unassigned";
      if (!sides.has(key)) sides.set(key, { key: key, players: [], member: false });
      var side = sides.get(key);
      side.players.push(player);
      if (ids.has(Number(player.profileId))) side.member = true;
    });
    return Array.from(sides.values()).sort(function (a,b) { return Number(b.member) - Number(a.member); });
  }
  function teamView(side, title, hideCivs) {
    var block = node("section"), head = node("header"), total = 0, known = 0;
    head.append(node("strong", "", title), node("small", "", "Elo"));
    block.appendChild(head);
    side.players.forEach(function (p) {
      var row = node("div", "lm-player"), color = node("i", "", p.color || "–");
      if (/^#[0-9a-f]{6}$/i.test(p.colorHex)) color.style.setProperty("--player-color", p.colorHex);
      var rated = Number.isFinite(p.rating);
      row.append(color, node("b", "", p.name || "Unknown player"), node("span", "", hideCivs ? "Hidden" : p.civName || "—"), node("em", "", rated ? p.rating.toLocaleString("en-GB") : "—"));
      if (rated) { total += p.rating; known++; }
      block.appendChild(row);
    });
    if (known === side.players.length && side.key !== "unassigned") {
      var foot = node("footer");
      foot.append(node("span", "", "Team average"), node("b", "", Math.round(total / known).toLocaleString("en-GB")));
      block.appendChild(foot);
    }
    return block;
  }
  function timeLabel(el) {
    var minutes = Math.floor((Date.now() - Number(el.dataset.start)) / 60000);
    el.textContent = Number.isFinite(minutes) && minutes >= 0 ? minutes + " min elapsed" : "";
  }
  function matchView(match, sides, expanded) {
    var card = node("article", "lm-card"), head = node("header", "lm-head"), info = node("div", "lm-info");
    var meta = node("div", "lm-meta"), timer = node("span", "lm-time");
    timer.dataset.start = Date.parse(match.started);
    timeLabel(timer);
    meta.append(node("b", "", "● LIVE MATCH"), timer);
    var title = node("div", "lm-title");
    var heading = node("h3", "", match.mapName || "Live match");
    heading.appendChild(node("span", "", "."));
    title.appendChild(heading);
    if (match.privacy === "public" && match.allowSpectators !== false) {
      var link = node("a", "lm-watch", "Spectate in AoE2");
      link.href = "aoe2de://1/" + match.matchId;
      title.appendChild(link);
    }
    var format = sides.length > 1 && sides.every(function (s) { return s.key !== "unassigned"; })
      ? sides.map(function (s) { return s.players.length; }).join("v") : "";
    info.append(meta, title, node("p", "", [format, match.leaderboardName || match.gameModeName].filter(Boolean).join("  /  ")));
    head.appendChild(info);
    if (/^https:\/\/backend\.cdn\.aoe2companion\.com\//.test(match.mapImageUrl)) {
      var img = node("img", "lm-map"); img.alt = ""; img.src = match.mapImageUrl;
      img.onerror = function () { img.hidden = true; };
      head.appendChild(img);
    }
    var teams = node("div", "lm-teams"), toggle = node("button", "lm-toggle");
    teams.id = "live-teams-" + match.matchId;
    toggle.type = "button"; toggle.setAttribute("aria-controls", teams.id);
    function show(open) {
      teams.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Hide teams" : "Show teams";
    }
    toggle.onclick = function () { show(teams.hidden); };
    show(expanded);
    sides.forEach(function (side) {
      var title = "Team " + side.key;
      if (side.key === "unassigned") title = "Unassigned players";
      else if (sides.length === 2 && sides[0].member && !sides[1].member) title = side.member ? "Team GG" : "Opponents";
      teams.appendChild(teamView(side, title, match.hideCivs));
    });
    head.appendChild(toggle); card.append(head, teams);
    return card;
  }
  function start(members) {
    var host = document.getElementById("liveMatches");
    if (!host || !members.length || host.dataset.started || location.protocol === "file:") return;
    host.dataset.started = "true";
    var ids = new Set(members.map(function (m) { return Number(m.profileId); }));
    var matches = new Map(), cards = new Map(), socket, retry, delay = 2000, generation = 0;
    var channels = CLAN.twitchChannels || {}, streams = node("div", "lm-streams");
    streams.hidden = true;
    host.appendChild(streams);
    function visibility() {
      streams.hidden = !streams.childElementCount;
      host.hidden = !cards.size && streams.hidden;
    }
    function remove(id) {
      if (cards.has(id)) cards.get(id).remove();
      cards.delete(id); matches.delete(id);
    }
    function update(event) {
      var data = event && event.data, id = data && Number(data.matchId);
      if (!Number.isSafeInteger(id) || id < 1) return;
      if (event.type === "matchRemoved") { remove(id); return; }
      if (event.type !== "matchAdded" && event.type !== "matchUpdated") return;
      if (data.players != null && !Array.isArray(data.players)) return;
      var match = Object.assign({}, matches.get(id), data, {matchId:id});
      var players = (match.players || []).filter(function (p) { return p && (p.status === "player" || p.status === "ai" || !p.status); });
      if (match.finished || !players.some(function (p) { return ids.has(Number(p.profileId)); })) { remove(id); return; }
      var old = cards.get(id), focus = old && old.contains(document.activeElement) && document.activeElement.className;
      var card = matchView(match, sidesOf(players, ids), !old || !old.querySelector(".lm-teams").hidden);
      if (old) old.replaceWith(card); else host.insertBefore(card, streams);
      matches.set(id, match); cards.set(id, card);
      if (focus === "lm-watch" || focus === "lm-toggle") {
        var target = card.querySelector("." + focus); if (target) target.focus({preventScroll:true});
      }
    }
    function clearMatches() { cards.forEach(function (card) { card.remove(); }); cards.clear(); matches.clear(); visibility(); }
    function connect() {
      if (document.hidden || socket || !window.WebSocket) return;
      // A privacy setting can block construction before onclose can run.
      // This optional connection must never interrupt the saved statistics.
      var ws;
      try {
        ws = new WebSocket("wss://socket.aoe2companion.com/listen?handler=ongoing-matches&language=en&profile_ids=" + Array.from(ids).join(","));
      } catch (error) { return; }
      socket = ws;
      ws.onmessage = function (e) {
        if (ws !== socket) return;
        var events; try { events = JSON.parse(e.data); } catch (ignore) { return; }
        if (Array.isArray(events)) { delay = 2000; events.forEach(update); visibility(); }
      };
      ws.onclose = function () {
        if (ws !== socket) return;
        socket = null; clearMatches();
        if (!document.hidden) { retry = setTimeout(connect, delay); delay = Math.min(delay * 2, 60000); }
      };
    }
    function refreshStreams() {
      if (document.hidden) return;
      var seq = ++generation;
      var linked = members.filter(function (m) { return /^[a-z0-9_]{1,25}$/i.test(channels[m.profileId] || ""); });
      if (!linked.length) return;
      Promise.all(linked.map(function (m) {
        var login = channels[m.profileId].toLowerCase();
        var options = window.AbortSignal && window.AbortSignal.timeout ? { signal: window.AbortSignal.timeout(12000) } : {};
        return fetch("https://data.aoe2companion.com/api/twitch/live?channel=" + login, options).then(function (r) {
          if (r.ok) return r.json();
        }).then(function (s) {
          if (s && s.type === "live" && String(s.user_login).toLowerCase() === login) {
            var link = node("a", "lm-stream", "Twitch live · " + m.name + " ↗");
            link.href = "https://www.twitch.tv/" + login; return link;
          }
        }).catch(function () {});
      })).then(function (links) {
        if (generation !== seq) return;
        streams.replaceChildren(); links.forEach(function (link) { if (link) streams.appendChild(link); }); visibility();
      });
    }
    document.addEventListener("visibilitychange", function () {
      clearTimeout(retry);
      if (!document.hidden) { connect(); refreshStreams(); return; }
      if (socket) { var old = socket; socket = null; old.close(); }
      generation++; streams.replaceChildren(); clearMatches();
    });
    connect(); refreshStreams(); setInterval(refreshStreams, 300000);
    setInterval(function () { host.querySelectorAll(".lm-time").forEach(timeLabel); }, 15000);
  }
  return {start:start};
})();
