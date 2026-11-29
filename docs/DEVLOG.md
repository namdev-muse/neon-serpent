# Neon Serpent — devlog

## v0.4.0 — M4 progression & depth (2026-11-29)

Two depth systems. **Ranks:** every arena clear is graded S/A/B
from its tick count against the decision bot's par (S ≤ 1.5× par,
A ≤ 2.2×, else B — the bot's route is optimal BFS, so exact-par S
would be near-impossible by hand). The best rank per arena is
saved independently of the best score, shown as a badge on the
arena cards and big on the complete screen; pre-M4 saves get the
rank backfilled from their banked tick count on load.

**Endless Serpent:** one seeded 12×7×12 volume (14 seeded wall
blocks, spawn corridor kept clear), 3 cores + 2 gates live at all
times. Eaten cores respawn at a seeded free cell, threaded gates
re-arm elsewhere, and the tick tightens 2ms per core from 200ms
to a 110ms floor. There is no clear — the run ends on a crash and
the best cores + score are banked (max-only, also when quitting
mid-ride). Endless unlocks by clearing Arena 1; the HUD shows
cores ridden, gates threaded and the live tick speed, and the
music lift follows the endless core counter. A seed always plays
the same arena and respawn sequence (asserted in smoke).

Gates: smoke 163/163 (rank thresholds + independence, endless
determinism/respawn/speed/save), bot harness — campaign gates
unchanged (decision bot still clears all 12 at exact par; random
0/50, spam/no-input lose) plus Endless gates on seeds 1–5
(decision bot ≥80 cores in 1200 ticks — measured 489–514 cores
per seed at 4000 ticks; random-turn ≤2 cores, no-input loses),
headless render check PASS with new M4 assertions (endless button
locked on a fresh save, rank on complete screen + card,
?endless=1&seed=7 autopilot ride, quit banks the best, endless
game-over screen), size sweep eye-checked (10 shots incl. the
endless framing).

## v0.3.0 — M3 feel & juice (2026-11-29)

Full feedback tier for every event. Turns now puff particles at the
head; cores and gates pop their score (`+150` / `+250`) with the
count and the trim — a gate at minimum length says `min length`
instead of reading as a dead event (the physics event carries
`atMin` + `score` so the cue is testable). Wall and self crashes
carry distinct voices (low thud vs bite crunch) matching their
named toasts. The HUD gains a gates-spent readout alongside cores,
length, score and time. The generative music lifts with cores
eaten — arp density, octave rise, pad chord from lift 3, and now
tempo too (+4 BPM per core, capped; the lift curve lives in
physics.js as pure helpers so smoke can gate it).

Three M2 known issues closed: gate-at-minimum-length feedback,
turns while paused discarded silently (now refused by name:
"Paused — resume to steer"), and same-direction presses wasting
turn-queue slots (now deduped against the heading/last queued
turn). The pause panel is translucent so the serpent stays visible
while planning. Smoke 133/133, bot gates unchanged (decision bot
still clears all 12 at exact par; random/spam/no-input still lose),
headless render check PASS with new M3 assertions (turn bundle,
gates HUD, tempo lift, length readout, paused-turn refusal), size
sweep eye-checked.

The live FUN playtest returned GO-conditional: core, wall, paused-
turn and HUD feedback all read strong, but the reversal toast could
be overwritten by a core toast in the same second and the turn puff
was subtle in stills. Fixed in the same run: the reversal now also
pops "No reverse!" at the head (asserted in the render check) and
the turn puff grew from 5 to 8 particles. Gate threading by hand
remains latency-limited in the playtest tooling (as in M1/M2); the
gate bundle is gated by smoke (event + atMin + score) and the bot.

## v0.2.0 — M2 arena craft (2026-11-29)

Twelve hand-crafted arenas, each with its own volume, wall shape,
core/gate placement and tick speed. The decision bot's clear ticks
(pars) rise strictly arena by arena — 14, 27, 34, 42, 48, 53, 54,
59, 62, 70, 71, 75 — with no cliff, and the tick tightens from
240ms down to 145ms, so late arenas are faster as well as longer.
New arenas: Spiral Stair, Twin Pillars, The Maw, Serpent Spine,
Cathedral, Labyrinth, Coil Pit, Void Crown, Final Coil. Two M1
readability fixes ride along: arena 3's mid block dropped to the
floor so the head reads at spawn, and arena 2's low block moved off
the core column so the floor core is no longer hidden.

Bot gates hold on all 12: the decision bot (BFS + survival check)
clears every arena in exactly par ticks; random-turn (0/50),
spam-one-direction and no-input bots lose everywhere. Smoke 126/126,
headless render check PASS (autopilot eats cores in arenas 8 and
12), size sweep eye-checked. Built during the 08:00 milestone run;
verified, pushed and playtested live by the 10:00 run.

The live FUN playtest returned GO with one condition: arenas 6, 7,
9, 10 and 12 killed an unattended spawn in 2–3 ticks (the opening
line ran straight into a wall block). Fixed in the same run —
spawn rows shifted / the arena-7 spine block moved one cell north
so every opening line is clear for at least 5 ticks — pars re-baked
(53/54/62/70/75 for the touched arenas) with the curve still
strictly increasing, gates re-verified, re-pushed and spot-checked
live.

## v0.1.0 — M1 core (2026-11-29)

The seventeenth game, and the third 3D game of the loop: a neon
light-serpent arena. The core is growth-as-risk — every energy core
you eat makes the serpent longer and the arena smaller, and the gold
gates are the only way back down (thread one to shed two segments,
once per run). Steering is discrete direction changes across three
axes (arrows/WASD + Q/E, taps queue a turn — never a hold), so the
tap-only playtest tooling can genuinely play it; reversing into your
own neck is refused by name, never silence.

M1 ships 3 hand-crafted arenas (First Coil 7×4×7, Crosscurrent
8×5×8, The Vault 9×5×9), a live 3D menu (the decision bot plays
arena 1 behind it), score + best per arena, and the full test stack:
smoke 78/78, bot gates pass (decision bot clears all 3 arenas in
exactly par ticks 14/27/34; random-turn 0/50, spam and no-input lose
everywhere), headless render check PASS, size sweep eye-checked at
1280×720 / 2560×1080 / 1080×2340. Built locally by the main agent's
setup subagent; the 06:00 milestone run creates the repo, pushes via
browser upload, and playtests live.
