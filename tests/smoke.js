// Neon Serpent v0.4.0 — smoke tests for the pure sim (physics.js).
// Run: node tests/smoke.js
import {
  VERSION, ARENAS, arenaById, DIRS, DIR_LIST, opposite,
  START_LENGTH, MIN_LENGTH, CORE_SCORE, GATE_SCORE, GATE_TRIM,
  createRun, startRun, step, head, length, coresEaten, allCoresEaten,
  coreAt, gateAt, isWall, inBounds, computeScore, decideBotMove, runBot,
  defaultSave, serializeSave, parseSave, recordBest, isArenaUnlocked,
  FEEDBACK, FEEDBACK_TIERS, FEEDBACK_LAYERS,
  MUSIC_BASE_TEMPO, musicLiftFor, musicTempoFor,
  rankFor, RANK_ORDER,
  ENDLESS_W, ENDLESS_H, ENDLESS_D, ENDLESS_WALLS, ENDLESS_CORES, ENDLESS_GATES,
  ENDLESS_BASE_TICK_MS, ENDLESS_MIN_TICK_MS, ENDLESS_TICK_STEP,
  generateEndlessArena, createEndlessRun, runCoreCount, runEndlessBot,
  recordEndlessBest, isEndlessUnlocked, bestEndless,
} from '../physics.js';

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

console.log('smoke: Neon Serpent ' + VERSION);
check('VERSION is 0.4.0', VERSION === '0.4.0');
check('six directions defined', DIR_LIST.length === 6 && DIR_LIST.every((d) => DIRS[d]));
check('opposites pair up', DIR_LIST.every((d) => opposite(opposite(d)) === d));

// --- arena data sanity --------------------------------------------------------
check('12 arenas defined', ARENAS.length === 12);
check('decision-bot parTicks strictly increasing (difficulty curve)',
  ARENAS.every((a, i) => i === 0 || a.parTicks > ARENAS[i - 1].parTicks),
  ARENAS.map((a) => a.parTicks).join(','));
for (const a of ARENAS) {
  const cells = new Set();
  let overlap = false;
  const mark = (x, y, z) => { const k = x + ',' + y + ',' + z; if (cells.has(k)) overlap = true; cells.add(k); };
  const run = createRun(a);
  for (const c of run.body) {
    mark(c.x, c.y, c.z);
    if (!inBounds(a, c.x, c.y, c.z) || isWall(a, c.x, c.y, c.z)) overlap = true;
  }
  for (const c of a.cores) { mark(c.x, c.y, c.z); if (isWall(a, c.x, c.y, c.z)) overlap = true; }
  for (const g of a.gates) { mark(g.x, g.y, g.z); if (isWall(a, g.x, g.y, g.z)) overlap = true; }
  check(`arena ${a.id} ${a.name}: no overlapping start/core/gate cells, none inside walls`, !overlap);
  check(`arena ${a.id}: start body is ${START_LENGTH} cells heading ${a.startDir}`,
    run.body.length === START_LENGTH && run.dir === a.startDir);
  check(`arena ${a.id}: starting state is NOT solved (no-input loses)`,
    run.phase === 'playing' && coresEaten(run) === 0 && !allCoresEaten(run));
  const bot = runBot(a);
  check(`arena ${a.id}: decision bot clears the arena`, bot.won, JSON.stringify(bot));
  check(`arena ${a.id}: decision bot ticks match parTicks`, bot.ticks === a.parTicks, `bot=${bot.ticks} par=${a.parTicks}`);
}
check('arena 1 teaches with 3 cores', ARENAS[0].cores.length === 3);
check('arena 2 has 4 cores', ARENAS[1].cores.length === 4);
check('arena 3 has 5 cores', ARENAS[2].cores.length === 5);
check('core counts climb across the curve (3,4,5,6,6,6,7,7,8,9,11,12)',
  ARENAS.map((a) => a.cores.length).join(',') === '3,4,5,6,6,6,7,7,8,9,11,12',
  ARENAS.map((a) => a.cores.length).join(','));
check('every arena has a distinct name', new Set(ARENAS.map((a) => a.name)).size === 12);
check('tick speeds tighten across the curve (faster late arenas)',
  ARENAS.every((a, i) => i === 0 || a.tickMs < ARENAS[i - 1].tickMs),
  ARENAS.map((a) => a.tickMs).join(','));
check('arenaById finds arena 2', arenaById(2) && arenaById(2).id === 2);
check('arenaById returns null for a bad id', arenaById(99) === null);

