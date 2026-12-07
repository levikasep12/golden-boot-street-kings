// Golden Boot: Street Kings — a 5-a-side browser soccer game.
// Canvas 2D, no assets, no network. Human plays blue (Street Kings)
// against the CPU Iron Wolves; the menu runs an AI-vs-AI demo behind it.
"use strict";

// ---------- small helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get("seed") || "20261207", 10) >>> 0) || 1;
function rng() { // mulberry32, seeded so staged scenes are stable
  rngState = (rngState + 0x6D2B79F5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rng() * arr.length)];

// ---------- pitch geometry ----------
const W = 960, H = 600;
const PX = 46, PY = 46, PW = W - PX * 2, PH = H - PY * 2;
const CX = PX + PW / 2, CY = PY + PH / 2;
const GOAL_HALF = 58;                 // goal mouth half-height
const GOAL_TOP = CY - GOAL_HALF, GOAL_BOT = CY + GOAL_HALF;
const POSTS = [
  { x: PX, y: GOAL_TOP }, { x: PX, y: GOAL_BOT },
  { x: PX + PW, y: GOAL_TOP }, { x: PX + PW, y: GOAL_BOT },
];

// ---------- audio (synthesised, starts on first interaction) ----------
const AudioFX = {
  ctx: null, muted: false, crowdGain: null,
  ensure() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = this.ctx.createBiquadFilter(); filt.type = "bandpass"; filt.frequency.value = 700; filt.Q.value = 0.6;
      this.crowdGain = this.ctx.createGain(); this.crowdGain.gain.value = 0.015;
      src.connect(filt).connect(this.crowdGain).connect(this.ctx.destination);
      src.start();
      this.noiseBuf = buf;
    } catch (e) { /* audio is decoration */ }
  },
  tone(freq, dur, type, vol, slideTo) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || "sine"; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur);
  },
  noise(dur, vol, freq) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = freq || 900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.ctx.destination); s.start(t); s.stop(t + dur);
  },
  kick(power) { this.tone(120 + power * 60, 0.09, "sine", 0.18, 55); this.noise(0.05, 0.06, 1600); },
  whistle(n) { for (let i = 0; i < (n || 1); i++) setTimeout(() => this.tone(2350, 0.16, "square", 0.05), i * 210); },
  cheer() {
    this.noise(1.6, 0.22, 1100);
    [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.22, "triangle", 0.1), i * 110));
  },
  gasp() { this.noise(0.5, 0.1, 800); },
  setCrowd(level) { if (this.crowdGain && !this.muted) this.crowdGain.gain.value = 0.012 + level * 0.05; },
};

// ---------- teams ----------
const ROSTER = [
  { name: "STREET KINGS", short: "BLU", color: "#2f7bff", dark: "#1b4fae", gk: "#ffd94d",
    players: [
      { n: 1, name: "Bram", role: "GK", hx: 0.045, hy: 0.50 },
      { n: 4, name: "Dodi", role: "DF", hx: 0.20, hy: 0.30 },
      { n: 5, name: "Raka", role: "DF", hx: 0.20, hy: 0.70 },
      { n: 8, name: "Timo", role: "MF", hx: 0.38, hy: 0.50 },
      { n: 9, name: "You", role: "FW", hx: 0.47, hy: 0.50 },
    ] },
  { name: "IRON WOLVES", short: "RED", color: "#ff5a3c", dark: "#b2341e", gk: "#20242c",
    players: [
      { n: 1, name: "Viktor", role: "GK", hx: 0.045, hy: 0.50 },
      { n: 3, name: "Marco", role: "DF", hx: 0.20, hy: 0.32 },
      { n: 6, name: "Ivan", role: "DF", hx: 0.20, hy: 0.68 },
      { n: 10, name: "Luka", role: "MF", hx: 0.38, hy: 0.46 },
      { n: 11, name: "Dario", role: "FW", hx: 0.47, hy: 0.54 },
    ] },
];
const DIFF = [
  { label: "Amateur", cpuSpeed: 0.86, gkReach: 40, gkSave: 0.45, shotErr: 46, press: 0.55, tackle: 0.30 },
  { label: "Pro", cpuSpeed: 0.97, gkReach: 50, gkSave: 0.62, shotErr: 30, press: 0.78, tackle: 0.48 },
  { label: "Legend", cpuSpeed: 1.08, gkReach: 60, gkSave: 0.78, shotErr: 18, press: 1.0, tackle: 0.65 },
];

// ---------- game state ----------
const G = {
  mode: "menu",            // menu | kickoff | play | goal | restart | halftime | fulltime | paused
  prevMode: "play",
  frozen: false,
  demo: true,
  difficulty: 1,
  matchLen: 90,
  clock: 0,
  half: 1,
  goldenGoal: false,
  score: [0, 0],
  attackDir: [1, -1],      // team 0 attacks +x in the first half
  players: [],
  ball: { x: CX, y: CY, vx: 0, vy: 0, owner: null, spin: 0, looseT: 0, lastTouch: 0, shotBy: -1 },
  active: null,            // human-controlled player
  charge: 0, charging: false, chargeStart: 0,
  timer: 0,                // generic mode timer
  restartTeam: 0, restartKind: "throw",
  stats: null,
  particles: [],
  bannerT: 0,
  lastScorer: "",
  time: 0,
};
function freshStats() {
  return {
    shots: [0, 0], onTarget: [0, 0], passes: [0, 0], tackles: [0, 0],
    saves: [0, 0], fouls: [0, 0], possession: [0, 0],
  };
}
G.stats = freshStats();

function homePos(p) {
  const dir = G.attackDir[p.team];
  const fx = dir > 0 ? p.hx : 1 - p.hx;
  return { x: PX + fx * PW, y: PY + p.hy * PH };
}
function makePlayers() {
  G.players = [];
  ROSTER.forEach((team, ti) => {
    team.players.forEach((spec) => {
      G.players.push({
        team: ti, n: spec.n, name: spec.name, role: spec.role,
        hx: spec.hx, hy: spec.hy, x: 0, y: 0, vx: 0, vy: 0, face: ti === 0 ? 0 : Math.PI,
        stamina: 1, tackleCd: 0, kickCd: 0, diveT: 0, diveDir: 0, aiT: rng() * 0.4, tx: 0, ty: 0,
      });
    });
  });
}
function teamPlayers(t) { return G.players.filter((p) => p.team === t); }
function gkOf(t) { return G.players.find((p) => p.team === t && p.role === "GK"); }
function goalX(teamAttacking) { return G.attackDir[teamAttacking] > 0 ? PX + PW : PX; }
function ownGoalX(t) { return G.attackDir[t] > 0 ? PX : PX + PW; }

