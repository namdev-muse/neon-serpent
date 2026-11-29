// Neon Serpent v0.4.0 — pure simulation core (no DOM, no Three.js).
//
// A 3D neon light-serpent arena: a glowing serpent glides through a
// bounded voxel volume, one cell per tick. Steering is discrete
// direction changes across three axes (taps/keys queue a turn — never
// a hold, so tap-only tooling can genuinely play it). Eat every energy
// core to clear the arena; each core grows the serpent and scores.
// Thread a glowing gate for bonus score and length control (a gate
// trims the serpent, once per run). Hit a wall or your own trail and
// the run ends. Growth is the risk — routing your own body is the
// skill. There is no auto-steer and no hint that names the next turn.
//
// Coordinates: voxel cells (x east, y up, z south). Directions:
// 'E' | 'W' | 'N' | 'S' | 'U' | 'D'. The serpent is a list of cells,
// head first. Reversing into your own neck is refused by name
// (run.lastDenied = 'reverse') and the serpent keeps its heading —
// the refusal is never silence (Tide lesson).
//
// Deterministic: arenas are hand-built; the decision bot (BFS to
// cores with a survival check) gives identical results for identical
// inputs. parTicks is the decision bot's clear tick count, verified
// by tests/bot.js.

export const VERSION = '0.4.0';

export const DIRS = {
  E: { x: 1, y: 0, z: 0 },
  W: { x: -1, y: 0, z: 0 },
  N: { x: 0, y: 0, z: -1 },
  S: { x: 0, y: 0, z: 1 },
  U: { x: 0, y: 1, z: 0 },
  D: { x: 0, y: -1, z: 0 },
};
export const DIR_LIST = ['E', 'W', 'N', 'S', 'U', 'D'];
const OPPOSITE = { E: 'W', W: 'E', N: 'S', S: 'N', U: 'D', D: 'U' };
export function opposite(dir) { return OPPOSITE[dir] || null; }

export const START_LENGTH = 3;
export const MIN_LENGTH = 3;
export const CORE_SCORE = 150;
export const GATE_SCORE = 250;
export const GATE_TRIM = 2;

// ---------------------------------------------------------------- helpers
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function cellKey(x, y, z) { return x + ',' + y + ',' + z; }

// ---------------------------------------------------------------- arenas
// Each arena is a bounded voxel volume (w x h x d) with hand-placed
// wall blocks, energy cores and gates. The serpent starts at `start`
// (head cell) heading `startDir`, body trailing opposite the heading.
// parTicks is the decision bot's clear tick count (verified by
// tests/bot.js); parTime feeds the time bonus.
function parseArena(def) {
  const walls = new Set(def.walls.map(([x, y, z]) => cellKey(x, y, z)));
  const cores = def.cores.map(([x, y, z], i) => ({ x, y, z, index: i }));
  const gates = def.gates.map(([x, y, z], i) => ({ x, y, z, index: i }));
  return { ...def, walls, cores, gates, start: { x: def.start[0], y: def.start[1], z: def.start[2] } };
}

