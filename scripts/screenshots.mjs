// Takes screenshots of the running game (desktop, iPhone, iPad).
// Usage: npm run dev (in another terminal), then: node scripts/screenshots.mjs [url] [outDir]
import { createRequire } from 'node:module';

// Uses the project's playwright if installed, otherwise a global one.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const url = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? 'docs/screenshots';
const shots = [
  { name: 'desktop-day', viewport: { width: 1280, height: 720 }, hours: 15, drive: 3 },
  { name: 'desktop-night', viewport: { width: 1280, height: 720 }, hours: 22, drive: 2, view: 1 },
  { name: 'desktop-aerial', viewport: { width: 1280, height: 720 }, hours: 16.5, aerial: [250, 170, 900, -760, 170, 480] },
  { name: 'desktop-map', viewport: { width: 1280, height: 720 }, hours: 12, map: true },
  { name: 'iphone-landscape', device: devices['iPhone 13 landscape'], hours: 18.5, drive: 2 },
  { name: 'iphone-portrait', device: devices['iPhone 13'], hours: 13, drive: 1 },
  { name: 'ipad-landscape', device: devices['iPad Pro 11 landscape'], hours: 9, drive: 2 },
];

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const s of shots) {
  const ctx = await browser.newContext(s.device ?? { viewport: s.viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`[${s.name}] page error:`, e.message));
  page.on('console', (m) => m.type() === 'error' && console.error(`[${s.name}] console:`, m.text()));
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('loader')?.classList.contains('done'), null, { timeout: 120000 });
  await page.evaluate((h) => { const g = window.__game; g.sky.hours = h; if (g.quality) g.quality.auto = false; }, s.hours);
  if (s.view) await page.evaluate((v) => { window.__game.chase.view = v; }, s.view);
  if (s.drive) {
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(s.drive * 1000);
    await page.keyboard.up('KeyW');
  }
  if (s.aerial) {
    // free-fly camera, positioned relative to the start point, looking at a target
    await page.evaluate(([dx, y, dz, tx, ty, tz]) => {
      const g = window.__game;
      g.chase.toggleFree(g.car);
      const x = g.car.pos.x, z = g.car.pos.y;
      g.camera.position.set(x + dx, y, z + dz);
      g.camera.lookAt(x + tx, ty, z + tz);
      g.chase.yaw = g.camera.rotation.y; g.chase.pitch = g.camera.rotation.x;
      g.camera.rotation.order = 'YXZ';
      const e = g.camera.rotation.clone().reorder('YXZ'); g.chase.yaw = e.y; g.chase.pitch = e.x;
    }, s.aerial);
    await page.waitForTimeout(6000);
  }
  await page.waitForTimeout(1500);
  if (s.map) { await page.keyboard.press('KeyM'); await page.waitForTimeout(500); }
  await page.screenshot({ path: `${out}/${s.name}.png` });
  console.log('saved', s.name);
  await ctx.close();
}
await browser.close();