function resetPositions(kickoffTeam) {
  for (const p of G.players) {
    const h = homePos(p);
    p.x = h.x; p.y = h.y; p.vx = 0; p.vy = 0; p.diveT = 0;
    p.face = G.attackDir[p.team] > 0 ? 0 : Math.PI;
  }
  const fw = teamPlayers(kickoffTeam).find((p) => p.role === "FW");
  fw.x = CX - G.attackDir[kickoffTeam] * 12; fw.y = CY;
  G.ball.x = CX; G.ball.y = CY; G.ball.vx = 0; G.ball.vy = 0;
  G.ball.owner = fw; G.ball.lastTouch = kickoffTeam; G.ball.shotBy = -1; G.ball.looseT = 0;
  G.charge = 0; G.charging = false;
  updateActive();
}
function startMatch() {
  G.demo = false;
  G.difficulty = parseInt(document.getElementById("difficulty").value, 10);
  G.matchLen = parseInt(document.getElementById("matchlen").value, 10);
  G.score = [0, 0]; G.clock = 0; G.half = 1; G.goldenGoal = false;
  G.attackDir = [1, -1]; G.stats = freshStats(); G.particles = [];
  makePlayers(); resetPositions(0);
  G.mode = "kickoff"; G.timer = 0.9;
  hideOverlays();
  banner("KICK OFF!", "Street Kings to start — good luck, No. 9");
  say("And we're off! The Kings in blue, the Wolves in red. Ninety seconds of cage football.");
  AudioFX.ensure(); AudioFX.whistle(1);
}
function startDemo() {
  G.demo = true; G.difficulty = 1; G.matchLen = 90;
  G.score = [0, 0]; G.clock = 0; G.half = 1; G.goldenGoal = false;
  G.attackDir = [1, -1]; G.stats = freshStats(); G.particles = [];
  makePlayers(); resetPositions(1);
  G.mode = "play";
}

// ---------- UI helpers ----------
const $ = (id) => document.getElementById(id);
function banner(main, sub) {
  const b = $("banner"), s = $("subbanner");
  b.textContent = main; b.classList.remove("hidden");
  s.textContent = sub || ""; s.classList.toggle("hidden", !sub);
  G.bannerT = 2.0;
}
function say(text) { $("commentary").textContent = text; }
function hideOverlays() {
  $("menu").classList.add("hidden");
  $("fulltime").classList.add("hidden");
  $("paused").classList.add("hidden");
}
function fmtClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
const LINES = {
  goalBlue: ["GOAL! The cage erupts — Street Kings score!", "Top bins! The keeper had no chance!", "Clinical! The Kings are rolling!"],
  goalRed: ["Goal for the Wolves. Silence in the blue corner.", "The Wolves bite. Kings need a response.", "Against the run of play, the Wolves strike."],
  save: ["What a save! Fingertips from the keeper!", "Denied! The keeper spreads himself and blocks it!", "Huge stop! That was heading in!"],
  post: ["Off the post! So close!", "Woodwork! The cage rattles!"],
  miss: ["Dragged wide. The crowd groans.", "Over the bar — row Z gets a souvenir."],
  tackle: ["Crunching tackle! Ball won clean.", "Slid in and came away with it!"],
  foul: ["Late challenge — the whistle goes.", "That one was heavy. Free kick."],
  pass: ["Neat triangle, the Kings are keeping it.", "One touch, two touch — lovely stuff."],
};

// ---------- input ----------
const keys = {};
let spaceDownAt = 0, spaceHandled = false;
addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
  if (e.repeat) return;
  keys[e.key.toLowerCase()] = true;
  AudioFX.ensure();
  if (e.key === " ") { spaceDownAt = performance.now(); spaceHandled = false; }
  if (e.key.toLowerCase() === "q") switchPlayer();
  if (e.key.toLowerCase() === "p" || e.key === "Escape") togglePause();
  if (e.key.toLowerCase() === "m") { AudioFX.muted = !AudioFX.muted; say(AudioFX.muted ? "Sound off. The crowd goes mime." : "Sound on. Hear that cage roar."); }
  if (e.key.toLowerCase() === "j") tryPass();
  if (e.key.toLowerCase() === "k") beginCharge();
});
addEventListener("keyup", (e) => {
  keys[e.key.toLowerCase()] = false;
  if (e.key === " ") {
    if (!spaceHandled) {
      if (performance.now() - spaceDownAt < 190) tapAction();
      else releaseShot();
    }
    spaceHandled = true;
  }
  if (e.key.toLowerCase() === "k") releaseShot();
});
function moveVec() {
  let x = 0, y = 0;
  if (keys["a"] || keys["arrowleft"]) x -= 1;
  if (keys["d"] || keys["arrowright"]) x += 1;
  if (keys["w"] || keys["arrowup"]) y -= 1;
  if (keys["s"] || keys["arrowdown"]) y += 1;
  const l = Math.hypot(x, y);
  return l ? { x: x / l, y: y / l } : { x: 0, y: 0 };
}
function togglePause() {
  if (G.demo) return;
  if (G.mode === "paused") { G.mode = G.prevMode; $("paused").classList.add("hidden"); }
  else if (["play", "kickoff", "restart", "goal"].includes(G.mode)) {
    G.prevMode = G.mode; G.mode = "paused"; $("paused").classList.remove("hidden");
  }
}
function switchPlayer() {
  if (G.demo || G.mode !== "play") return;
  const cands = teamPlayers(0).filter((p) => p.role !== "GK")
    .sort((a, b) => dist(a.x, a.y, G.ball.x, G.ball.y) - dist(b.x, b.y, G.ball.x, G.ball.y));
  const i = cands.indexOf(G.active);
  G.active = cands[(i + 1) % cands.length] || cands[0];
}
function updateActive() {
  if (G.demo) { G.active = null; return; }
  const owner = G.ball.owner;
  if (owner && owner.team === 0 && owner.role !== "GK") { G.active = owner; return; }
  const cands = teamPlayers(0).filter((p) => p.role !== "GK");
  cands.sort((a, b) => dist(a.x, a.y, G.ball.x, G.ball.y) - dist(b.x, b.y, G.ball.x, G.ball.y));
  G.active = cands[0];
}