// --- run mechanics ------------------------------------------------------------
{
  const run = startRun(1);
  check('startRun(1) creates a playing run', run && run.phase === 'playing' && run.ticks === 0);
  check('serpent starts at the arena start cell', head(run).x === 2 && head(run).y === 1 && head(run).z === 3);
  const out = step(run, null);
  check('step with no input keeps the heading', out === 'moved' && run.dir === 'E' && head(run).x === 3 && run.ticks === 1);
  check('plain step does not grow the serpent', length(run) === START_LENGTH);
}
{
  // Steering: a queued turn bends the serpent on the next tick.
  const run = startRun(1);
  const out = step(run, 'U');
  check('queued turn steers the serpent up', out === 'moved' && run.dir === 'U' && head(run).y === 2);
  check('turn event names the new heading', run.lastEvent.type === 'moved' && run.lastEvent.dir === 'U');
}
{
  // Reversal refusal: named, serpent keeps heading, tick still advances.
  const run = startRun(1);
  const out = step(run, 'W'); // reverse of E
  check('reversal is refused by name', run.lastDenied === 'reverse', `denied=${run.lastDenied}`);
  check('reversal refusal keeps the heading and advances', out === 'moved' && run.dir === 'E' && head(run).x === 3);
}
{
  // Core eating: grows by one, scores, tail holds still that tick.
  const run = startRun(1);
  step(run, null); step(run, null);
  const tailBefore = { ...run.body[run.body.length - 1] };
  const out = step(run, null); // head reaches (5,1,3), the first core
  check('eating a core reports the core outcome', out === 'core' && coresEaten(run) === 1);
  check('core event names the count', run.lastEvent.type === 'core' && run.lastEvent.eaten === 1 && run.lastEvent.total === 3);
  check('core grows the serpent by one', length(run) === START_LENGTH + 1);
  check('core scores', run.score === CORE_SCORE && run.coresScore === CORE_SCORE);
  const tailAfter = run.body[run.body.length - 1];
  check('tail holds still on the growth tick', tailAfter.x === tailBefore.x && tailAfter.y === tailBefore.y && tailAfter.z === tailBefore.z);
}
{
  // Gate threading: bonus score + trim, once per run.
  const run = startRun(1);
  // Route: E (eat core 1 at x=5), U, W, W -> through the gate (3,2,3).
  step(run, null); step(run, null); step(run, null); // eats core 1, length 4
  step(run, 'U'); // (5,2,3)
  step(run, 'W'); // (4,2,3)
  const out = step(run, 'W'); // (3,2,3) gate
  check('threading a gate reports the gate outcome', out === 'gate', `out=${out} event=${JSON.stringify(run.lastEvent)}`);
  check('gate scores the bonus', run.gatesScore === GATE_SCORE);
  check('gate trims the serpent', length(run) === Math.max(MIN_LENGTH, START_LENGTH + 1 - GATE_TRIM), `len=${length(run)}`);
  check('gate event names the trim', run.lastEvent.type === 'gate' && run.lastEvent.trimmed === 1,
    JSON.stringify(run.lastEvent));
  check('gate event names the bonus and is not at minimum', run.lastEvent.score === GATE_SCORE && run.lastEvent.atMin === false,
    JSON.stringify(run.lastEvent));
  check('gate is consumed (used)', run.gates[0].used === true && gateAt(run, 3, 2, 3) === null);
}
{
  // Gate at minimum length: still scores, trims nothing.
  const run = startRun(1);
  step(run, 'U'); // (2,2,3)
  const out = step(run, 'E'); // (3,2,3) gate at length 3
  check('gate at minimum length still scores', out === 'gate' && run.gatesScore === GATE_SCORE && length(run) === MIN_LENGTH);
  check('gate at minimum length trims zero', run.lastEvent.trimmed === 0);
  check('gate at minimum length names atMin + the bonus (never a dead event)',
    run.lastEvent.atMin === true && run.lastEvent.score === GATE_SCORE, JSON.stringify(run.lastEvent));
}
{
  // Wall crash ends the run.
  const run = startRun(1);
  let out = '';
  let guard = 0;
  while (run.phase === 'playing' && guard++ < 20) out = step(run, null);
  check('driving into the arena wall ends the run', out === 'wall' && run.phase === 'lost' && run.loseReason === 'wall');
  check('steps after the run ends are ignored', step(run, null) === 'over');
}
{
  // Wall block (interior) also ends the run: arena 1 wall at (3,1,1).
  const run = startRun(1);
  step(run, 'N'); // (2,1,2)
  step(run, 'N'); // (2,1,1)
  const out = step(run, 'E'); // (3,1,1) is a wall block
  check('driving into a wall block ends the run', out === 'wall' && run.phase === 'lost' && run.loseReason === 'wall');
}
{
  // Self crash: grow to 5 (two cores), then loop back into the body.
  const run = startRun(1);
  step(run, null); step(run, null); step(run, null); // eat core 1, length 4, head (5,1,3)
  step(run, 'U'); step(run, 'U'); // (5,3,3)
  step(run, 'S'); step(run, 'S'); // (5,3,5) eat core 2, length 5
  step(run, 'W'); // (4,3,5)
  step(run, 'D'); // (4,2,5)
  step(run, 'E'); // (5,2,5)
  const out = step(run, 'U'); // (5,3,5) is body -> self crash
  check('driving into your own trail ends the run', out === 'self' && run.phase === 'lost' && run.loseReason === 'self',
    `out=${out} phase=${run.phase}`);
}
{
  // Moving into the cell the tail just vacated is legal (not a crash).
  const run = startRun(1);
  step(run, null); step(run, null); step(run, null); // length 4, head (5,1,3), tail (2,1,3)
  step(run, 'U'); // (5,2,3), tail (3,1,3)
  step(run, 'W'); // (4,2,3), tail (4,1,3)
  step(run, 'N'); // (4,2,2), tail (5,1,3)
  const out = step(run, 'D'); // (4,1,2) — free cell, tail vacated (5,1,3)
  check('tail-vacate moves are legal', out === 'moved' && run.phase === 'playing', `out=${out}`);
}
{
  // Full clear through the public hook (decision bot decisions).
  const run = startRun(1);
  let guard = 0;
  while (run.phase === 'playing' && guard++ < 4000) step(run, decideBotMove(run));
  check('decision bot clears arena 1 through step()', run.phase === 'won', `phase=${run.phase}`);
  check('won run has a positive score', run.score > 1000, `score=${run.score}`);
  check('score parts add up', run.scoreParts &&
    run.scoreParts.clear + run.scoreParts.cores + run.scoreParts.gates + run.scoreParts.time === run.score);
  check('computeScore matches the banked score', computeScore(run).total === run.score);
  check('all cores eaten on the win', allCoresEaten(run) && coresEaten(run) === 3);
}
{
  // Lookup helpers.
  const run = startRun(1);
  check('coreAt finds the first core', coreAt(run, 5, 1, 3) !== null);
  check('coreAt returns null on a plain cell', coreAt(run, 0, 0, 0) === null);
  check('gateAt finds the gate', gateAt(run, 3, 2, 3) !== null);
  check('out-of-bounds is a wall', isWall(run.arena, -1, 0, 0) && isWall(run.arena, 99, 99, 99));
  check('interior wall block is a wall', isWall(run.arena, 3, 1, 1));
  check('open cell is not a wall', !isWall(run.arena, 0, 0, 0));
}