export const ARENAS = [
  parseArena({
    id: 1,
    name: 'First Coil',
    hint: 'Steer with arrows/WASD, Q/E for down/up. Eat every core — each one grows you. The gold gate trims you back.',
    accent: '#22e6ff',
    w: 7, h: 4, d: 7,
    start: [2, 1, 3], startDir: 'E',
    walls: [[3, 1, 1], [3, 1, 5]],
    cores: [[5, 1, 3], [5, 3, 5], [2, 3, 1]],
    gates: [[3, 2, 3]],
    tickMs: 240, parTicks: 14, parTime: 75,
  }),
  parseArena({
    id: 2,
    name: 'Crosscurrent',
    hint: 'Four cores around the pillars. Plan the route — a long body closes doors behind you.',
    accent: '#ff2e9e',
    w: 8, h: 5, d: 8,
    start: [2, 2, 4], startDir: 'E',
    // M2 readability fix: the low block moved off the core/gate
    // column (was [4,1,4], hiding the floor core from the camera).
    walls: [[3, 2, 2], [3, 2, 5], [5, 2, 2], [5, 2, 5], [4, 1, 2]],
    cores: [[6, 2, 4], [6, 4, 1], [1, 4, 6], [4, 0, 4]],
    gates: [[4, 3, 4], [2, 1, 2]],
    tickMs: 215, parTicks: 27, parTime: 110,
  }),
  parseArena({
    id: 3,
    name: 'The Vault',
    hint: 'Five cores, two gates, a shelf of walls. Spend your length wisely — the gates are the only way back down.',
    accent: '#ffdf2e',
    w: 9, h: 5, d: 9,
    start: [2, 2, 4], startDir: 'E',
    // M2 readability fix: the mid block dropped to the floor (was
    // [4,1,4]) so the head reads clearly at spawn.
    walls: [[3, 3, 3], [3, 3, 5], [5, 3, 3], [5, 3, 5], [4, 0, 4], [2, 2, 7], [6, 2, 1]],
    cores: [[7, 2, 4], [7, 4, 7], [1, 4, 1], [4, 0, 7], [4, 4, 4]],
    gates: [[4, 2, 1], [6, 1, 6]],
    tickMs: 195, parTicks: 34, parTime: 140,
  }),
  parseArena({
    id: 4,
    name: 'Spiral Stair',
    hint: 'Six cores on a rising spiral. Climb, coil, descend — the stairs punish a straight line.',
    accent: '#4d9dff',
    w: 9, h: 6, d: 9,
    start: [2, 1, 4], startDir: 'E',
    walls: [[4, 1, 2], [4, 2, 2], [6, 3, 6], [6, 4, 6], [3, 4, 4], [5, 1, 6], [4, 3, 7]],
    cores: [[7, 1, 4], [7, 5, 7], [1, 5, 1], [4, 3, 4], [1, 1, 7], [7, 3, 1]],
    gates: [[4, 2, 4], [6, 5, 2]],
    tickMs: 185, parTicks: 42, parTime: 160,
  }),
  parseArena({
    id: 5,
    name: 'Twin Pillars',
    hint: 'Six cores between twin pillar rows. Climb the centre shaft — a gate waits at the top.',
    accent: '#9d4dff',
    w: 10, h: 5, d: 10,
    start: [2, 2, 5], startDir: 'E',
    walls: [[4, 2, 3], [4, 2, 6], [6, 2, 3], [6, 2, 6], [5, 1, 5], [5, 3, 5], [3, 0, 8], [7, 4, 1]],
    cores: [[8, 2, 5], [8, 4, 8], [1, 4, 1], [5, 0, 5], [1, 0, 8], [8, 0, 1]],
    gates: [[5, 4, 5], [3, 4, 5]],
    tickMs: 180, parTicks: 48, parTime: 180,
  }),
  parseArena({
    id: 6,
    name: 'The Maw',
    hint: 'A solid block sits in the middle like teeth. Route around it — your own body will narrow the gaps.',
    accent: '#ff5470',
    w: 10, h: 6, d: 10,
    // M2 playtest fix: start row shifted south of the teeth so the
    // opening line is clear (was z=5, dead in 2 ticks unattended).
    start: [2, 2, 6], startDir: 'E',
    walls: [[4, 2, 4], [5, 2, 4], [4, 2, 5], [5, 2, 5], [4, 3, 4], [5, 3, 5], [3, 1, 2], [6, 4, 7], [7, 2, 2]],
    cores: [[8, 2, 5], [8, 5, 8], [1, 5, 1], [4, 0, 5], [1, 0, 8], [8, 0, 1]],
    gates: [[5, 4, 5], [2, 3, 2], [7, 1, 7]],
    tickMs: 175, parTicks: 53, parTime: 200,
  }),
  parseArena({
    id: 7,
    name: 'Serpent Spine',
    hint: 'A spine of walls splits the floor. Weave north and south — seven cores, no wasted turns.',
    accent: '#7dff4d',
    w: 11, h: 5, d: 9,
    start: [2, 2, 4], startDir: 'E',
    // M2 playtest fix: centre spine block moved one cell north so
    // the spawn line is clear (was [5,2,4], dead in 3 ticks).
    walls: [[3, 2, 2], [4, 2, 2], [6, 2, 6], [7, 2, 6], [5, 2, 3], [8, 1, 4], [2, 3, 6], [5, 2, 1], [5, 2, 7]],
    cores: [[9, 2, 4], [9, 4, 7], [1, 4, 1], [5, 0, 4], [1, 0, 7], [9, 0, 1], [5, 4, 4]],
    gates: [[5, 3, 4], [3, 1, 4], [7, 3, 2]],
    tickMs: 170, parTicks: 54, parTime: 220,
  }),
  parseArena({
    id: 8,
    name: 'Cathedral',
    hint: 'Seven high. Cores in the rafters and the crypt — use the full height or get boxed in.',
    accent: '#22e6ff',
    w: 10, h: 7, d: 10,
    start: [2, 3, 5], startDir: 'E',
    walls: [[4, 3, 3], [4, 3, 6], [6, 3, 3], [6, 3, 6], [5, 2, 5], [5, 4, 5], [3, 1, 5], [7, 5, 5]],
    cores: [[8, 3, 5], [8, 6, 8], [1, 6, 1], [5, 0, 5], [1, 0, 8], [8, 0, 1], [5, 6, 5]],
    gates: [[5, 5, 5], [3, 5, 5], [7, 1, 2]],
    tickMs: 165, parTicks: 59, parTime: 240,
  }),
  parseArena({
    id: 9,
    name: 'Labyrinth',
    hint: 'Eight cores in a broken maze. Every wall is a decision — remember where your tail is.',
    accent: '#ff2e9e',
    w: 11, h: 6, d: 11,
    // M2 playtest fix: start row shifted off the centre block so the
    // opening line is clear (was z=5, dead in 3 ticks unattended).
    start: [2, 2, 4], startDir: 'E',
    walls: [[3, 2, 3], [4, 2, 3], [6, 2, 7], [7, 2, 7], [5, 2, 5], [5, 3, 5], [3, 4, 7], [7, 1, 3], [8, 4, 5], [2, 2, 8]],
    cores: [[9, 2, 5], [9, 5, 9], [1, 5, 1], [5, 0, 5], [1, 0, 9], [9, 0, 1], [5, 5, 5], [1, 2, 2]],
    gates: [[5, 4, 5], [3, 3, 5], [7, 3, 5]],
    tickMs: 160, parTicks: 62, parTime: 270,
  }),
  parseArena({
    id: 10,
    name: 'Coil Pit',
    hint: 'Nine cores, four gates, a pit with no mercy. Spend gates early — length is the trap here.',
    accent: '#ffdf2e',
    w: 12, h: 6, d: 12,
    // M2 playtest fix: start row shifted off the centre pair so the
    // opening line is clear (was z=6, dead in 3 ticks unattended).
    start: [2, 2, 5], startDir: 'E',
    walls: [[4, 2, 3], [4, 2, 8], [7, 2, 3], [7, 2, 8], [5, 2, 6], [6, 2, 6], [5, 1, 6], [6, 3, 6], [3, 4, 3], [8, 4, 8], [5, 4, 2], [6, 0, 9]],
    cores: [[10, 2, 6], [10, 5, 10], [1, 5, 1], [5, 0, 6], [1, 0, 10], [10, 0, 1], [5, 5, 6], [1, 2, 1], [10, 2, 10]],
    gates: [[6, 4, 6], [4, 3, 6], [8, 1, 6], [2, 1, 9]],
    tickMs: 155, parTicks: 70, parTime: 310,
  }),
  parseArena({
    id: 11,
    name: 'Void Crown',
    hint: 'Eleven cores crown the void. The corners are far and your body is long — plan three cores ahead.',
    accent: '#9d4dff',
    w: 12, h: 7, d: 12,
    start: [2, 3, 6], startDir: 'E',
    walls: [[4, 3, 4], [4, 3, 7], [7, 3, 4], [7, 3, 7], [5, 3, 5], [6, 3, 7], [5, 2, 6], [6, 4, 5], [3, 1, 6], [8, 5, 6], [5, 5, 2], [6, 1, 9], [9, 3, 3]],
    cores: [[10, 3, 6], [10, 6, 10], [1, 6, 1], [5, 0, 6], [1, 0, 10], [10, 0, 1], [5, 6, 6], [1, 3, 1], [10, 3, 10], [6, 0, 10], [10, 6, 1]],
    gates: [[6, 5, 6], [4, 5, 6], [8, 1, 3]],
    tickMs: 150, parTicks: 71, parTime: 350,
  }),
  parseArena({
    id: 12,
    name: 'Final Coil',
    hint: 'Twelve cores. The last coil. Everything you learned, at full speed — good luck, serpent.',
    accent: '#ff5470',
    w: 12, h: 7, d: 12,
    // M2 playtest fix: start row shifted south of the centre pair
    // so the opening line is clear (was z=6, dead in 3 ticks).
    start: [2, 3, 7], startDir: 'E',
    walls: [[3, 3, 3], [4, 3, 3], [7, 3, 8], [8, 3, 8], [5, 3, 6], [6, 3, 6], [5, 2, 5], [6, 4, 7], [4, 1, 8], [7, 5, 3], [9, 3, 6], [2, 3, 9], [6, 3, 3], [5, 3, 9], [4, 5, 6], [7, 1, 6]],
    cores: [[10, 3, 6], [10, 6, 10], [1, 6, 1], [5, 0, 6], [1, 0, 10], [10, 0, 1], [5, 6, 6], [1, 3, 1], [10, 3, 10], [6, 0, 10], [1, 6, 10], [10, 6, 1]],
    gates: [[6, 5, 6], [4, 2, 6], [8, 2, 9], [3, 5, 3]],
    tickMs: 145, parTicks: 75, parTime: 400,
  }),
];

