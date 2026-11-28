# Neon Serpent — devlog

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