// ---------- kicking ----------
function kickBall(p, angle, speed, isShot) {
  G.ball.owner = null;
  G.ball.vx = Math.cos(angle) * speed;
  G.ball.vy = Math.sin(angle) * speed;
  G.ball.lastTouch = p.team;
  G.ball.looseT = 0;
  G.ball.shotBy = isShot ? p.team : -1;
  p.kickCd = 0.25;
  AudioFX.kick(clamp(speed / 900, 0.2, 1));
  puff(p.x, p.y, 5);
}
function bestPassTarget(p) {
  const mv = moveVec();
  const mates = teamPlayers(p.team).filter((m) => m !== p && m.role !== "GK");
  let best = null, bestScore = -1e9;
  for (const m of mates) {
    const dx = m.x - p.x, dy = m.y - p.y, d = Math.hypot(dx, dy) || 1;
    let score = -d * 0.35;
    score += (dx / d) * G.attackDir[p.team] * 60;                    // prefer forward
    if (mv.x || mv.y) score += ((dx / d) * mv.x + (dy / d) * mv.y) * 140;
    const nearestOpp = Math.min(...teamPlayers(1 - p.team).map((o) => dist(o.x, o.y, m.x, m.y)));
    score += clamp(nearestOpp, 0, 160) * 0.5;                        // prefer open men
    if (score > bestScore) { bestScore = score; best = m; }
  }
  return best;
}
function doPass(p) {
  const target = bestPassTarget(p);
  if (!target) return;
  const lead = 0.35;
  const tx = target.x + target.vx * lead, ty = target.y + target.vy * lead;
  const angle = Math.atan2(ty - p.y, tx - p.x);
  const d = dist(p.x, p.y, tx, ty);
  kickBall(p, angle, clamp(260 + d * 1.15, 300, 560), false);
  G.stats.passes[p.team]++;
  if (p.team === 0 && rng() < 0.25) say(pick(LINES.pass));
}
function tryPass() {
  if (G.demo || G.mode !== "play") return;
  const p = G.active;
  if (p && G.ball.owner === p) doPass(p);
  else doTackle(p, false);
}
function tapAction() {
  if (G.demo || G.mode !== "play") return;
  const p = G.active;
  if (!p) return;
  if (G.ball.owner === p) doPass(p);
  else doTackle(p, !!(keys["shift"]));
}
function beginCharge() {
  if (G.demo || G.mode !== "play") return;
  const p = G.active;
  if (p && G.ball.owner === p) { G.charging = true; G.chargeStart = performance.now(); }
}
function releaseShot() {
  if (!G.charging) return;
  G.charging = false;
  const p = G.active;
  if (!p || G.ball.owner !== p || G.mode !== "play") { G.charge = 0; return; }
  const gx = goalX(0);
  let aimY = CY;
  if (keys["arrowup"] || keys["w"]) aimY = GOAL_TOP + 12;
  if (keys["arrowdown"] || keys["s"]) aimY = GOAL_BOT - 12;
  const angle = Math.atan2(aimY - p.y, gx - p.x) + (rng() - 0.5) * 0.05 * (1 + G.charge);
  shoot(p, angle, 0.35 + G.charge * 0.65);
  G.charge = 0;
}
function shoot(p, angle, power01) {
  kickBall(p, angle, 480 + power01 * 420, true);
  G.stats.shots[p.team]++;
}
function doTackle(p, slide) {
  if (!p || p.tackleCd > 0 || G.mode !== "play") return;
  p.tackleCd = slide ? 0.85 : 0.5;
  const b = G.ball;
  const d = dist(p.x, p.y, b.x, b.y);
  const reach = slide ? 46 : 30;
  const lunge = slide ? 300 : 170;
  const ang = Math.atan2(b.y - p.y, b.x - p.x);
  p.vx += Math.cos(ang) * lunge; p.vy += Math.sin(ang) * lunge;
  puff(p.x, p.y, slide ? 9 : 4);
  if (b.owner && b.owner.team !== p.team && d < reach + 16) {
    const winChance = slide ? 0.72 : 0.6;
    if (rng() < winChance) {
      b.owner = p; b.lastTouch = p.team; b.shotBy = -1;
      G.stats.tackles[p.team]++;
      say(pick(LINES.tackle));
      AudioFX.kick(0.4);
      updateActive();
      return;
    }
    if (rng() < (slide ? 0.5 : 0.3)) { foul(p, b.owner); return; }
  }
  if (!b.owner && d < reach) { b.owner = p; b.lastTouch = p.team; updateActive(); }
}
function foul(offender, victim) {
  G.stats.fouls[offender.team]++;
  AudioFX.whistle(1);
  banner("FOUL!", victim.name + " was taken out — free kick to " + ROSTER[victim.team].name);
  say(pick(LINES.foul));
  G.ball.x = clamp(victim.x, PX + 20, PX + PW - 20);
  G.ball.y = clamp(victim.y, PY + 20, PY + PH - 20);
  G.ball.vx = 0; G.ball.vy = 0; G.ball.owner = victim; G.ball.shotBy = -1;
  G.mode = "restart"; G.timer = 0.9; G.restartTeam = victim.team; G.restartKind = "freekick";
  updateActive();
}

