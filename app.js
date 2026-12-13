"use strict";

// Use the scoreboard order as the single list of resource names. Each SVG
// references the matching local symbol so cards, splays and text stay in sync.
const ICON_ORDER = ["castle", "crown", "leaf", "lightbulb", "factory", "clock"];
// Retain a spoken name for each pictogram, including in the short effect lines.
const ICON = Object.fromEntries(ICON_ORDER.map((name) => [
  name, `<svg class="resource resource-${name}" role="img" aria-label="${name}"><use href="#resource-${name}"></use></svg>`,
]));
// The card catalogue marks resource references with brackets. Match only
// those six tokens, leaving bracketed ages and other printed text intact.
const RESOURCE_TOKEN = new RegExp(`\\[(${ICON_ORDER.join("|")})\\]`, "g");
const COLORS = ["blue", "red", "green", "yellow", "purple"];
// Which icon slots a covered card shows for each splay (0 top-left, 1 bottom-left, 2 bottom-middle, 3 bottom-right).
const SPLAY_SLOTS = { left: [3], right: [0, 1], up: [1, 2, 3] };

let CARDS = [];
let S = null;            // last state from the server
let pollTimer = null;
let sending = false;

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// This page can live under a GitHub project path. Keep the game API separate
// from Pages, and never put a player's private match key in a shared URL.
let apiOrigin;
const matchKey = "innovation-race01-match";
const match = sessionStorage.getItem(matchKey) || crypto.randomUUID();
sessionStorage.setItem(matchKey, match);

async function api(path, body) {
  // Only game actions and state need a private match. The card list is public.
  const headers = path === "/api/cards" ? {} : { "X-Match": match };
  const options = { headers, cache: "no-store", credentials: "omit", redirect: "error" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.method = "POST";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(apiOrigin + path, options);
  if (!response.headers.get("Content-Type")?.includes("application/json")) {
    throw new Error("Race01 is temporarily unavailable. Please try again shortly.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Please try again.");
  return data;
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.style.display = "block";
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.style.display = "none"), 5000);
}

/* ---------------------------------------------------------------- cards */

const SPLAY_CHEV = { left: "«", right: "»", up: "︽" };
const SPECIAL_ICON = { Monument: "🗿", Empire: "🏛️", World: "🌍", Wonder: "✨", Universe: "🌌" };
const SPECIAL_TEXT = {
  Monument: "Monument: tuck six cards or score six cards in a single turn.",
  Empire: "Empire: have three or more of each of the six icons on your board.",
  World: "World: have twelve or more clocks on your board.",
  Wonder: "Wonder: have all five colors on your board, each splayed up or right.",
  Universe: "Universe: have five top cards, each of age 8 or higher.",
};

function slotEl(card, i) {
  const icon = card.icons[i];
  if (icon === "hex") return el("div", "slot hex", card.age);
  const s = el("div", "slot", ICON[icon]);
  return s;
}

function effectsHtml(c) {
  return c.effects.map((x) => {
    // Escape the catalogue first so only our local icon markup becomes HTML.
    const text = esc(x.text).replace(RESOURCE_TOKEN, (_, name) => ICON[name]);
    return `<p class="${x.demand ? "dem" : ""}">${ICON[c.dogma_icon]} ${text}</p>`;
  }).join("");
}

function fullCard(id) {
  const c = CARDS[id];
  const e = el("div", `card c-${c.color}`);
  const s0 = slotEl(c, 0);
  s0.classList.add("s0");
  const body = el("div", "body");
  body.append(el("div", "banner", `${esc(c.name)}<span class="age">${c.age}</span>`), el("div", "text", effectsHtml(c)));
  const bot = el("div", "bottom");
  bot.append(slotEl(c, 1), slotEl(c, 2), slotEl(c, 3));
  e.append(s0, body, bot);
  hoverCard(e, id);
  e.dataset.card = id;
  return e;
}

function stripEl(id, splay) {
  const c = CARDS[id];
  const e = el("div", `strip c-${c.color}`);
  for (const i of SPLAY_SLOTS[splay]) e.append(slotEl(c, i));
  hoverCard(e, id);
  return e;
}

// A face-down card showing its age; if the viewer knows it, a color band and a hover preview.
function backEl(x, cls) {
  const e = el("div", "back" + (cls ? " " + cls : ""), x.age);
  if (x.id !== undefined) {
    e.classList.add("known");
    e.style.setProperty("--kc", `var(--${CARDS[x.id].color}-d)`);
    hoverCard(e, x.id);
    e.dataset.card = x.id;
  } else {
    e.title = `Age ${x.age} card`;
  }
  return e;
}

function hoverCard(e, id) {
  e.addEventListener("mouseenter", (ev) => showTip(id, ev));
  e.addEventListener("mousemove", moveTip);
  e.addEventListener("mouseleave", hideTip);
}