export function arenaById(id) {
  return ARENAS.find((a) => a.id === id) || null;
}

export function inBounds(arena, x, y, z) {
  return x >= 0 && x < arena.w && y >= 0 && y < arena.h && z >= 0 && z < arena.d;
}
export function isWall(arena, x, y, z) {
  return !inBounds(arena, x, y, z) || arena.walls.has(cellKey(x, y, z));
}

// ---------------------------------------------------------------- run
export function createRun(arena) {
  const d = DIRS[arena.startDir];
  const body = [];
  for (let i = 0; i < START_LENGTH; i++) {
    body.push({ x: arena.start.x - d.x * i, y: arena.start.y - d.y * i, z: arena.start.z - d.z * i });
  }
  return {
    arena,
    body, // head first
    dir: arena.startDir,
    cores: arena.cores.map((c) => ({ ...c, eaten: false })),
    gates: arena.gates.map((g) => ({ ...g, used: false })),
    score: 0,
    coresScore: 0,
    gatesScore: 0,
    ticks: 0,
    time: 0,
    phase: 'playing', // 'playing' | 'won' | 'lost'
    loseReason: null, // 'wall' | 'self'
    scoreParts: null,
    lastEvent: null, // { type, ... } for the game layer's feedback
    lastDenied: null, // 'reverse' when a reversal was refused this tick
    lastStep: null, // { fromHead, toHead, dir } for animation
  };
}