// ---------- AI ----------
function aiTarget(p, dt) {
  const b = G.ball;
  const diff = DIFF[G.difficulty];
  const myBall = b.owner && b.owner.team === p.team;
  const oppBall = b.owner && b.owner.team !== p.team;
  const home = homePos(p);
  const shift = (b.x - CX) * 0.22 * G.attackDir[p.team];
  let tx = home.x + shift, ty = home.y + (b.y - CY) * 0.12;

  if (p.role === "GK") {
    const gx = ownGoalX(p.team) + G.attackDir[p.team] * 16;
    tx = gx;
    ty = clamp(b.y, GOAL_TOP + 8, GOAL_BOT - 8);
    if (!b.owner && dist(b.x, b.y, gx, CY) < 120 && Math.sign(b.vx) !== G.attackDir[p.team]) {
      tx = b.x; ty = b.y; // rush a loose ball close to goal
    }
    if (b.owner === p) { tx = gx + G.attackDir[p.team] * 26; ty = CY; }
    return { x: tx, y: ty, speed: 0.95 };
  }

  if (b.owner === p) {
    const gx = goalX(p.team);
    const dGoal = dist(p.x, p.y, gx, CY);
    const presser = Math.min(...teamPlayers(1 - p.team).map((o) => dist(o.x, o.y, p.x, p.y)));
    p.aiT -= dt;
    if (dGoal < 250 && p.aiT <= 0) {
      const aimY = CY + (rng() - 0.5) * 2 * (GOAL_HALF - 10);
      const err = (rng() - 0.5) * diff.shotErr / Math.max(60, dGoal);
      shoot(p, Math.atan2(aimY - p.y, gx - p.x) + err, clamp(1 - dGoal / 420, 0.4, 1));
      p.aiT = 0.6;
      return { x: p.x, y: p.y, speed: 0 };
    }
    if (presser < 74 && rng() < diff.press * dt * 3.2) { doPass(p); return { x: p.x, y: p.y, speed: 0 }; }
    // dribble: head for goal, veer away from the nearest defender
    let ang = Math.atan2(CY - p.y, gx - p.x);
    const near = teamPlayers(1 - p.team).sort((a, c) => dist(a.x, a.y, p.x, p.y) - dist(c.x, c.y, p.x, p.y))[0];
    if (near && dist(near.x, near.y, p.x, p.y) < 90) {
      const away = Math.atan2(p.y - near.y, p.x - near.x);
      ang = ang * 0.55 + away * 0.45;
    }
    return { x: p.x + Math.cos(ang) * 120, y: p.y + Math.sin(ang) * 120, speed: 0.92 };
  }

  if (myBall) {
    // make a run: forwards push beyond the ball, others offer an angle
    if (p.role === "FW") { tx = clamp(b.x + G.attackDir[p.team] * 150, PX + 24, PX + PW - 24); ty = CY + (p.hy - 0.5) * 260; }
    else if (p.role === "MF") { tx = b.x - G.attackDir[p.team] * 40; ty = b.y + (p.hy < 0.5 ? -110 : 110); }
    return { x: tx, y: ty, speed: 0.85 };
  }

  if (oppBall || !b.owner) {
    const mates = teamPlayers(p.team).filter((m) => m.role !== "GK")
      .sort((a, c) => dist(a.x, a.y, b.x, b.y) - dist(c.x, c.y, b.x, b.y));
    const rank = mates.indexOf(p);
    if (rank === 0) {
      // press the carrier, tackle when close
      if (b.owner && dist(p.x, p.y, b.x, b.y) < 40 && p.tackleCd <= 0 && rng() < diff.tackle * dt * 6) {
        doTackle(p, rng() < 0.3);
      }
      return { x: b.x, y: b.y, speed: diff.press };
    }
    if (rank === 1) {
      // contain: goal-side of the ball
      return { x: (b.x + ownGoalX(p.team)) / 2, y: b.y + (p.hy < 0.5 ? -46 : 46), speed: 0.85 };
    }
    return { x: tx, y: ty, speed: 0.8 };
  }
  return { x: tx, y: ty, speed: 0.8 };
}

function movePlayer(p, tx, ty, speed01, dt, sprint) {
  const diff = DIFF[G.difficulty];
  const isCpu = G.demo || p.team === 1;
  const base = 208 * (isCpu ? diff.cpuSpeed : 1);
  const maxSpeed = base * speed01 * (sprint && p.stamina > 0.05 ? 1.38 : 1);
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  const accel = 1500;
  if (d > 4) {
    p.vx += (dx / d) * accel * dt;
    p.vy += (dy / d) * accel * dt;
    p.face = Math.atan2(dy, dx);
  }
  const sp = Math.hypot(p.vx, p.vy);
  const cap = d > 4 ? maxSpeed : maxSpeed * 0.4;
  if (sp > cap) { p.vx *= cap / sp; p.vy *= cap / sp; }
  p.x += p.vx * dt; p.y += p.vy * dt;
  p.x = clamp(p.x, PX - 8, PX + PW + 8);
  p.y = clamp(p.y, PY - 8, PY + PH + 8);
  if (sprint && sp > base * 0.9) p.stamina = clamp(p.stamina - dt * 0.24, 0, 1);
  else p.stamina = clamp(p.stamina + dt * 0.09, 0, 1);
  p.tackleCd = Math.max(0, p.tackleCd - dt);
  p.kickCd = Math.max(0, p.kickCd - dt);
  p.diveT = Math.max(0, p.diveT - dt);
}