function showTip(id, ev) {
  const c = CARDS[id];
  const t = $("#tooltip");
  t.innerHTML = "";
  const box = el("div", "tbox");
  const card = fullCard(id);
  box.append(card);
  t.append(box, el("div", "ttext", `<b>${esc(c.name)}</b> · age ${c.age} · ${c.color} · dogma ${ICON[c.dogma_icon]} ${c.dogma_icon}` + effectsHtml(c)));
  t.style.display = "block";
  moveTip(ev);
}

function moveTip(ev) {
  const t = $("#tooltip");
  if (t.style.display !== "block") return;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 18, y = ev.clientY + 18;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 18;
  if (y + h > innerHeight - 8) y = Math.max(8, innerHeight - h - 8);
  // A narrow window may have too little room on either side of the pointer.
  // In that case let the preview overlap the card instead of leaving the screen.
  t.style.left = Math.max(8, x) + "px";
  t.style.top = y + "px";
}

function hideTip() {
  $("#tooltip").style.display = "none";
}

/* ---------------------------------------------------------------- rendering */

function optionsByTarget(dec) {
  const m = { back: {}, card: {}, dogma: {}, achieve: {}, draw: null };
  if (!dec || !dec.options) return m;
  for (const o of dec.options) {
    // Private options are keyed by decision index, never by card identity.
    if (o.back) m.back[o.i] = o;
    else if ((o.kind === "meld" || o.kind === "card") && o.card !== undefined) m.card[o.card] = o;
    else if (o.kind === "dogma") m.dogma[o.color] = o;
    else if (o.kind === "achieve") m.achieve[o.age] = o;
    else if (o.kind === "draw") m.draw = o;
  }
  return m;
}

function makeClickable(e, o) {
  if (!o) return;
  e.classList.add("clickable");
  e.dataset.opt = o.i;
  e.addEventListener("click", (ev) => {
    ev.stopPropagation();
    hideTip();
    choose(o.i);
  });
}

function renderPile(pile, owner, isMe, targets) {
  const cards = pile.cards;
  if (!cards.length) {
    const e = el("div", "pile empty");
    // CSS gives unused colors only the space left after laying out real cards.
    // Retain the element so meld and tuck animations can find this color.
    e.dataset.pile = `${owner}:${pile.color}`;
    return e;
  }
  const splay = pile.splay;
  const p = el("div", `pile splay-${splay}`);
  p.dataset.pile = `${owner}:${pile.color}`;
  const topId = cards[cards.length - 1];
  const top = fullCard(topId);
  p.append(top);
  if (splay !== "none") {
    for (let i = cards.length - 2; i >= 0; i--) {
      const s = stripEl(cards[i], splay);
      makeClickable(s, targets.card[cards[i]]);
      p.append(s);
    }
    p.append(el("div", "chev", SPLAY_CHEV[splay]));
  }
  p.append(el("div", "count", cards.length));
  if (cards.length > 1) {
    const x = el("button", "expand", "⤢");
    x.title = "Show every card in this pile";
    x.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openPile = { p: owner, color: pile.color };
      renderPileView();
    });
    p.append(x);
  }
  if (isMe && targets.dogma[pile.color]) makeClickable(top, targets.dogma[pile.color]);
  else makeClickable(top, targets.card[topId]);
  return p;
}

function renderPanel(container, ps, p, isMe, v, targets) {
  container.innerHTML = "";
  container.classList.toggle("active", v.phase === "main" && v.current === p && !v.outcome);
  container.append(el("div", "pname", isMe ? "You" : "Opponent"));
  const board = el("div", "board");
  for (const pile of ps.board) board.append(renderPile(pile, p, isMe, targets));
  container.append(board);

  const band = el("div", "handband");
  band.dataset.zone = `hand:${p}`;
  band.append(el("div", "lbl", "Hand"));
  const cards = el("div", "cards");
  for (const x of ps.hand) {
    const e = isMe || x.id !== undefined ? (isMe ? fullCard(x.id) : backEl(x)) : backEl(x);
    makeClickable(e, x.option !== undefined ? targets.back[x.option] : targets.card[x.id]);
    cards.append(e);
  }
  band.append(cards);
  container.append(band);

  const row = el("div", "bottomrow");
  const score = el("div", "zone");
  score.dataset.zone = `score:${p}`;
  score.append(el("div", "zlbl", `Score pile (${ps.points})`));
  const si = el("div", "items");
  for (const x of ps.score) {
    const e = backEl(x);
    makeClickable(e, x.option !== undefined ? targets.back[x.option] : targets.card[x.id]);
    si.append(e);
  }
  score.append(si);
  const ach = el("div", "zone");
  ach.dataset.zone = `ach:${p}`;
  ach.append(el("div", "zlbl", "Achievements"));
  const ai = el("div", "items");
  for (const a of ps.achievements) {
    if (a.type === "special") {
      const s = el("div", "special", SPECIAL_ICON[a.name]);
      s.title = SPECIAL_TEXT[a.name];
      ai.append(s);
    } else ai.append(backEl({ age: a.age }, "ach"));
  }
  ach.append(ai);
  row.append(score, ach);
  container.append(row);
}

