#!/usr/bin/env bun
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CdpClient, applyChromeEnv, createTarget, evaluate, resolveChrome, sleep, waitForHttp } from "./browser-harness.js";

const only = process.argv[2];
const port = await freePort();
const debugPort = await freePort();
const base = `http://127.0.0.1:${port}${(process.env.BLAZEPLOT_PAGES_BASE ?? "/").replace(/\/$/, "")}`;
// Vite serves absolute files at /@fs/<path>; normalise Windows backslashes (they would be JS escapes inside the injected code).
const fsPath = process.cwd().replaceAll("\\", "/");
const viteFsRoot = fsPath.startsWith("/") ? `/@fs${fsPath}` : `/@fs/${fsPath}`;
const profile = await mkdtemp(join(tmpdir(), "blazeplot-website-"));
const server = Bun.spawn(["node", "node_modules/vite/bin/vite.js", ...(only === "production" ? ["preview"] : []), "--config", "vite.pages.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort", "--open", "false"], { stdout: "ignore", stderr: "ignore", env: { ...process.env, BLAZEPLOT_WEBSITE_TEST: "1", BLAZEPLOT_PAGES_BASE: process.env.BLAZEPLOT_PAGES_BASE ?? "/" } });
let chrome: Bun.Subprocess | undefined;
let cdp!: CdpClient;
const errors: string[] = [];
const pendingRequests = new Map<string, string>();
let navigation = 0;
let tabId: string | null = null;
let viewportWidth = 1280;
try {
  await waitForHttp(base, 30_000);
  chrome = Bun.spawn(applyChromeEnv([resolveChrome(undefined), "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--no-first-run", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "about:blank"]), { stdout: "ignore", stderr: "ignore" });
  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 30_000);
  await openTab();
  await run("responsive", async () => {
    for (const width of [390, 1280]) {
      await resize(width);
      for (const route of ["live", "sensor", "features", "histogram", "linked", "server-sampled", "flamechart", "render-loop", "mobile", "service-map", "social-network"]) {
        console.log(`  checking ${route} at ${width}px`);
        await goto(`/previews/${route}`, "blazeplot-previews");
        await check(`document.documentElement.scrollWidth <= innerWidth && [...page.querySelectorAll('[data-preview-chart]')].every(el => { const r = el.getBoundingClientRect(); return r.width === 0 || (r.left >= 0 && r.right <= innerWidth + 1); })`, `${route} fits ${width}px viewport`);
        await check("getComputedStyle(site.shadowRoot.querySelector('main')).overflowY !== 'auto'", "page avoids nested scrolling");
        await check("page.querySelector('h1').getBoundingClientRect().top < 180", "preview heading stays near navigation");
        await check("page.querySelectorAll('.stage').length === 1", "each demo renders inside one stage frame");
        if (["mobile", "live", "features"].includes(route)) await screenshot(`${route}-${width}`);
      }
    }
  });
  await run("anchors", async () => {
    await resize(1280);
    await goto("/docs/examples#linked-charts", "blazeplot-docs");
    await wait("page.activeElement?.id === 'linked-charts'");
    await check("page.querySelector('#linked-charts').getBoundingClientRect().top >= 60", "deep link clears sticky header");
    await js("page.querySelector('a[href=\"#basic-line-chart\"]').click()");
    await wait("location.hash === '#basic-line-chart' && page.activeElement?.id === 'basic-line-chart'");
    await js("history.back()");
    await wait("location.hash === '#linked-charts' && page.activeElement?.id === 'linked-charts'");
    await goto("/docs/docs-map", "blazeplot-docs");
    await js("page.querySelector('a[href=\"/docs/examples#linked-charts\"]').click()");
    await wait("location.pathname === '/docs/examples' && location.hash === '#linked-charts'");
    await wait("page.activeElement?.id === 'linked-charts'");
  });
  await run("live-state", async () => {
    await resize(1280);
    await goto("/", "blazeplot-home");
    await check("!page.querySelector('[data-home-resume]')", "home hides resume while following live");
    const rect = await js("(() => { const r = page.querySelector('canvas').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()") as {x: number; y: number};
    const before = await js("scrollY") as number;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...rect, deltaX: 0, deltaY: 180 });
    await wait(`scrollY > ${before}`);
    await check("pageHost.homeChart.getFollowXState() === 'following'", "wheel over the landing chart scrolls the page instead of zooming");
    await js("window.scrollTo({top:0, behavior:'instant'}); pageHost.homeChart.pan({dx:0.1,dy:0})");
    await wait("page.querySelector('[data-home-resume]')");
    await js("page.querySelector('[data-home-resume]').click()");
    await wait("!page.querySelector('[data-home-resume]')");
    await check("page.querySelectorAll('canvas').length === 1 && !page.querySelector('[data-home-option], [data-renderer], .readout')", "one live chart without a toolbar or readout");
    await check("pageHost.homeChart.getSeriesState().length === 3 && pageHost.homeChart.getSeriesState().every(s => s.mode === 'area')", "home shows the multi-series chart");
    await check("parseFloat(getComputedStyle(page.querySelector('h1')).fontSize) >= 48", "home retains its display heading");
    await check("getComputedStyle(page.querySelector('.hero')).borderBottomWidth === '0px'", "the hero flows directly into the streaming example");
    await screenshot("home-desktop");
  });
  await run("toolbar", async () => {
    await resize(390);
    await goto("/previews/live", "blazeplot-previews");
    await check("!page.querySelector('[data-live-advanced]').open", "advanced controls initially collapsed");
    await check("!page.querySelector('[data-live-stream]').closest('details')", "stream control remains immediately available");
    await js("page.querySelector('[data-live-advanced] summary').click()");
    await check("page.querySelector('[data-live-overlay]').hidden", "stats stay out of the plot by default");
    await js("page.querySelector('[data-live-perf-toggle]').click()");
    await check("page.querySelector('[data-live-overlay]').checkVisibility()", "stats remain available on demand");
    await check("page.querySelector('[data-live-theme]').checkVisibility()", "advanced settings are available on expansion");
    await js("page.querySelector('[data-live-theme]').value = 'light'; page.querySelector('[data-live-theme]').dispatchEvent(new Event('change'))");
    await check("page.querySelector('[data-live-preview-root]').dataset.previewTheme === 'light'", "theme still works inside advanced settings");
    await check("document.documentElement.scrollWidth <= innerWidth", "expanded controls fit a phone");
  });
  await run("preview-context", async () => {
    await resize(390);
    await goto("/previews/mobile", "blazeplot-previews");
    await check("page.querySelector('h1').textContent === 'Mobile' && page.querySelector('header p').textContent.includes('pinch')", "mobile demo explains gestures");
    await check("page.querySelector('header a').getAttribute('href') === '/docs/theming-and-layout'", "preview links to its guide");
    await goto("/previews/linked", "blazeplot-previews");
    await check("page.querySelector('header a').getAttribute('href') === '/docs/examples#linked-charts'", "guide includes relevant section");
    await goto("/previews/histogram", "blazeplot-previews");
    await check("!page.textContent.includes('chart.addHistogram')", "preview instructions appear once");
    await resize(1280);
    await goto("/previews/linked", "blazeplot-previews");
    await check("page.querySelector('h1').checkVisibility() && page.querySelector('header select').value === 'linked' && !page.querySelector('aside')", "demo picker matches the current route");
    await check("page.querySelector('header a[href*=\"github.com\"]').href.endsWith('/website/src/site/previews/features.ts')", "demo links to its source file");
    await js("const picker = page.querySelector('header select'); picker.value = 'mobile'; picker.dispatchEvent(new Event('change'))");
    await wait("location.pathname === '/previews/mobile' && page.querySelector('[data-preview-chart=mobile] canvas')");
    await js("history.back()");
    await wait("page.querySelector('header select').value === 'linked' && page.querySelector('[data-preview-chart=feature-linked] canvas')");
  });
  await run("benchmarks", async () => {
    for (const width of [390, 1280]) {
      await resize(width);
      await goto("/docs/benchmarks", "blazeplot-docs");
      await check("!page.querySelector('aside') && page.querySelector('article table') && document.documentElement.scrollWidth <= innerWidth", "benchmark table fits the report layout");
      await check("page.querySelector('.table-wrap').scrollWidth <= page.querySelector('.table-wrap').clientWidth", "summary values fit without sideways scrolling");
      await screenshot(`benchmarks-${width}`);
      await js("page.querySelector('nav a[href$=\"benchmark-results\"]').click()");
      await wait("page.querySelector('.benchmark-index option[value=scoreboard]') && page.querySelector('#scoreboard')");
      await check("document.documentElement.scrollWidth <= innerWidth", "results keep horizontal scrolling inside tables");
      await screenshot(`results-${width}`);
      await js("const sections = page.querySelector('.benchmark-index'); sections.value = 'scoreboard'; sections.dispatchEvent(new Event('change'))");
      await wait("location.hash === '#scoreboard' && page.activeElement?.id === 'scoreboard'");
    }
  });
  await run("home-phone", async () => {
    await goto("/", "blazeplot-home");
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    for (const [width, height] of [[320, 640], [390, 844]] as const) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
      await js("document.fonts.ready.then(() => Promise.all(page.getAnimations().map(animation => animation.finished))).then(() => true)");
      await wait("page.querySelector('[data-home-chart] canvas') && innerWidth === " + width);
      await check("document.documentElement.scrollWidth <= innerWidth && [...page.querySelectorAll('pre')].every(el => el.scrollWidth <= el.clientWidth)", "phone layout and code fit without horizontal scrolling");
      await check("page.querySelector('[data-home-chart]').getBoundingClientRect().bottom <= innerHeight", "chart fits on the first screen");
      await screenshot(`home-${width}`);
      await js("pageHost.homeChart.pan({ dx: 0.1, dy: 0 })");
      await wait("page.querySelector('[data-home-resume]')");
      const point = await js(`(() => {
        const r = page.querySelector('[data-home-resume]').getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await wait("pageHost.homeChart.getFollowXState() === 'following' && !page.querySelector('[data-home-resume]')");
    }
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  });
  await run("home-benchmarks", async () => {
    await goto("/", "blazeplot-home");
    await check("[...page.querySelectorAll('.bench-modes button')].map(el => el.textContent.trim()).join(',') === 'Pan,Stream,First render'", "homepage shows the three featured benchmarks");
    for (const width of [320, 390, 1280]) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await wait("innerWidth === " + width);
      await js("document.fonts.ready.then(() => true)");
      await js("page.querySelector('.bench').scrollIntoView({block:'center', behavior:'instant'})");
      for (const [index, unit] of ["fps", "ms", "ms"].entries()) {
        await js(`page.querySelectorAll('.bench-modes button')[${index}].click()`);
        await wait(`page.querySelectorAll('.bench-modes button')[${index}].ariaPressed === 'true'`);
        await check(`[...page.querySelectorAll('.bench-value small')].every(el => el.textContent === '${unit}') && page.querySelectorAll('.bench-row').length === 4`, "each benchmark lists four results with units");
        await check("document.documentElement.scrollWidth <= innerWidth && [...page.querySelectorAll('.bench-track span')].every(el => el.offsetWidth > 0 && el.offsetWidth <= el.parentElement.offsetWidth)", "bars fit within the plot");
        if (index === 0) await screenshot(`comparison-${width}`);
      }
    }
  });
  await run("home", async () => {
    await resize(390);
    await goto("/", "blazeplot-home");
    await check("!page.querySelector('article') && page.textContent.includes('npm install blazeplot')", "homepage has focused installation content");
    await check("page.querySelectorAll('h1').length === 1 && page.querySelector('a[href=\"/previews\"]')", "homepage has one headline and links to the demos");
    await check("page.querySelectorAll('.bench-row').length === 4", "benchmark highlights render from benchmarks/latest.json");
    await check("page.querySelector('.home-copy-button svg') && page.querySelector('.home-copy-button').textContent.trim() === ''", "homepage copy control is an icon-only button in the code box");
    await check("page.querySelector('.home-install-code [role=status]').classList.contains('sr-only')", "copy feedback stays visually hidden but accessible");
    await js("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copiedInstall = text; } } }); page.querySelector('.home-copy-button').click()");
    await wait("page.querySelector('.home-install-code [role=status]').textContent === 'Install command copied'");
    await check("window.copiedInstall === 'npm install blazeplot' && page.querySelector('.home-copy-button').textContent.trim() === '' && page.querySelector('.home-copy-button').dataset.copyState === 'copied'", "home copy button copies the command while remaining icon-only");
    await js("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }); document.execCommand = command => { window.copyFallbackUsed = command; return command === 'copy'; }; page.querySelector('.home-copy-button').click()");
    await wait("page.querySelector('.home-install-code [role=status]').textContent === 'Install command copied'");
    await check("copyFallbackUsed === 'copy' && page.querySelector('.home-copy-button').dataset.copyState === 'copied' && !page.querySelector('.home-install-code textarea')", "icon copies on non-secure Tailnet HTTP through the fallback");
    await js("document.execCommand = () => false; page.querySelector('.home-copy-button').click()");
    await wait("page.querySelector('.home-copy-button').dataset.copyState === 'failed'");
    await check("getComputedStyle(page.querySelector('.home-install-code [role=status]')).position === 'absolute'", "copy error announcement is accessible without inline error text");
    await check("page.querySelector('[data-home-chart]').getBoundingClientRect().right <= innerWidth", "homepage chart fits a phone");
    await check("page.querySelector('a[href=\"/docs/overview\"]').textContent === 'Get started'", "clear onboarding action");
  });
  await run("navigation", async () => {
    await resize(320);
    await goto("/docs/overview", "blazeplot-docs");
    await check("(() => { const nav = site.shadowRoot.querySelector('blazeplot-topbar').shadowRoot; return [...nav.querySelectorAll('nav a')].every(a => a.getAttribute('aria-label') || a.textContent.trim()) && nav.querySelector('a[aria-current=page]').textContent.trim() === 'Docs'; })()", "primary links retain accessible labels and active state");
    await check("document.documentElement.scrollWidth <= innerWidth", "navigation fits 320px viewport");
    await check("site.shadowRoot.querySelector('footer').textContent.includes('Portfolio')", "secondary links remain available in footer");
  });
  await run("drawers", async () => {
    await resize(390);
    await goto("/docs/overview", "blazeplot-docs");
    await js("window.trigger = site.shadowRoot.querySelector('blazeplot-topbar').shadowRoot.querySelector('button'); trigger.focus(); trigger.click()");
    await wait("page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open");
    await screenshot("blazeplot-docs-drawer");
    await check("document.body.style.overflow === 'hidden'", "modal prevents background scrolling");
    // Native modal dialogs cycle through the browser UI (document.body) once per lap, so a fixed
    // Tab count can land on that stop depending on how many drawer links exist. Never let focus
    // rest on the page behind the drawer, and take one more Tab if it stopped on the browser stop.
    for (let i = 0; i < 21; i++) {
      if (i >= 20 && await js("document.activeElement === document.body") !== true) break;
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    }
    await check("page.activeElement === page.querySelector('site-drawer') || page.querySelector('site-drawer').contains(page.activeElement)", "tab focus remains in drawer");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await wait("!page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open");
    await check("document.body.style.overflow === '' && trigger.getRootNode().activeElement === trigger", "escape restores scrolling and focus");
    await js("trigger.click()");
    await wait("page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open");
    await resize(1280);
    await wait("!page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open");
  });
  await run("copy-contents", async () => {
    await goto("/docs/overview", "blazeplot-docs");
    await js("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } }); page.querySelector('[data-copy-code]').click()");
    await wait("page.querySelector('.code-toolbar [role=status]').textContent === 'Code copied'");
    await check("window.copied === page.querySelector('.code-block code').textContent", "copy preserves exact code without toolbar text");
    await js("navigator.clipboard.writeText = async () => { throw new Error('denied'); }; document.execCommand = () => false; page.querySelector('[data-copy-code]').click()");
    await wait("page.querySelector('.code-toolbar [role=status]').textContent.includes('Could not copy')");
    await screenshot("docs-overview");
    await check("[...page.querySelectorAll('.doc-toc a')].every(a => page.getElementById(a.hash.slice(1)))", "all generated contents links resolve");
  });
  await run("feedback", async () => {
    await goto("/previews/live", "blazeplot-previews");
    await js("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); page.querySelector('[data-live-copy]').click()");
    await wait("page.querySelector('[data-live-action-status]').textContent.includes('Could not copy')");
    await js("navigator.clipboard.writeText = async () => {}; page.querySelector('[data-live-copy]').click()");
    await wait("page.querySelector('[data-live-action-status]').textContent === 'Stats copied'");
    await js("window.originalBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function() { throw new Error('export failed'); }; page.querySelector('[data-live-screenshot]').click()");
    await wait("page.querySelector('[data-live-action-status]').textContent.includes('Could not export')");
    await js("HTMLCanvasElement.prototype.toBlob = window.originalBlob; page.querySelector('[data-live-screenshot]').click()");
    await wait("page.querySelector('[data-live-action-status]').textContent === 'Screenshot download started'");
    for (const unavailable of [true, false]) {
      await goto("/", "blazeplot-home", `HTMLCanvasElement.prototype.getContext = function() { ${unavailable ? "return null" : "throw new Error('Unexpected initialization failure')"}; };`);
      await check(`page.querySelector('[role=alert]').textContent.includes('${unavailable ? "WebGL2" : "could not start"}')`, "fallback explains the actual failure category");
      await check("!page.querySelector('[data-home-resume]')", "failed chart does not offer resume");
    }
  });
  await run("lazy-loading", async () => {
    await goto("/", "blazeplot-home");
    await check("!performance.getEntriesByType('resource').some(r => ['/previews/', 'docs-page', 'examples.md', 'FlameGraph'].some(part => r.name.includes(part)))", "home does not load preview or docs implementations");
    await goto("/previews/mobile", "blazeplot-previews");
    await check("!performance.getEntriesByType('resource').some(r => ['flamechart', 'histogram', 'server-sampled', 'live'].some(id => r.name.includes('/previews/' + id + '.ts')))", "mobile loads only its own demo");
    await goto("/docs/overview", "blazeplot-docs");
    await check("!performance.getEntriesByType('resource').some(r => r.name.includes('examples.md'))", "docs load only the selected markdown");
    await js("page.querySelector('a[href=\"/docs/examples\"]').click(); site.shadowRoot.querySelector('blazeplot-topbar').shadowRoot.querySelector('a[href=\"/previews\"]').click()");
    await wait("site.shadowRoot.querySelector('blazeplot-previews')?.shadowRoot?.querySelector('canvas')");
    await check("!site.shadowRoot.querySelector('blazeplot-docs')", "rapid navigation does not resurrect a stale page");
  });
  await run("visible-doc-charts", async () => {
    await resize(1280);
    await goto("/docs/examples", "blazeplot-docs");
    await check("page.querySelectorAll('canvas').length < page.querySelectorAll('[data-doc-chart]').length", "offscreen examples are not eagerly mounted");
    await js("window.draws = new WeakMap(); for (const name of ['drawArrays', 'drawArraysInstanced']) { const original = WebGL2RenderingContext.prototype[name]; WebGL2RenderingContext.prototype[name] = function(...args) { draws.set(this.canvas, (draws.get(this.canvas) || 0) + 1); return original.apply(this, args); }; } page.querySelector('[data-doc-chart=live-line]').scrollIntoView({behavior:'instant', block:'center'})");
    await wait("page.querySelector('[data-doc-chart=live-line] canvas')");
    await js("window.liveCanvas = page.querySelector('[data-doc-chart=live-line] canvas'); void 0");
    await wait("draws.get(liveCanvas) > 5");
    await js("window.scrollTo({top:0, behavior:'instant'})");
    await sleep(300);
    const stopped = await js("draws.get(liveCanvas)");
    await sleep(350);
    await check(`draws.get(liveCanvas) === ${stopped}`, "offscreen live chart stops GPU draws");
    await js("page.querySelector('[data-doc-chart=live-line]').scrollIntoView({behavior:'instant', block:'center'})");
    await wait(`draws.get(liveCanvas) > ${stopped}`);
    await check("page.querySelector('[data-doc-chart=live-line] canvas') === liveCanvas", "returning preserves the existing chart");
    await js("site.shadowRoot.querySelector('blazeplot-topbar').shadowRoot.querySelector('a[href=\"/docs/overview\"]').click()");
    await wait("!liveCanvas.isConnected");
    await sleep(150);
    const disposed = await js("draws.get(liveCanvas)");
    await sleep(300);
    await check(`draws.get(liveCanvas) === ${disposed}`, "leaving docs disposes chart activity");
  });
  await run("follow-helper", async () => {
    await resize(1280);
    await goto("/", "blazeplot-home");
    for (const [width, deviceScaleFactor] of [[1280, 1], [390, 1], [390, 2]] as const) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor, mobile: width === 390 });
      await wait(`innerWidth === ${width} && devicePixelRatio === ${deviceScaleFactor}`);
      await check(`(async () => {
        const canvas = page.querySelector('[data-home-chart] canvas');
        const chart = pageHost.homeChart;
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        await document.fonts.ready;
        await frame();
        await frame();
        const start = chart.getViewport();
        for (let i = 0; i < 16; i++) {
          await frame();
          const view = chart.getViewport();
          const offset = (view.xMin - start.xMin) * canvas.width / 419;
          if (Math.abs(view.xMax - view.xMin - 419) > 0.01 || Math.abs(offset - Math.round(offset)) > 0.001) return false;
          if (view.yMin !== start.yMin || view.yMax !== start.yMax) return false;
        }
        return chart.getViewport().xMin > start.xMin;
      })()`, `live chart scrolls in whole device pixels at ${width}px and DPR ${deviceScaleFactor}`);
    }
  });
  await run("home-reduced-motion", async () => {
    await goto("/", "blazeplot-home", `
      const media = window.matchMedia.bind(window);
      window.matchMedia = query => query === "(prefers-reduced-motion: reduce)" ? media("all") : media(query);
    `);
    await check("pageHost.homeChart.getFollowXState() === 'paused'", "reduced motion starts with the plot at rest");
    await js("page.querySelector('[data-home-resume]').click()");
    await wait("pageHost.homeChart.getFollowXState() === 'following' && pageHost.homeChart.getViewport().xMax > 419");
  });
  await run("control-styles", async () => {
    await resize(390);
    await goto("/", "blazeplot-home");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await js("page.querySelector('.home-copy-button').focus()");
    await check("getComputedStyle(page.querySelector('.home-copy-button')).outlineStyle !== 'none'", "keyboard focus is visibly outlined");
    await check("getComputedStyle(page.querySelector('a[href=\"/docs/overview\"]')).borderTopStyle === 'solid'", "utility borders render inside shadow roots");
    await check("page.querySelector('a[href=\"/docs/overview\"]').getBoundingClientRect().height >= 36", "controls have usable height");
    await check("getComputedStyle(pageHost).getPropertyValue('--muted').trim() === '#b5afa8'", "muted text uses the shared readable token");
    await screenshot("home-polished-mobile");
  });
  await run("legend", async () => {
    await goto("/", "blazeplot-home");
    await js(`(async () => {
      const { Chart, StaticDataset } = await import('${viteFsRoot}/src/index.ts');
      const { legendPlugin } = await import('${viteFsRoot}/src/plugins/legend.ts');
      window.legendHost = document.createElement('div'); legendHost.style.cssText = 'width:500px;height:300px'; document.body.append(legendHost);
      window.legendChart = new Chart(legendHost, { plugins: [legendPlugin()] });
      window.legendSeries = legendChart.addLine({ dataset:new StaticDataset([0,1],[0,1]), name:'Signal' });
      legendChart.fitToData(); legendChart.start();
      window.legendButton = legendHost.querySelector('.blazeplot-legend button'); legendButton.focus();
      window.legendFactory = legendPlugin;
    })()`);
    await cdp.send("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r", unmodifiedText:"\r" });
    await cdp.send("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 });
    await check("!legendSeries.visible && document.activeElement === legendButton && legendButton.getAttribute('aria-pressed') === 'false'", "keyboard toggle preserves focus and updates pressed state");
    await js("legendButton.click(); legendChart.setTheme({legendTextColor:'#123456'})");
    await check("legendSeries.visible && document.activeElement === legendButton && legendHost.querySelector('button') === legendButton", "repeated toggle and theme update retain the same button");
    await check("!legendButton.hasAttribute('role') && legendHost.querySelector('.blazeplot-legend').getAttribute('role') === 'group'", "native button semantics remain intact");
    await js("window.secondSeries = legendChart.addLine({capacity:10,name:'Second'}); legendChart.removeSeries(secondSeries)");
    await check("legendHost.querySelectorAll('.blazeplot-legend button').length === 1 && document.activeElement === legendButton", "adding and removing other series preserves focus");
    await js("legendChart.removeSeries(legendSeries)");
    await check("legendHost.querySelectorAll('.blazeplot-legend button').length === 0", "removed series disappear from legend");
    await js("legendChart.dispose(); legendHost.remove()");
    await js(`(async () => {
      const { Chart } = await import('${viteFsRoot}/src/index.ts');
      window.legendHost = document.createElement('div'); legendHost.style.cssText = 'width:500px;height:300px'; document.body.append(legendHost);
      window.legendChart = new Chart(legendHost, { plugins: [legendFactory({toggleOnClick:false})] });
      legendChart.addLine({capacity:10,name:'Read only'});
    })()`);
    await check("legendHost.querySelector('.blazeplot-legend').textContent.includes('Read only') && !legendHost.querySelector('.blazeplot-legend button')", "noninteractive legend has no inert buttons");
    await js("legendChart.dispose(); legendHost.remove()");
  });
  if (only === "production") await run("production", async () => {
    await resize(1280);
    for (const [path, component] of [["/", "blazeplot-home"], ["/docs/overview#quick-start", "blazeplot-docs"], ["/previews/mobile", "blazeplot-previews"], ["/previews/features", "blazeplot-previews"]]) {
      await goto(path!, component!);
      await check("!page.querySelector('[role=alert]')", "production route loads without errors");
      if (component === "blazeplot-docs") await check("page.querySelector('site-drawer')?.shadowRoot?.querySelector('dialog') && !page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open", "production registers and hides the closed drawer");
      if (component === "blazeplot-previews") await check("page.querySelector('h1').getBoundingClientRect().top < 180", "production preview navigation stays compact");
      if (path!.includes('#')) await wait("page.activeElement?.id === 'quick-start'");
    }
    await screenshot("production-desktop");
    await resize(390);
    await goto("/docs/overview", "blazeplot-docs");
    await js("site.shadowRoot.querySelector('blazeplot-topbar').shadowRoot.querySelector('button').click()");
    await wait("page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open");
    await screenshot("production-mobile-drawer");
    await cdp.send("Input.dispatchKeyEvent", {type:"keyDown", key:"Escape", code:"Escape", windowsVirtualKeyCode:27});
    await cdp.send("Input.dispatchKeyEvent", {type:"keyUp", key:"Escape", code:"Escape", windowsVirtualKeyCode:27});
    await wait("!page.querySelector('site-drawer').shadowRoot.querySelector('dialog').open");
  });
  // CASES
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("Website UX checks passed.");
  cdp.close();
} catch (error) {
  console.error("Pending requests:", [...pendingRequests.values()]);
  throw error;
} finally {
  chrome?.kill();
  server.kill();
  if (chrome) await chrome.exited;
  await server.exited;
  await rm(profile, { recursive: true, force: true });
}

async function run(name: string, fn: () => Promise<void>): Promise<void> {
  if (only && only !== name) return;
  await fn();
  console.log(`✓ ${name}`);
}
async function resize(width: number): Promise<void> {
  viewportWidth = width;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
}
async function js(expression: string): Promise<unknown> { return evaluate(cdp, expression, true); }
async function wait(expression: string): Promise<void> {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (await js(`Boolean(${expression})`)) return;
    await sleep(50);
  }
  throw new Error(`Timed out: ${expression}`);
}
async function goto(path: string, component: string, initScript = ""): Promise<void> {
  await openTab();
  const url = new URL(base + path);
  url.searchParams.set("uxRun", String(++navigation));
  const marker = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__uxDocument = ${navigation}; ${initScript}`,
  }) as { identifier: string };
  try {
    await cdp.send("Page.navigate", { url: url.href });
    await wait(`window.__uxDocument === ${navigation} && location.href === ${JSON.stringify(url.href)} && document.querySelector('blazeplot-site')?.shadowRoot?.querySelector('${component}')?.shadowRoot`);
  } finally {
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: marker.identifier });
  }
  await js(`window.site = document.querySelector('blazeplot-site'); window.pageHost = site.shadowRoot.querySelector('${component}'); window.page = pageHost.shadowRoot; void 0`);
  await wait(`page.querySelector('canvas, article h1, article h2, [role="alert"]')`);
  await cdp.send("Page.bringToFront");
  await wait("[...page.querySelectorAll('canvas')].every(canvas => canvas.width > 0 && canvas.height > 0)");
  if (path === "/previews/live") await wait("!page.querySelector('[data-live-overlay-text]').textContent.includes('booting')");
}
async function check(expression: string, message: string): Promise<void> {
  if (!await js(expression)) throw new Error(message + " " + JSON.stringify(await js("({active:document.activeElement?.tagName, legendVisible:window.legendSeries?.visible, same:window.legendButton === document.activeElement, pressed:window.legendButton?.getAttribute('aria-pressed'), pageActive:window.page?.activeElement?.outerHTML, dialog:window.page?.querySelector(\"site-drawer\")?.shadowRoot?.activeElement?.outerHTML})")));
}
async function screenshot(name: string): Promise<void> {
  await mkdir("build/website-ux", { recursive: true });
  const result = await cdp.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  await Bun.write(`build/website-ux/${name}.png`, Buffer.from(result.data, "base64"));
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not allocate test port");
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function openTab(): Promise<void> {
  if (tabId) {
    await fetch(`http://127.0.0.1:${debugPort}/json/close/${tabId}`);
    cdp.close();
  }
  pendingRequests.clear();
  const target = await createTarget(debugPort, "about:blank");
  tabId = target.webSocketDebuggerUrl.split("/").at(-1)!;
  cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const send = cdp.send.bind(cdp);
  cdp.send = (method, params) => {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      send(method, params),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`CDP timeout: ${method} ${String(params?.expression ?? "")}`)), 20_000); }),
    ]).finally(() => clearTimeout(timer));
  };
  await cdp.send("Network.enable");
  cdp.on("Network.requestWillBeSent", (params) => {
    const event = params as { requestId: string; request: { url: string } };
    pendingRequests.set(event.requestId, event.request.url);
  });
  for (const event of ["Network.loadingFinished", "Network.loadingFailed"]) {
    cdp.on(event, (params) => pendingRequests.delete((params as { requestId: string }).requestId));
  }
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await cdp.send("Page.bringToFront");
  await mkdir("build/website-ux/downloads", { recursive: true });
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: join(process.cwd(), "build/website-ux/downloads") });
  cdp.on("Runtime.exceptionThrown", (error) => errors.push(JSON.stringify(error)));
  await resize(viewportWidth);
}
