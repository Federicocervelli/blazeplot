import { copyCode } from "../copy-code.ts";
import { LitElement, html, svg, unsafeCSS, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { Chart, UniformRingBuffer } from "../../../../src/index.ts";
import { crosshairPlugin } from "../../../../src/plugins/crosshair.ts";
import { interactionsPlugin } from "../../../../src/plugins/interactions.ts";
import benchmarks from "../../../../benchmarks/latest.json";
import { renderMarkdown } from "../../markdown.ts";
import { showChartFallback } from "../charts/dom.ts";
import { siteChartOptions } from "../charts/options.ts";
import homeCss from "../home.css?inline";
import { siteStyles } from "../styles.ts";
import { appHref, PREVIEWS, PREVIEW_GROUPS } from "../shared.ts";

const WAVE = html`
  <svg class="wave" viewBox="0 0 1440 370" preserveAspectRatio="none" aria-hidden="true">
    ${Array.from({ length: 64 }, (_, i) => svg`
      <path d=${`M-20 ${70 + i * 3} C320 ${390 - i * 4} 430 ${20 + i * 5} 785 ${158 + i * 3} S1220 ${270 - i * 5} 1460 ${32 + i * 4}`}/>`)}
  </svg>`;

const COLORS = ["#ff692e", "#55baff", "#41dfac"];

// Layer broad peaks and short bursts so the same sample always has the same value.
function channelValue(x: number, index: number): number {
  const t = x + index * 64;
  const peak = (1 + Math.sin(t / 22) * 0.7 + Math.sin(t / 9) * 0.3) / 2;
  const burst = Math.sin(t * 43.8) * Math.sin(t * 1.71) + Math.cos(t * 0.53) * 0.5;
  return 42 - index * 18 + (44 - index * 9) * peak + (4 + peak * 5) * burst;
}

const QUICK_START = `\`\`\`ts
import { Chart } from "blazeplot";

export function plotCPU(
  el: HTMLElement,
  socket: WebSocket,
) {
  const chart = new Chart(el, {
    followX: { window: 60_000 },
    autoFitY: true,
  });
  const cpu = chart.addLine({
    capacity: 100_000,
  });
  const onSample = (event: MessageEvent) => {
    const { time, value } =
      JSON.parse(event.data);
    cpu.append({ x: time, y: value });
  };

  chart.start();
  socket.addEventListener("message", onSample);
  return () => {
    socket.removeEventListener("message", onSample);
    chart.dispose();
  };
}
\`\`\``;

const COMPARISONS = [
  { label: "Pan", scenario: "line-10m-accelerated-pan", metric: "rafFps", title: "10M points · accelerated pan", measure: "Frames per second" },
  { label: "Stream", scenario: "line-1m-stream", metric: "workP95Ms", title: "1M points · live stream", measure: "Main-thread time per frame (p95)" },
  { label: "First render", scenario: "line-1m-static", metric: "readyMs", title: "1M points · static line", measure: "Time to first frame" },
] as const;

type Comparison = typeof COMPARISONS[number];
interface BenchResult {
  readonly library: string;
  readonly ok: boolean;
  readonly metrics?: Record<string, { readonly median: number } | undefined>;
}

function readComparison(comparison: Comparison) {
  const scenario = benchmarks.scenarios.find(item => item.name === comparison.scenario);
  const libraries: Record<string, { name: string; version: string }> = benchmarks.libraries;
  const results: readonly BenchResult[] = scenario?.results ?? [];
  const rows = results.flatMap(result => {
    const value = result.metrics?.[comparison.metric]?.median;
    if (!result.ok || value === undefined || !Number.isFinite(value)) return [];
    return [{ id: result.library, name: libraries[result.library]?.name ?? result.library, value }];
  });
  // Five equal intervals with round labels and a common zero for every library.
  const peak = Math.max(0, ...rows.map(row => row.value));
  const magnitude = 10 ** Math.floor(Math.log10((peak || 1) / 5));
  const step = Math.ceil(peak / 5 / magnitude) * magnitude || 1;
  return { ...benchmarks.metrics[comparison.metric], ...comparison, rows, step };
}

const comparisons = COMPARISONS.map(readComparison).filter(item => item.rows.length);
const benchDate = new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })
  .format(new Date(benchmarks.generatedAt));

export class BlazeplotHomePage extends LitElement {
  static override styles = [siteStyles, unsafeCSS(homeCss)];
  static override properties = { followingLive: { state: true }, comparisonIndex: { state: true } };

  declare private comparisonIndex: number;

  private homeChart: Chart | null = null;
  declare private followingLive: boolean;