function renderCenter(v, targets) {
  const d = $("#decks");
  d.innerHTML = "";
  // Two columns like the physical table: 1-5 on the left, 6-10 on the right.
  for (let r = 0; r < 5; r++) {
    for (const a of [r + 1, r + 6]) {
      const n = v.decks[a - 1];
      const w = el("div", "deck" + (n ? "" : " empty"));
      const b = backEl({ age: a });
      b.title = `Age ${a} deck: ${n} card${n === 1 ? "" : "s"}`;
      b.dataset.deck = a;
      w.append(el("div", "n", n), b);
      if (targets.draw && targets.draw.age === a) makeClickable(b, targets.draw);
      d.append(w);
    }
  }
  const ach = $("#achievements");
  ach.innerHTML = "";
  for (let a = 1; a <= 9; a++) {
    const here = v.age_achievements.includes(a);
    const e = backEl({ age: a }, "ach" + (here ? "" : " gone"));
    e.dataset.ach = a;
    e.title = here ? `Age ${a}: needs ${5 * a} points and a top card of age ${a} or higher` : `Age ${a}: claimed`;
    if (here) makeClickable(e, targets.achieve[a]);
    ach.append(e);
  }
  const sp = $("#specials");
  sp.innerHTML = "";
  for (const name of ["Monument", "Empire", "World", "Wonder", "Universe"]) {
    const e = el("div", "special" + (v.specials.includes(name) ? "" : " gone"), SPECIAL_ICON[name]);
    e.title = SPECIAL_TEXT[name] + (v.specials.includes(name) ? "" : " (claimed)");
    e.dataset.special = name;
    sp.append(e);
  }
}

function renderSummaries(st) {
  const v = st.view, box = $("#summaries");
  box.innerHTML = "";
  for (const p of [st.human, 1 - st.human]) {
    const ps = v.players[p], isMe = p === st.human;
    const s = el("div", "summary " + (isMe ? "me" : "opp"));
    let tag = "";
    if (!v.outcome && v.decision && v.decision.player === p) tag = isMe ? "Your move" : (st.thinking ? "Thinking" : "To move");
    s.append(el("div", "nm", `<span>${isMe ? "You" : esc(st.opponent)}</span>${tag ? `<span class="tag${!isMe ? " thinking" : ""}">${tag}</span>` : ""}`));
    s.append(el("div", "line", `<span><b>${ps.achievements.length}</b>/${v.achievements_to_win} 🏆</span><span><b>${ps.points}</b> ★ score</span><span><b>${ps.hand.length}</b> ✋ hand</span>`));
    const ic = el("div", "ic");
    for (const k of ICON_ORDER) {
      const d = el("div", "");
      const sl = el("div", "slot", ICON[k]);
      d.title = k;
      d.append(sl, el("b", "", ps.icons[k]));
      ic.append(d);
    }
    s.append(ic);
    box.append(s);
  }
}

const PROMPT_VERB = {
  TurnAction: "take an action", InitialMeld: "choose a card to meld first", Return: "choose a card to return",
  Meld: "choose a card to meld", Tuck: "choose a card to tuck", Score: "choose a card to score",
  Transfer: "choose a card to transfer", Splay: "choose a color to splay", Reveal: "choose a card to reveal",
  ChooseColor: "choose a color", ChooseValue: "choose a value", ChoosePlayer: "choose a player",
  ChooseMode: "choose an option", YesNo: "choose yes or no", Order: "choose the order", Execute: "choose a card to execute",
};

function renderStatus(st) {
  const v = st.view, box = $("#statusbar");
  box.innerHTML = "";
  if (v.outcome) {
    const w = v.outcome.winner;
    const res = w === -1 ? "The game is a draw" : w === st.human ? "You win!" : "Opponent wins";
    const t = el("div", "title result", `${res} <span style="font-weight:400;font-size:13px">(${esc(v.outcome.reason)})</span>`);
    const again = el("button", "bgabtn", "New game");
    again.style.marginLeft = "12px";
    again.onclick = newGame;
    t.append(again);
    box.append(t);
    return;
  }
  const dec = v.decision;
  if (st.error) box.append(el("div", "", `<b style="color:#b00">Opponent error:</b> ${esc(st.error)}`));
  if (!dec) return;
  const mine = dec.player === st.human;
  let verb = PROMPT_VERB[dec.prompt] || "choose";
  if (dec.prompt === "TurnAction") {
    const first = v.actions_left === 2 || v.turn === 1 ? "a first" : "a second";
    verb = `take ${v.turn === 1 && v.actions_left === 1 ? "an" : first} action`;
  }
  const who = mine ? `<span class="pl-me">You</span>` : `<span class="pl-opp">Opponent</span>`;
  box.append(el("div", "title" + (mine ? "" : " thinking"), `${who} must ${verb}`));
  if (dec.source) {
    const c = CARDS[dec.source.card];
    const e = el("div", "eff", `<b>${esc(c.name)}</b>${dec.source.text ? ": " + esc(dec.source.text) : ""}`);
    hoverCard(e, dec.source.card);
    box.append(e);
  }
  if (!mine) return;
  const opts = el("div", "opts");
  for (const o of dec.options) {
    // Hidden choices are available only on their highlighted backs.
    if (o.back) continue;
    // Melds, dogmas and card picks are made by clicking the card on the table.
    if (["meld", "dogma", "card"].includes(o.kind) && document.querySelector(`#tables [data-opt="${o.i}"]`)) continue;
    let cls = "bgabtn";
    if (o.kind === "color") cls += " c-" + o.color;
    if (o.kind === "done" || o.kind === "no") cls += " gray";
    if (o.kind === "achieve") cls += " red";
    const b = el("button", cls, esc(o.label));
    b.onclick = () => choose(o.i);
    b.onmouseenter = (ev) => {
      document.querySelectorAll(`[data-opt="${o.i}"]`).forEach((e) => e.classList.add("hl"));
      if (o.card !== undefined) showTip(o.card, ev);
    };
    b.onmousemove = moveTip;
    b.onmouseleave = () => {
      document.querySelectorAll(".hl").forEach((e) => e.classList.remove("hl"));
      hideTip();
    };
    opts.append(b);
  }
  if (opts.children.length) box.append(opts);
  else if (dec.prompt === "TurnAction" || dec.prompt === "InitialMeld") box.append(el("div", "eff", "Click a highlighted card."));
}