// --- save ---------------------------------------------------------------------
{
  const save = defaultSave();
  check('default save unlocks arena 1 only', save.unlocked === 1 && isArenaUnlocked(save, 1) && !isArenaUnlocked(save, 2));
  recordBest(save, 1, { won: true, score: 2200, ticks: 14, time: 12 });
  check('recordBest banks the best score', save.best[1] && save.best[1].score === 2200);
  check('clearing arena 1 unlocks arena 2', save.unlocked === 2 && isArenaUnlocked(save, 2));
  recordBest(save, 1, { won: true, score: 1500, ticks: 30, time: 30 });
  check('a worse score does not overwrite the best', save.best[1].score === 2200);
  recordBest(save, 2, { won: false, score: 500, ticks: 10, time: 5 });
  check('a loss banks nothing', !save.best[2]);
  const round = parseSave(serializeSave(save));
  check('save round-trips through JSON', round.best[1].score === 2200 && round.unlocked === 2);
  check('parseSave survives garbage', parseSave('not json').unlocked === 1);
  check('parseSave clamps unlocked to the arena count', parseSave(JSON.stringify({ unlocked: 99 })).unlocked === ARENAS.length);
}

// --- feedback table -------------------------------------------------------------
check('feedback table covers turn/core/gate/reverse/wall/self/won',
  ['turn', 'core', 'gate', 'reverse', 'wall', 'self', 'won'].every((k) => FEEDBACK[k]));
