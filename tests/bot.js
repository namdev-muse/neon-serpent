// Neon Serpent v0.4.0 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Decision bot (BFS routing to cores with a survival check — after
//    eating, the head must still reach the tail — replayed through
//    the public step() hook) clears every arena, in exactly parTicks.
//  - No-input bot loses every arena (straight line into the wall).
//  - Spam-one-direction bots (queue the same turn every tick) never
//    win any arena — they run straight into a wall or their own body.
//  - Random-turn bot (uniform random direction each tick, 50 seeds
//    per arena, 800-tick cap) wins 0/50 on every arena — routing your
//    own growing body is the skill, flailing is not. (Prism lesson:
//    the honest gate is decision bot 100% vs random 0%, plus the
//    deterministic dumb bots at 0%.)
import { ARENAS, startRun, step, decideBotMove, mulberry32, DIR_LIST, createEndlessRun, runEndlessBot } from '../physics.js';

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

for (const arena of ARENAS) {
  // Decision bot through the public step() hook.
  const run = startRun(arena.id);
  let guard = 0;
  while (run.phase === 'playing' && guard++ < 4000) step(run, decideBotMove(run));
  check(`arena ${arena.id} ${arena.name}: decision bot clears the arena`, run.phase === 'won',
    `phase=${run.phase} reason=${run.loseReason} ticks=${run.ticks}`);
  check(`arena ${arena.id}: decision bot ticks == parTicks (${arena.parTicks})`, run.ticks === arena.parTicks,
    `bot=${run.ticks}`);

  // No-input bot.
  const idle = startRun(arena.id);
  guard = 0;
  while (idle.phase === 'playing' && guard++ < 2000) step(idle, null);
  check(`arena ${arena.id}: no-input bot loses`, idle.phase === 'lost', `phase=${idle.phase} ticks=${idle.ticks}`);

  // Spam-one-direction bots.
  for (const dir of DIR_LIST) {
    const spam = startRun(arena.id);
    guard = 0;
    while (spam.phase === 'playing' && guard++ < 2000) step(spam, dir);
    check(`arena ${arena.id}: spam-${dir} bot never wins`, spam.phase !== 'won',
      `phase=${spam.phase} reason=${spam.loseReason} ticks=${spam.ticks}`);
  }

  // Random-turn bot, 50 seeds.
  let wins = 0;
  const SEEDS = 50;
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(1000 + arena.id * 101 + s);
    const r = startRun(arena.id);
    guard = 0;
    while (r.phase === 'playing' && guard++ < 800) step(r, DIR_LIST[Math.floor(rng() * DIR_LIST.length)]);
    if (r.phase === 'won') wins++;
  }
  check(`arena ${arena.id}: random-turn bot wins 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

// --- M4 Endless Serpent gates -------------------------------------------------
// The decision bot must ride far (real routing + survival check in a
// respawning volume); the random-turn and no-input bots must fail
// near the start — flailing is not a strategy in Endless either.
for (const seed of [1, 2, 3, 4, 5]) {
  const r = runEndlessBot(seed, 1200);
  check(`endless seed ${seed}: decision bot rides far (>=80 cores in 1200 ticks)`, r.cores >= 80,
    `cores=${r.cores} ticks=${r.ticks} phase=${r.phase}`);
  check(`endless seed ${seed}: decision bot never enters a won phase`, r.phase !== 'won');
}
for (const seed of [1, 2, 3, 4, 5]) {
  const rng = mulberry32(5000 + seed * 31);
  const r = createEndlessRun(seed);
  let guard = 0;
  while (r.phase === 'playing' && guard++ < 800) step(r, DIR_LIST[Math.floor(rng() * DIR_LIST.length)]);
  check(`endless seed ${seed}: random-turn bot fails near the start (<=2 cores)`,
    r.phase === 'lost' && r.endlessCores <= 2, `cores=${r.endlessCores} ticks=${r.ticks} phase=${r.phase}`);
  const idle = createEndlessRun(seed);
  guard = 0;
  while (idle.phase === 'playing' && guard++ < 2000) step(idle, null);
  check(`endless seed ${seed}: no-input bot loses`, idle.phase === 'lost', `phase=${idle.phase} ticks=${idle.ticks}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