let NAME_RE = null;
function logHtml(text) {
  if (!NAME_RE) {
    const names = CARDS.map((c) => c.name).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    NAME_RE = new RegExp(`\\b(${names.join("|")})(?![\\w])`, "g");
  }
  let h = esc(text);
  h = h.replace(NAME_RE, '<span class="cn">$1</span>');
  h = h.replace(/^(You|Opponent)\b/, (m) => `<span class="${m === "You" ? "p-me" : "p-opp"}">${m}</span>`);
  return h;
}

// Keep the raw log intact for animation playback. A dogma needs its heading
// because its effects may resolve across multiple decisions. Other actions
// already produce a concrete event, including the two opening melds.
function visibleStep(entry, next) {
  if (entry.t === "action") return /: Dogma /.test(entry.text);
  if (entry.t === "event") return !/^(You activate|Opponent activates) /.test(entry.text);
  // Keep standalone decisions and explicit passes. A choice immediately
  // followed by its result (score, splay, transfer, etc.) needs just the result.
  if (entry.t === "choice" && next?.t === "event") {
    return / chose: (No|Done \/ decline)( |$)/.test(entry.text);
  }
  return true;
}

// Track the turn owner independently of who made the latest decision.
// A human draw or transfer during an opponent dogma belongs in its recap.
let opponentTurn = false;
// A raw action starts a numbered step. For a draw, meld or achievement,
// its first visible result supplies the heading instead of the hidden label.
let pendingAction = false;
let lastLogLen = 0;
function renderLog(st) {
  const log = $("#log");
  const recap = $("#opponent-turn"), steps = recap.querySelector(".steps");
  if (!lastLogLen || st.log.length < lastLogLen) {
    log.innerHTML = "";
    recap.hidden = true;
    steps.replaceChildren();
    opponentTurn = false;
    pendingAction = false;
    lastLogLen = 0;
  }
  for (let i = lastLogLen; i < st.log.length; i++) {
    const x = st.log[i];
    if (x.t === "turn") {
      pendingAction = false;
      opponentTurn = x.text.includes("opponent’s turn");
      if (opponentTurn) {
        steps.replaceChildren();
        recap.hidden = false;
      }
    }
    if (x.t === "action") pendingAction = true;
    const next = st.log[i + 1];
    if (!visibleStep(x, next)) continue;
    // Compare adjacent raw events before hiding any action markers. A
    // separate meld action always puts a marker between the two events.
    // Only join a known card, never two hidden cards of the same age.
    let line = x.text;
    if (x.ev?.a === "draw" && next?.ev?.a === "meld" && x.ev.card != null &&
        x.ev.card === next.ev.card && x.ev.p === next.ev.p) {
      line = next.text.replace(/^You meld /, "You draw and meld ")
                      .replace(/^Opponent melds /, "Opponent draws and melds ");
      i++; // Consume only the display pair. Animations still use both events.
    }
    log.append(el("div", x.t, logHtml(line)));
    if (opponentTurn && !["turn", "info", "end"].includes(x.t)) {
      // The heading already identifies the player for "Dogma Construction".
      // Keep subjects on result lines to distinguish the two players.
      const text = line.replace(/^Opponent: /, "");
      steps.append(el("div", pendingAction ? "action" : x.t, logHtml(text)));
    }
    pendingAction = false;
  }
  lastLogLen = st.log.length;
  log.scrollTop = log.scrollHeight;
}

let openPile = null; // {p, color} of the pile shown in the expanded view