export function startRun(arenaId) {
  const arena = arenaById(arenaId);
  return arena ? createRun(arena) : null;
}

export function head(run) { return run.body[0]; }
export function length(run) { return run.body.length; }
export function coresEaten(run) { return run.cores.filter((c) => c.eaten).length; }
export function allCoresEaten(run) { return run.cores.every((c) => c.eaten); }
export function coreAt(run, x, y, z) {
  return run.cores.find((c) => !c.eaten && c.x === x && c.y === y && c.z === z) || null;
}
export function gateAt(run, x, y, z) {
  return run.gates.find((g) => !g.used && g.x === x && g.y === y && g.z === z) || null;
}

// Score: clear 1000 + cores (150 each) + gates (250 each) + time bonus.
export function computeScore(run) {
  const clear = 1000;
  const time = Math.max(0, Math.round((run.arena.parTime - run.time) * 10));
  return { clear, cores: run.coresScore, gates: run.gatesScore, time, total: clear + run.coresScore + run.gatesScore + time };
}

// Advance one tick. `dir` is the queued turn for this tick (null =
// keep heading). Returns an outcome string:
//   'moved' | 'core' | 'gate' | 'won' | 'wall' | 'self' | 'over'
// A reversal request is refused by name (run.lastDenied = 'reverse')
// and the serpent keeps its heading — never silence (Tide lesson).
export function step(run, dir) {
  if (run.phase !== 'playing') return 'over';
  run.lastDenied = null;
  let heading = run.dir;
  if (dir && DIRS[dir]) {
    if (dir === opposite(run.dir)) {
      run.lastDenied = 'reverse';
    } else {
      heading = dir;
    }
  }
  const d = DIRS[heading];
  const h = run.body[0];
  const nx = h.x + d.x;
  const ny = h.y + d.y;
  const nz = h.z + d.z;
  run.lastStep = { fromHead: { ...h }, toHead: { x: nx, y: ny, z: nz }, dir: heading };
  run.ticks += 1;
  if (isWall(run.arena, nx, ny, nz)) {
    run.phase = 'lost';
    run.loseReason = 'wall';
    run.lastEvent = { type: 'wall', dir: heading };
    return 'wall';
  }
  const core = coreAt(run, nx, ny, nz);
  // The tail vacates this tick unless the serpent grows (core eaten),
  // so moving into the cell the tail just left is legal.
  const bodyAfter = core ? run.body : run.body.slice(0, -1);
  if (bodyAfter.some((c) => c.x === nx && c.y === ny && c.z === nz)) {
    run.phase = 'lost';
    run.loseReason = 'self';
    run.lastEvent = { type: 'self', dir: heading };
    return 'self';
  }
  run.body = [{ x: nx, y: ny, z: nz }, ...bodyAfter];
  run.dir = heading;
  let outcome = 'moved';
  run.lastEvent = { type: 'moved', dir: heading };
  if (core) {
    core.eaten = true;
    run.coresScore += CORE_SCORE;
    run.score += CORE_SCORE;
    outcome = 'core';
    if (run.endless) {
      // Endless Serpent (M4): cores respawn forever — there is no
      // clear, only how far the coil rides. The eaten core reappears
      // at a seeded free cell and the tick tightens per core.
      run.endlessCores += 1;
      run.arena.tickMs = Math.max(ENDLESS_MIN_TICK_MS, ENDLESS_BASE_TICK_MS - run.endlessCores * ENDLESS_TICK_STEP);
      respawnCell(run, core);
      run.lastEvent = { type: 'core', index: core.index, eaten: run.endlessCores, total: 0, score: CORE_SCORE, length: run.body.length, endless: true };
    } else {
      run.lastEvent = { type: 'core', index: core.index, eaten: coresEaten(run), total: run.cores.length, score: CORE_SCORE, length: run.body.length };
      if (allCoresEaten(run)) {
        run.phase = 'won';
        run.scoreParts = computeScore(run);
        run.score = run.scoreParts.total;
        run.lastEvent = { type: 'won' };
        return 'won';
      }
    }
  }
  const gate = gateAt(run, nx, ny, nz);
  if (gate) {
    gate.used = true;
    run.gatesScore += GATE_SCORE;
    run.score += GATE_SCORE;
    const before = run.body.length;
    const trimmedTo = Math.max(MIN_LENGTH, before - GATE_TRIM);
    run.body = run.body.slice(0, trimmedTo);
    outcome = 'gate';
    if (run.endless) {
      // Endless gates re-arm at a new seeded cell — length control
      // stays available, but never where you left it (M4).
      run.endlessGates += 1;
      respawnCell(run, gate);
    }
    // atMin names the no-trim case so the game layer can say so out
    // loud — a gate at minimum length must never read as a dead event
    // (M2 known issue, closed in M3).
    run.lastEvent = { type: 'gate', index: gate.index, trimmed: before - trimmedTo, length: run.body.length, score: GATE_SCORE, atMin: trimmedTo === before };
  }
  return outcome;
}