// ---------- ball & rules ----------
function puff(x, y, n) {
  for (let i = 0; i < n; i++) {
    G.particles.push({
      x, y, vx: (rng() - 0.5) * 70, vy: (rng() - 0.5) * 70 - 12,
      life: 0.4 + rng() * 0.3, t: 0, kind: "puff", size: 2 + rng() * 3,
    });
  }
}
function confetti(x, y) {
  const colors = ["#ffe27a", "#2f7bff", "#ff5a3c", "#37d67a", "#ffffff"];
  for (let i = 0; i < 90; i++) {
    G.particles.push({
      x: x + (rng() - 0.5) * 30, y: y + (rng() - 0.5) * 60,
      vx: (rng() - 0.5) * 260, vy: -rng() * 260 - 40,
      life: 1.4 + rng() * 0.9, t: 0, kind: "confetti",
      size: 3 + rng() * 4, color: pick(colors), rot: rng() * Math.PI,
    });
  }
}
function updateBall(dt) {
  const b = G.ball;
  if (b.owner) {
    const o = b.owner;
    const ahead = 15;
    b.x = o.x + Math.cos(o.face) * ahead;
    b.y = o.y + Math.sin(o.face) * ahead;
    b.vx = o.vx; b.vy = o.vy;
    b.spin += Math.hypot(o.vx, o.vy) * dt * 0.06;
    G.stats.possession[o.team] += dt;
    return;
  }
  b.looseT += dt;
  b.x += b.vx * dt; b.y += b.vy * dt;
  const fr = Math.pow(0.32, dt); // rolling friction
  b.vx *= fr; b.vy *= fr;
  b.spin += Math.hypot(b.vx, b.vy) * dt * 0.09;

  // posts
  for (const post of POSTS) {
    const d = dist(b.x, b.y, post.x, post.y);
    if (d < 11 && d > 0) {
      const nx = (b.x - post.x) / d, ny = (b.y - post.y) / d;
      const dot = b.vx * nx + b.vy * ny;
      b.vx -= 2 * dot * nx; b.vy -= 2 * dot * ny;
      b.vx *= 0.72; b.vy *= 0.72;
      b.x = post.x + nx * 12; b.y = post.y + ny * 12;
      AudioFX.tone(900, 0.08, "triangle", 0.08);
      say(pick(LINES.post)); AudioFX.gasp();
      b.shotBy = -1;
    }
  }

  // goalkeeper saves
  for (const t of [0, 1]) {
    const gk = gkOf(t);
    const towardMe = Math.sign(b.vx) === -G.attackDir[t] && Math.abs(b.vx) > 120;
    if (!towardMe) continue;
    const d = dist(b.x, b.y, gk.x, gk.y);
    const reach = (G.demo || t === 1) ? DIFF[G.difficulty].gkReach : 52;
    const saveP = (G.demo || t === 1) ? DIFF[G.difficulty].gkSave : 0.66;
    if (d < reach && b.shotBy === 1 - t) {
      gk.diveT = 0.45; gk.diveDir = Math.sign(b.y - gk.y) || 1;
      if (rng() < saveP) {
        G.stats.saves[t]++;
        say(pick(LINES.save)); AudioFX.cheer();
        if (rng() < 0.45) { // caught
          b.owner = gk; b.vx = 0; b.vy = 0; b.shotBy = -1;
          setTimeout(() => { if (G.ball.owner === gk && G.mode === "play") punt(gk); }, 650);
        } else { // parried away
          const ang = Math.atan2(b.y - gk.y, b.x - gk.x) + (rng() - 0.5) * 0.8;
          b.vx = Math.cos(ang) * 300; b.vy = Math.sin(ang) * 300;
          b.shotBy = -1; b.lastTouch = t;
        }
        return;
      }
    }
  }

  // pickups & deflections
  for (const p of G.players) {
    if (p.kickCd > 0.12) continue;
    const d = dist(b.x, b.y, p.x, p.y);
    const speed = Math.hypot(b.vx, b.vy);
    if (d < 16) {
      if (speed < 330) {
        b.owner = p; b.lastTouch = p.team; b.shotBy = -1;
        if (p.role === "GK") setTimeout(() => { if (G.ball.owner === p && G.mode === "play") punt(p); }, 650);
        updateActive();
        return;
      }
      // fast ball deflects off the body
      const nx = (b.x - p.x) / (d || 1), ny = (b.y - p.y) / (d || 1);
      const dot = b.vx * nx + b.vy * ny;
      b.vx -= 1.6 * dot * nx; b.vy -= 1.6 * dot * ny;
      b.vx *= 0.55; b.vy *= 0.55;
      b.lastTouch = p.team;
      if (b.shotBy === 1 - p.team) { say("Blocked! Thrown himself in front of it!"); b.shotBy = -1; }
      b.x = p.x + nx * 17; b.y = p.y + ny * 17;
    }
  }

  // goals
  const inMouth = b.y > GOAL_TOP + 3 && b.y < GOAL_BOT - 3;
  if (inMouth && b.x <= PX + 2) return goal(G.attackDir[0] < 0 ? 0 : 1);
  if (inMouth && b.x >= PX + PW - 2) return goal(G.attackDir[0] > 0 ? 0 : 1);

  // out of bounds
  if (b.y < PY - 4 || b.y > PY + PH + 4) return restart("throw", 1 - b.lastTouch, clamp(b.x, PX + 16, PX + PW - 16), b.y < PY ? PY + 6 : PY + PH - 6);
  if (b.x < PX - 6 || b.x > PX + PW + 6) {
    const defending = b.x < PX ? (G.attackDir[0] < 0 ? 1 : 0) : (G.attackDir[0] > 0 ? 1 : 0);
    const attacking = 1 - defending;
    if (b.shotBy >= 0 && b.shotBy === attacking) say(pick(LINES.miss));
    if (b.lastTouch === attacking) {
      return restart("goalkick", defending, ownGoalX(defending) + G.attackDir[defending] * 30, CY);
    }
    const cornerY = b.y < CY ? PY + 8 : PY + PH - 8;
    return restart("corner", attacking, b.x < PX ? PX + 10 : PX + PW - 10, cornerY);
  }
}
function punt(gk) {
  const mates = teamPlayers(gk.team).filter((m) => m.role === "FW" || m.role === "MF");
  const target = pick(mates);
  const angle = Math.atan2(target.y - gk.y, target.x - gk.x);
  kickBall(gk, angle, 520, false);
}
function restart(kind, team, x, y) {
  const b = G.ball;
  b.x = x; b.y = y; b.vx = 0; b.vy = 0; b.shotBy = -1;
  let taker;
  if (kind === "goalkick") taker = gkOf(team);
  else {
    taker = teamPlayers(team).filter((p) => p.role !== "GK")
      .sort((a, c) => dist(a.x, a.y, x, y) - dist(c.x, c.y, x, y))[0];
  }
  taker.x = x - G.attackDir[team] * 4; taker.y = y;
  b.owner = taker; b.lastTouch = team;
  G.mode = "restart"; G.timer = kind === "corner" ? 1.0 : 0.75;
  G.restartTeam = team; G.restartKind = kind;
  const label = { throw: "THROW-IN", corner: "CORNER!", goalkick: "GOAL KICK" }[kind];
  banner(label, ROSTER[team].name + " ball");
  if (kind === "corner") say("Corner! Everyone up — the keeper is screaming at his wall.");
  updateActive();
}
function goal(team) {
  G.score[team]++;
  if (G.ball.shotBy === team) G.stats.onTarget[team]++;
  G.lastScorer = ROSTER[team].name;
  confetti(goalX(team), CY);
  AudioFX.cheer(); AudioFX.whistle(1);
  banner("GOAL!", ROSTER[team].name + "  " + G.score[0] + " – " + G.score[1]);
  say(pick(team === 0 ? LINES.goalBlue : LINES.goalRed));
  if (G.goldenGoal && !G.demo) { G.mode = "goal"; G.timer = 2.2; G.restartKind = "golden"; return; }
  G.mode = "goal"; G.timer = 2.2; G.restartKind = "kickoff"; G.restartTeam = 1 - team;
}
function fullTime() {
  G.mode = "fulltime";
  AudioFX.whistle(3);
  const [a, b] = G.score;
  $("ftTitle").textContent = a === b ? "FULL TIME — DRAW" : (a > b ? "STREET KINGS WIN!" : "IRON WOLVES WIN");
  $("ftScore").textContent = a + " – " + b;
  const s = G.stats;
  const poss = s.possession[0] + s.possession[1] || 1;
  const rows = [
    ["Shots", s.shots[0], s.shots[1]],
    ["On target", s.onTarget[0], s.onTarget[1]],
    ["Passes", s.passes[0], s.passes[1]],
    ["Tackles won", s.tackles[0], s.tackles[1]],
    ["Saves", s.saves[0], s.saves[1]],
    ["Fouls", s.fouls[0], s.fouls[1]],
    ["Possession", Math.round(s.possession[0] / poss * 100) + "%", Math.round(s.possession[1] / poss * 100) + "%"],
  ];
  $("ftStats").innerHTML = "<tr><th>BLU</th><th></th><th>RED</th></tr>" +
    rows.map((r) => "<tr><td>" + r[1] + "</td><td>" + r[0] + "</td><td>" + r[2] + "</td></tr>").join("");
  $("fulltime").classList.remove("hidden");
  say(a > b ? "Full time! The Street Kings take the cage. Golden Boot stuff." :
      a < b ? "Full time. The Wolves take it — run it back?" : "Honours even at full time.");
}