check('solve fires a large-tier bundle', FEEDBACK.won.trauma >= FEEDBACK_TIERS.large.trauma[0] && FEEDBACK.won.hitStop >= 0.1);
check('core fires a medium-tier bundle', FEEDBACK.core.trauma >= FEEDBACK_TIERS.medium.trauma[0] && FEEDBACK.core.hitStop >= 0.04);
check('gate fires a medium-tier bundle', FEEDBACK.gate.trauma >= FEEDBACK_TIERS.medium.trauma[0] && FEEDBACK.gate.hitStop >= 0.04);
check('crashes fire large-tier bundles',
  FEEDBACK.wall.trauma >= FEEDBACK_TIERS.large.trauma[0] && FEEDBACK.self.trauma >= FEEDBACK_TIERS.large.trauma[0]);
check('feedback layers named', FEEDBACK_LAYERS.includes('sound') && FEEDBACK_LAYERS.includes('shake'));
check('every feedback tier carries sound + trauma',
  Object.values(FEEDBACK).every((t) => t.sfx && t.trauma > 0));
check('queue-full has its own tier (never a silent drop)', !!FEEDBACK.queuefull && FEEDBACK.queuefull.sfx === 'denied');
check('reversal refusal has its own voice', FEEDBACK.reverse.sfx === 'reverse' && FEEDBACK.reverse.sfx !== 'denied');
// --- M3 feel & juice -----------------------------------------------------------
check('wall and self crashes carry distinct voices (M3)',
  FEEDBACK.wall.sfx === 'wall' && FEEDBACK.self.sfx === 'self' && FEEDBACK.wall.sfx !== FEEDBACK.self.sfx);
check('every event bundle carries particles except the dry denied clicks (M3)',
  ['turn', 'core', 'gate', 'reverse', 'wall', 'self', 'won'].every((k) => FEEDBACK[k].particles > 0));
check('turn bundle is a small tier (no hit-stop, light trauma)',
  FEEDBACK.turn.hitStop === 0 && FEEDBACK.turn.trauma <= FEEDBACK_TIERS.small.trauma[1]);
check('music lift starts at 1 and rises with cores (M3)',
  musicLiftFor(0) === 1 && musicLiftFor(1) === 2 && musicLiftFor(5) === 6 && musicLiftFor(-3) === 1);
check('music tempo lifts with cores and caps (M3)',
  musicTempoFor(1) === MUSIC_BASE_TEMPO && musicTempoFor(2) === MUSIC_BASE_TEMPO + 4 &&
  musicTempoFor(4) === MUSIC_BASE_TEMPO + 12 && musicTempoFor(99) === MUSIC_BASE_TEMPO + 24);

// --- M4 ranks -----------------------------------------------------------------
{
  const a1 = ARENAS[0]; // parTicks 14 -> S <= 21, A <= 31
  check('rank S at par ticks (M4)', rankFor(a1, a1.parTicks) === 'S');
  check('rank S boundary is 1.5x par (M4)', rankFor(a1, Math.ceil(a1.parTicks * 1.5)) === 'S' && rankFor(a1, Math.ceil(a1.parTicks * 1.5) + 1) === 'A');
  check('rank A boundary is 2.2x par (M4)', rankFor(a1, Math.ceil(a1.parTicks * 2.2)) === 'A' && rankFor(a1, Math.ceil(a1.parTicks * 2.2) + 1) === 'B');
  check('rank order S > A > B (M4)', RANK_ORDER.S > RANK_ORDER.A && RANK_ORDER.A > RANK_ORDER.B);
  const save = defaultSave();
  recordBest(save, 1, { won: true, score: 2000, ticks: 40, time: 30 }); // B, high score
  check('recordBest banks the rank with the score (M4)', save.best[1].rank === 'B');
  recordBest(save, 1, { won: true, score: 1500, ticks: 14, time: 20 }); // S, lower score
  check('best rank is kept independently of best score (M4)',
    save.best[1].score === 2000 && save.best[1].rank === 'S', JSON.stringify(save.best[1]));
  recordBest(save, 1, { won: true, score: 3000, ticks: 40, time: 30 }); // B, higher score
  check('a worse-rank higher-score clear keeps the S badge (M4)',
    save.best[1].score === 3000 && save.best[1].rank === 'S', JSON.stringify(save.best[1]));
  const legacy = parseSave(JSON.stringify({ best: { 1: { score: 2000, ticks: 14, time: 12, won: true } }, unlocked: 2 }));
  check('parseSave backfills the rank for pre-M4 saves (M4)', legacy.best[1].rank === 'S', JSON.stringify(legacy.best[1]));
  const bad = parseSave(JSON.stringify({ best: { 1: { score: 2000, ticks: 14, time: 12, won: true, rank: 'X' } }, unlocked: 2 }));
  check('parseSave drops an invalid rank and backfills (M4)', bad.best[1].rank === 'S', JSON.stringify(bad.best[1]));
}