// ---------------------------------------------------------------- decision bot
// The routing bot behind the anti-slop gates, the menu demo and the
// autopilot hook. Per tick: BFS to the nearest core (walls + body
// blocked, tail free since it vacates); simulate eating it and check
// survival (the post-eat head can still reach the tail, or has at
// least body-length flood-fill space). If no safe core route, chase
// the tail. If even that fails, take the non-lethal move with the
// most reachable space. Deterministic: fixed direction order breaks
// every tie.
function blockedSet(run, body) {
  const s = new Set(run.arena.walls);
  for (let i = 0; i < body.length - 1; i++) s.add(cellKey(body[i].x, body[i].y, body[i].z));
  return s;
}
function bfsPath(arena, start, isTarget, blocked) {
  const startKey = cellKey(start.x, start.y, start.z);
  const queue = [{ cell: start, path: [] }];
  const seen = new Set([startKey]);
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const n = { x: cur.cell.x + d.x, y: cur.cell.y + d.y, z: cur.cell.z + d.z };
      if (!inBounds(arena, n.x, n.y, n.z)) continue;
      const k = cellKey(n.x, n.y, n.z);
      if (seen.has(k) || blocked.has(k)) continue;
      const path = [...cur.path, dir];
      if (isTarget(n)) return path;
      seen.add(k);
      queue.push({ cell: n, path });
    }
  }
  return null;
}
function floodCount(arena, start, blocked) {
  const seen = new Set([cellKey(start.x, start.y, start.z)]);
  const stack = [start];
  while (stack.length > 0) {
    const c = stack.pop();
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const n = { x: c.x + d.x, y: c.y + d.y, z: c.z + d.z };
      if (!inBounds(arena, n.x, n.y, n.z)) continue;
      const k = cellKey(n.x, n.y, n.z);
      if (seen.has(k) || blocked.has(k)) continue;
      seen.add(k);
      stack.push(n);
    }
  }
  return seen.size;
}
// Simulate one step of a body along `dir` (no score/events): returns
// the new body, or null if the move is lethal.
function simBody(arena, body, dir, grows) {
  const d = DIRS[dir];
  const n = { x: body[0].x + d.x, y: body[0].y + d.y, z: body[0].z + d.z };
  if (isWall(arena, n.x, n.y, n.z)) return null;
  const rest = grows ? body : body.slice(0, -1);
  if (rest.some((c) => c.x === n.x && c.y === n.y && c.z === n.z)) return null;
  return [n, ...rest];
}
export function decideBotMove(run) {
  if (run.phase !== 'playing') return null;
  const arena = run.arena;
  const h = run.body[0];
  const blocked = blockedSet(run, run.body);
  const coreCells = new Set(run.cores.filter((c) => !c.eaten).map((c) => cellKey(c.x, c.y, c.z)));
  // 1. Route to the nearest core, with a survival check after eating.
  const path = bfsPath(arena, h, (c) => coreCells.has(cellKey(c.x, c.y, c.z)), blocked);
  if (path && path.length > 0 && path[0] !== opposite(run.dir)) {
    let body = run.body;
    let ok = true;
    for (let i = 0; i < path.length; i++) {
      const last = i === path.length - 1;
      body = simBody(arena, body, path[i], last); // grows on the core cell
      if (!body) { ok = false; break; }
    }
    if (ok) {
      const tail = body[body.length - 1];
      const blocked2 = blockedSet(run, body);
      const reachTail = bfsPath(arena, body[0], (c) => c.x === tail.x && c.y === tail.y && c.z === tail.z, blocked2);
      const space = floodCount(arena, body[0], blocked2);
      if (reachTail || space >= body.length) return path[0];
    }
  }
  // 2. Chase the tail (always safe while it works).
  const tail = run.body[run.body.length - 1];
  const tailPath = bfsPath(arena, h, (c) => c.x === tail.x && c.y === tail.y && c.z === tail.z, blocked);
  if (tailPath && tailPath.length > 0 && tailPath[0] !== opposite(run.dir)) return tailPath[0];
  // 3. Most reachable space among non-lethal, non-reverse moves.
  let best = null;
  let bestSpace = -1;
  for (const dir of DIR_LIST) {
    if (dir === opposite(run.dir)) continue;
    const nb = simBody(arena, run.body, dir, false);
    if (!nb) continue;
    const space = floodCount(arena, nb[0], blockedSet(run, nb));
    if (space > bestSpace) { bestSpace = space; best = dir; }
  }
  return best; // null = doomed; caller keeps heading
}
// Run the decision bot to completion (or the tick cap). Used to bake
// parTicks and by the bot harness gates.
export function runBot(arena, maxTicks = 4000) {
  const run = createRun(arena);
  while (run.phase === 'playing' && run.ticks < maxTicks) {
    step(run, decideBotMove(run));
  }
  return { won: run.phase === 'won', ticks: run.ticks, score: run.score, phase: run.phase, loseReason: run.loseReason };
}