function renderPileView() {
  const box = $("#pileview");
  if (!openPile || !lastRendered) {
    box.style.display = "none";
    return;
  }
  const ps = lastRendered.view.players[openPile.p];
  const pile = ps.board.find((b) => b.color === openPile.color);
  if (!pile || pile.cards.length === 0) {
    openPile = null;
    box.style.display = "none";
    return;
  }
  const who = openPile.p === lastRendered.human ? "Your" : "Opponent’s";
  box.innerHTML = "";
  const inner = el("div", "pv-inner");
  const head = el("div", "pv-head", `<b>${who} ${pile.color} pile</b> · ${pile.cards.length} cards` +
    (pile.splay !== "none" ? ` · splayed ${pile.splay}` : "") + ` <span class="pv-hint">top first</span>`);
  const close = el("button", "pv-close", "✕");
  close.onclick = () => { openPile = null; renderPileView(); };
  head.append(close);
  const row = el("div", "pv-cards");
  [...pile.cards].reverse().forEach((id, i) => {
    const w = el("div", "pv-card");
    w.append(fullCard(id), el("div", "pv-pos", i === 0 ? "Top" : `${i + 1}`));
    row.append(w);
  });
  inner.append(head, row);
  box.append(inner);
  box.style.display = "flex";
}

let lastRendered = null;
function render(st) {
  if (!st.view) {
    $("#statusbar").innerHTML = `<div class="title">Press New game to play against Race01.</div>`;
    return;
  }
  const v = st.view;
  const me = st.human, opp = 1 - me;
  const dec = v.decision;
  const targets = optionsByTarget(dec && dec.player === me ? dec : null);
  hideTip();
  renderPanel($("#panel-me"), v.players[me], me, true, v, targets);
  renderPanel($("#panel-opp"), v.players[opp], opp, false, v, targets);
  renderCenter(v, targets);
  renderSummaries(st);
  renderStatus(st);
  renderLog(st);
  lastRendered = st;
  renderPileView();
  $("#status").textContent = v.outcome ? "Game over" : `Turn ${v.turn} · vs ${st.opponent}`;
}

/* ---------------------------------------------------------------- animation */

// States arrive from the server; each carries new log entries, some with a
// movement event. We play those movements over the current table, then draw
// the new state.
let queue = [];
let animating = false;
let animSeen = 0; // log entries already animated
const SPEED = () => ({ slow: 1.6, normal: 1, fast: 0.5, off: 0 }[localStorage.getItem("innov-anim") || "normal"]);

function receive(st) {
  S = st;
  if (!st.view) {
    render(st);
    return;
  }
  if (st.log.length < animSeen) animSeen = 0; // new game
  const fresh = st.log.slice(animSeen);
  animSeen = st.log.length;
  // Interleave announcements with the corresponding movements. Action
  // markers survive log condensation and give two separate flashes even
  // when a single poll receives an entire turn. Skip initial setup picks.
  const evs = [];
  for (const entry of fresh) {
    if (entry.t === "action" && entry.who === false && entry.text.startsWith("Opponent: ")) {
      const label = entry.text.slice("Opponent: ".length).replace(/^Achieve age /, "Achieve ");
      evs.push({ a: "announce", label });
    }
    if (entry.ev) evs.push(entry.ev);
  }
  queue.push({ st, evs });
  if (!animating) drain();
  schedulePoll();
}