// --- M4 Endless Serpent -------------------------------------------------------
{
  const arena = generateEndlessArena(7);
  check('endless arena is 12x7x12 with seeded walls (M4)',
    arena.w === ENDLESS_W && arena.h === ENDLESS_H && arena.d === ENDLESS_D && arena.walls.size === ENDLESS_WALLS);
  const arena2 = generateEndlessArena(7);
  check('endless arena is deterministic per seed (M4)',
    [...arena.walls].sort().join('|') === [...arena2.walls].sort().join('|'));
  const arena3 = generateEndlessArena(8);
  check('a different seed gives a different layout (M4)',
    [...arena.walls].sort().join('|') !== [...arena3.walls].sort().join('|'));
  const run = createEndlessRun(7);
  check('endless run starts playing with 3 cores + 2 gates live (M4)',
    run.endless === true && run.phase === 'playing' &&
    run.cores.filter((c) => !c.eaten).length === ENDLESS_CORES &&
    run.gates.filter((g) => !g.used).length === ENDLESS_GATES);
  check('endless spawn corridor is clear (M4)',
    !isWall(run.arena, 3, 3, 6) && !isWall(run.arena, 4, 3, 6) && !isWall(run.arena, 5, 3, 6) && !isWall(run.arena, 6, 3, 6) && !isWall(run.arena, 7, 3, 6));
  check('endless cores/gates never sit in walls or on the body (M4)',
    [...run.cores, ...run.gates].every((c) => !isWall(run.arena, c.x, c.y, c.z) &&
      !run.body.some((b) => b.x === c.x && b.y === c.y && b.z === c.z)));
  check('endless tick starts at the base speed (M4)', run.arena.tickMs === ENDLESS_BASE_TICK_MS);
  check('runCoreCount reads 0 at endless start (M4)', runCoreCount(run) === 0);
  // Drive the decision bot: cores must respawn (count climbs past
  // the 3 live cores), the tick must tighten, and the run must
  // never enter the won phase.
  let guard = 0;
  while (run.phase === 'playing' && run.endlessCores < 6 && guard++ < 1500) step(run, decideBotMove(run));
  check('endless cores respawn — the count climbs past the live cores (M4)',
    run.endlessCores >= 6 && run.cores.filter((c) => !c.eaten).length === ENDLESS_CORES,
    `cores=${run.endlessCores}`);
  check('endless never wins (no clear phase) (M4)', run.phase !== 'won');
  check('endless tick tightens per core (M4)',
    run.arena.tickMs === Math.max(ENDLESS_MIN_TICK_MS, ENDLESS_BASE_TICK_MS - run.endlessCores * ENDLESS_TICK_STEP),
    `tickMs=${run.arena.tickMs} cores=${run.endlessCores}`);
  check('endless core event names the endless count (M4)',
    run.lastEvent === null || run.lastEvent.type !== 'core' || run.lastEvent.endless === true);
  check('runCoreCount tracks endless cores (M4)', runCoreCount(run) === run.endlessCores);
  check('endless score is cores + gates only (M4)',
    run.score === run.endlessCores * CORE_SCORE + run.endlessGates * GATE_SCORE,
    `score=${run.score} cores=${run.endlessCores} gates=${run.endlessGates}`);
  // Determinism: same seed, same bot, same result.
  const r1 = runEndlessBot(11, 600);
  const r2 = runEndlessBot(11, 600);
  check('endless bot run is deterministic per seed (M4)', JSON.stringify(r1) === JSON.stringify(r2), JSON.stringify(r1));
  check('decision bot rides far in Endless (M4)', r1.cores >= 40, `cores=${r1.cores}`);
  // Save: endless bests are max-only; unlock needs arena 1 cleared.
  const save = defaultSave();
  check('endless is locked on a fresh save (M4)', !isEndlessUnlocked(save) && bestEndless(save).bestCores === 0);
  recordBest(save, 1, { won: true, score: 2000, ticks: 14, time: 12 });
  check('clearing arena 1 unlocks Endless (M4)', isEndlessUnlocked(save));
  recordEndlessBest(save, 12, 1800);
  recordEndlessBest(save, 5, 900);
  check('recordEndlessBest is max-only (M4)', save.endless.bestCores === 12 && save.endless.bestScore === 1800);
  const round = parseSave(serializeSave(save));
  check('endless bests round-trip through JSON (M4)', round.endless.bestCores === 12 && round.endless.bestScore === 1800);
  check('parseSave survives a malformed endless block (M4)',
    parseSave(JSON.stringify({ endless: 'junk' })).endless.bestCores === 0);
}

console.log(`smoke: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log('smoke: PASS');