  constructor() {
    super();
    this.comparisonIndex = 0;
    this.followingLive = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  private resumeLive: (() => void) | null = null;
  private readonly quickStartHtml = renderMarkdown(QUICK_START);
  private homeStreamRaf = 0;
  private unsubscribeHomeState: (() => void) | null = null;

  override disconnectedCallback(): void {
    this.disposeHomeChart();
    super.disconnectedCallback();
  }

  override firstUpdated(): void {
    this.mountHomeChart();
  }

  override render(): TemplateResult {
    return html`
      ${this.renderHero()}
      ${this.renderQuickStart()}
      ${this.renderBenchmarks()}
      ${this.renderDemos()}
    `;
  }

  private renderHero(): TemplateResult {
    return html`
      <section class="hero" data-enter>
        ${WAVE}
        <div class="site-wrap hero-grid">
          <div class="intro">
            <h1>Real-time charts<br>for <em>JavaScript.</em></h1>
            <div class="actions">
              <a class="btn btn-primary btn-lg" href=${appHref("docs/overview")}>Get started</a>
              <a class="btn btn-lg" href=${appHref("previews")}>View demos</a>
            </div>
            <div class="code-block home-install-code" @click=${copyCode}>
              <div class="flex items-center">
                <pre class="flex-1 py-2.5!"><span class="select-none text-fg-3">$ </span><code>npm install blazeplot</code></pre>
                <button type="button" class="home-copy-button icon-btn mr-1" data-copy-code data-copy-state="ready" aria-label="Copy install command" title="Copy command">
                  <svg data-copy-icon width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>
                  <svg data-copied-icon width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="m5 12 4 4L19 6" /></svg>
                  <svg data-copy-failed-icon width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="M12 9v4m0 4h.01M10.3 3.9 1.9 18.5a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
                </button>
              </div>
              <span class="sr-only" role="status" aria-live="polite"></span>
            </div>
          </div>
          <div class="home-plot">
            <div data-home-chart></div>
            ${!this.followingLive ? html`
              <button type="button" class="btn" data-home-resume @click=${() => this.resumeLive?.()}>Resume live</button>
            ` : nothing}
          </div>
        </div>
      </section>
    `;
  }

  private renderQuickStart(): TemplateResult {
    return html`
      <section>
        <div class="site-wrap grid items-center gap-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] lg:gap-16">
          <div>
            <h2>WebSocket stream</h2>
            <p class="mt-5 max-w-[38ch] text-lg text-fg-2">Send each CPU reading as <code>{ time, value }</code> with a timestamp in milliseconds. The chart follows the last minute and stores up to 100,000 samples.</p>
            <p class="mt-4 max-w-[38ch] text-fg-2">Call the returned function on unmount to detach the listener and dispose of the chart.</p>
            <a class="link mt-4" href=${appHref("docs/live-data")}>Streaming API</a>
          </div>
          <div class="article min-w-0 [&_.code-block]:my-0" @click=${copyCode}>${unsafeHTML(this.quickStartHtml)}</div>
        </div>
      </section>
    `;
  }

  private renderBenchmarks(): TemplateResult {
    const current = comparisons[this.comparisonIndex];
    if (!current) return html``;
    const { rows, unit, step } = current;
    const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: unit === "fps" ? 1 : 3 });
    return html`
      <section class="bench" aria-labelledby="bench-title">
        <div class="site-wrap">
          <div class="bench-heading">
            <h2 id="bench-title">Benchmarks</h2>
            <a class="link" href=${appHref("docs/benchmarks")}>Full results <span aria-hidden="true">→</span></a>
          </div>
          <div class="bench-modes" role="group" aria-label="Benchmark scenario">
            ${comparisons.map((item, index) => html`
              <button type="button" aria-pressed=${index === this.comparisonIndex ? "true" : "false"}
                @click=${() => { this.comparisonIndex = index; }}>${item.label}</button>
            `)}
          </div>
          <div aria-live="polite" aria-atomic="true">
            <div class="bench-measure">
              <h3>${current.title}</h3>
              <span>${current.measure} · ${current.direction === "max" ? "higher" : "lower"} is better</span>
            </div>
            <dl class="bench-plot">
              ${rows.map(row => html`
                <div class="bench-row" data-library=${row.id}>
                  <dt>${row.name}</dt>
                  <dd>
                    <span class="bench-track" aria-hidden="true"><span style=${`width:${row.value / (5 * step) * 100}%`}></span></span>
                    <span class="bench-value">${format.format(row.value)} <small>${unit}</small></span>
                  </dd>
                </div>
              `)}
            </dl>
            <div class="bench-scale" aria-hidden="true">
              ${Array.from({ length: 6 }, (_, index) => html`<span>${format.format(index * step)}</span>`)}
            </div>
          </div>
          <div class="bench-run">
            <span>BlazePlot ${benchmarks.libraries.blazeplot.version} · Chrome · ${benchmarks.environment.machine.cpuModel.trim()}</span>
            <span>Median of ${benchmarks.options.runs} runs · ${benchDate}</span>
          </div>
        </div>
      </section>
    `;
  }

  private renderDemos(): TemplateResult {
    return html`
      <section aria-labelledby="demos-title">
        <div class="site-wrap">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="demos-title">Demos</h2>
            <a class="link" href=${appHref("docs/examples")}>Code examples</a>
          </div>
          ${PREVIEW_GROUPS.map(group => html`
            <div class="demo-row">
              <h3>${group}</h3>
              <ul>
                ${PREVIEWS.filter(preview => preview.group === group).map(preview => html`
                  <li><a href=${appHref(`previews/${preview.id}`)}>${preview.title}</a></li>
                `)}
              </ul>
            </div>
          `)}
        </div>
      </section>
    `;
  }

  private mountHomeChart(): void {
    const target = this.renderRoot.querySelector<HTMLElement>("[data-home-chart]");
    if (!target) return;

    const span = 419;
    let scrollX = 0;
    // Keep one sample beyond the right edge so the area reaches it between appends.
    let nextX = span + 2;
    const resetViewport = () => ({ xMin: scrollX, xMax: scrollX + span, yMin: -6, yMax: 106 });
    try {
      const chart = new Chart(target, siteChartOptions({
        grid: true,
        axes: { x: { position: "outside" }, y: { position: "outside" } },
        plugins: [
          interactionsPlugin({
            // Wheel and trackpad scrolling stay with the page on the landing hero.
            wheelZoom: false,
            trackpadPan: false,
            shiftDragPan: true,
            boxZoom: true,
            doubleClickReset: true,
            pinchZoom: true,
            doubleTapReset: true,
            resetViewport,
          }),
          crosshairPlugin({ mode: "crosshair", axis: "xy", snap: "nearest-x" }),
        ],
      }));

      this.homeChart = chart;
      const series = COLORS.map((color, index) => {
        const dataset = new UniformRingBuffer((span + 1) * 2);
        for (let x = 0; x < nextX; x++) dataset.push(x, channelValue(x, index));
        return chart.addArea({ dataset }, { color, fillColor: color + "18", lineWidth: 1.6 });
      });
      chart.setViewport(resetViewport());
      const canvas = target.querySelector("canvas")!;
      // Fractional pixel shifts change the coverage of steep segments on every frame.
      // Follow the clock alone (not the extra sample), snapping only the displayed offset.
      chart.followX({
        window: span,
        series: [],
        currentX: () => {
          const pixelsPerSample = canvas.width / span;
          return span + Math.floor(scrollX * pixelsPerSample) / pixelsPerSample;
        },
        pauseOnInteraction: true,
      });
      if (!this.followingLive) chart.setFollowXPaused(true);
      this.unsubscribeHomeState = chart.subscribe("followxchange", ({ state }) => {
        this.followingLive = state === "following";
      });
      this.resumeLive = () => {
        chart.setViewport(resetViewport());
        chart.setFollowXPaused(false);
      };
      chart.start();

      const pointsPerSecond = 24;
      let lastFrame = performance.now();
      const frame = (now: number): void => {
        const elapsed = Math.min(80, now - lastFrame);
        lastFrame = now;
        if (chart.getFollowXState() === "following") {
          scrollX += (elapsed / 1000) * pointsPerSecond;
          while (nextX <= scrollX + span + 1) {
            series.forEach((item, index) => item.append({ x: nextX, y: channelValue(nextX, index) }));
            nextX++;
          }
        }
        this.homeStreamRaf = requestAnimationFrame(frame);
      };
      this.homeStreamRaf = requestAnimationFrame(frame);
    } catch (error) {
      this.disposeHomeChart();
      this.followingLive = true;
      showChartFallback(target, error);
    }
  }

  private disposeHomeChart(): void {
    if (this.homeStreamRaf !== 0) cancelAnimationFrame(this.homeStreamRaf);
    this.homeStreamRaf = 0;
    this.unsubscribeHomeState?.();
    this.unsubscribeHomeState = null;
    this.homeChart?.dispose();
    this.homeChart = null;
    this.resumeLive = null;
  }
}

export function defineBlazeplotHomePage(): void {
  if (!customElements.get("blazeplot-home")) {
    customElements.define("blazeplot-home", BlazeplotHomePage);
  }
}