// ---------------------------------------------------------------- endless (M4)
// Endless Serpent: one seeded volume, cores and gates respawn
// forever, the tick tightens with every core eaten. There is no
// clear — the run ends when the coil crashes, and the best (cores +
// score) is banked. The wall layout and every respawn come from the
// run's seed, so a seed always plays the same arena.
export const ENDLESS_W = 12;
export const ENDLESS_H = 7;
export const ENDLESS_D = 12;
export const ENDLESS_WALLS = 14;
export const ENDLESS_CORES = 3;
export const ENDLESS_GATES = 2;
export const ENDLESS_BASE_TICK_MS = 200;
export const ENDLESS_MIN_TICK_MS = 110;
export const ENDLESS_TICK_STEP = 2;

export function generateEndlessArena(seed) {
  const rng = mulberry32((seed >>> 0) || 1);
  const start = { x: 2, y: 3, z: 6 };
  const walls = new Set();
  let guard = 0;
  while (walls.size < ENDLESS_WALLS && guard++ < 500) {
    const x = 1 + Math.floor(rng() * (ENDLESS_W - 2));
    const y = Math.floor(rng() * ENDLESS_H);
    const z = 1 + Math.floor(rng() * (ENDLESS_D - 2));
    // Keep the spawn corridor clear: the opening line east from the
    // start must be safe for at least 5 ticks (M2 lesson).
    if (y === start.y && z === start.z && x <= 7) continue;
    // Keep the start body clear.
    if (y === start.y && z === start.z && x >= start.x - START_LENGTH && x <= start.x) continue;
    walls.add(cellKey(x, y, z));
  }
  return {
    id: 0,
    name: 'Endless Serpent',
    hint: 'Endless Serpent: cores respawn forever and the tick tightens with every core. Gates re-arm elsewhere. Ride the coil as far as you can.',
    accent: '#ff2e9e',
    w: ENDLESS_W, h: ENDLESS_H, d: ENDLESS_D,
    start, startDir: 'E',
    walls,
    cores: [], gates: [],
    tickMs: ENDLESS_BASE_TICK_MS, parTicks: 0, parTime: 0,
  };
}
// Pick a seeded free cell for a core/gate (re)spawn: in bounds, not
// a wall, not on the body, not on another live core or gate.
function pickFreeCell(run) {
  const arena = run.arena;
  const blocked = new Set(arena.walls);
  for (const c of run.body) blocked.add(cellKey(c.x, c.y, c.z));
  for (const c of run.cores) if (!c.eaten) blocked.add(cellKey(c.x, c.y, c.z));
  for (const g of run.gates) if (!g.used) blocked.add(cellKey(g.x, g.y, g.z));
  const free = [];
  for (let x = 0; x < arena.w; x++) {
    for (let y = 0; y < arena.h; y++) {
      for (let z = 0; z < arena.d; z++) {
        if (!blocked.has(cellKey(x, y, z))) free.push({ x, y, z });
      }
    }
  }
  if (free.length === 0) return null;
  return free[Math.floor(run.rng() * free.length)];
}
function respawnCell(run, item) {
  const cell = pickFreeCell(run);
  if (!cell) return; // volume full — leave the item where it was
  item.x = cell.x; item.y = cell.y; item.z = cell.z;
  if ('eaten' in item) item.eaten = false;
  if ('used' in item) item.used = false;
}
export function createEndlessRun(seed = 1) {
  const arena = generateEndlessArena(seed);
  const run = createRun(arena);
  run.endless = true;
  run.seed = seed >>> 0;
  run.rng = mulberry32((run.seed ^ 0x9e3779b9) >>> 0);
  run.endlessCores = 0;
  run.endlessGates = 0;
  run.cores = [];
  run.gates = [];
  for (let i = 0; i < ENDLESS_CORES; i++) {
    const c = { x: 0, y: 0, z: 0, index: i, eaten: true };
    run.cores.push(c);
    respawnCell(run, c);
  }
  for (let i = 0; i < ENDLESS_GATES; i++) {
    const g = { x: 0, y: 0, z: 0, index: i, used: true };
    run.gates.push(g);
    respawnCell(run, g);
  }
  // The renderer builds core/gate visuals from arena.cores/gates —
  // point them at the run's live lists so respawns move the meshes.
  arena.cores = run.cores;
  arena.gates = run.gates;
  return run;
}
// Cores eaten in this run, campaign or endless (endless cores
// respawn, so the eaten flags alone would read 0 forever).
export function runCoreCount(run) {
  return run.endless ? run.endlessCores : coresEaten(run);
}
// Run the decision bot in Endless Serpent to the tick cap (or the
// crash). Used by the bot harness gates: the bot must ride far.
export function runEndlessBot(seed, maxTicks = 4000) {
  const run = createEndlessRun(seed);
  while (run.phase === 'playing' && run.ticks < maxTicks) {
    step(run, decideBotMove(run));
  }
  return { cores: run.endlessCores, ticks: run.ticks, score: run.score, phase: run.phase, loseReason: run.loseReason };
}

