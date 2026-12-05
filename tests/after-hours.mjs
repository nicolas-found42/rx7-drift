import assert from 'node:assert/strict';
import {access, mkdir, readFile} from 'node:fs/promises';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import vm from 'node:vm';

const target = fileURLToPath(new URL('../index.html', import.meta.url));
const [command, baseline, output] = process.argv.slice(2);
const tick = 1 / 120;
const approach = [[270,1,0],[28,1,-1],[41,1,-1,true],[35,1,1]];
const exit = [[80,0,0,false,1],[216,0,0]];
const report = (name, value) => console.log(JSON.stringify({name,...value}));

function scripts(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
}
function rulesModule(html) {
  const start = html.indexOf('const LINK_SECONDS =');
  const stop = html.indexOf('/* After Hours — a self-contained', start);
  assert(start >= 0 && stop > start);
  return vm.runInNewContext(html.slice(start, stop) + '\n;({DriftChain, CornerLesson})');
}
function fixed(chain, count, car, handbrake = false) {
  const events = [];
  for (let i = 0; i < count; i++) {
    chain.step(tick, car, handbrake);
    if (chain.event) events.push({event:chain.event,banked:chain.banked});
  }
  return events;
}
function rules(html, stock, fresh) {
  for (const script of scripts(html)) new vm.Script(script);
  const {DriftChain, CornerLesson} = rulesModule(html);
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
  const catchAngle = source => {
    const ctx = vm.createContext({});
    vm.runInContext(scripts(source).find(script => script.includes('class DriftPhysics')),ctx);
    const p = new ctx.DriftPhysics();
    p.vz = 12;
    for (const [ticks,throttle,steer,handbrake] of scenario) {
      for (let i=0;i<ticks;i++) p.update(tick,{throttle,steer,handbrake:!!handbrake});
    }
    return Math.abs(p.slipAngle)*180/Math.PI;
  };
  const before = catchAngle(stock), after = catchAngle(html);
  assert(after < before * .8);
  report('matched late catch', {before,after});

  if (fresh) {
    chain.reset();
    fixed(chain, 48, slide);
    assert.equal(fixed(chain,168,{...settled,yawRate:.51})[0]?.event,'unsettled');
    const lesson = new CornerLesson();
    const position = (x,z) => ({x,z,forwardSpeed:8,contacted:false});
    lesson.step(position(-15,-16),chain);
    lesson.step(position(-15,-20),chain);
    assert.equal(lesson.stage,'entry');
    lesson.step(position(-15,-16),chain);
    assert.equal(lesson.stage,'slide');
    lesson.step(position(-15,-20),chain);
    lesson.step({...position(-16,-12),contacted:true},chain);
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
async function open(browser, file, options = {}, deterministic = false) {
  const page = await browser.newPage({offline:true,viewport:{width:1280,height:720},...options});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (deterministic) await page.addInitScript(() => { window.requestAnimationFrame = () => 1; });
  await page.goto(pathToFileURL(resolve(file)).href);
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(() => window.__garage?.ready),true);
  return page;
}
const state = page => page.evaluate(() => window.__garage.state);
const nextPaints = page => page.evaluate(() => new Promise(done => {
  requestAnimationFrame(() => requestAnimationFrame(done));
}));
function play(page, stages) {
  return page.evaluate(stages => {
    const garage = window.__garage;
    for (const [ticks, throttle, steer, handbrake = false, brake = 0] of stages) {
      garage.step(ticks / 120, {throttle,steer,handbrake,brake});
    }
    garage.render();
    return garage.state;
  }, stages);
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
  report('public keyboard bank', {score:bank.sessionScore,hits:bank.physics.collisions,slip:bank.physics.slipAngle});
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#resume').evaluate(el => el === document.activeElement),true);
  await page.locator('#switchMode').focus(); await page.keyboard.press('Tab');
  assert.equal(await page.locator('#closeModal').evaluate(el => el === document.activeElement),true);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator('#switchMode').evaluate(el => el === document.activeElement),true);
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
  const route = await sim.evaluate(() => {
    const garage = window.__garage;
    const ctx = document.querySelector('#map').getContext('2d');
    const result = {};
    const point = (x,y) => {
      const p = new DOMPoint(x,y).matrixTransform(ctx.getTransform());
      return {x:p.x,y:p.y};
    };
    const {fillRect,moveTo} = ctx;
    ctx.fillRect = function(x,y,width,height) {
      const gate = {'#ffe1a4':'entry','#d7f796':'exit'}[this.fillStyle] ??
        (this.fillStyle.startsWith('rgba(249, 196, 102,') ? 'slide' : null);
      if (gate) result[gate] = point(x+width/2,y+height/2);
      return fillRect.call(this,x,y,width,height);
    };
    ctx.moveTo = function(x,y) {
      if (this.fillStyle === '#ff694e') {
        result.car = point(0,0);
        result.nose = point(x,y);
      }
      return moveTo.call(this,x,y);
    };
    garage.step(0,{});
    const spawn = {...result};
    garage.physics.heading = Math.PI / 2;
    garage.step(0,{});
    garage.physics.heading = 0;
    return {spawn,turned:result.nose};
  });
  const {car, nose, entry, slide, exit:exitGate} = route.spawn;
  assert(car.y > nose.y && nose.y > entry.y && entry.y > slide.y && slide.y > exitGate.y);
  assert(Math.abs(car.x-entry.x)<1e-6);
  assert(route.turned.x < car.x && Math.abs(route.turned.y-car.y)<1e-6);
  report('practice minimap draws the car toward entry, slide, then exit', route);
  const grip = await play(sim,[[510,1,0]]);
  assert.equal(grip.lesson,'missed-slide');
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
  await sim.keyboard.press('r'); assert.equal((await state(sim)).lesson,'entry');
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
    g.step(5/120,{throttle:0,steer:0,brake:0,handbrake:false});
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
    await sim.keyboard.press('r');
    const clean = await play(sim,[...approach,...exit]);
    const contact = await sim.evaluate(() => {
      const g = window.__garage;
      Object.assign(g.physics,{x:-37.2,z:19,heading:0,vx:-7,vz:6});
      g.step(5/120,{throttle:0,steer:0,brake:0,handbrake:false});
      return {score:g.state.sessionScore,toast:document.querySelector('#toast').textContent};
    });
    assert.equal(contact.score,clean.sessionScore);
    assert.equal(contact.toast,'CONTACT');
    await sim.keyboard.press('Escape'); await sim.locator('#switchMode').click();
    const failure = await sim.evaluate(() => {
      const g = window.__garage;
      g.step(1/120,{});
      Object.assign(g.physics,{x:-37.2,z:-20,heading:0,vx:-7,vz:5});
      g.step(5/120,{});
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
  const center = box => ({x:box.x+box.width/2,y:box.y+box.height/2});
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[center(gas),center(right)]});
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 1 && window.__garage.state.input.steer === -1);
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await touch.waitForFunction(() => window.__garage.state.input.throttle === 0 && window.__garage.state.input.steer === 0);
  assert.equal(await touch.locator('.garage-label').isVisible(),false);
  report('320px touch chord and uncluttered score', {steerCenter:center(right),gap:hand.x-(right.x+right.width)});
  await touch.close();

  for (const [width,height] of [[320,240],[568,320]]) {
    const compact = await open(browser,target,{hasTouch:true,isMobile:true,viewport:{width,height}},true);
    await compact.locator('#practiceStart').tap();
    const active = await play(compact,approach);
    assert(active.chain > 0);
    assert.equal(active.lesson,'exit');
    const boxes = await compact.evaluate(() => {
      const rect = el => el.getBoundingClientRect().toJSON();
      return {
        controls:[...document.querySelectorAll('[data-control]')].map(rect),
        toolButtons:[...document.querySelectorAll('.tool')].map(rect),
        session:rect(document.querySelector('.session')),
        dash:rect(document.querySelector('#dash')),
        speedUnit:rect(document.querySelector('#dash .unit')),
        slip:rect(document.querySelector('#dash .slip')),
        lesson:rect(document.querySelector('#lessonStatus')),
        chain:rect(document.querySelector('#chain')),
      };
    });
    const intersects = (a,b) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
    assert(!boxes.controls.some(button => [boxes.lesson,boxes.chain,boxes.dash].some(hud => intersects(button,hud))));
    assert(!intersects(boxes.session,boxes.dash));
    assert(!intersects(boxes.session,boxes.lesson));
    assert(!intersects(boxes.dash,boxes.lesson));
    assert(!intersects(boxes.speedUnit,boxes.slip));
    assert(boxes.toolButtons.every(b => b.width >= 24 && b.height >= 24));
    await compact.locator('#help').tap();
    await compact.locator('#resume').tap();
    assert.equal((await state(compact)).paused,false);
    await compact.close();
    report('short touch practice keeps feedback clear of pedals, with working pause and resume', {width,height,chainBottom:boxes.chain.bottom,pedalsTop:Math.min(...boxes.controls.map(b=>b.top))});
  }

  const camera = await open(browser,target);
  await camera.locator('#start').click();
  for (const mode of [0,1,2]) {
    await camera.mouse.move(600,400); await camera.mouse.down(); await camera.mouse.move(780,405,{steps:5});
    const dragged = await state(camera);
    assert.equal(dragged.cameraMode,mode);
    if (mode !== 2) assert(Math.abs(dragged.orbitYaw)>1);
    else assert.equal(dragged.orbitYaw,0);
    if (fresh && mode === 1) await camera.locator('#view').dispatchEvent('pointercancel',{pointerId:1});
    await camera.mouse.up();
    await camera.waitForFunction(() => Math.abs(window.__garage.state.orbitYaw)<.06,undefined,{timeout:3000});
    await camera.keyboard.press('c');
  }
  report('chase and wide orbit recenter, bonnet stays fixed', {modes:[0,1,2]});
  await camera.close();
}
async function captures(browser, beforeFile, directory) {
  for (const [label,file] of [['before',beforeFile],['after',target]]) {
    const dir = join(directory,label);
    await mkdir(dir,{recursive:true});
    const snap = async (page,name) => {
      await page.evaluate(() => window.__garage.render());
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
      if (href.startsWith('https://') || href.startsWith('#')) continue;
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
    if (/^https?:/.test(request.url())) remoteRequests.push(request.url());
  });
  await noWebGL.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type,...options) {
      return /webgl/i.test(type) ? null : getContext.call(this,type,...options);
    };
  });
  await noWebGL.goto(pathToFileURL(target).href);
  await noWebGL.locator('#reload').waitFor();
  assert.equal(await noWebGL.locator('#reload').evaluate(el => el === document.activeElement),true);
  assert.match(await noWebGL.locator('#errorText').textContent(),/WebGL and graphics acceleration/);
  await noWebGL.keyboard.press('Escape');
  assert.equal(await noWebGL.evaluate(() => !!window.__garage),false);
  assert.deepEqual(remoteRequests,[]);
  report('unavailable WebGL gives an actionable local error and attempts no network requests', {remoteRequests:0});
  await noWebGL.close();
}

if (command === 'audit') {
  await auditGuide();
} else if (command === 'rules') {
  rules(await readFile(target,'utf8'),await readFile(baseline,'utf8'),output === 'fresh');
} else {
  const browser = await chromiumBrowser();
  try {
    if (command === 'browser' && baseline === 'cold-start') await coldStartCases(browser);
    else if (command === 'browser') await browserCases(browser,baseline === 'fresh');
    else if (command === 'captures') await captures(browser,baseline,output);
    else throw new Error('Use rules, browser, captures, or audit.');
  } finally {
    await browser.close();
  }
}