async function drain() {
  animating = true;
  try {
    while (queue.length) {
      const { st, evs } = queue.shift();
      if (evs.length && SPEED() > 0 && lastRendered && !document.hidden) {
        renderLog(st);
        await playEvents(evs, lastRendered.human);
      }
      render(st);
      clearGhosts(); // the real cards are drawn now; drop the flying copies
    }
  } finally {
    clearGhosts();
    animating = false;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ghosts = {}; // card id -> flying element left at its last position
let ghostList = [];

function clearGhosts() {
  for (const g of ghostList) g.remove();
  ghosts = {};
  ghostList = [];
}

function rectOf(sel) {
  const e = document.querySelector(sel);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return r.width || r.height ? r : null;
}

function center(r) {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function screenCenter() {
  const r = $("#statusbar").getBoundingClientRect();
  return { left: r.left + r.width / 2 - 1, top: r.bottom + 60, width: 2, height: 2 };
}

function ghostFor(ev) {
  let g;
  if (ev.a === "special") {
    g = el("div", "special", SPECIAL_ICON[ev.name]);
  } else if (ev.card !== null && ev.card !== undefined && ev.a !== "achieve") {
    g = fullCard(ev.card);
  } else {
    g = el("div", "back", ev.age);
  }
  g.classList.add("ghost");
  document.body.append(g);
  ghostList.push(g);
  return g;
}

function cardRect(id) {
  if (id === null || id === undefined) return null;
  if (ghosts[id]) return ghosts[id].getBoundingClientRect();
  return rectOf(`#tables [data-card="${id}"]`);
}

// While a copy flies, hide the card where it starts so it never shows twice.
function hideSource(ev) {
  if (ev.a === "draw" || ev.fromDeck || ev.a === "achieve" || ev.a === "special") return;
  if (ev.card !== null && ev.card !== undefined) {
    document.querySelectorAll(`#tables [data-card="${ev.card}"]`).forEach((e) => (e.style.visibility = "hidden"));
    return;
  }
  // A hidden card: hide one face-down card of that age in the player's hand.
  if (ev.p === undefined) return;
  for (const b of document.querySelectorAll(`[data-zone="hand:${ev.p}"] .back:not(.known)`)) {
    if (b.textContent === String(ev.age) && b.style.visibility !== "hidden") {
      b.style.visibility = "hidden";
      return b;
    }
  }
}

function srcRect(ev) {
  if (ev.fromDeck) return rectOf(`[data-deck="${ev.fromDeck}"]`);
  const known = cardRect(ev.card);
  switch (ev.a) {
    case "draw": return rectOf(`[data-deck="${ev.age}"]`);
    case "meld": case "tuck": case "score": return known || rectOf(`[data-zone="hand:${ev.p}"]`);
    case "return": return known || screenCenter();
    case "move": return known || screenCenter();
    case "achieve": return rectOf(`[data-ach="${ev.age}"]`);
    case "special": return rectOf(`[data-special="${ev.name}"]`);
  }
  return null;
}

function dstRect(ev) {
  switch (ev.a) {
    case "draw": return rectOf(`[data-zone="hand:${ev.p}"] .cards`) || rectOf(`[data-zone="hand:${ev.p}"]`);
    case "meld": case "tuck": return rectOf(`[data-pile="${ev.p}:${ev.color}"]`);
    case "score": return rectOf(`[data-zone="score:${ev.p}"]`);
    case "return": return rectOf(`[data-deck="${ev.age}"]`);
    case "move":
      if (ev.to === "board") return rectOf(`[data-pile="${ev.p}:${ev.color}"]`);
      return rectOf(`[data-zone="${ev.to}:${ev.p}"]`);
    case "achieve": case "special": return rectOf(`[data-zone="ach:${ev.p}"]`);
  }
  return null;
}

async function fly(g, from, to, ms, scaleFrom, scaleTo, arc = true) {
  const w = g.offsetWidth, h = g.offsetHeight;
  const a = center(from), b = center(to);
  const kf = [
    { transform: `translate(${a.x - w / 2}px, ${a.y - h / 2}px) scale(${scaleFrom})` },
    { transform: `translate(${(a.x + b.x) / 2 - w / 2}px, ${arc ? Math.min(a.y, b.y) - h / 2 - 30 : (a.y + b.y) / 2 - h / 2}px) scale(${arc ? Math.max(scaleFrom, scaleTo) * 1.08 : (scaleFrom + scaleTo) / 2})`, offset: 0.5 },
    { transform: `translate(${b.x - w / 2}px, ${b.y - h / 2}px) scale(${scaleTo})` },
  ];
  const an = g.animate(kf, { duration: ms, easing: "ease-in-out", fill: "forwards" });
  await an.finished;
}

function fitScale(g, r) {
  // Shrink a ghost to its destination's size (cards land small in a score pile, etc.).
  const s = Math.min(r.width / g.offsetWidth, r.height / g.offsetHeight);
  return Math.max(0.35, Math.min(1, s));
}

// "Draw and score/meld/tuck" with no reveal in between is one movement:
// straight from the deck to where the card ends up.
function mergeDraws(evs) {
  const out = [];
  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i], nx = evs[i + 1];
    const same = nx && nx.p === ev.p && (ev.card !== null ? nx.card === ev.card : nx.card === null && nx.age === ev.age);
    if (ev.a === "draw" && nx && ["score", "meld", "tuck"].includes(nx.a) && same) {
      out.push({ ...nx, fromDeck: ev.age });
      i++;
    } else out.push(ev);
  }
  return out;
}

// Keep each main action readable before its first movement. This runs
// inside the normal animation queue, so refreshes never replay old turns.
async function announceAction(label, speed) {
  const flash = el("div", "action-flash");
  flash.textContent = label;
  flash.setAttribute("role", "status");
  document.body.append(flash);
  try {
    await flash.animate([
      { opacity: 0, scale: "0.96" },
      { opacity: 1, scale: "1", offset: 0.12 },
      { opacity: 1, scale: "1", offset: 0.77 },
      { opacity: 0, scale: "1.02" },
    ], { duration: Math.max(650, 1050 * speed), easing: "ease-out" }).finished;
  } finally {
    flash.remove();
  }
}

async function playEvents(evs, me) {
  const k = SPEED();
  for (const ev of mergeDraws(evs)) {
    if (ev.a === "announce") {
      await announceAction(ev.label, k);
      continue;
    }
    if (ev.a === "reveal") {
      // Show the revealed card large where it is, then let the next step move it.
      let g = ghosts[ev.card];
      if (!g) {
        g = ghostFor(ev);
        const r = cardRect(ev.card) || screenCenter();
        g.animate([{ transform: `translate(${center(r).x - g.offsetWidth / 2}px, ${center(r).y - g.offsetHeight / 2}px) scale(1)` }], { duration: 1, fill: "forwards" });
        ghosts[ev.card] = g;
      }
      const r = g.getBoundingClientRect();
      const c = center(r), w = g.offsetWidth, h = g.offsetHeight;
      await g.animate(
        [{ transform: getComputedStyle(g).transform }, { transform: `translate(${c.x - w / 2}px, ${c.y - h / 2}px) scale(1.5)` },
         { transform: `translate(${c.x - w / 2}px, ${c.y - h / 2}px) scale(1.5)` }],
        { duration: 750 * k, fill: "forwards" }).finished;
      continue;
    }
    const hid = hideSource(ev);
    const from = (hid && hid.getBoundingClientRect()) || srcRect(ev), to = dstRect(ev);
    if (!from || !to) continue;
    const prev = ev.card !== null && ev.card !== undefined ? ghosts[ev.card] : null;
    const startScale = prev ? prev.getBoundingClientRect().width / prev.offsetWidth : null;
    if (prev) {
      prev.remove();
      delete ghosts[ev.card];
    }
    const g = ghostFor(ev);
    const s0 = startScale || fitScale(g, from);
    const s1 = ev.a === "draw" && ev.p !== me ? fitScale(g, { width: 34, height: 46 }) : fitScale(g, to);
    // Drawn cards you can see are shown face up for a moment at the deck.
    if (ev.a === "draw" && ev.card !== null) {
      await fly(g, from, from, 350 * k, 0.3, 1);
      await fly(g, from, to, 500 * k, 1, s1);
    } else {
      const pileEl = ev.a === "tuck" ? document.querySelector(`[data-pile="${ev.p}:${ev.color}"]`) : null;
      if (ev.a === "tuck" && pileEl && !pileEl.classList.contains("empty")) {
        // Tucks go under the pile: stop beside it, then slide beneath it.
        const beside = { left: to.left, top: to.bottom - 10, width: to.width, height: to.height };
        await fly(g, from, beside, 420 * k, s0, s1);
        pileEl.style.zIndex = "60"; // above the flying copy (z-index 50)
        await fly(g, beside, to, 280 * k, s1, s1, false);
      } else {
        await fly(g, from, to, 520 * k, s0, s1);
      }
    }
    if (ev.card !== null && ev.card !== undefined) ghosts[ev.card] = g;
    else setTimeout(() => g.remove(), 300 * k);
    await sleep(80 * k);
  }
}

/* ---------------------------------------------------------------- actions */

function schedulePoll() {
  clearTimeout(pollTimer);
  if (S && S.thinking) pollTimer = setTimeout(refresh, 600);
}

async function refresh() {
  try {
    receive(await api("/api/state"));
  } catch (e) {
    toast(e.message);
    pollTimer = setTimeout(refresh, 1500);
  }
}

// Check visible prerequisites only. Never inspect the opponent's hidden cards
// or predict optional choices. A false result means we cannot rule out an effect.
function lacksDogmaTarget(name, me, opp) {
  // Piles are stored bottom first. Only the last card can be transferred as
  // a top card, even when a covered card supplies the relevant resource.
  const tops = (player) => player.board.filter(p => p.cards.length).map(p => CARDS[p.cards.at(-1)]);
  const theirs = tops(opp), mine = tops(me);
  switch (name) {
    case "City States": return opp.icons.castle < 4 || !theirs.some(c => c.icons.includes("castle"));
    case "Gunpowder": return !theirs.some(c => c.icons.includes("castle"));
    case "Mapmaking": return !opp.score.some(c => c.age === 1);
    case "Navigation": return !opp.score.some(c => c.age === 2 || c.age === 3);
    case "The Pirate Code": return !opp.score.some(c => c.age <= 4);
    case "Anatomy": case "Services": case "Databases": case "Vaccination": return !opp.score.length;
    case "Explosives": return !opp.hand.length;
    case "Composites": return opp.hand.length <= 1 && !opp.score.length;
    case "Mobility": return !theirs.some(c => c.color !== "red" && !c.icons.includes("factory"));
    case "Skyscrapers": return !theirs.some(c => c.color !== "yellow" && c.icons.includes("clock"));
    case "Societies": return !theirs.some(c => c.icons.includes("lightbulb") &&
      !mine.some(m => m.color === c.color && m.age >= c.age));
    // An exchange can still transfer a card in just one direction.
    case "Medicine": return !opp.score.length && !me.score.length;
    case "Sanitation": return !opp.hand.length && !me.hand.length;
    case "Compass": return !theirs.some(c => c.color !== "green" && c.icons.includes("leaf")) &&
      !mine.some(c => !c.icons.includes("leaf"));
    // These self-only checks apply after ruling out sharing. The player's
    // own hand is visible, so the warning can use actual colors and symbols.
    case "Agriculture": case "Mathematics": case "Currency": return !me.hand.length;
    case "Education": return !me.score.length;
    case "Masonry": return !me.hand.some(c => CARDS[c.id].icons.includes("castle"));
    case "Code of Laws": return !me.hand.some(c => mine.some(m => m.color === CARDS[c.id].color));
    case "Tools": return me.hand.length < 3 && !me.hand.some(c => c.age === 3);
    default: return false;
  }
}

// Match run_dogma's initial resource comparison, including ties. For mixed
// cards a blocked demand does not normally block the remaining effects.
function dogmaWarning(card, me, opp) {
  const icon = card.dogma_icon;
  const blocked = me.icons[icon] <= opp.icons[icon];
  const demand = card.effects.some(e => e.demand);
  const shared = card.effects.some(e => !e.demand);
  // These follow-ups require a successful demand. Oars, in contrast, draws
  // when the demand fails and must still produce a sharing warning.
  const needsTransfer = ["Mapmaking", "Gunpowder", "The Pirate Code", "Vaccination"].includes(card.name);
  if (blocked && demand && (!shared || needsTransfer)) {
    return "This dogma will have no effect. You need more icons than your opponent to enforce the demand.";
  }
  if (blocked && shared) {
    return (demand ? "Your demand won't apply. " : "") +
      "Your opponent can use the shared effects before you.";
  }
  if (lacksDogmaTarget(card.name, me, opp)) {
    return "This dogma has no eligible target. Activating it will spend an action with no effect.";
  }
  return "";
}

// Use the same confirmation for a card click and its fallback action button.
// Reset the dialog result so Escape cannot repeat a previous confirmation.
async function confirmDogma(card, state) {
  const me = state.view.players[state.human], opp = state.view.players[1 - state.human];
  const reason = dogmaWarning(card, me, opp);
  if (!reason) return true;
  const dialog = $("#dogma-confirm"), icon = card.dogma_icon;
  hideTip();
  $("#dogma-title").textContent = `Activate ${card.name}?`;
  $("#dogma-counts").innerHTML = `${ICON[icon]} ${icon} icons · You ${me.icons[icon]} · Opponent ${opp.icons[icon]}`;
  $("#dogma-reason").textContent = reason;
  dialog.returnValue = "cancel";
  const closed = new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
  dialog.showModal();
  await closed;
  return dialog.returnValue === "activate";
}

async function choose(i) {
  if (sending || !S || S.thinking || animating) return;
  sending = true;
  try {
    // Pin the decision while the modal is open. The server will reject the
    // original version if another window has already advanced the game.
    const state = S;
    const option = state.view.decision.options.find(o => o.i === i);
    if (option.kind === "dogma" && !await confirmDogma(CARDS[option.card], state)) return;
    receive(await api("/api/move", { i, version: state.version }));
  } catch (e) {
    toast(e.message);
    refresh();
  } finally {
    sending = false;
  }
}

async function newGame(ev) {
  if (ev && ev.preventDefault) ev.preventDefault();
  // Stop outstanding polling while replacing this tab's game. A new
  // session takes effect only after the server accepts the request.
  if (sending || animating) return;
  sending = true;
  clearTimeout(pollTimer);
  const seat = $("#seat").value;
  $("#statusbar").textContent = "Starting a game against Race01…";
  try {
    const state = await api("/api/new", {seat});
    sessionStorage.setItem("race01-seat", seat);
    lastLogLen = 0;
    queue = [];
    clearGhosts();
    animSeen = 0;
    lastRendered = null;
    openPile = null;
    receive(state);
  } catch (error) {
    toast(error.message);
    await refresh();
  } finally {
    sending = false;
  }
}

async function init() {
  $("#pileview").addEventListener("click", (ev) => {
    if (ev.target.id === "pileview") { openPile = null; renderPileView(); }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && openPile) { openPile = null; renderPileView(); }
  });
  // Load the operator's fixed HTTPS endpoint from this site. Never take
  // an endpoint from a query string or a player's saved settings.
  const config = await fetch("./endpoint.json", {cache: "no-store"});
  const {origin} = await config.json();
  // Only connect after the host has supplied a verified address. Keep the
  // start button disabled while the first deployment is being provisioned.
  if (origin === null) {
    $("#statusbar").textContent = "Race01 is being set up. Please check back soon.";
    return;
  }
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin) throw new Error("Invalid Race01 endpoint");
  apiOrigin = origin;
  // A free instance can take a minute to wake after an idle period.
  $("#statusbar").textContent = "Connecting to Race01… The first visit can take about a minute.";
  CARDS = await api("/api/cards");
  $("#seat").value = sessionStorage.getItem("race01-seat") || "random";
  $("#anim").value = localStorage.getItem("innov-anim") || "normal";
  $("#anim").addEventListener("change", () => localStorage.setItem("innov-anim", $("#anim").value));
  $("#newgame button").disabled = false;
  $("#newgame").addEventListener("submit", newGame);
  await refresh();
}

// A sleeping host can take a moment to start. Make a failed connection
// visible without inviting a player to submit a game to a missing server.
init().catch(error => {
  console.error("Race01 connection failed", error);
  $("#statusbar").textContent = "Race01 is offline. Reload this page to try again.";
});