// ---------------------------------------------------------------- ranks (M4)
// Per-arena clear ranks from ticks vs the decision bot's par: S is a
// clean route (within 1.5x par), A is solid (within 2.2x), B is any
// clear. The best rank is kept independently of the best score.
export const RANK_ORDER = { B: 1, A: 2, S: 3 };
export function rankFor(arena, ticks) {
  if (!arena || !arena.parTicks || typeof ticks !== 'number') return 'B';
  if (ticks <= Math.ceil(arena.parTicks * 1.5)) return 'S';
  if (ticks <= Math.ceil(arena.parTicks * 2.2)) return 'A';
  return 'B';
}

// ---------------------------------------------------------------- save
export function defaultSave() {
  return {
    version: 1,
    best: {}, // arenaId -> { score, ticks, time, won, rank? }
    unlocked: 1, // highest arena id unlocked
    endless: { bestCores: 0, bestScore: 0 }, // M4: Endless Serpent bests
    settings: {
      muted: false, volume: 60, shake: 100, music: true, sfx: true,
      flash: true, textSize: 'normal', contrast: false,
    },
  };
}
export function serializeSave(save) { return JSON.stringify(save); }
export function parseSave(raw) {
  try {
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return defaultSave();
    const d = defaultSave();
    const best = {};
    for (const [id, entry] of Object.entries(s.best || {})) {
      if (!entry || typeof entry !== 'object') continue;
      const kept = { ...entry };
      // M4: validate the rank; backfill it for pre-M4 saves from the
      // banked tick count so old clears show their badge too.
      if (kept.rank !== undefined && !['S', 'A', 'B'].includes(kept.rank)) delete kept.rank;
      if (!kept.rank && kept.won && typeof kept.ticks === 'number') {
        const arena = arenaById(Number(id));
        if (arena) kept.rank = rankFor(arena, kept.ticks);
      }
      best[id] = kept;
    }
    const endlessRaw = (s.endless && typeof s.endless === 'object') ? s.endless : {};
    return {
      version: 1,
      best,
      unlocked: Number.isInteger(s.unlocked) ? clamp(s.unlocked, 1, ARENAS.length) : 1,
      endless: {
        bestCores: Number.isInteger(endlessRaw.bestCores) && endlessRaw.bestCores > 0 ? endlessRaw.bestCores : 0,
        bestScore: Number.isInteger(endlessRaw.bestScore) && endlessRaw.bestScore > 0 ? endlessRaw.bestScore : 0,
      },
      settings: { ...d.settings, ...(s.settings || {}) },
    };
  } catch {
    return defaultSave();
  }
}
export function recordBest(save, arenaId, result) {
  if (!result.won) return save;
  const prev = save.best[arenaId];
  const better = !prev || result.score > prev.score;
  // M4: the best rank is kept independently of the best score — a
  // fast clear with a lower score still earns its badge.
  let rank = prev ? prev.rank : undefined;
  const r = rankFor(arenaById(arenaId), result.ticks);
  if (r && (!rank || RANK_ORDER[r] > RANK_ORDER[rank])) rank = r;
  if (better) {
    save.best[arenaId] = { score: result.score, ticks: result.ticks, time: result.time, won: true };
  }
  if (rank && save.best[arenaId]) save.best[arenaId].rank = rank;
  if (arenaId < ARENAS.length && save.unlocked < arenaId + 1) save.unlocked = arenaId + 1;
  return save;
}
export function isArenaUnlocked(save, arenaId) {
  return arenaId <= save.unlocked;
}
// M4: Endless Serpent unlocks by clearing arena 1 — the core must be
// taught before the coil rides forever (Surge pattern).
export function isEndlessUnlocked(save) { return (save.unlocked || 1) >= 2; }
// M4: bank an Endless Serpent run's cores + score (max-only, so a
// worse run never overwrites a better one; safe to call on quit).
export function recordEndlessBest(save, cores, score) {
  if (!save.endless) save.endless = { bestCores: 0, bestScore: 0 };
  if (cores > save.endless.bestCores) save.endless.bestCores = cores;
  if (score > save.endless.bestScore) save.endless.bestScore = score;
  return save;
}
export function bestEndless(save) { return save.endless || { bestCores: 0, bestScore: 0 }; }