// ---------- update ----------
function update(dt) {
  G.time += dt;
  if (G.bannerT > 0) {
    G.bannerT -= dt;
    if (G.bannerT <= 0) { $("banner").classList.add("hidden"); $("subbanner").classList.add("hidden"); }
  }
  // particles always drift
  for (const pt of G.particles) {
    pt.t += dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    if (pt.kind === "confetti") { pt.vy += 320 * dt; pt.vx *= 0.99; pt.rot += dt * 6; }
  }
  G.particles = G.particles.filter((pt) => pt.t < pt.life);
  if (G.mode === "paused" || G.mode === "fulltime") return;

  if (G.mode === "kickoff" || G.mode === "restart" || G.mode === "goal" || G.mode === "halftime") {
    G.timer -= dt;
    // players jog back to shape during stoppages
    for (const p of G.players) {
      if (G.ball.owner === p) continue;
      const h = homePos(p);
      movePlayer(p, h.x, h.y, 0.55, dt, false);
    }
    if (G.timer <= 0) {
      if (G.mode === "goal") {
        if (G.restartKind === "golden") { fullTime(); return; }
        resetPositions(G.restartTeam);
        G.mode = "kickoff"; G.timer = 0.7;
      } else if (G.mode === "halftime") {
        resetPositions(1);
        G.mode = "kickoff"; G.timer = 0.8;
        banner("SECOND HALF", "Wolves to kick off — sides swapped");
      } else {
        if (G.mode === "restart" && G.restartKind === "corner" && G.ball.owner) {
          const taker = G.ball.owner;
          const angle = Math.atan2(CY + (rng() - 0.5) * 90 - taker.y, (goalX(taker.team) - G.attackDir[taker.team] * 90) - taker.x);
          kickBall(taker, angle, 430, false);
        }
        G.mode = "play";
        AudioFX.whistle(1);
      }
    }
    return;
  }

  if (G.mode !== "play") return;

  // clock & halves
  G.clock += dt;
  if (G.demo) {
    if (G.clock > 90) { G.clock = 0; G.score = [0, 0]; resetPositions(rng() < 0.5 ? 0 : 1); }
  } else if (!G.goldenGoal) {
    if (G.half === 1 && G.clock >= G.matchLen / 2) {
      G.half = 2;
      G.attackDir = [-1, 1];
      G.mode = "halftime"; G.timer = 2.0;
      banner("HALF TIME", G.score[0] + " – " + G.score[1] + " · sides swap");
      AudioFX.whistle(2);
      return;
    }
    if (G.clock >= G.matchLen) {
      if (G.score[0] === G.score[1]) {
        G.goldenGoal = true;
        banner("GOLDEN GOAL!", "Next goal wins the cage");
        say("Level at full time — golden goal! Next strike takes everything.");
        AudioFX.whistle(1);
      } else { fullTime(); return; }
    }
  }

  // human charge
  if (G.charging) {
    G.charge = clamp((performance.now() - G.chargeStart) / 650, 0, 1);
    if (G.ball.owner !== G.active) { G.charging = false; G.charge = 0; }
  }
  if (keys[" "] && !G.charging && G.active && G.ball.owner === G.active && performance.now() - spaceDownAt > 190) {
    G.charging = true; G.chargeStart = spaceDownAt + 190;
  }

  updateActive();
  // move everyone
  for (const p of G.players) {
    if (!G.demo && p === G.active) {
      const mv = moveVec();
      const sprint = !!(keys["shift"]);
      movePlayer(p, p.x + mv.x * 130, p.y + mv.y * 130, (mv.x || mv.y) ? 1 : 0.12, dt, sprint);
    } else {
      const t = aiTarget(p, dt);
      movePlayer(p, t.x, t.y, t.speed, dt, false);
    }
  }
  // soft separation so players do not stack
  for (let i = 0; i < G.players.length; i++) {
    for (let j = i + 1; j < G.players.length; j++) {
      const a = G.players[i], c = G.players[j];
      const d = dist(a.x, a.y, c.x, c.y);
      if (d > 0 && d < 20) {
        const push = (20 - d) / 2, nx = (c.x - a.x) / d, ny = (c.y - a.y) / d;
        a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push;
      }
    }
  }
  updateBall(dt);
  // crowd swells when the ball is near either goal
  const nearGoal = Math.min(Math.abs(G.ball.x - PX), Math.abs(G.ball.x - (PX + PW)));
  AudioFX.setCrowd(clamp(1 - nearGoal / 320, 0, 1));
}

