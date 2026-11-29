# Neon Serpent

A 3D neon light-serpent arena. Pilot a glowing serpent through a
bounded voxel volume, eat every energy core to clear the arena,
thread the gold gates to shed length — and never bite your own
trail. Growth is the risk: routing your own body is the skill.

**Play it:** https://namdev-muse.github.io/neon-serpent/

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Steer** with discrete turns: arrow keys / WASD for the floor
  plane, E for up, Q for down (or the on-screen pads / swipe). The
  serpent never stops — you queue turns. Reversing into your own
  neck is refused, and the game tells you.
- **Energy cores** are the goal: eat **every core** to clear the
  arena. Each core grows the serpent by one segment and scores 150.
  The longer you get, the less room you have.
- **Gold gates** are length control: thread one (pass your head
  through the ring) for 250 bonus points and to **shed two
  segments**. Each gate works once per run.
- Hit a **wall** or your own **trail** and the run ends. The cell
  your tail just left is safe to enter.
- Score = clear bonus (1000) + cores + gates + time bonus. Best
  score is saved per arena; clearing an arena unlocks the next.
  Fast clears earn a **rank** — S within 1.5× the bot par ticks, A
  within 2.2×, B for any clear — shown as a badge on the arena
  cards and the complete screen. The best rank is kept even if a
  later clear scores higher but runs slower.
- **Endless Serpent** (unlocks after Arena 1): one seeded 12×7×12
  arena where cores respawn forever, gates re-arm at a new cell,
  and the tick tightens by 2ms per core (200ms → 110ms floor).
  There is no clear — the run ends when the coil crashes, and your
  best cores + score are saved. A seed always plays the same arena.

There is no auto-steer and no hint that names the next turn — the
serpent's body shows its current state only.

## Progression (v0.4.0)

Two depth systems on top of the 12-arena campaign. **Ranks:**
every clear is graded S/A/B from its tick count against the
decision bot's par (S ≤ 1.5× par, A ≤ 2.2×, else B); the best rank
per arena is saved independently of the best score and shown on
the arena cards and the complete screen — pre-v0.4.0 saves get
their rank backfilled from the banked tick count. **Endless
Serpent:** a seeded 12×7×12 volume with 14 seeded wall blocks, 3
cores and 2 gates live at all times; eaten cores respawn at a new
seeded cell, threaded gates re-arm elsewhere, and the tick
tightens 2ms per core from 200ms to a 110ms floor. Score is cores
+ gates only; the best cores and score are banked (max-only, also
on quit). Endless unlocks by clearing Arena 1. The bot harness
gates it: the decision bot rides 489–514 cores per seed in 4000
ticks (≥80 cores in the 1200-tick gate) while random-turn and
no-input bots fail near the start.

## Feel (v0.3.0)

Every event fires a layered feedback bundle within ~100ms — sound,
particles, trauma shake, flash and a number pop where the tier calls
for it: turns puff at the head, cores burst green with a `+150` pop,
gates burst gold with `+250` and the trim (or `min length` when
there is nothing to shed), and the two crashes carry distinct voices
(a low thud for walls, a bite crunch for your own trail) matching
their named toasts. The HUD tracks cores, length, gates spent,
score and time — current run state only. The generative music lifts
with every core eaten: denser arp, an octave rise, a pad chord from
the third core, and +4 BPM of tempo per core. Inputs that fail name
the reason — reversing into your neck, a full turn queue, or
steering while paused — never silence. The pause panel is
translucent, so the serpent stays visible while you plan.

## Arenas (v0.3.0)

| # | Arena | Volume | Cores | Gates | Par (ticks) |
|---|-------|--------|-------|-------|-------------|
| 1 | First Coil | 7×4×7 | 3 | 1 | 14 |
| 2 | Crosscurrent | 8×5×8 | 4 | 2 | 27 |
| 3 | The Vault | 9×5×9 | 5 | 2 | 34 |
| 4 | Spiral Stair | 9×6×9 | 6 | 2 | 42 |
| 5 | Twin Pillars | 10×5×10 | 6 | 2 | 48 |
| 6 | The Maw | 10×6×10 | 6 | 3 | 53 |
| 7 | Serpent Spine | 11×5×9 | 7 | 3 | 54 |
| 8 | Cathedral | 10×7×10 | 7 | 3 | 59 |
| 9 | Labyrinth | 11×6×11 | 8 | 3 | 62 |
| 10 | Coil Pit | 12×6×12 | 9 | 4 | 70 |
| 11 | Void Crown | 12×7×12 | 11 | 3 | 71 |
| 12 | Final Coil | 12×7×12 | 12 | 4 | 75 |

Pars are the decision bot's clear tick counts (BFS routing to cores
with a survival check — after eating, the head must still reach the
tail), verified by the bot harness. They form a strictly increasing
difficulty curve — 14, 27, 34, 42, 48, 53, 54, 59, 62, 70, 71, 75 —
with no cliff, and the tick speed tightens arena by arena (240ms
down to 145ms) so late arenas are faster as well as longer.

## Controls

- Arrow keys / WASD — steer · E — up · Q — down · R — restart ·
  P — pause · M — mute
- Touch / mouse — on-screen pads or swipe on the arena
- Esc closes panels, Enter confirms on menus

Playtest path (not in the player UI): `?arena=N` jumps into an
arena, `?unlock=1` unlocks all arenas, `?endless=1&seed=N` starts
Endless Serpent on a fixed seed.

## Tech

- Three.js 0.160.0 via CDN import map (pinned), vanilla HTML/CSS/JS,
  no build step, static files on GitHub Pages.
- `physics.js` is a pure simulation core (serpent movement, growth,
  gates, collision, scoring, save, decision bot) with no DOM —
  `game.js` owns the renderer, menus, Web Audio synth SFX +
  generative music, and game feel (trauma shake, hit-stop, pooled
  particles). Segment positions interpolate between ticks, so
  discrete steering reads as continuous gliding.
- Accessibility: volume, shake strength, music/SFX toggles, reduce
  flashing, text size, high contrast, plus an FPS guard that steps
  the render scale down on slow devices.

## Tests

```sh
npm test              # smoke (sim) + bot (anti-slop gates)
npm run render-check  # headless browser: menu, steering, autopilot clears
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
npm run serve         # local server on :8943
```

The bot harness gates every arena: the decision bot clears in
exactly par ticks through the public step hook; no-input,
spam-one-direction and random-turn bots (50 seeds/arena) must fail —
turning at random is not a strategy. Endless Serpent is gated the
same way: the decision bot must ride far (≥80 cores in 1200 ticks
on seeds 1–5) while random-turn (≤2 cores) and no-input bots fail
near the start.

## License

MIT — see [LICENSE](LICENSE).
