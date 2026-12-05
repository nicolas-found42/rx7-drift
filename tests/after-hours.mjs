import assert from 'node:assert/strict';
import {access, copyFile, mkdir, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import vm from 'node:vm';
import { DriftPhysics } from '../src/physics.ts';
import { CornerLesson, DriftChain } from '../src/rules.ts';
import { installReplayClock } from './replay.mjs';

const target = fileURLToPath(new URL('../index.html', import.meta.url));
const [command, baseline, output] = process.argv.slice(2);
const tick = 1 / 120;
const approach = [[270,1,0],[28,1,-1],[41,1,-1,true],[35,1,1]];
const exit = [[80,0,0,false,1],[216,0,0]];
const report = (name, value) => process.stdout.write(JSON.stringify({name,...value}) + "\n");
const lessonPosition = (x,z) => ({x,z,forwardSpeed:8,contacted:false});
const boxCenter = box => ({x:box.x+box.width/2,y:box.y+box.height/2});
const intersects = (a,b) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;

function scripts(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
}
function fixed(chain, count, car, handbrake = false) {
  const events = [];
  for (let i = 0; i < count; i++) {
    chain.step(tick, car, handbrake);
    if (chain.event) {
      events.push({event:chain.event,banked:chain.banked});
    }
  }
  return events;
}
function rules(html, stock, fresh) {
  for (const script of scripts(html)) {
    new vm.Script(script);
  }
  const slide = {speed:8,forwardSpeed:7.6,slipAngle:.31,yawRate:.5,skid:.65,contacted:false};
  const settled = {...slide,forwardSpeed:8,slipAngle:.025,yawRate:.10,skid:0};
  const chain = new DriftChain();
  fixed(chain, 48, slide);
  assert(chain.points > 0);
  const results = fixed(chain, 180, settled);
  assert.equal(results.length, 1);
  assert.equal(results[0].event, 'banked');
  assert(results[0].banked > 0);
  report('clean candidate banks once', results[0]);

  chain.reset();
  fixed(chain, 40, slide);
  fixed(chain, 50, settled);
  assert(chain.points > 0);
  fixed(chain, 40, {...slide,slipAngle:-.31});
  assert.equal(fixed(chain, 180, settled)[0].event, 'banked');

  const invalids = {
    'stopped sideways exit': {...settled,speed:.3,forwardSpeed:.1,slipAngle:.61},
    'stationary exit': {...settled,speed:0,forwardSpeed:0},
    'spinning exit': {...slide,slipAngle:1.31},
    'reverse exit': {...slide,forwardSpeed:-7.6},
    'brake held during exit': settled,
  };
  for (const [name, bad] of Object.entries(invalids)) {
    chain.reset();
    fixed(chain, 48, slide);
    const events = fixed(chain, 180, bad, name === 'brake held during exit');
    assert.equal(chain.points, 0);
    assert.equal(events.some(event => event.banked), false);
    report(name, {events});
  }
  chain.reset();
  fixed(chain, 20, slide);
  const impact = fixed(chain, 1, {...slide,contacted:true})[0];
  assert.equal(impact.event, 'contact-lost');
  assert.equal(chain.points, 0);
  assert.deepEqual(fixed(chain, 240, slide), []);
  assert.equal(chain.points, 0);
  assert.equal(chain.recovering, true);
  fixed(chain, 32, settled);
  assert.equal(chain.recovering, false);
  fixed(chain, 30, slide);
  assert(fixed(chain, 180, settled)[0].banked > 0);
  report('wall rebound excluded and later clean slide banks', {impact, reboundPoints:0});

  const scenario = [[30,1,1,0],[42,1,1,1],[42,1,1,0],[42,1,-1,0],[60,0,0,0]];
  const historical = vm.createContext({});
  vm.runInContext(scripts(stock).find(script => script.includes('class DriftPhysics')), historical);
  const catchAngle = Physics => {
    const p = new Physics();
    p.vz = 12;
    for (const [ticks,throttle,steer,handbrake] of scenario) {
      for (let i=0;i<ticks;i++) {
        p.update(tick,{throttle,steer,handbrake:!!handbrake});
      }
    }
    return Math.abs(p.slipAngle)*180/Math.PI;
  };
  const before = catchAngle(historical.DriftPhysics), after = catchAngle(DriftPhysics);
  assert(after < before * .8);
  report('matched late catch', {before,after});

  if (fresh) {
    chain.reset();
    fixed(chain, 48, slide);
    assert.equal(fixed(chain,168,{...settled,yawRate:.51})[0]?.event,'unsettled');
    const lesson = new CornerLesson();
    lesson.step(lessonPosition(-15,-16),chain);
    lesson.step(lessonPosition(-15,-20),chain);
    assert.equal(lesson.stage,'entry');
    lesson.step(lessonPosition(-15,-16),chain);
    assert.equal(lesson.stage,'slide');
    lesson.step(lessonPosition(-15,-20),chain);
    lesson.step({...lessonPosition(-16,-12),contacted:true},chain);
    assert.equal(lesson.stage,'contact');
    report('fresh reverse-gate and angular recovery boundaries', {stage:lesson.stage});
  }
}

async function chromiumBrowser() {
  let pw;
  if (process.env.PLAYWRIGHT_MODULE) {
    pw = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
  } else {
    try { pw = await import('playwright-core'); }
    catch { pw = await import('playwright'); }
  }
  return pw.chromium.launch({
    headless:true,
    executablePath:process.env.CHROME_PATH,
    args:process.platform === 'darwin' ?
      ['--use-angle=metal','--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader','--use-angle=swiftshader'],
  });
}
async function open(browser, file, options = {}, deterministic = false, beforeLoad) {
  const page = await browser.newPage({offline:true,viewport:{width:1280,height:720},...options});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (deterministic) {
    await page.addInitScript(installReplayClock);
  }
  if (beforeLoad) {
    await page.addInitScript(beforeLoad);
  }
  await page.goto(pathToFileURL(resolve(file)).href);
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(() => window.__garage?.ready),true);
  return page;
}
const state = page => page.evaluate(() => window.__garage.state);
const waitForDriving = page => page.waitForFunction(() => !window.__garage.state.paused,undefined,{polling:25});
const nextPaints = page => page.evaluate(() => new Promise(done => {
  requestAnimationFrame(() => requestAnimationFrame(done));
}));
function play(page, stages, cadence = 2) {
  return page.evaluate(({ stages, cadence }) => {
    const garage = window.__garage;
    for (const [ticks, throttle, steer, handbrake = false, brake = 0] of stages) {
      const controls = { throttle, steer, handbrake, brake };
      if (garage.step) {
        garage.step(ticks / 120, controls); // Historical build.
      } else {
        window.garageReplay.drive(ticks, controls, cadence);
      }
    }
    if (garage.render) {
      garage.render();
    } else if (!stages.length) {
      window.garageReplay.frame();
    }
    return garage.state;
  }, { stages, cadence });
}
async function confirmRestart(page) {
  await page.keyboard.press('r');
  await page.getByRole('button',{name:'Restart run'}).click();
  await waitForDriving(page);
}
async function keyboard(page, catchSeconds = .29) {
  const wait = async seconds => {
    const target = (await state(page)).elapsed + seconds;
    await page.waitForFunction(end => window.__garage.state.elapsed >= end,target,{timeout:6000});
  };
  await page.keyboard.down('w'); await wait(2.25);
  await page.keyboard.down('d'); await wait(.23);
  await page.keyboard.down('Space'); await wait(.34);
  await page.keyboard.up('Space'); await page.keyboard.up('d');
  await page.keyboard.down('a'); await wait(catchSeconds); await page.keyboard.up('a');
  await page.keyboard.up('w');
  await page.keyboard.down('s'); await wait(.67); await page.keyboard.up('s');
  await page.waitForFunction(() => window.__garage.state.sessionScore > 0,undefined,{timeout:6000});
  return state(page);
}
async function browserCases(browser, fresh) {
  const page = await open(browser,target);
  await page.keyboard.down('w'); await page.waitForTimeout(180); await page.keyboard.up('w');
  assert.equal((await state(page)).physics.speed,0);
  await page.locator('#start').focus(); await page.keyboard.press('Space');
  assert.equal((await state(page)).running,true);
  const bank = await keyboard(page);
  assert.equal(bank.physics.collisions,0);
  assert(bank.sessionScore>0);
  assert.equal(bank.sessionScore,bank.best);
  const bankStatus = page.locator('#bankStatus');
  assert.equal(await bankStatus.getAttribute('role'),'status');
  const points = bank.sessionScore === 1 ? 'point' : 'points';
  assert.equal(await bankStatus.textContent(),`${bank.sessionScore} ${points} banked. Score ${bank.sessionScore}.`);
  report('public keyboard bank', {score:bank.sessionScore,hits:bank.physics.collisions,slip:bank.physics.slipAngle});
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#resume').evaluate(el => el === document.activeElement),true);
  await page.locator('#switchMode').focus(); await page.keyboard.press('Tab');
  assert.equal(await page.locator('.driving-help summary').evaluate(el => el === document.activeElement),true);
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#closeModal').evaluate(el => el === document.activeElement),true);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator('.driving-help summary').evaluate(el => el === document.activeElement),true);
  await page.locator('#resume').focus(); await page.keyboard.press('Space');
  assert.equal((await state(page)).paused,false);
  await page.locator('#help').focus(); await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#help').evaluate(el => el === document.activeElement),true);
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.__garage.state.input.throttle === 1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.down('w'); // Playwright emits a repeat while the key is held.
  await nextPaints(page);
  assert.equal((await state(page)).input.throttle,0);
  await page.keyboard.up('w');
  await page.keyboard.down('w'); await page.keyboard.down('ArrowUp'); await page.keyboard.up('w');
  await page.waitForFunction(() => window.__garage.state.input.throttle === 1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal((await state(page)).paused,true);
  assert.equal((await state(page)).input.throttle,0);
  await page.keyboard.up('ArrowUp');
  await page.reload();
  assert.equal((await state(page)).best,bank.best);
  assert.equal((await state(page)).sessionScore,0);
  report('pause then repeat requires a fresh press; aliases and blur still work', {repeatThrottle:0,aliasThrottle:1,blurThrottle:0});
  report('offline startup, keyboard focus and reload', {best:bank.best,focusRestored:true});

  await page.getByRole('button',{name:/Enter the garage/i}).click();
  const failed = await page.evaluate(() => {
    const garage = window.__garage;
    const gl = garage.renderer.getContext();
    gl.getExtension('WEBGL_lose_context').loseContext();
    return gl.isContextLost();
  });
  assert.equal(failed,true);
  await page.getByRole('button',{name:'Reload game'}).waitFor();
  assert.equal(await page.locator('#reload').evaluate(el => el === document.activeElement),true);
  const frozen = (await state(page)).elapsed;
  await page.keyboard.press('Escape');
  await page.keyboard.down('w');
  await nextPaints(page);
  assert.equal((await state(page)).paused,true);
  assert.equal((await state(page)).elapsed,frozen);
  await page.keyboard.up('w');
  await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')]);
  assert.equal(await page.locator('#start').isVisible(),true);
  assert.equal((await state(page)).best,bank.best);
  report('real WebGL loss freezes session, reload is focused and restores the game', {lost:failed,elapsedAfterLoss:0,bestAfterReload:bank.best});
  await page.close();

  const sim = await open(browser,target,{},true);
  await sim.locator('#practiceStart').click();
  assert.equal(await sim.locator('#bestLabel').textContent(),'FREE RUN BEST');
  const route = await sim.evaluate(() => {
    const garage = window.__garage;
    const ctx = document.querySelector('#map').getContext('2d');
    const result = {};
    let exitStart;
    const point = (x,y) => {
      const p = new DOMPoint(x,y).matrixTransform(ctx.getTransform());
      return {x:p.x,y:p.y};
    };
    const {fillRect,moveTo,lineTo} = ctx;
    ctx.fillRect = function(x,y,width,height) {
      const gate = this.fillStyle === '#ffe1a4' ? 'entry' :
        this.fillStyle.startsWith('rgba(249, 196, 102,') ? 'slide' : null;
      if (gate) {
        result[gate] = point(x+width/2,y+height/2);
      }
      return fillRect.call(this,x,y,width,height);
    };
    ctx.moveTo = function(x,y) {
      if (this.strokeStyle === '#d7f796' && this.getLineDash().length) {
        exitStart = x;
      }
      if (this.fillStyle === '#ff694e') {
        result.car = point(0,0);
        result.nose = point(x,y);
      }
      return moveTo.call(this,x,y);
    };
    ctx.lineTo = function(x,y) {
      if (this.strokeStyle === '#d7f796' && this.getLineDash().length) {
        result.exit = point((exitStart+x)/2,y);
      }
      return lineTo.call(this,x,y);
    };
    window.garageReplay.frame();
    const spawn = {...result};
    garage.physics.heading = Math.PI / 2;
    window.garageReplay.drive(7);
    garage.physics.heading = 0;
    return {spawn,turned:result.nose};
  });
  const {car, nose, entry, slide, exit:exitGate} = route.spawn;
  assert(car.y > nose.y && nose.y > entry.y && entry.y > slide.y && slide.y > exitGate.y);
  assert(Math.abs(car.x-entry.x)<1e-6);
  assert(route.turned.x < car.x && Math.abs(route.turned.y-car.y)<1e-6);
  assert.equal(await sim.locator('.map-legend').innerText(),'Turn in\nGrip exit');
  report('practice minimap draws the car toward entry, slide, then exit', route);
  const grip = await play(sim,[[510,1,0]]);
  assert.equal(grip.lesson,'missed-slide');
  assert.match(await sim.locator('#lessonStatus').textContent(),/tap Space/);
  assert.equal(grip.sessionScore,0);
  await sim.keyboard.press('r');
  const before = await play(sim,approach);
  assert.equal(before.lesson,'exit');
  assert(before.chain > 0);
  const pass = await play(sim,exit);
  assert.equal(pass.lesson,'complete');
  assert(pass.sessionScore>0);
  assert.equal(pass.physics.collisions,0);
  assert.equal(pass.best,0);
  report('practice clean completion and separate best', {grip:grip.lesson,clean:pass.lesson,score:pass.sessionScore,best:pass.best});
  await sim.keyboard.press('r');
  assert.equal(await sim.locator('#restartDialog').isVisible(),true);
  assert.equal((await state(sim)).sessionScore,pass.sessionScore);
  await sim.keyboard.press('Escape');
  await waitForDriving(sim);
  assert.equal((await state(sim)).sessionScore,pass.sessionScore);
  await sim.keyboard.press('Escape');
  await sim.locator('#switchMode').click();
  assert.equal((await state(sim)).sessionScore,0);
  assert.equal(await sim.locator('#bestLabel').textContent(),'PERSONAL BEST');
  await play(sim,[[48,1,0]]);
  const freeRun = await state(sim);
  await sim.keyboard.press('Escape');
  await sim.locator('#switchMode').click();
  const practiceRun = await state(sim);
  assert.equal(practiceRun.sessionScore,pass.sessionScore);
  assert.equal(practiceRun.elapsed,pass.elapsed);
  assert.deepEqual(practiceRun.physics,pass.physics);
  assert.equal(practiceRun.lesson,pass.lesson);
  await sim.keyboard.press('Escape');
  await sim.locator('#switchMode').click();
  assert.deepEqual((await state(sim)).physics,freeRun.physics);
  await confirmRestart(sim);
  await sim.keyboard.press('Escape');
  await sim.locator('#switchMode').click();
  await confirmRestart(sim);
  assert.equal((await state(sim)).lesson,'entry');
  report('mode switches preserve each run and restart can be cancelled', {practiceScore:practiceRun.sessionScore});
  const hit = await play(sim,[[1050,1,0]]);
  assert.equal(hit.lesson,'missed-slide');
  assert(hit.physics.collisions>0);
  assert.equal(hit.sessionScore,0);

  await sim.keyboard.press('Escape'); await sim.locator('#switchMode').click();
  await play(sim,approach);
  const wall = await sim.evaluate(() => {
    const g = window.__garage;
    const pendingBefore = g.state.chain;
    const p = g.physics;
    Object.assign(p,{x:-36.1,z:9,heading:-.16,vx:-8,vz:9,_hitCooldown:.2});
    window.garageReplay.drive(5);
    return {pendingBefore, after:g.state, toast:document.querySelector('#toast').textContent};
  });
  assert(wall.pendingBefore>0);
  assert.equal(wall.after.physics.collisions,0);
  assert.equal(wall.after.chain,0);
  assert.equal(wall.after.recovering,true);
  assert.equal(wall.toast,'CONTACT · CHAIN LOST');
  const bounce = await play(sim,[[240,0,0]]);
  assert.equal(bounce.sessionScore,0);
  assert.equal(bounce.chain,0);
  report('actual wall collision inside hit cooldown', {before:wall.pendingBefore,after:wall.after.chain,hits:wall.after.physics.collisions,scoreAfterRebound:bounce.sessionScore,toast:wall.toast});
  if (fresh) {
    await confirmRestart(sim);
    const clean = await play(sim,[...approach,...exit]);
    const contact = await sim.evaluate(() => {
      const g = window.__garage;
      Object.assign(g.physics,{x:-37.2,z:19,heading:0,vx:-7,vz:6});
      window.garageReplay.drive(5);
      return {score:g.state.sessionScore,toast:document.querySelector('#toast').textContent};
    });
    assert.equal(contact.score,clean.sessionScore);
    assert.equal(contact.toast,'CONTACT');
    await sim.keyboard.press('Escape'); await sim.locator('#switchMode').click();
    await sim.keyboard.press('r');
    const failure = await sim.evaluate(() => {
      const g = window.__garage;
      window.garageReplay.drive(1);
      Object.assign(g.physics,{x:-37.2,z:-20,heading:0,vx:-7,vz:5});
      window.garageReplay.drive(5);
      return g.state.lesson;
    });
    assert.equal(failure,'contact');
    report('fresh prior bank and contact-specific lesson', {preserved:contact.score,toast:contact.toast,lesson:failure});
  }
  await sim.close();

  const touch = await open(browser,target,{hasTouch:true,isMobile:true,viewport:{width:320,height:568}});
  await touch.locator('#start').tap();
  const session = await touch.context().newCDPSession(touch);
  const gas = await touch.locator('[data-control=throttle]').boundingBox();
  const right = await touch.locator('[data-control=right]').boundingBox();
  const hand = await touch.locator('[data-control=handbrake]').boundingBox();
  assert(right.x+right.width<hand.x);
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[boxCenter(gas),boxCenter(right)]});
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 1 && window.__garage.state.input.steer === -1);
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 0 && window.__garage.state.input.steer === 0);
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[boxCenter(gas),boxCenter(right)]});
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 1 && window.__garage.state.input.steer === -1);
  await session.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 0 && window.__garage.state.input.steer === 0);
  assert.equal(await touch.locator('.garage-label').isVisible(),false);
  const gasPedal = touch.getByRole('button',{name:'Gas',exact:true});
  await gasPedal.focus();
  await touch.keyboard.down('Space');
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 1);
  await touch.keyboard.up('Space');
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 0);
  await gasPedal.evaluate(button => button.click());
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 1);
  assert.equal(await gasPedal.getAttribute('aria-pressed'),'true');
  await touch.keyboard.press('Escape');
  assert.equal((await state(touch)).input.throttle,0);
  assert.equal(await touch.locator('[data-control="throttle"]').getAttribute('aria-pressed'),'false');
  await touch.keyboard.press('Escape');
  await session.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});
  assert.equal(await touch.evaluate(() => visualViewport.scale),2);
  await session.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});
  await touch.getByRole('button',{name:'Look around',exact:true}).tap();
  await touch.getByRole('button',{name:'Look right',exact:true}).tap();
  assert.equal((await state(touch)).orbitYaw,-Math.PI/4);
  await touch.getByRole('button',{name:'Center view',exact:true}).tap();
  assert.equal((await state(touch)).orbitYaw,0);
  report('320px touch chord releases both controls on lift and cancellation', {steerCenter:boxCenter(right),gap:hand.x-(right.x+right.width)});
  await touch.close();

  for (const [width,height] of [[320,240],[568,320]]) {
    const compact = await open(browser,target,{hasTouch:true,isMobile:true,viewport:{width,height}},true);
    await compact.locator('#practiceStart').tap();
    const active = await play(compact,approach);
    assert(active.chain > 0);
    assert.equal(active.lesson,'exit');
    await compact.keyboard.press('c');
    assert.equal(await compact.locator('#toast').textContent(),'WIDE CAMERA');
    const boxes = await compact.evaluate(() => {
      const hudSelectors = {
        session: '.session',
        dash: '#dash',
        speedUnit: '#dash .unit',
        slip: '#dash .slip',
        lesson: '#lessonStatus',
        chain: '#chain',
        toast: '#toast',
      };
      const hud = Object.fromEntries(Object.entries(hudSelectors).map(([name, selector]) => [
        name, document.querySelector(selector).getBoundingClientRect().toJSON(),
      ]));
      return {
        ...hud,
        controls: Array.from(document.querySelectorAll('[data-control]'), el => el.getBoundingClientRect().toJSON()),
        toolButtons: Array.from(document.querySelectorAll('.tool'), el => el.getBoundingClientRect().toJSON()),
      };
    });
    assert(!boxes.controls.some(button => [boxes.lesson,boxes.chain,boxes.toast,boxes.dash].some(hud => intersects(button,hud))));
    assert(!intersects(boxes.chain,boxes.toast));
    assert(!intersects(boxes.session,boxes.dash));
    assert(!intersects(boxes.session,boxes.lesson));
    assert(!intersects(boxes.dash,boxes.lesson));
    assert(!intersects(boxes.speedUnit,boxes.slip));
    assert([...boxes.toolButtons,...boxes.controls].every(b => b.width >= 44 && b.height >= 44));
    await compact.locator('#help').tap();
    await compact.locator('#resume').tap();
    assert.equal((await state(compact)).paused,false);
    await compact.close();
    report('short touch practice keeps feedback clear of pedals, with working pause and resume', {width,height,chainBottom:boxes.chain.bottom,pedalsTop:Math.min(...boxes.controls.map(b=>b.top))});
  }

  const camera = await open(browser,target);
  await camera.locator('#start').click();
  await camera.keyboard.press('Control+c');
  assert.equal((await state(camera)).cameraMode,0);
  await camera.keyboard.press('Alt+c');
  assert.equal((await state(camera)).cameraMode,0);
  await camera.keyboard.press('c');
  await camera.locator('#look').focus();
  await camera.keyboard.press('Enter');
  await camera.keyboard.press('Tab');
  assert.equal(await camera.evaluate(() => document.activeElement.dataset.look),'left');
  await camera.keyboard.press('c');
  assert.equal((await state(camera)).cameraMode,2);
  assert.equal(await camera.locator('#lookControls').isVisible(),false);
  assert.equal(await camera.evaluate(() => document.activeElement.id),'camera');
  await camera.keyboard.press('c');
  await camera.locator('#look').focus();
  await camera.keyboard.press('Enter');
  await camera.keyboard.press('Tab');
  await camera.evaluate(() => window.dispatchEvent(new Event('blur')));
  await camera.keyboard.press('Escape');
  assert.equal(await camera.evaluate(() => document.activeElement.id),'look');
  await camera.keyboard.press('Enter');
  await camera.keyboard.press('Tab');
  await camera.keyboard.press('Enter');
  assert.equal((await state(camera)).orbitYaw,Math.PI/4);
  await camera.keyboard.press('Escape');
  assert.equal((await state(camera)).paused,false);
  await camera.locator('#look').click();
  await camera.getByRole('button',{name:'Center view',exact:true}).click();
  await camera.keyboard.press('Escape');
  for (const mode of [0,1,2]) {
    await camera.mouse.move(600,400); await camera.mouse.down(); await camera.mouse.move(780,405,{steps:5});
    const dragged = await state(camera);
    assert.equal(dragged.cameraMode,mode);
    if (mode !== 2) {
      assert(Math.abs(dragged.orbitYaw)>1);
    } else {
      assert.equal(dragged.orbitYaw,0);
    }
    if (fresh && mode === 1) {
      await camera.locator('#view').dispatchEvent('pointercancel',{pointerId:1});
    }
    await camera.mouse.up();
    await camera.waitForFunction(() => Math.abs(window.__garage.state.orbitYaw)<.06,undefined,{timeout:3000});
    await camera.keyboard.press('c');
  }
  report('chase and wide orbit recenter, bonnet stays fixed', {modes:[0,1,2]});
  await camera.close();

  const keyboardSettings = await open(browser,target,{},true);
  await keyboardSettings.keyboard.press('Enter');
  await keyboardSettings.keyboard.press('Escape');
  const summary = keyboardSettings.locator('.driving-help summary');
  await summary.focus();
  await keyboardSettings.keyboard.press('Space');
  await keyboardSettings.keyboard.press('Tab');
  const letters = keyboardSettings.getByRole('checkbox',{name:'Enable letter shortcuts'});
  assert.equal(await letters.evaluate(el => el === document.activeElement),true);
  await keyboardSettings.keyboard.press('Space');
  assert.equal(await letters.isChecked(),false);
  await keyboardSettings.keyboard.press('Tab');
  assert.equal(await keyboardSettings.evaluate(() => document.activeElement.id),'closeModal');
  await keyboardSettings.keyboard.press('Shift+Tab');
  assert.equal(await letters.evaluate(el => el === document.activeElement),true);
  await keyboardSettings.keyboard.press('Escape');
  await keyboardSettings.keyboard.press('c');
  await keyboardSettings.keyboard.press('m');
  await keyboardSettings.keyboard.press('r');
  const withLettersOff = await state(keyboardSettings);
  assert.equal(withLettersOff.cameraMode,0);
  assert.equal(withLettersOff.muted,false);
  assert.equal(await keyboardSettings.locator('#restartDialog').isVisible(),false);
  await keyboardSettings.keyboard.down('w');
  await keyboardSettings.evaluate(() => window.garageReplay.frame(2));
  assert.equal((await state(keyboardSettings)).input.throttle,0);
  await keyboardSettings.keyboard.up('w');
  await keyboardSettings.keyboard.down('ArrowUp');
  await keyboardSettings.keyboard.down('Space');
  await keyboardSettings.evaluate(() => window.garageReplay.frame(2));
  const { input: alternativeInput } = await state(keyboardSettings);
  assert.equal(alternativeInput.throttle,1);
  assert.equal(alternativeInput.handbrake,true);
  await keyboardSettings.keyboard.up('ArrowUp');
  await keyboardSettings.keyboard.up('Space');
  const cameraButton = keyboardSettings.locator('#camera');
  assert.equal(await cameraButton.getAttribute('aria-keyshortcuts'),null);
  assert.equal(await cameraButton.getAttribute('title'),'Change camera');
  assert.equal(await cameraButton.locator('.key').isVisible(),false);
  await cameraButton.focus();
  await keyboardSettings.keyboard.press('Enter');
  assert.equal((await state(keyboardSettings)).cameraMode,1);
  await keyboardSettings.reload();
  await keyboardSettings.keyboard.press('Enter');
  assert.equal(await cameraButton.getAttribute('aria-keyshortcuts'),null);
  await keyboardSettings.close();
  report('single-letter shortcuts can be disabled with the keyboard and the preference survives reload', {
    throttle:alternativeInput.throttle,handbrake:alternativeInput.handbrake,
  });

  const reduced = await open(browser,target,{reducedMotion:'reduce'},true);
  await reduced.locator('#start').click();
  await play(reduced,[]);
  const fov = await reduced.evaluate(() => window.__garage.camera.fov);
  await play(reduced,[[310,1,0]]);
  assert((await state(reduced)).physics.speed > 8);
  assert.equal(await reduced.evaluate(() => window.__garage.camera.fov),fov);
  await reduced.close();
  report('reduced motion keeps driving FOV fixed', {fov});
}
async function captures(browser, beforeFile, directory) {
  for (const [label,file] of [['before',beforeFile],['after',target]]) {
    const dir = join(directory,label);
    await mkdir(dir,{recursive:true});
    const snap = async (page,name) => {
      await play(page,[]);
      await page.screenshot({path:join(dir,name+'.png'),animations:'disabled'});
    };
    const wide = await open(browser,file,{},true);
    await snap(wide,'01-welcome');
    await wide.locator('#start').click();
    await play(wide,[]);
    await snap(wide,'02-spawn');
    const slide = await play(wide,approach);
    await snap(wide,'03-slide');
    const bank = await play(wide,exit);
    await snap(wide,'04-bank');
    await wide.keyboard.press('c');
    await play(wide,[[1,0,0]]);
    await snap(wide,'05-wide');
    await wide.keyboard.press('Escape');
    await snap(wide,'06-pause');
    assert.equal(slide.physics.collisions,0);
    assert(bank.sessionScore>0);
    report('matched '+label,{slide:slide.chain,bank:bank.sessionScore});
    await wide.close();
    const phone = await open(browser,file,{hasTouch:true,isMobile:true,viewport:{width:320,height:568}},true);
    await phone.locator('#start').tap();
    await play(phone,[]);
    await snap(phone,'07-phone');
    await phone.close();
    const landscape = await open(browser,file,{hasTouch:true,isMobile:true,viewport:{width:568,height:320}},true);
    await snap(landscape,'08-landscape');
    if (await landscape.locator('#practiceStart').count()) {
      const compact = await open(browser,file,{hasTouch:true,isMobile:true,viewport:{width:320,height:240}},true);
      await snap(compact,'14-compact-welcome');
      await compact.locator('#practiceStart').tap();
      await play(compact,approach);
      await snap(compact,'15-compact-slide');
      await compact.close();
    }
    if (label==='after') {
      await landscape.locator('#practiceStart').tap();
      await play(landscape,[]);
      await snap(landscape,'09-practice-landscape');
      await landscape.keyboard.press('Escape');
      await snap(landscape,'10-pause-landscape');
      const practice = await open(browser,file,{},true);
      await practice.locator('#practiceStart').click();
      await play(practice,[]);
      await snap(practice,'11-practice-entry');
      await play(practice,approach);
      await snap(practice,'12-practice-slide');
      await play(practice,exit);
      await snap(practice,'13-practice-complete');
      await practice.close();
    }
    await landscape.close();
  }
}