// ---------------------------------------------------------------- feedback
// Game-feel tiers (same shape as the other games): every event fires a
// bundle of layered responses within ~100ms.
export const FEEDBACK = {
  turn: { trauma: 0.06, hitStop: 0, sfx: 'turn', flash: 0, particles: 8 },
  core: { trauma: 0.35, hitStop: 0.05, sfx: 'core', flash: 0.06, particles: 22 },
  gate: { trauma: 0.4, hitStop: 0.05, sfx: 'gate', flash: 0.08, particles: 26 },
  reverse: { trauma: 0.1, hitStop: 0, sfx: 'reverse', flash: 0, particles: 6 },
  // Wall and self crashes carry distinct voices (M3): a low thud for
  // the wall, a bite crunch for your own trail — the player learns
  // which mistake they made by ear, matching the named toasts.
  wall: { trauma: 0.8, hitStop: 0.12, sfx: 'wall', flash: 0.18, particles: 30 },
  self: { trauma: 0.8, hitStop: 0.12, sfx: 'self', flash: 0.18, particles: 30 },
  won: { trauma: 0.85, hitStop: 0.13, sfx: 'solve', flash: 0.2, particles: 60 },
  denied: { trauma: 0.08, hitStop: 0, sfx: 'denied', flash: 0, particles: 0 },
  queuefull: { trauma: 0.08, hitStop: 0, sfx: 'denied', flash: 0, particles: 0 },
};
export const FEEDBACK_TIERS = {
  small: { trauma: [0.1, 0.2], hitStop: 0 },
  medium: { trauma: [0.3, 0.5], hitStop: [0.04, 0.06] },
  large: { trauma: [0.7, 1.0], hitStop: [0.1, 0.15] },
};
export const FEEDBACK_LAYERS = ['sound', 'particles', 'shake', 'flash', 'number-pop'];

// Generative music lift (M3): pure helpers so the lift curve is
// testable without an AudioContext. The lift is 1 + cores eaten; the
// game layer turns it into arp density, an octave rise, a pad chord
// (lift >= 3) and a tempo lift of +4 BPM per core, capped.
export const MUSIC_BASE_TEMPO = 112;
export function musicLiftFor(cores) { return 1 + Math.max(0, cores | 0); }
export function musicTempoFor(lift) {
  return MUSIC_BASE_TEMPO + Math.min(24, Math.max(0, lift - 1) * 4);
}
