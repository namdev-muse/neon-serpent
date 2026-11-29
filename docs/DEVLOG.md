# Neon Serpent — devlog

## v0.2.0 — M2 arena craft (2026-11-29)

Twelve hand-crafted arenas, each with its own volume, wall shape,
core/gate placement and tick speed. The decision bot's clear ticks
(pars) rise strictly arena by arena — 14, 27, 34, 42, 48, 52, 54,
59, 63, 69, 71, 74 — with no cliff, and the tick tightens from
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