async function auditGuide() {
  const root = resolve(dirname(target));
  let count = 0;
  for (const name of ['README.md','docs/after-hours-next.md']) {
    const path = join(root,name);
    const source = await readFile(path,'utf8');
    for (const [, href] of source.matchAll(/\]\(([^)]+)\)/g)) {
      if (href.startsWith('https://') || href.startsWith('#')) {
        continue;
      }
      const local = decodeURIComponent(href.split('#')[0]);
      assert(!isAbsolute(local) && !local.includes(':'), `${name} has a machine-specific link to ${local}`);
      await access(resolve(dirname(path),local));
      count++;
    }
  }
  assert(count > 0);
  report('active guides use checkout-relative links', {localTargets:count});
}

async function coldStartCases(browser) {
  const page = await open(browser,target);
  await page.evaluate(() => {
    window.__garage.renderer.getContext().getExtension('WEBGL_lose_context').loseContext();
  });
  await page.locator('#reload').waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await state(page)).running,false);
  assert.equal((await state(page)).elapsed,0);
  await Promise.all([page.waitForNavigation(), page.locator('#reload').click()]);
  assert.equal(await page.locator('#practiceStart').isVisible(),true);
  await page.close();
  report('graphics loss on welcome cannot start a blind run and reload restores mode choices', {elapsed:0});

  const noWebGL = await browser.newPage({offline:true,viewport:{width:320,height:240}});
  const remoteRequests = [];
  noWebGL.on('request', request => {
    if (/^https?:/.test(request.url())) {
      remoteRequests.push(request.url());
    }
  });
  await noWebGL.addInitScript(() => {
    const prototype = HTMLCanvasElement.prototype;
    const contextMethod = Object.getOwnPropertyDescriptor(prototype, "getContext");
    Object.defineProperty(prototype, "getContext", {
      ...contextMethod,
      value(type, ...options) {
        return /webgl/i.test(type) ? null : contextMethod.value.call(this, type, ...options);
      },
    });
  });
  await noWebGL.goto(pathToFileURL(target).href);
  await noWebGL.locator('#reload').waitFor();
  assert.equal(await noWebGL.locator('#reload').evaluate(el => el === document.activeElement),true);
  assert(await noWebGL.locator('#reload').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  }));
  assert.match(await noWebGL.locator('#errorText').textContent(),/WebGL and graphics acceleration/);
  await noWebGL.keyboard.press('Escape');
  assert.equal(await noWebGL.evaluate(() => !!window.__garage),false);
  assert.deepEqual(remoteRequests,[]);
  report('unavailable WebGL gives an actionable local error and attempts no network requests', {remoteRequests:0});
  await noWebGL.close();

  const noScripts = await browser.newPage({javaScriptEnabled:false,offline:true,viewport:{width:320,height:240}});
  await noScripts.goto(pathToFileURL(target).href);
  await noScripts.getByRole('heading',{name:'JavaScript is off'}).waitFor();
  assert(await noScripts.getByText(/Enable JavaScript in your browser/).isVisible());
  assert.equal(await noScripts.getByRole('button').count(),0);
  await noScripts.close();
  report('disabled JavaScript shows recovery instructions in place of inactive game controls', {});
}

