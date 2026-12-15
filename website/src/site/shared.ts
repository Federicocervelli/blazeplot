export type Section = "home" | "docs" | "previews";
export function isBenchmarkPage(slug: string): boolean {
  return slug === "benchmarks" || slug === "benchmark-results";
}

export type PreviewId = "live" | "sensor" | "features" | "histogram" | "linked" | "server-sampled" | "flamechart" | "render-loop" | "mobile" | "service-map" | "social-network";

export interface PreviewLink {
  title: string;
  id: PreviewId;
  group: string;
  description: string;
  docs: string;
  /** File under website/src/site/previews/ that implements the demo. */
  source: string;
}

export const PREVIEWS: readonly PreviewLink[] = [
  { title: "Live performance", id: "live", group: "Streaming", description: "Adjust the sample window or pause the stream to inspect a frame.", docs: "performance-recipes", source: "live.ts" },
  { title: "Sensor stream", id: "sensor", group: "Streaming", description: "Pan back to inspect gaps in readings on two Y axes.", docs: "live-data", source: "sensor.ts" },
  { title: "Server-sampled", id: "server-sampled", group: "Streaming", description: "Compare min/max buckets with 5-second candles from the Binance public API.", docs: "examples#server-sampled-min-max-buckets", source: "server-sampled.ts" },
  { title: "Feature gallery", id: "features", group: "Interaction", description: "Hover for values. Hold Ctrl and drag to measure.", docs: "built-in-plugins", source: "features.ts" },
  { title: "Linked charts", id: "linked", group: "Interaction", description: "Pan or zoom either chart to move both along the X axis.", docs: "examples#linked-charts", source: "features.ts" },
  { title: "Mobile", id: "mobile", group: "Interaction", description: "Drag to pan, pinch to zoom and double-tap to reset.", docs: "theming-and-layout", source: "mobile.ts" },
  { title: "Histogram", id: "histogram", group: "Chart types", description: "Hover over a bar for its range and frequency. Scroll to zoom.", docs: "examples#histogram", source: "histogram.ts" },
  { title: "Flame chart", id: "flamechart", group: "Chart types", description: "Hover over a frame for its duration. Scroll to zoom.", docs: "built-in-plugins", source: "flamechart.ts" },
  { title: "Service map", id: "service-map", group: "Graphs", description: "Drag a service to move it. Drag the background to pan.", docs: "built-in-plugins#graphs-of-nodes-and-edges", source: "service-map.ts" },
  { title: "Social network", id: "social-network", group: "Graphs", description: "Zoom in to see individual connections among 20,000 people and 100,000 friendships.", docs: "built-in-plugins#large-graphs", source: "social-network.ts" },
  { title: "Render loop", id: "render-loop", group: "Rendering", description: "Append a sample or pan to compare render counts.", docs: "performance-recipes", source: "render-loop.ts" },
] as const;

export const PREVIEW_GROUPS: readonly string[] = [...new Set(PREVIEWS.map((preview) => preview.group))];

export const REPO_URL = "https://github.com/Federicocervelli/blazeplot";

function appBaseUrl(): string {
  return import.meta.env?.BASE_URL ?? "/";
}

export function appHref(route: string): string {
  const baseUrl = appBaseUrl();
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const normalizedRoute = route.replace(/^\/+|\/+$/gu, "");
  return normalizedRoute === "" || normalizedRoute === "home" ? normalizedBase : `${normalizedBase}${normalizedRoute}`;
}

export function appRouteFromHash(hashHref: string): string | null {
  const hash = hashHref.replace(/^#/, "").replace(/^\/+|\/+$/gu, "");
  if (hash === "home") return "home";
  if (hash === "previews" || hash.startsWith("previews/") || hash.startsWith("docs/")) return hash;
  return null;
}

export function appRouteFromPath(pathname: string): string | null {
  const basePath = new URL(appBaseUrl(), window.location.origin).pathname;
  let relative = pathname;
  if (relative.startsWith(basePath)) relative = relative.slice(basePath.length);
  relative = relative.replace(/^\/+|\/+$/gu, "");

  if (relative === "") return "home";
  if (relative === "home") return "home";
  if (relative === "docs") return "docs/overview";
  if (relative === "previews" || relative.startsWith("previews/") || relative.startsWith("docs/")) return relative;
  if (relative === "features") return "previews/features";
  if (relative === "histogram") return "previews/histogram";
  if (relative === "sensor") return "previews/sensor";
  if (relative === "linked") return "previews/linked";
  if (relative === "server-sampled") return "previews/server-sampled";
  if (relative === "flamechart") return "previews/flamechart";
  if (relative === "mobile") return "previews/mobile";
  if (relative === "service-map") return "previews/service-map";
  if (relative === "social-network") return "previews/social-network";
  return null;
}
