// Headless QA for rx7-drift-garage.html (standalone build). Run: node qa/run.mjs [file.html]
// Uses system Chrome headless via playwright-core (override dir with PW=...), pngjs + pixelmatch.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const NM = process.env.PW || '/Users/nicolas/documents/github/engine/node_modules';
const { chromium } = require(path.join(NM, 'playwright-core'));
const { PNG } = require(path.join(NM, 'pngjs'));
const pixelmatch = require(path.join(NM, 'pixelmatch'));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.resolve(process.argv[2] || path.join(ROOT, 'rx7-drift-garage.html'));
const SHOTS = path.join(ROOT, 'qa', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const URL_ = 'file://' + FILE + '?v=' + Date.now();
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? '✓' : '✗'} ${name.padEnd(34)} ${detail}`); };
const num = (v, d = 2) => (typeof v === 'number' ? +v.toFixed(d) : v);
const angDelta = (a, b) => { let d = ((b - a) % 360 + 540) % 360 - 180; return d; };

const browser = await chromium.launch({
  executablePath: CHROME, headless: true,
  args: ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--force-color-profile=srgb', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const issues = { console: [], pageerrors: [], failed: [] };
async function newPage(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') issues.console.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => issues.pageerrors.push(String(e.stack ?? e)));
  page.on('requestfailed', r => issues.failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) issues.failed.push(`${r.status()} ${r.url()}`); });
  return { ctx, page };
}

const tele = page => page.evaluate(() => window.__game.telemetry());
const wait = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout, polling: 50 });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const place = (page, x, z, h) => page.evaluate(([x, z, h]) => {
  const c = window.__game.car; c.x = x; c.z = z; c.h = h; c.vx = c.vz = c.w = 0; c.steer = 0; c.reversing = false; c.gear = 0;
}, [x, z, h]);
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });

async function pixelDiff(aPath, bPath) {
  const a = PNG.sync.read(fs.readFileSync(aPath)), b = PNG.sync.read(fs.readFileSync(bPath));
  const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
  const out = new PNG({ width: w, height: h });
  const n = pixelmatch(a.data, b.data, out.data, w, h, { threshold: 0.1, includeAA: false, alpha: 1 });
  return { pixels: n, total: w * h };
}

// ------------------------------------------------------------------ desktop pass
{
  const { ctx, page } = await newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const t0 = Date.now();
  await page.goto(URL_);
  await wait(page, () => window.__game?.ready === true, null, 60000);
  check('load', true, `${Date.now() - t0} ms, ${fs.statSync(FILE).size / 1024 | 0} KB`);
  const errs0 = await page.evaluate(() => window.__errors.slice());
  check('console clean at load', errs0.length === 0, JSON.stringify(errs0));
  const gl = await page.evaluate(() => { const gl = window.__game.renderer.getContext(); const d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); });
  console.log('  renderer:', gl);
  await sleep(1200);
  await shot(page, '01_menu');

  // start via real click (gesture -> audio)
  await page.click('#startBtn');
  await wait(page, () => window.__game.telemetry().state === 'play');
  await sleep(1500);
  let t = await tele(page);
  check('audio context running after START', t.audio.ctxState === 'running', `ctx=${t.audio.ctxState} failed=${t.audio.failed}`);
  await shot(page, '02_start');

  // --- steering + weight transfer (open ring area)
  await place(page, 0, 0, Math.PI / 2);
  await page.keyboard.down('ArrowUp');
  await wait(page, () => window.__game.telemetry().kmh >= 35, null, 20000);
  const tA = await tele(page);
  await page.keyboard.down('ArrowLeft');
  await wait(page, () => Math.abs(window.__game.telemetry().steerDeg) > 25, null, 5000);
  await sleep(900);
  const tB = await tele(page);
  await shot(page, '03_turn');
  await page.keyboard.up('ArrowLeft');
  await wait(page, () => Math.abs(window.__game.telemetry().steerDeg) < 2, null, 5000);
  const tC = await tele(page);
  await page.keyboard.up('ArrowUp');
  const dh = angDelta(tA.headingDeg, tB.headingDeg);
  check('steering: left turns left', dh > 25, `heading ${tA.headingDeg}→${tB.headingDeg} (Δ${num(dh, 1)}°) at ${tB.kmh} km/h, steer ${tB.steerDeg}°`);
  check('steering: wheel returns to centre', Math.abs(tC.steerDeg) < 2, `steer ${tB.steerDeg}° → ${tC.steerDeg}°`);
  check('weight transfer: roll in turn', Math.abs(tB.rollDeg) > 1.5, `roll ${tB.rollDeg}° (ay sign ${tB.slipDeg >= 0 ? '+' : '-'}), pitch ${tB.pitchDeg}°`);
  check('weight transfer: pitch under throttle', tA.pitchDeg < -0.5, `pitch ${tA.pitchDeg}° at full throttle`);
  // brake -> nose down
  await page.keyboard.down('ArrowDown');
  await sleep(450);
  const tD = await tele(page);
  await page.keyboard.up('ArrowDown');
  check('weight transfer: pitch under braking', tD.pitchDeg > 1.0, `pitch ${tD.pitchDeg}° at ${tD.kmh} km/h`);
  check('audio: engine gain rises with throttle', tA.audio.engineGain > 0.2, `gain idle→${t?.audio.engineGain} → ${tA.audio.engineGain}`);
  await wait(page, () => window.__game.telemetry().kmh < 3, null, 20000);

  // --- drift: handbrake kick + countersteer catch
  await place(page, 0, 2, Math.PI / 2);
  await page.keyboard.down('ArrowUp');
  await wait(page, () => window.__game.telemetry().kmh >= 42, null, 20000);
  await page.keyboard.down('Space'); await page.keyboard.down('ArrowLeft');
  await sleep(650);
  await page.keyboard.up('Space');
  await sleep(350);
  const d1 = await tele(page);
  await shot(page, '04_drift');
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.down('ArrowRight');
  await sleep(400);
  const d2 = await tele(page);
  await sleep(1200);
  const d3 = await tele(page);
  await shot(page, '05_drift_after');
  await page.keyboard.up('ArrowRight'); await page.keyboard.up('ArrowUp');
  const totalRot = Math.abs(angDelta(d1.headingDeg, d3.headingDeg));
  check('drift: handbrake kicks the tail out', Math.abs(d1.slipDeg) > 12 && d1.kmh > 20, `slip ${d1.slipDeg}° @ ${d1.kmh} km/h, rear ${d1.slipRearDeg}°`);
  check('drift: countersteer catches it', Math.abs(d3.slipDeg) < 8 && d3.kmh > 8, `slip ${d2.slipDeg}° → ${d3.slipDeg}°, ${d3.kmh} km/h, heading ${d1.headingDeg}→${d3.headingDeg}`);
  check('drift: no spin-out', totalRot < 150, `rotation during catch ${num(totalRot, 0)}°`);
  check('drift: score accrues', d1.score + d2.score + d3.score > 0 || d1.runPoints + d2.runPoints + d3.runPoints > 0, `score ${d3.score}, run ${d3.runPoints}, mult ${d3.mult}`);
  check('audio: skid while sliding', d1.audio.skid > 0.1 || d2.audio.skid > 0.1, `skid gain ${d1.audio.skid} / ${d2.audio.skid}`);
  await wait(page, () => window.__game.telemetry().kmh < 3, null, 25000);

  // --- collisions: wall
  await place(page, 18, 0, Math.PI / 2);
  const c0 = (await tele(page)).collisions;
  await page.keyboard.down('ArrowUp');
  await wait(page, c => window.__game.telemetry().collisions > c, c0, 15000).catch(() => {});
  const w1 = await tele(page);
  await sleep(900);
  await page.keyboard.up('ArrowUp');
  const w2 = await tele(page);
  await shot(page, '06_wall');
  check('collision: wall counted + shake', w2.collisions > c0, `collisions ${c0}→${w2.collisions}, shake ${w1.shake}`);
  check('collision: wall contains car', w2.x < 29.8 && w2.x > 28 && w2.kmh < 6, `x=${w2.x} (wall face 31.35, max centre 29.52), ${w2.kmh} km/h`);
  check('audio: impact thump', w2.audioEvents.some(e => e.name === 'thump'), JSON.stringify(w2.audioEvents));

  // --- collision: pillar (offset hit yaws car)
  await place(page, 4.55, 11, Math.PI);
  await page.keyboard.down('ArrowUp');
  const p0 = await tele(page);
  await wait(page, c => window.__game.telemetry().collisions > c, p0.collisions, 15000).catch(() => {});
  await sleep(600);
  await page.keyboard.up('ArrowUp');
  const p1 = await tele(page);
  await shot(page, '07_pillar');
  check('collision: pillar hit yaws car', p1.collisions > p0.collisions && Math.abs(angDelta(p0.headingDeg, p1.headingDeg)) > 4, `heading ${p0.headingDeg}→${p1.headingDeg}, Δ${num(Math.abs(angDelta(p0.headingDeg, p1.headingDeg)), 1)}°`);
  // no penetration: car circles vs pillar (5,5) box hx=hz=0.32
  const pen = await page.evaluate(() => {
    const g = window.__game, c = g.car; let maxPen = 0;
    const fX = Math.sin(c.h), fZ = Math.cos(c.h);
    for (const ob of [[5, 5, 0.32], [-15, 5, 0.32], [5, 15, 0.32], [-15, 15, 0.32], [15, 5, 0.32]]) {
      for (const off of [1.05, -1.05]) {
        const cx = c.x + fX * off, cz = c.z + fZ * off;
        const qx = Math.max(ob[0] - ob[2], Math.min(cx, ob[0] + ob[2])), qz = Math.max(ob[1] - ob[2], Math.min(cz, ob[1] + ob[2]));
        maxPen = Math.max(maxPen, 0.78 - Math.hypot(cx - qx, cz - qz));
      }
    }
    return maxPen;
  });
  check('collision: no pillar penetration', pen < 0.03, `max penetration ${num(pen, 3)} m`);

  // --- cones
  await place(page, -4, 9.4, Math.PI / 2);
  const k0 = await tele(page);
  await page.keyboard.down('ArrowUp');
  await wait(page, () => window.__game.telemetry().conesHit > 0, null, 10000).catch(() => {});
  await sleep(700);
  await page.keyboard.up('ArrowUp');
  const k1 = await tele(page);
  const cone4 = k1.cones.find(c => c.id === 'cone4');
  check('collision: cone knocked once', k1.conesHit === 1 && cone4 && Math.hypot(cone4.x - 0, cone4.z - 9.4) > 1.0, `conesHit ${k0.conesHit}→${k1.conesHit}, cone4 at (${cone4?.x}, ${cone4?.z})`);

  // --- wall scrape (rub, not impact)
  await place(page, -10, 19.2, Math.PI / 2 + 0.09);
  const s0 = await tele(page);
  await page.keyboard.down('ArrowUp');
  let scrapeMax = 0;
  for (let i = 0; i < 30; i++) { await sleep(100); const s = await tele(page); scrapeMax = Math.max(scrapeMax, s.scrapeRaw); if (s.kmh > 25) break; }
  await page.keyboard.up('ArrowDown').catch(() => {});
  await page.keyboard.up('ArrowUp');
  const s1 = await tele(page);
  check('collision: wall rub scrapes', scrapeMax > 0.15, `scrape peak ${scrapeMax}, collisions ${s0.collisions}→${s1.collisions}`);

  // --- restart via R key
  await page.keyboard.press('r');
  await sleep(300);
  const r1 = await tele(page);
  const conesHome = r1.cones.every(c => c.hits === 0);
  check('restart: R key resets car', Math.abs(r1.x + 24) < 0.05 && Math.abs(r1.z - 13) < 0.05 && Math.abs(angDelta(r1.headingDeg, 90)) < 0.5 && r1.speed < 0.1, `pos (${r1.x}, ${r1.z}) heading ${r1.headingDeg} speed ${r1.speed}`);
  check('restart: score/cones/banner reset', r1.score === 0 && r1.collisions === 0 && r1.conesHit === 0 && conesHome && !r1.driftActive, `score ${r1.score}, collisions ${r1.collisions}, conesHit ${r1.conesHit}, cones home ${conesHome}`);
  // restart button + paused restart
  await page.keyboard.down('ArrowUp'); await sleep(600); await page.keyboard.up('ArrowUp');
  await page.click('#restartBtn'); await sleep(200);
  const r2 = await tele(page);
  await page.keyboard.down('ArrowUp'); await sleep(600); await page.keyboard.up('ArrowUp');
  await page.keyboard.press('Escape');
  const paused = await tele(page);
  await page.click('#pRestartBtn'); await sleep(300);
  const r3 = await tele(page);
  check('restart: button + pause-menu path', r2.speed < 0.1 && paused.state === 'paused' && r3.state === 'play' && r3.speed < 0.1 && Math.abs(r3.z - 13) < 0.1, `btn speed ${r2.speed}; paused=${paused.state}; after pause-restart state=${r3.state} speed=${r3.speed}`);
  // restart spam
  for (let i = 0; i < 15; i++) await page.keyboard.press('r');
  await sleep(300);
  const r4 = await tele(page);
  check('restart: spam is clean', r4.state === 'play' && isFinite(r4.x) && r4.kmh === 0, `state ${r4.state}, x ${r4.x}`);

  // --- mute
  await page.click('#muteBtn'); await sleep(250);
  const m1 = await tele(page);
  const m1ui = await page.evaluate(() => ({ off: document.getElementById('muteBtn').classList.contains('off'), pressed: document.getElementById('muteBtn').getAttribute('aria-pressed'), on: !document.getElementById('icoSoundOn').classList.contains('hidden'), offIcon: !document.getElementById('icoSoundOff').classList.contains('hidden') }));
  await page.keyboard.press('m'); await sleep(250);
  const m2 = await tele(page);
  await page.keyboard.press('m'); await sleep(250);
  const m3 = await tele(page);
  check('mute: button / M key / master gain', m1.muted && m1.audio.master < 0.02 && !m2.muted && m2.audio.master > 0.8 && m3.muted, `muted ${m1.muted} master ${m1.audio.master} → ${m2.muted} ${m2.audio.master} → ${m3.muted}`);
  check('mute: aria + icon swap', m1ui.off && m1ui.pressed === 'true' && !m1ui.on && m1ui.offIcon, JSON.stringify(m1ui));
  // persistence across reload
  await page.reload(); await wait(page, () => window.__game?.ready === true, null, 60000);
  const m4 = await tele(page);
  const m4ui = await page.evaluate(() => document.getElementById('muteBtn').classList.contains('off'));
  check('mute: persists across reload', m4.muted && m4ui, `muted=${m4.muted} btn.off=${m4ui}`);
  await page.keyboard.press('m'); // leave unmuted

  // --- flicker: settled frames must be byte/pixel identical
  await page.click('#startBtn').catch(() => {});
  await wait(page, () => window.__game.telemetry().state === 'play');
  await sleep(2500);
  const frames = [];
  for (let i = 0; i < 8; i++) { const f = path.join(SHOTS, `fl_${i}.png`); await page.screenshot({ path: f }); frames.push(f); await sleep(150); }
  let maxPx = 0, maxFrac = 0;
  for (let i = 1; i < frames.length; i++) { const d = await pixelDiff(frames[i - 1], frames[i]); maxPx = Math.max(maxPx, d.pixels); maxFrac = Math.max(maxFrac, d.pixels / d.total); }
  // extra static angles via frozen camera
  const angles = [[0, 2.9, -20, 0, 0.5, 0], [28, 2.6, 20, -20, 0.5, 0], [0, 2.0, 0.001, 0, 0.0, 12]];
  let maxAng = 0;
  for (const [i, a] of angles.entries()) {
    await page.evaluate(([x, y, z, lx, ly, lz]) => { const g = window.__game; g.pauseGame(); g.camera.position.set(x, y, z); g.camera.lookAt(lx, ly, lz); g.camera.fov = 62; g.camera.updateProjectionMatrix(); g.render(); }, a);
    await sleep(300);
    const fs2 = [];
    for (let k = 0; k < 3; k++) { const f = path.join(SHOTS, `ang${i}_${k}.png`); await page.screenshot({ path: f }); fs2.push(f); }
    await shot(page, `08_angle${i}`);
    for (let k = 1; k < 3; k++) { const d = await pixelDiff(fs2[k - 1], fs2[k]); maxAng = Math.max(maxAng, d.pixels / d.total); }
  }
  await page.evaluate(() => window.__game.resumeGame());
  check('flicker: settled gameplay frames', maxFrac < 0.0005, `max diff ${maxPx} px (${(maxFrac * 100).toFixed(4)}%) over 8 frames`);
  check('flicker: static overview angles', maxAng < 0.0005, `max diff ${(maxAng * 100).toFixed(4)}% (3 angles × 3 frames)`);

  // --- performance + console
  const stats = await page.evaluate(() => { const g = window.__game; g.renderer.info.autoReset = false; g.renderer.info.reset(); g.render(); const s = g.stats(); g.renderer.info.autoReset = true; return s; });
  await sleep(2000);
  const perf = await tele(page);
  check('performance: draw calls / fps', stats.calls < 400 && perf.fps > 20, `${stats.calls} calls, ${stats.tris} tris, ${perf.fps} fps (headless)`);
  // NaN robustness
  await page.evaluate(() => { window.__game.car.vx = NaN; });
  await sleep(300);
  const nan = await tele(page);
  const errsEnd = await page.evaluate(() => window.__errors.slice());
  check('robustness: NaN self-reset', Math.abs(nan.x + 24) < 0.05 && nan.speed < 0.1, `x=${nan.x}, errors: ${JSON.stringify(errsEnd)}`);
  // blur clears keys
  await page.keyboard.down('ArrowUp'); await sleep(100);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const keysAfter = await page.evaluate(() => { const k = window.__game.car; return k.speed; });
  await page.keyboard.up('ArrowUp');
  await sleep(600);
  const bl = await tele(page);
  check('robustness: blur releases keys', bl.kmh < keysAfter * 3.6 + 0.1, `speed after blur ${bl.kmh} km/h`);
  const realErrors = errsEnd.filter(e => !e.includes('physics NaN'));
  check('console clean (whole run)', issues.pageerrors.length === 0 && realErrors.length === 0 && issues.failed.length === 0, `pageerrors ${issues.pageerrors.length}, console ${JSON.stringify(issues.console.slice(0, 5))}, failed ${issues.failed.length}, game errors ${realErrors.length}`);
  await ctx.close();
}

// ------------------------------------------------------------------ narrow / touch pass
for (const [label, vp] of [['portrait', { width: 390, height: 844 }], ['small', { width: 540, height: 720 }]]) {
  const { ctx, page } = await newPage({ viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL_);
  await wait(page, () => window.__game?.ready === true, null, 60000);
  await sleep(800);
  await shot(page, `09_${label}_menu`);
  await page.tap('#startBtn');
  await wait(page, () => window.__game.telemetry().state === 'play');
  await sleep(1200);
  const t = await tele(page);
  const layout = await page.evaluate(() => {
    const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, vis: getComputedStyle(document.querySelector(s)).display !== 'none' && getComputedStyle(document.querySelector(s)).visibility !== 'hidden' }; };
    const inter = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const els = { speedo: r('#speedo'), score: r('#scorebox'), btnbar: r('#btnbar'), tl: r('.tgroup.tleft'), tr: r('.tgroup.tright') };
    const btns = [...document.querySelectorAll('#touch .tbtn')].map(b => { const q = b.getBoundingClientRect(); return { k: b.dataset.k, l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height }; });
    const W = innerWidth, H = innerHeight;
    return {
      W, H, touch: document.body.classList.contains('touch'), scrollW: document.scrollingElement.scrollWidth,
      els, btns,
      overlaps: [['speedo', 'score'], ['speedo', 'btnbar'], ['score', 'btnbar'], ['tl', 'tr'], ['tl', 'speedo'], ['tr', 'speedo']].filter(([a, b]) => inter(els[a], els[b])).map(([a, b]) => a + '×' + b),
      btnOverlap: btns.some((a, i) => btns.some((b, j) => j > i && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b)),
      inView: btns.every(b => b.l >= 0 && b.t >= 0 && b.r <= W && b.b <= H && b.w >= 40 && b.h >= 40),
      hudInView: Object.values(els).every(e => e.vis ? (e.l >= 0 && e.t >= 0 && e.r <= W + 0.5 && e.b <= H) : true),
    };
  });
  // touch gas via pointer events on the real button
  await page.locator('#touch .tbtn.gas').dispatchEvent('pointerdown');
  await wait(page, () => window.__game.telemetry().kmh > 6, null, 10000).catch(() => {});
  const tg = await tele(page);
  await page.locator('#touch .tbtn.gas').dispatchEvent('pointerup');
  await page.locator('#touch .tbtn[data-k=left]').dispatchEvent('pointerdown');
  await wait(page, () => window.__game.telemetry().steerDeg > 15, null, 5000).catch(() => {});
  const ts = await tele(page);
  await page.locator('#touch .tbtn[data-k=left]').dispatchEvent('pointerup');
  await sleep(2500);
  await shot(page, `10_${label}_play`);
  const errs = await page.evaluate(() => window.__errors.slice());
  check(`narrow ${label}: touch mode`, layout.touch && t.touchMode, `${vp.width}×${vp.height}, body.touch=${layout.touch}`);
  check(`narrow ${label}: no horizontal overflow`, layout.scrollW <= vp.width, `scrollWidth ${layout.scrollW}`);
  check(`narrow ${label}: 5 buttons in view, no overlaps`, layout.inView && !layout.btnOverlap && layout.overlaps.length === 0 && layout.hudInView, `btns ${layout.btns.map(b => `${b.k}:${b.w | 0}px`).join(' ')}; overlaps ${JSON.stringify(layout.overlaps)}; hudInview ${layout.hudInView}`);
  check(`narrow ${label}: touch controls drive`, tg.kmh > 5 && ts.steerDeg > 15, `gas → ${tg.kmh} km/h, left → steer ${ts.steerDeg}°`);
  check(`narrow ${label}: console clean`, errs.length === 0, JSON.stringify(errs));
  await ctx.close();
}

await browser.close();
fs.writeFileSync(path.join(ROOT, 'qa', 'results.json'), JSON.stringify({ file: FILE, date: new Date().toISOString(), results, issues }, null, 2));
const pass = results.filter(r => r.ok).length;
console.log(`\n${pass}/${results.length} checks passed → qa/results.json, screenshots in qa/shots/`);
process.exit(pass === results.length ? 0 : 1);