async function standaloneCase(browser) {
  const directory = await mkdtemp(join(tmpdir(),'after-hours-offline-'));
  const page = await browser.newPage({offline:true});
  try {
    const copy = join(directory,'index.html');
    await copyFile(target,copy);
    const address = pathToFileURL(copy).href;
    const requests = [];
    page.on('request',request => requests.push(request.url()));
    await page.goto(address);
    await page.locator('#practiceStart').click();
    await page.keyboard.down('w');
    await page.waitForFunction(() => window.__garage?.state.physics.speed > 1);
    await page.keyboard.up('w');
    assert.deepEqual(await readdir(directory),['index.html']);
    assert.deepEqual(requests,[address]);
    report('a copied index.html starts and drives offline with no subresource requests',{subresources:0});
  } finally {
    await page.close();
    await rm(directory,{recursive:true,force:true});
  }
}

async function reviewCases(browser, beforeFile) {
  await standaloneCase(browser);
  const driving = await open(browser,target,{},true);
  await driving.locator('#practiceStart').click();
  const snapshots = [];
  for (const cadence of [1,2,5]) {
    if (snapshots.length) {
      await confirmRestart(driving);
    }
    const slide = await play(driving,approach,cadence);
    const tracks = await driving.evaluate(async () => {
      const { scene } = window.__garage;
      const skid = scene.children.find(object => object.visible && object.name === 'Tire tracks').geometry;
      const smoke = scene.children.find(object => object.visible && object.name === 'Tire smoke').geometry;
      const { count } = skid.drawRange;
      const skidPositions = skid.getAttribute('position').array.subarray(0,count*3);
      const { position, aAlpha, aSize } = smoke.attributes;
      const lit = [];
      for (let i=0;i<aAlpha.count;i++) {
        if (aAlpha.array[i] === 0) {
          continue;
        }
        lit.push(i, ...position.array.subarray(i*3,i*3+3), aAlpha.array[i], aSize.array[i]);
      }
      const [skidHash, smokeHash] = await Promise.all(
        [skidPositions, new Float32Array(lit)].map(async values =>
          Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', values))),
        ),
      );
      return {
        segments: count / 6,
        particles: lit.length / 6,
        submittedParticles: smoke.drawRange.count,
        skid: skidHash,
        smoke: smokeHash,
      };
    });
    const bank = await play(driving,exit,cadence);
    snapshots.push({
      chain:slide.chain, physics:slide.physics, lesson:bank.lesson, score:bank.sessionScore,
      elapsed:slide.elapsed, tracks,
    });
  }
  assert(snapshots[0].tracks.segments > 0);
  assert(snapshots[0].tracks.particles > 0);
  assert.equal(snapshots[0].tracks.submittedParticles,snapshots[0].tracks.particles);
  assert.deepEqual(snapshots[1],snapshots[0]);
  assert.deepEqual(snapshots[2],snapshots[0]);
  assert.equal(snapshots[0].lesson,'complete');
  assert(snapshots[0].score > 0);
  report('identical fixed-tick physics, skid geometry, smoke and score at 120, 60 and 24 FPS', {
    ticks:Math.round(snapshots[0].elapsed/tick), segments:snapshots[0].tracks.segments,
    particles:snapshots[0].tracks.particles, score:snapshots[0].score,
  });
  await confirmRestart(driving);
  await play(driving,[]);
  assert.equal(await driving.evaluate(() => {
    const smoke = window.__garage.scene.children.find(object => object.visible && object.name === 'Tire smoke');
    return smoke.geometry.drawRange.count;
  }),0);
  await driving.close();

  const broken = await open(browser,target,{
    hasTouch:true,isMobile:true,viewport:{width:320,height:240},
  },true,() => {
    let fail = true;
    window.AudioContext = class extends AudioContext {
      createOscillator() {
        if (fail) {
          fail = false;
          throw new Error('Injected oscillator creation failure');
        }
        return super.createOscillator();
      }
      close() {
        const result = super.close();
        window.audioClosed = result.then(() => this.state);
        return result;
      }
    };
  });
  const errors = [];
  broken.on('pageerror',error => errors.push(error.message));
  await broken.locator('#start').click();
  const audioStatus = broken.getByText('Sound unavailable. Pause and resume to retry.');
  await audioStatus.waitFor();
  assert.equal(await broken.locator('#mute').getAttribute('data-unavailable'),'');
  assert.equal(await broken.evaluate(() => window.audioClosed), 'closed');
  assert.equal(await broken.evaluate(() => window.__garage.sound.graph), null);
  const before = await broken.evaluate(() => window.__garage.renderer.info.render.frame);
  const moved = await play(broken,[[60,1,0]]);
  assert(moved.physics.speed > 1);
  assert(await broken.evaluate(() => window.__garage.renderer.info.render.frame) > before);
  assert(Number(await broken.locator('#speed').textContent()) > 0);
  await broken.evaluate(() => {
    Object.assign(window.__garage.physics,{x:-37.2,z:19,heading:0,vx:-7,vz:6});
    window.garageReplay.drive(5);
  });
  const feedback = await broken.evaluate(() => {
    const toast = document.querySelector('#toast');
    const warning = document.querySelector('#audioStatus');
    return {
      alert:toast.textContent,
      visible:getComputedStyle(toast).visibility,
      warningWidth:warning.getBoundingClientRect().width,
      toastBottom:toast.getBoundingClientRect().bottom,
      pedalTop:Math.min(...Array.from(document.querySelectorAll('[data-control]'),
        pedal => pedal.getBoundingClientRect().top)),
    };
  });
  assert.equal(feedback.alert,'CONTACT');
  assert.equal(feedback.visible,'visible');
  assert.equal(feedback.warningWidth,1);
  assert(feedback.toastBottom <= feedback.pedalTop);
  await play(broken,[[360,0,0]]);
  assert((await audioStatus.boundingBox()).width > 1);
  assert.deepEqual(errors,[]);
  await broken.keyboard.press('Escape');
  await broken.locator('#resume').click();
  await broken.waitForFunction(() => window.__garage.sound.graph?.context.state === 'running',undefined,{polling:25});
  assert.equal(await broken.evaluate(() => Boolean(window.__garage.sound.graph.exhaust)),true);
  await audioStatus.waitFor({state:'hidden'});
  assert.equal(await broken.locator('#mute').getAttribute('data-unavailable'),null);
  report('audio setup failure closes the partial graph and driving, HUD, rendering and audio retry work', {
    speed:moved.physics.speed, errors:errors.length, retried:true,
  });
  await broken.close();

  const delayed = await open(browser,target,{},true,() => {
    let delayed = true;
    window.masterTargets = [];
    window.AudioContext = class extends AudioContext {
      get state() {
        return delayed ? 'suspended' : super.state;
      }
      resume() {
        const resumed = super.resume();
        return new Promise((resolve, reject) => {
          window.finishAudioResume = async () => {
            try {
              await resumed;
              delayed = false;
              resolve();
            } catch (error) {
              reject(error);
            }
          };
        });
      }
      createGain() {
        const node = super.createGain();
        const param = node.gain;
        const ramp = param.linearRampToValueAtTime.bind(param);
        param.linearRampToValueAtTime = (value, time) => {
          if (param === window.__garage?.sound.graph?.master.gain) {
            window.masterTargets.push(value);
          }
          return ramp(value, time);
        };
        return node;
      }
    };
  });
  await delayed.locator('#start').click();
  await delayed.keyboard.press('Escape');
  const stayPaused = await delayed.evaluate(async () => {
    await window.finishAudioResume();
    const { state, sound } = window.__garage;
    return {
      gamePaused:state.paused, audioPaused:sound.paused,
      context:sound.graph.context.state, masterTargets:[...window.masterTargets],
    };
  });
  assert.deepEqual(stayPaused,{gamePaused:true,audioPaused:true,context:'running',masterTargets:[0]});
  await delayed.locator('#resume').click();
  assert.equal(await delayed.evaluate(() => window.masterTargets.at(-1)),0.72);
  report('a delayed Web Audio resume respects Pause and normal Resume restores volume',stayPaused);
  await delayed.close();

  const idle = await open(browser,target,{},true);
  const inspectPasses = () => idle.evaluate(() => {
    const { renderer } = window.__garage;
    window.garageReplay.frame();
    const count = { reflection:0, main:0, shadowUpdates:0 };
    const render = renderer.render;
    renderer.render = function(...args) {
      count[this.getRenderTarget() ? 'reflection' : 'main']++;
      count.shadowUpdates += Number(this.shadowMap.needsUpdate);
      return render.apply(this,args);
    };
    try {
      for (let i = 0; i < 30; i++) {
        window.garageReplay.frame(2);
      }
      const steady = {...count};
      window.dispatchEvent(new Event('resize'));
      window.garageReplay.frame(2);
      window.garageReplay.frame(2);
      return {steady, resize:count};
    } finally {
      renderer.render = render;
    }
  });
  const welcome = await inspectPasses();
  await idle.locator('#start').click();
  await play(idle,[[6,1,0]]);
  await idle.keyboard.press('Escape');
  const paused = await inspectPasses();
  for (const { steady, resize } of [welcome,paused]) {
    assert.deepEqual(steady,{reflection:0,main:0,shadowUpdates:0});
    assert.deepEqual(resize,{reflection:1,main:1,shadowUpdates:1});
  }
  report('welcome and pause skip idle passes and resize renders exactly once', {welcome,paused});
  await idle.close();

  if (beforeFile) {
    const signature = async (file) => {
      const page = await open(browser,file,{},true);
      try {
        return await page.evaluate(async () => {
          const signatures = [];
          window.__garage.scene.traverse(mesh => {
            if (!mesh.isMesh) {
              return;
            }
            signatures.push(Promise.all(Object.entries(mesh.geometry.attributes).map(
              async ([name,{array,itemSize}]) => [name,itemSize,array.length,
                Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',array)))],
            )));
          });
          return Promise.all(signatures);
        });
      } finally {
        await page.close();
      }
    };
    const previous = await signature(beforeFile);
    const current = await signature(target);
    assert.deepEqual(current,previous);
    report('scene mesh buffers match the pre-refactor build byte for byte', {meshes:current.length});
  }
}

if (command === 'audit') {
  await auditGuide();
} else if (command === 'rules') {
  rules(await readFile(target,'utf8'),await readFile(baseline,'utf8'),output === 'fresh');
} else {
  const browser = await chromiumBrowser();
  try {
    if (command === 'browser' && baseline === 'cold-start') {
      await coldStartCases(browser);
    } else if (command === 'browser') {
      await browserCases(browser,baseline === 'fresh');
    } else if (command === 'captures') {
      await captures(browser,baseline,output);
    } else if (command === 'review') {
      await reviewCases(browser,baseline);
    } else {
      throw new Error('Use rules, browser, captures, review, or audit.');
    }
  } finally {
    await browser.close();
  }
}