// ---------- render ----------
const cv = $("game"), ctx = cv.getContext("2d");
const crowd = [];
for (let i = 0; i < 260; i++) {
  crowd.push({ x: rng() * W, y: rng() < 0.5 ? rng() * 34 : H - rng() * 34, c: pick(["#3a5f8a", "#8a3a3a", "#c9c9c9", "#d8b13a", "#4a7a5a"]), ph: rng() * 6.28 });
}
function drawPitch() {
  ctx.fillStyle = "#256b3a"; ctx.fillRect(0, 0, W, H);
  const stripes = 12;
  for (let i = 0; i < stripes; i++) {
    if (i % 2) continue;
    ctx.fillStyle = "rgba(255,255,255,0.045)";
    ctx.fillRect(PX + (PW / stripes) * i, PY, PW / stripes, PH);
  }
  // crowd dots
  for (const c of crowd) {
    ctx.fillStyle = c.c;
    ctx.beginPath(); ctx.arc(c.x, c.y + Math.sin(G.time * 3 + c.ph) * 1.2, 2.4, 0, 6.29); ctx.fill();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 3;
  ctx.strokeRect(PX, PY, PW, PH);
  ctx.beginPath(); ctx.moveTo(CX, PY); ctx.lineTo(CX, PY + PH); ctx.stroke();
  ctx.beginPath(); ctx.arc(CX, CY, 72, 0, 6.29); ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath(); ctx.arc(CX, CY, 4, 0, 6.29); ctx.fill();
  for (const side of [0, 1]) {
    const gx = side === 0 ? PX : PX + PW;
    const dir = side === 0 ? 1 : -1;
    ctx.strokeRect(Math.min(gx, gx + dir * 118), CY - 125, 118, 250);
    ctx.strokeRect(Math.min(gx, gx + dir * 48), CY - 68, 48, 136);
    ctx.beginPath(); ctx.arc(gx + dir * 84, CY, 4, 0, 6.29); ctx.fill();
    // goal + net
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(Math.min(gx, gx - dir * 20), GOAL_TOP, 20, GOAL_HALF * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.5)"; ctx.lineWidth = 1;
    for (let i = 1; i < 5; i++) {
      ctx.beginPath(); ctx.moveTo(gx - dir * i * 4, GOAL_TOP); ctx.lineTo(gx - dir * i * 4, GOAL_BOT); ctx.stroke();
    }
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(gx, GOAL_TOP); ctx.lineTo(gx, GOAL_BOT); ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 3;
  }
}
function drawPlayer(p) {
  const team = ROSTER[p.team];
  const isGk = p.role === "GK";
  const dive = p.diveT > 0 ? Math.sin((0.45 - p.diveT) / 0.45 * Math.PI) * 20 * p.diveDir : 0;
  const x = p.x, y = p.y + dive;
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath(); ctx.ellipse(x + 3, y + 7, 11, 5, 0, 0, 6.29); ctx.fill();
  if (p === G.active && !G.demo) {
    ctx.strokeStyle = "#ffe27a"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 17 + Math.sin(G.time * 6) * 2, 0, 6.29); ctx.stroke();
    ctx.fillStyle = "#ffe27a";
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 30); ctx.lineTo(x + 6, y - 30); ctx.lineTo(x, y - 21); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = isGk ? team.gk : team.color;
  ctx.beginPath(); ctx.arc(x, y, 11.5, 0, 6.29); ctx.fill();
  ctx.strokeStyle = team.dark; ctx.lineWidth = 2.5; ctx.stroke();
  // facing tick
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(x + Math.cos(p.face) * 8, y + Math.sin(p.face) * 8, 3.2, 0, 6.29); ctx.fill();
  ctx.fillStyle = isGk && p.team === 0 ? "#241a00" : "#ffffff";
  ctx.font = "bold 10px Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(String(p.n), x, y + 0.5);
  if (G.ball.owner === p) {
    ctx.font = "bold 11px Arial";
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    const w = ctx.measureText(p.name).width + 10;
    ctx.fillRect(x - w / 2, y - 34, w, 15);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(p.name, x, y - 26);
  }
  if (p === G.active && G.charging) {
    const w = 44;
    ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(x - w / 2, y + 18, w, 7);
    ctx.fillStyle = G.charge > 0.85 ? "#ff5a3c" : "#ffe27a";
    ctx.fillRect(x - w / 2 + 1, y + 19, (w - 2) * G.charge, 5);
  }
}
function drawBall() {
  const b = G.ball;
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.beginPath(); ctx.ellipse(b.x + 2, b.y + 4, 7, 3.4, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.arc(b.x, b.y, 7, 0, 6.29); ctx.fill();
  ctx.strokeStyle = "#222"; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = "#222";
  for (let i = 0; i < 5; i++) {
    const a = b.spin + i * (Math.PI * 2 / 5);
    ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * 3.6, b.y + Math.sin(a) * 3.6, 1.5, 0, 6.29); ctx.fill();
  }
}
function drawParticles() {
  for (const pt of G.particles) {
    const a = 1 - pt.t / pt.life;
    if (pt.kind === "puff") {
      ctx.fillStyle = "rgba(230,240,220," + (a * 0.5) + ")";
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size + pt.t * 9, 0, 6.29); ctx.fill();
    } else {
      ctx.save(); ctx.translate(pt.x, pt.y); ctx.rotate(pt.rot);
      ctx.globalAlpha = a; ctx.fillStyle = pt.color;
      ctx.fillRect(-pt.size / 2, -pt.size / 4, pt.size, pt.size / 2);
      ctx.restore(); ctx.globalAlpha = 1;
    }
  }
}
function render() {
  drawPitch();
  const sorted = [...G.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(p);
  drawBall();
  drawParticles();
  // HUD
  $("score").textContent = G.score[0] + " – " + G.score[1];
  $("clock").textContent = G.goldenGoal && !G.demo ? "GG" : fmtClock(G.demo ? G.clock : G.matchLen - G.clock);
  const st = G.active ? G.active.stamina : 1;
  $("staminaFill").style.width = Math.round(st * 100) + "%";
}

// ---------- staged screenshot scenes (?shot=...) ----------
function hideBanner() {
  $("banner").classList.add("hidden");
  $("subbanner").classList.add("hidden");
  G.bannerT = 0;
}
function stageShot(name) {
  G.frozen = true;
  if (name === "cover") {
    startDemo();
    G.clock = 42;
    const luka = G.players.find((p) => p.name === "Luka");
    G.ball.owner = luka; G.ball.lastTouch = 1;
    luka.x = PX + 165; luka.y = CY + 158; luka.face = Math.PI;
    const timo = G.players.find((p) => p.name === "Timo");
    timo.x = PX + 245; timo.y = CY + 128; timo.face = Math.PI;
    const dario = G.players.find((p) => p.name === "Dario");
    dario.x = PX + PW - 150; dario.y = CY - 110; dario.face = Math.PI;
    const you = G.players.find((p) => p.name === "You");
    you.x = PX + PW - 230; you.y = CY + 120; you.face = 0;
    G.ball.x = luka.x - 15; G.ball.y = luka.y;
    say("The demo is live behind the menu — the Wolves are warming up.");
  } else if (name === "attack") {
    startMatch();
    hideOverlays();
    hideBanner();
    G.mode = "play"; G.clock = 78; G.score = [2, 1];
    const you = G.players.find((p) => p.name === "You");
    you.x = PX + PW - 190; you.y = CY + 40; you.face = 0;
    G.ball.owner = you; G.ball.lastTouch = 0;
    G.ball.x = you.x + 15; G.ball.y = you.y;
    const marco = G.players.find((p) => p.name === "Marco");
    marco.x = you.x + 46; marco.y = you.y - 26; marco.face = Math.PI;
    const timo = G.players.find((p) => p.name === "Timo");
    timo.x = you.x - 90; timo.y = you.y - 120; timo.face = 0;
    G.active = you; G.charging = true; G.charge = 0.68;
    say("You shapes to shoot — the cage holds its breath…");
  } else if (name === "goal") {
    startMatch();
    hideOverlays();
    G.mode = "goal"; G.timer = 2.2; G.score = [3, 1]; G.clock = 84;
    G.ball.owner = null; G.ball.x = PX + PW - 8; G.ball.y = CY - 18;
    const you = G.players.find((p) => p.name === "You");
    you.x = PX + PW - 120; you.y = CY + 60; you.face = 0;
    confetti(PX + PW, CY);
    for (let i = 0; i < 26; i++) update(1 / 60);
    G.frozen = true;
    banner("GOAL!", "STREET KINGS  3 – 1");
    say("Top bins! The keeper had no chance!");
  } else if (name === "fulltime") {
    startMatch();
    hideBanner();
    G.score = [3, 2]; G.clock = G.matchLen;
    G.stats.shots = [9, 7]; G.stats.onTarget = [6, 4]; G.stats.passes = [21, 17];
    G.stats.tackles = [8, 6]; G.stats.saves = [3, 4]; G.stats.fouls = [2, 3];
    G.stats.possession = [52, 48];
    fullTime();
  }
}

// ---------- main loop ----------
let lastTs = 0, acc = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let dt = (ts - lastTs) / 1000;
  lastTs = ts;
  if (dt > 0.25) dt = 0.25;
  if (!G.frozen) {
    acc += dt;
    const step = 1 / 60;
    while (acc >= step) { update(step); acc -= step; }
  }
  render();
  if (!window.__ready) window.__ready = true;
}

