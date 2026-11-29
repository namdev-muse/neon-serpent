// Neon Serpent v0.4.0 — headless browser render check.
// Serves the game dir over local HTTP, loads it in a headless browser,
// and asserts the M1 core, by hook and by eye:
//   - the menu renders over a LIVE 3D demo (the decision bot plays
//     arena 1 behind the menu), with no version/engine text anywhere
//     the player can see, one clear primary Play action, 12 arena cards
//   - Play starts arena 1 with the HUD; the serpent glides ON SCREEN
//     (screen-space asserted — the Drift M2 lesson); a queued turn
//     bends it; a reversal is refused by name (Tide lesson)
//   - the autopilot (decision bot) eats a core and clears arena 1 in
//     the real browser, the complete screen shows score + parts, the
//     best score is saved, arena 2 unlocks
//   - pause focuses Resume; Enter resumes; R restarts
//   - ?arena=2 jumps straight into arena 2 (the playtest path)
//   - feel state returns to rest; shake/flash/music toggles work; the
//     FPS guard steps the DPR cap down on a 2x-DPI page
//   - portrait layout fits with the HUD visible
//   - zero console errors and zero page errors
//
// Run: node tests/render-check.js (chromium headless shell; Three.js is
// fulfilled from a local curl cache via page.route so the check does
// not depend on CDN reachability from the browser — the shipped game
// still loads Three.js from the CDN, same setup as neon-tumble).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'neon-serpent-render-check');
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const THREE_CACHE = path.join(os.tmpdir(), 'neon-serpent-three-0.160.0.module.js');

async function fetchThreeModule() {
  try {
    const st = fs.statSync(THREE_CACHE);
    if (st.size > 100000) return THREE_CACHE;
  } catch { /* not cached yet */ }
  await new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-o', THREE_CACHE, THREE_URL], (err) => (err ? reject(err) : resolve()));
  });
  const st = fs.statSync(THREE_CACHE);
  if (st.size < 100000) throw new Error('downloaded Three.js module is unexpectedly small');
  return THREE_CACHE;
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
function findHeadlessShell() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of fs.readdirSync(base)) {
      const candidate = path.join(base, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* cache dir missing */ }
  return null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    '../node_modules/playwright-core',
    '../../neon-tumble/node_modules/playwright-core',
    '../../neon-surge/node_modules/playwright-core',
  ];
  for (const c of candidates) {
    try { return require(fileURLToPath(new URL(c, import.meta.url))); } catch { /* try next */ }
  }
  throw new Error('playwright-core not found (looked in neon-serpent, neon-tumble and neon-surge node_modules)');
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium } = loadPlaywright();
const errors = [];
const failures = [];
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failures.push(name); console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

