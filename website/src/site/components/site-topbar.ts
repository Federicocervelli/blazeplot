import { LitElement, html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import githubSvg from "../../github-mark.svg?raw";
import logoUrl from "../../blazeplot-dark-cropped.png";
import { appHref, REPO_URL, type Section } from "../shared.ts";
import { siteStyles } from "../styles.ts";

declare const __BLAZEPLOT_VERSION__: string;

type NavSection = Section | "benchmarks";

const NAV: ReadonlyArray<{ section: NavSection; label: string; href: string }> = [
  { section: "docs", label: "Docs", href: "docs/overview" },
  { section: "previews", label: "Demos", href: "previews" },
  { section: "benchmarks", label: "Benchmarks", href: "docs/benchmarks" },
];

export class BlazeplotTopbar extends LitElement {
  static override styles = siteStyles;
  static override properties = { section: { attribute: false } };
  declare section: NavSection;
  constructor() { super(); this.section = "home"; }

  override render(): TemplateResult {
    const hasSectionNav = this.section === "docs";
    return html`
      <header class="border-b border-line bg-bg/85 backdrop-blur-md">
        <div class="site-nav mx-auto flex h-[var(--header-h)] items-center gap-3">
          ${hasSectionNav ? html`
            <button type="button" class="icon-btn -ml-2 md:hidden" aria-label="Open docs navigation" aria-haspopup="dialog" @click=${this.openSectionNavigation}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            </button>` : nothing}
          <a href=${appHref("home")} class="flex shrink-0 items-center" aria-label="BlazePlot home" aria-current=${this.section === "home" ? "page" : "false"}>
            <img src=${logoUrl} alt="BlazePlot" width="104" height="26" class="block h-[22px] w-auto sm:h-[28px]" />
          </a>
          <a href=${`${REPO_URL}/releases`} target="_blank" rel="noreferrer" class="hidden rounded-full border border-line px-2 py-0.5 font-mono text-[11px] text-fg-3 hover:border-line-strong hover:text-fg-2 md:inline-block">v${__BLAZEPLOT_VERSION__}</a>
          <nav aria-label="Main navigation" class="ml-auto flex items-center gap-1 text-base">
            ${NAV.map((item) => html`
              <a href=${appHref(item.href)} aria-current=${this.section === item.section ? "page" : "false"}
                class="${item.section === "benchmarks" ? "hidden sm:block" : ""} rounded-md px-2.5 py-1.5 font-medium ${this.section === item.section ? "text-fg" : "text-fg-2 hover:text-fg"}">${item.label}</a>
            `)}
          </nav>
          <a href=${REPO_URL} target="_blank" rel="noreferrer" aria-label="BlazePlot on GitHub" class="github btn">
            <span aria-hidden="true" class="inline-flex h-[18px] w-[18px] [&_svg]:h-full [&_svg]:w-full">${unsafeHTML(githubSvg)}</span><span class="hidden sm:inline">GitHub ↗</span>
          </a>
        </div>
      </header>
    `;
  }

  private readonly openSectionNavigation = (): void => {
    window.dispatchEvent(new CustomEvent("blazeplot-docs-nav-toggle"));
  };
}

export function defineBlazeplotTopbar(): void {
  if (!customElements.get("blazeplot-topbar")) customElements.define("blazeplot-topbar", BlazeplotTopbar);
}