// ---------- wiring ----------
$("startBtn").addEventListener("click", startMatch);
$("againBtn").addEventListener("click", startMatch);
$("menuBtn").addEventListener("click", () => { hideOverlays(); $("menu").classList.remove("hidden"); startDemo(); });
$("resumeBtn").addEventListener("click", togglePause);
$("quitBtn").addEventListener("click", () => { hideOverlays(); $("menu").classList.remove("hidden"); startDemo(); });
addEventListener("pointerdown", () => AudioFX.ensure(), { once: true });

makePlayers();
startDemo();
const shot = params.get("shot");
if (shot) stageShot(shot);
requestAnimationFrame(frame);

// Test hooks for the build probe (harmless in normal play).
window.__game = {
  state: () => ({
    mode: G.mode, demo: G.demo, score: [...G.score], clock: G.clock,
    owner: G.ball.owner ? G.ball.owner.name : null,
    ownerTeam: G.ball.owner ? G.ball.owner.team : -1,
    ball: { x: Math.round(G.ball.x), y: Math.round(G.ball.y) },
    stats: JSON.parse(JSON.stringify(G.stats)),
  }),
  start: () => { G.frozen = false; startMatch(); },
  step: (n) => { for (let i = 0; i < n; i++) update(1 / 60); render(); },
  forceShot: () => {
    const you = G.players.find((p) => p.name === "You");
    you.x = PX + PW - 150; you.y = CY; you.face = 0;
    G.ball.owner = you; G.active = you;
    shoot(you, Math.atan2(GOAL_TOP + 16 - you.y, PX + PW - you.x), 1);
  },
  forceGoal: (team) => {
    const gk = gkOf(1 - team);
    gk.x = ownGoalX(1 - team); gk.y = GOAL_TOP - 46; // keeper beaten, test the goal path itself
    G.ball.owner = null; G.ball.shotBy = team; G.ball.lastTouch = team;
    G.ball.x = goalX(team) - G.attackDir[team] * 30; G.ball.y = CY;
    G.ball.vx = G.attackDir[team] * 500; G.ball.vy = 0;
  },
};