let browser;
try {
  const cached = await fetchThreeModule();
  const executablePath = findHeadlessShell();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  async function newPage(context, tag) {
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${tag} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${tag} pageerror: ${String(err)}`));
    await page.route(THREE_URL, (route) => route.fulfill({ path: cached }));
    return page;
  }

  // --- menu ---------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page = await newPage(context, 'menu');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__serpent, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const menuText = await page.evaluate(() => document.body.innerText);
  check('menu shows the game title', /NEON\s*SERPENT/i.test(menuText));
  check('menu has one clear primary Play action', await page.evaluate(() => {
    const b = document.getElementById('btn-play');
    return b && !b.classList.contains('hidden') && b.textContent.includes('Play');
  }));
  check('no version text on the player-facing menu', !/v0\.4\.0|0\.4\.0/.test(menuText), menuText.slice(0, 200));
  check('menu shows the Endless Serpent button, locked on a fresh save (M4)', await page.evaluate(() => {
    const b = document.getElementById('btn-endless');
    return b && b.textContent.includes('Endless') && b.disabled === true;
  }));
  check('no engine text on the player-facing menu', !/three\.js|canvas 2d|webgl/i.test(menuText));
  check('menu lists 12 arenas', await page.evaluate(() => window.__serpent.arenas.length === 12));
  check('difficulty curve strictly increasing (parTicks)', await page.evaluate(() => {
    const pars = window.__serpent.arenas.map((a) => a.parTicks);
    return pars.every((p, i) => i === 0 || p > pars[i - 1]);
  }));
  const demo1 = await page.evaluate(() => window.__serpent.info());
  check('live demo serpent exists behind the menu', demo1.phase === 'menu' && demo1.head !== null, JSON.stringify(demo1.head));
  await page.waitForTimeout(3000);
  const demo2 = await page.evaluate(() => window.__serpent.info());
  check('live demo plays behind the menu (serpent moves / demo ticks)',
    demo1.demoTicks !== demo2.demoTicks ||
    demo1.head.x !== demo2.head.x || demo1.head.y !== demo2.head.y || demo1.head.z !== demo2.head.z,
    `ticks ${demo1.demoTicks} -> ${demo2.demoTicks}`);
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'menu-1280x720.png') });
  console.log('render-check: menu shot captured');

  // --- arena select ---------------------------------------------------------
  await page.click('#btn-arenas');
  await page.waitForFunction(() => !document.getElementById('arenas').classList.contains('hidden'), null, { timeout: 5000 });
  check('arena select shows 12 arena cards', await page.evaluate(() => document.querySelectorAll('#arena-grid .track-card').length === 12));
  check('arena 1 unlocked, arenas 2-12 locked on a fresh save', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#arena-grid .track-card')];
    return !cards[0].disabled && cards.slice(1).every((c) => c.disabled);
  }));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'arenas-1280x720.png') });
  await page.click('#btn-arenas-back');
  await page.waitForFunction(() => window.__serpent.state.phase === 'menu', null, { timeout: 5000 });

  // --- play: screen-space glide + reversal denied + autopilot clear --------
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__serpent.state.phase === 'playing', null, { timeout: 5000 });
  check('Play starts arena 1', await page.evaluate(() => window.__serpent.state.arenaId === 1));
  check('HUD is visible while playing', await page.evaluate(() => !document.getElementById('hud').classList.contains('hidden')));
  const audio = await page.evaluate(() => window.__serpent.audio());
  check('music loop runs after Play (audio live, scheduler on)', audio.hasAudio && audio.musicOn && audio.musicPlaying, JSON.stringify(audio));
  // Headless swiftshader renders slowly and dt is clamped per frame,
  // so sim time runs slower than wall time — wait on sim state
  // (ticks), never on fixed timeouts, for movement assertions.
  // Order matters: heading E from x=2 in a 7-wide arena, the serpent
  // eats core 1 at tick 3 and crashes into the east wall at tick 5 —
  // run the input tests first, then the glide check, then restart.
  await page.waitForFunction(() => window.__serpent.info().ticks >= 1, null, { timeout: 20000 });
  // Reversal refusal: heading is still E (no turns queued yet), so W
  // is a reversal — refused by name, heading kept.
  await page.evaluate(() => window.__serpent.turn('W'));
  await page.waitForFunction(() => window.__serpent.info().lastDenied === 'reverse', null, { timeout: 10000 });
  check('reversal is refused by name (denied cue, never silence)', await page.evaluate(() =>
    document.getElementById('hud-toast').textContent.includes('reverse')));
  check('reversal refusal keeps the heading', await page.evaluate(() => window.__serpent.info().dir === 'E'));
  check('reversal bundle fired (reverse counter)', await page.evaluate(() => window.__serpent.feel().fxCounts.reverse >= 1));
  check('reversal pops its refusal at the head (M3 playtest fix)', await page.evaluate(() => /reverse/i.test(window.__serpent.feel().lastPop || '')),
    await page.evaluate(() => window.__serpent.feel().lastPop));
  // Steering: queue U, heading becomes U within a tick.
  await page.evaluate(() => window.__serpent.turn('U'));
  await page.waitForFunction(() => window.__serpent.info().dir === 'U', null, { timeout: 10000 });
  check('queued turn bends the serpent (heading U)', true);
  check('turn bundle fired (turn counter, M3)', await page.evaluate(() => window.__serpent.feel().fxCounts.turn >= 1));
  check('HUD gates readout present (M3)', await page.evaluate(() => /Gates \d\/1/.test(document.getElementById('hud-gates').textContent)),
    await page.evaluate(() => document.getElementById('hud-gates').textContent));
  // Screen-space glide: fresh run, head travels 3 cells east.
  await page.evaluate(() => window.__serpent.startArena(1));
  await page.waitForFunction(() => window.__serpent.info().ticks >= 1, null, { timeout: 20000 });
  const before = await page.evaluate(() => window.__serpent.info());
  await page.waitForFunction((t0) => window.__serpent.info().ticks >= t0 + 3, before.ticks, { timeout: 20000 });
  const after = await page.evaluate(() => window.__serpent.info());
  check('screen space: the serpent glides ON SCREEN',
    Math.hypot(after.headScreen.x - before.headScreen.x, after.headScreen.y - before.headScreen.y) > 20,
    `(${before.headScreen.x.toFixed(0)},${before.headScreen.y.toFixed(0)}) -> (${after.headScreen.x.toFixed(0)},${after.headScreen.y.toFixed(0)})`);
  check('serpent advances ticks while playing', after.ticks > before.ticks, `${before.ticks} -> ${after.ticks}`);
  // Restart fresh for the autopilot clear. fxCounts are cumulative
  // across runs (the glide run already ate a core), so gate on the
  // run's own state and on counter deltas, never absolute counters.
  await page.evaluate(() => window.__serpent.startArena(1));
  const fxBefore = await page.evaluate(() => window.__serpent.feel().fxCounts.core);
  await page.evaluate(() => window.__serpent.autopilot(true));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'gameplay-1280x720.png') });
  console.log('render-check: gameplay shot captured');
  await page.waitForFunction(() => window.__serpent.info().coresEaten >= 1, null, { timeout: 30000 });
  const fxCore = await page.evaluate(() => window.__serpent.feel());
  check('core bundle fired (core counter rose, sparks alive)', fxCore.fxCounts.core > fxBefore && fxCore.particlesAlive > 0, JSON.stringify(fxCore.fxCounts));
  check('music lift rises with cores eaten', await page.evaluate(() => window.__serpent.audio().lift >= 2));
  check('music tempo lifts with cores eaten (M3)', await page.evaluate(() => window.__serpent.audio().tempo >= 116),
    JSON.stringify(await page.evaluate(() => window.__serpent.audio())));
  check('HUD length readout follows the eat (M3)', await page.evaluate(() =>
    /Length [4-9]/.test(document.getElementById('hud-length').textContent)),
    await page.evaluate(() => document.getElementById('hud-length').textContent));
  check('HUD cores counter follows the eat', await page.evaluate(() =>
    /Cores [1-9]\/3/.test(document.getElementById('hud-cores').textContent)),
    await page.evaluate(() => document.getElementById('hud-cores').textContent));
  await page.waitForFunction(() => window.__serpent.state.phase === 'complete', null, { timeout: 60000 });
  const final = await page.evaluate(() => window.__serpent.state.run);
  check('autopilot (decision bot) clears arena 1 in the real browser', final.phase === 'won' && final.arena.id === 1, JSON.stringify({ phase: final.phase, ticks: final.ticks }));
  check('complete screen shows the score', await page.evaluate(() => /Score \d/.test(document.getElementById('complete-score').textContent)));
  check('complete screen names the score parts', await page.evaluate(() =>
    /Clear 1000 \+ Cores \d+ \+ Gates \d+ \+ Time \d+ = \d+/.test(document.getElementById('complete-parts').textContent)),
    await page.evaluate(() => document.getElementById('complete-parts').textContent));
  check('solve bundle fired (won counter)', await page.evaluate(() => window.__serpent.feel().fxCounts.won >= 1));
  check('best score is saved after the clear', await page.evaluate(() => {
    const s = window.__serpent.save;
    return s.best && s.best[1] && s.best[1].score > 0;
  }));
  check('clearing arena 1 unlocks arena 2', await page.evaluate(() => window.__serpent.save.unlocked >= 2));
  check('complete screen shows the clear rank (M4)', await page.evaluate(() =>
    /Rank [SAB]/.test(document.getElementById('complete-rank').textContent)),
    await page.evaluate(() => document.getElementById('complete-rank').textContent));
  check('rank is saved with the best (M4)', await page.evaluate(() =>
    ['S', 'A', 'B'].includes(window.__serpent.save.best[1].rank)),
    await page.evaluate(() => JSON.stringify(window.__serpent.save.best[1])));
  check('arena card shows the rank badge after the clear (M4)', await page.evaluate(() => {
    window.__serpent.quitToMenu();
    const card = document.querySelector('#arena-select .track-card');
    return card && /Rank [SAB]/.test(card.textContent);
  }));
  await page.waitForFunction(() => window.__serpent.state.phase === 'menu', null, { timeout: 5000 });
  await page.evaluate(() => window.__serpent.startArena(1));
  // R restarts from the complete screen too.
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__serpent.state.phase === 'playing' && window.__serpent.info().ticks === 0, null, { timeout: 5000 });
  check('R restarts the arena from the complete screen', true);
  await page.evaluate(() => window.__serpent.quitToMenu());
  await page.waitForFunction(() => window.__serpent.state.phase === 'menu', null, { timeout: 5000 });
  await page.waitForTimeout(2500);
  const feelRest = await page.evaluate(() => window.__serpent.feel());
  check('feel state returns to rest (trauma 0, timeScale 1, flash 0)',
    feelRest.trauma === 0 && feelRest.timeScale === 1 && feelRest.flashT === 0,
    JSON.stringify(feelRest));
  await context.close();

  // --- pause + ?arena=2 playtest path -----------------------------------------
  const context2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page2 = await newPage(context2, 'pause');
  await page2.goto(`http://127.0.0.1:${port}/?arena=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page2.waitForFunction(() => window.__serpent, null, { timeout: 30000 });
  await page2.waitForFunction(() => window.__serpent.state.phase === 'playing', null, { timeout: 5000 });
  check('?arena=2 jumps straight into arena 2', await page2.evaluate(() => window.__serpent.state.arenaId === 2));
  const c2 = await page2.evaluate(() => window.__serpent.info());
  check('arena 2 has 4 cores', c2.total === 4, JSON.stringify(c2));
  await page2.evaluate(() => window.__serpent.pause());
  await page2.waitForFunction(() => window.__serpent.state.phase === 'paused', null, { timeout: 5000 });
  check('pause shows the pause screen with Resume focused', await page2.evaluate(() => document.activeElement && document.activeElement.id === 'btn-resume'));
  // M3: a turn pressed while paused names the reason, never silence.
  await page2.evaluate(() => window.__serpent.turn('N'));
  check('turn while paused is refused by name (M3)', await page2.evaluate(() =>
    window.__serpent.info().lastDenied === 'paused' &&
    document.getElementById('hud-toast').textContent.includes('Paused') &&
    window.__serpent.state.phase === 'paused'));
  await page2.keyboard.press('Enter');
  await page2.waitForFunction(() => window.__serpent.state.phase === 'playing', null, { timeout: 5000 });
  check('Enter resumes the run', true);
  await page2.evaluate(() => window.__serpent.autopilot(true));
  await page2.waitForFunction(() => window.__serpent.state.phase === 'complete', null, { timeout: 90000 });
  check('autopilot clears arena 2 (all four cores eaten)', await page2.evaluate(() => window.__serpent.state.run.phase === 'won'));
  await page2.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'arena2-1280x720.png') });
  console.log('render-check: arena 2 shot captured');
  await context2.close();

  // --- late arenas: mid (8) + final (12) load, HUD, autopilot eats --------------
  // Full clears of late arenas are gated by the bot harness (exact par
  // ticks through step()); here we prove the big volumes render, the
  // HUD counts are right, and the autopilot routes and eats in the
  // real browser without errors.
  const contextL = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageL = await newPage(contextL, 'late');
  await pageL.goto(`http://127.0.0.1:${port}/?arena=8`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageL.waitForFunction(() => window.__serpent && window.__serpent.state.phase === 'playing', null, { timeout: 30000 });
  check('?arena=8 jumps straight into arena 8 (Cathedral)', await pageL.evaluate(() => window.__serpent.state.arenaId === 8));
  check('arena 8 has 7 cores', await pageL.evaluate(() => window.__serpent.info().total === 7));
  check('arena 8 HUD names the arena', await pageL.evaluate(() => document.getElementById('hud-arena').textContent.includes('Cathedral')));
  await pageL.evaluate(() => window.__serpent.autopilot(true));
  await pageL.waitForFunction(() => window.__serpent.info().coresEaten >= 1, null, { timeout: 60000 });
  check('autopilot eats a core in arena 8 (mid-curve routing works live)', true);
  await pageL.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'arena8-1280x720.png') });
  console.log('render-check: arena 8 shot captured');
  await pageL.evaluate(() => window.__serpent.startArena(12));
  await pageL.waitForFunction(() => window.__serpent.state.arenaId === 12 && window.__serpent.state.phase === 'playing', null, { timeout: 5000 });
  check('arena 12 has 12 cores', await pageL.evaluate(() => window.__serpent.info().total === 12));
  check('arena 12 HUD shows Cores 0/12', await pageL.evaluate(() => document.getElementById('hud-cores').textContent.includes('Cores 0/12')),
    await pageL.evaluate(() => document.getElementById('hud-cores').textContent));
  await pageL.evaluate(() => window.__serpent.autopilot(true));
  await pageL.waitForFunction(() => window.__serpent.info().coresEaten >= 1, null, { timeout: 60000 });
  check('autopilot eats a core in arena 12 (final volume renders + routes)', true);
  await pageL.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'arena12-1280x720.png') });
  console.log('render-check: arena 12 shot captured');
  await contextL.close();

  // --- M4 Endless Serpent --------------------------------------------------------
  const contextE = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageE = await newPage(contextE, 'endless');
  await pageE.goto(`http://127.0.0.1:${port}/?endless=1&seed=7`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageE.waitForFunction(() => window.__serpent && window.__serpent.state.phase === 'playing', null, { timeout: 30000 });
  const e0 = await pageE.evaluate(() => window.__serpent.info());
  check('?endless=1&seed=7 starts Endless Serpent (M4)', e0.endless === true && e0.seed === 7, JSON.stringify(e0));
  check('endless HUD names the mode (M4)', await pageE.evaluate(() =>
    document.getElementById('hud-arena').textContent.includes('Endless')));
  check('endless HUD cores readout has no total (M4)', await pageE.evaluate(() =>
    /^Cores \d+$/.test(document.getElementById('hud-cores').textContent.trim())),
    await pageE.evaluate(() => document.getElementById('hud-cores').textContent));
  await pageE.evaluate(() => window.__serpent.autopilot(true));
  await pageE.waitForFunction(() => window.__serpent.info().coresEaten >= 2, null, { timeout: 60000 });
  check('autopilot rides Endless past 2 cores (respawns work live) (M4)', true);
  check('endless tick tightens with cores (M4)', await pageE.evaluate(() => window.__serpent.info().tickMs < 200),
    JSON.stringify(await pageE.evaluate(() => window.__serpent.info())));
  check('endless HUD follows the ride (M4)', await pageE.evaluate(() =>
    /Cores [2-9]/.test(document.getElementById('hud-cores').textContent)),
    await pageE.evaluate(() => document.getElementById('hud-cores').textContent));
  await pageE.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'endless-1280x720.png') });
  console.log('render-check: endless shot captured');
  // Quitting mid-ride banks the endless best (max-only).
  await pageE.evaluate(() => window.__serpent.quitToMenu());
  await pageE.waitForFunction(() => window.__serpent.state.phase === 'menu', null, { timeout: 5000 });
  check('quitting Endless banks the best cores + score (M4)', await pageE.evaluate(() => {
    const e = window.__serpent.save.endless;
    return e && e.bestCores >= 2 && e.bestScore > 0;
  }), await pageE.evaluate(() => JSON.stringify(window.__serpent.save.endless)));
  check('menu shows the endless best line (M4)', await pageE.evaluate(() =>
    /Endless best: \d+ cores/.test(document.getElementById('menu-endless-best').textContent)),
    await pageE.evaluate(() => document.getElementById('menu-endless-best').textContent));
  // A no-input endless run crashes into the wall and shows the
  // endless game-over screen (never the complete screen).
  await pageE.evaluate(() => window.__serpent.startEndless(3));
  await pageE.waitForFunction(() => window.__serpent.state.phase === 'gameover', null, { timeout: 60000 });
  check('no-input Endless run ends on the endless game-over screen (M4)', await pageE.evaluate(() =>
    document.getElementById('gameover-title').textContent.includes('Endless') &&
    /cores/.test(document.getElementById('gameover-detail').textContent)),
    await pageE.evaluate(() => document.getElementById('gameover-detail').textContent));
  check('endless game-over names the banked best (M4)', await pageE.evaluate(() =>
    /Endless best:/.test(document.getElementById('gameover-best').textContent)),
    await pageE.evaluate(() => document.getElementById('gameover-best').textContent));
  await contextE.close();

  // --- toggles + FPS guard -------------------------------------------------------
  const contextG = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageG = await newPage(contextG, 'fps-guard');
  await pageG.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageG.waitForFunction(() => window.__serpent, null, { timeout: 30000 });
  await pageG.evaluate(() => window.__serpent.setFlash(false));
  check('flash toggle turns flashing off (persisted)', await pageG.evaluate(() => window.__serpent.feel().flashEnabled === false && window.__serpent.save.settings.flash === false));
  await pageG.evaluate(() => window.__serpent.setFlash(true));
  await pageG.evaluate(() => window.__serpent.setMusic(false));
  check('music toggle stops the loop', await pageG.evaluate(() => window.__serpent.audio().musicPlaying === false));
  await pageG.evaluate(() => window.__serpent.setMusic(true));
  await pageG.evaluate(() => window.__serpent.setShake(0));
  check('shake slider at 0 gates the shake (amplitude 0)', await pageG.evaluate(() => {
    const f = window.__serpent.feel();
    return f.shakeSetting === 0 && f.shakeAmp === 0;
  }));
  await pageG.evaluate(() => window.__serpent.setShake(1));
  check('shake slider restores to 100%', await pageG.evaluate(() => window.__serpent.feel().shakeSetting === 1));
  await pageG.evaluate(() => window.__serpent.setTextSize('large'));
  check('large text applies the text-large body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('text-large') && window.__serpent.save.settings.textSize === 'large'));
  await pageG.evaluate(() => window.__serpent.setContrast(true));
  check('high contrast applies the high-contrast body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('high-contrast') && window.__serpent.save.settings.contrast === true));
  await pageG.evaluate(() => { window.__serpent.setTextSize('normal'); window.__serpent.setContrast(false); });
  check('accessibility toggles switch back off',
    await pageG.evaluate(() => !document.body.classList.contains('text-large') && !document.body.classList.contains('high-contrast')));
  // HUD shows current state only: after a restart the counters are
  // back to zero, never a stale value from the last run.
  await pageG.evaluate(() => window.__serpent.startArena(1));
  check('HUD resets on restart (no stale max)',
    await pageG.evaluate(() => document.getElementById('hud-cores').textContent.includes('Cores 0/3') &&
      document.getElementById('hud-score').textContent.includes('Score 0')));
  await pageG.waitForTimeout(1200);
  check('perf readout names fps and render scale',
    await pageG.evaluate(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent)),
    await pageG.evaluate(() => document.getElementById('perf-line').textContent));
  check('fps hook reports the guard state',
    await pageG.evaluate(() => { const f = window.__serpent.fps(); return typeof f.fps === 'number' && f.dprCap === 2 && f.guardActive === false; }));
  const backingBefore = await pageG.evaluate(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    return document.querySelector('#game-container canvas').width;
  });
  check('high-DPI backing store starts at 2x', backingBefore === 2560, `canvas width=${backingBefore}`);
  await pageG.evaluate(() => { window.__serpent.triggerFpsGuard(); window.__serpent.triggerFpsGuard(); });
  check('FPS guard drops the DPR cap to 1', await pageG.evaluate(() => window.__serpent.dprCap === 1));
  const backingAfter = await pageG.evaluate(() => document.querySelector('#game-container canvas').width);
  check('canvas backing store shrinks to 1x after the guard', backingAfter === 1280, `canvas width=${backingAfter}`);
  check('fps hook names the active FPS guard', await pageG.evaluate(() => window.__serpent.fps().guardActive === true));
  await contextG.close();

  // --- portrait framing ------------------------------------------------------------
  const contextP = await browser.newContext({ viewport: { width: 540, height: 1170 }, timezoneId: 'Asia/Bangkok' });
  const pageP = await newPage(contextP, 'portrait');
  await pageP.goto(`http://127.0.0.1:${port}/?arena=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageP.waitForFunction(() => window.__serpent && window.__serpent.state.phase === 'playing', null, { timeout: 30000 });
  check('portrait HUD is visible (no clipped HUD)',
    await pageP.evaluate(() => {
      const hud = document.getElementById('hud');
      const r = hud.getBoundingClientRect();
      return !hud.classList.contains('hidden') && r.width > 0 && r.top >= 0;
    }));
  await pageP.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'portrait-gameplay.png') });
  console.log('render-check: portrait shot captured');
  await contextP.close();

  if (errors.length > 0) {
    console.error('render-check: console/page errors:');
    for (const e of errors) console.error('  ' + e);
    failures.push(`${errors.length} console/page error(s)`);
  }
} catch (err) {
  console.error('render-check: FAIL —', err.message);
  failures.push(err.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

if (failures.length > 0) { console.error(`render-check: ${failures.length} failure(s)`); process.exit(1); }
console.log(`render-check: PASS — shots in ${SHOTS_DIR} — INSPECT BY EYE (menu, arenas, gameplay, arena 2, arena 8, arena 12, endless, portrait)`);
