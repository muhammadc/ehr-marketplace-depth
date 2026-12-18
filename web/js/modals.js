/* Theme switcher, About / Methodology / Correct-the-Record modals, and Global Search omnibox. */

import {
  TIER_RANK,
  actions,
  categoryNameMap,
  esc,
  fmt,
  getDataCollectedAt,
  isDarkTheme,
  state,
  vendorNameMap,
  vendorShortNameMap,
} from "./state.js";
import { getVendorModel } from "./model.js";

const ICON_SUN =
  '<svg class="ui-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
const ICON_MOON =
  '<svg class="ui-icon" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

const CORRECTION_REPO = "muhammadc/ehr-marketplace-depth";
const CORRECTION_ELEMENT_LABELS = {
  general_vendor: "General Vendor Record / Overview",
  portal_links: "Marketplace / Developer / §170.404 / FHIR Links",
  coverage_gates: "Coverage Status, Blind-Spot & Gate Notes",
  counts_inflation: "App Count, Deduplication & T0 Inflation Audit",
  commercial_terms: "§170.404 Commercial Terms & Friction Level",
  fhir_smart: "Live FHIR R4 Read/Write & SMART Capabilities",
  proprietary_api: "Proprietary & Partner API Surface / Routes",
  app_listing: "Specific App Listing / Depth Tier / Domain",
  workflow_cell: "API Workflow Matrix Cell (35×12)",
  new_ehr: "Suggest Adding a New EHR",
  other: "Other / Methodology / UI Feedback",
};

let activeCustomCorrectionSnapshot = null;

export function syncThemeUi() {
  const dark = isDarkTheme();
  const icon = document.getElementById("theme-toggle-icon");
  const label = document.getElementById("theme-toggle-label");
  if (icon) icon.innerHTML = dark ? ICON_SUN : ICON_MOON;
  if (label) label.textContent = dark ? "Sunlit Limestone" : "Dark Basalt";
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", dark ? "#111315" : "#F9F8F5");
}

export function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("ehr-depth-theme", theme);
  } catch (e) {}
  syncThemeUi();
  if (state.data) {
    actions.renderHeatmap();
    actions.renderOverlapMatrix();
  }
}

export function openAboutModal(expandPrompt = false) {
  const backdrop = document.getElementById("about-modal-backdrop");
  if (!backdrop) return;
  backdrop.hidden = false;
  const drawer = document.getElementById("prompt-drawer");
  if (drawer && expandPrompt) drawer.open = true;
}

export function closeAboutModal() {
  const backdrop = document.getElementById("about-modal-backdrop");
  if (backdrop) backdrop.hidden = true;
}

function renderAuditVerificationBlock() {
  const el = document.getElementById("audit-verification-block");
  if (!el || !state.data || el.dataset.rendered === "1") return;
  el.dataset.rendered = "1";

  const canaries = state.data.audits?.canary?.results || [];
  const multiCanaries = canaries.filter((c) => c.matched_ehrs.length >= 2);
  const mergedCleanly = multiCanaries.filter((c) => c.single_canonical_resolved).length;
  const canaryListHtml = canaries
    .slice(0, 12)
    .map(
      (c) => `
    <li>
      <span><strong>${esc(c.canary)}</strong> (${c.matched_ehrs.length} EHRs: <span class="mono">${esc(c.matched_ehrs.join(", "))}</span>)</span>
      <span>${c.single_canonical_resolved ? '<span class="badge badge-complete">1 Entity</span>' : c.matched_ehrs.length ? '<span class="badge badge-partial">Split</span>' : '<span class="badge badge-neutral">Not Listed</span>'}</span>
    </li>`
    )
    .join("");

  el.innerHTML = `
    <div class="audit-card audit-card--full">
      <h4>How &ldquo;Commercial Friction&rdquo; &amp; Pricing Transparency Are Defined</h4>
      <p class="section-desc">
        Each vendor&rsquo;s <strong>Friction</strong> rating synthesizes four primary-source criteria extracted from its mandatory ASTP/ONC &sect;170.404 API fee/business-practice disclosures, actual developer registration flow, and partner fee schedules: (1) <strong>sandbox &amp; signup self-service</strong>, (2) <strong>developer membership &amp; setup fees</strong>, (3) <strong>marketplace validation &amp; listing gates</strong>, and (4) <strong>per-call, per-provider, or per-facility production fees</strong> for write-capable APIs.
      </p>
      <div class="friction-grid">
        <div class="friction-tier-box">
          <div><span class="badge friction-low">Low Friction</span></div>
          <p>Open self-serve developer registration with immediate API credentials, $0 developer entry for read and write endpoints (or transparent OSS/self-hosted tier), and minimal commercial gating to test or launch integrations.</p>
          <ul>
            <li>Self-serve sandbox &amp; credentials (Medplum, Canvas Medical, DrChrono)</li>
            <li>$0 entry for OAuth / FHIR read &amp; write or open REST/MCP</li>
            <li>No mandatory multi-thousand-dollar partner gate to build</li>
          </ul>
        </div>
        <div class="friction-tier-box">
          <div><span class="badge friction-moderate">Medium Friction</span></div>
          <p>Public $0 registration for ONC-certified FHIR R4 and transparent documentation, <em>but</em> production proprietary/write APIs or official Marketplace placement require a paid developer tier or commercial partner contract.</p>
          <ul>
            <li>Open $0 certified FHIR R4 / SMART access (Epic, athenahealth, NextGen, eClinicalWorks, CharmHealth)</li>
            <li>Published or contract-scoped paid tiers for private write APIs (e.g., Epic Showroom $4.5k&ndash;$47k/yr; Elation Core Dev $150/provider/mo)</li>
            <li>Or email/click-through review gating sandbox credentials</li>
          </ul>
        </div>
        <div class="friction-tier-box">
          <div><span class="badge friction-high">High Friction</span></div>
          <p>One or more major structural barriers that block self-serve development or raise unit economics for third-party apps:</p>
          <ul>
            <li><strong>Partner-gated / no public sandbox</strong> (ModMed, AdvancedMD, Tebra, Netsmart, MEDITECH, MatrixCare, WellSky, Homecare Homebase, SimplePractice)</li>
            <li><strong>Steep upfront / annual fees</strong> (e.g., Oracle OPN + Millennium $18.5k Yr-1 + $10k setup; Veradigm Connect Gold&ndash;Platinum Plus $499&ndash;$2,499/mo; Ontada $13k&ndash;$325k/yr)</li>
            <li><strong>Per-facility / per-call production fees</strong> (e.g., PointClickCare $65/app/facility/mo; Tebra $3k/yr + $0.005&ndash;$0.01/call) or closed post-acute APIs exempt from ONC &sect;170.315(g)(10)</li>
          </ul>
        </div>
      </div>
    </div>
    <div class="audit-card">
      <h4>Phase 3 Canary Entity-Resolution Audit</h4>
      <p class="section-desc" style="margin-bottom:10px;">
        Automated recall &amp; single-entity resolution test across ${canaries.length} pre-defined multi-EHR apps:
        <strong>${multiCanaries.length}</strong> spanned &ge;2 EHRs, and <strong>${mergedCleanly}/${multiCanaries.length}</strong> resolved cleanly to a single canonical entity.
      </p>
      <ul class="audit-list">${canaryListHtml}</ul>
    </div>
    <div class="audit-card">
      <h4>Integration Depth Rubric &amp; Audit Invariants</h4>
      <ul class="audit-list">
        <li><span><span class="tier-pill T3">T3</span> Embedded Workflow</span><span>SMART EHR Launch, CDS Hooks, Native EHR UI (e.g., Epic Toolbox / Hyperspace)</span></li>
        <li><span><span class="tier-pill T2">T2</span> Bidirectional / Write API</span><span>Write/update APIs, Epic prodClientId, athena/Veradigm/Altera/DrChrono/PCC APIs</span></li>
        <li><span><span class="tier-pill T1">T1</span> Read-Only FHIR / Exchange</span><span>Veradigm/Greenway/Altera read-only FHIR tracks, Epic read-only apps, USCDI/C-CDA exchange</span></li>
        <li><span><span class="tier-pill U">U</span> Undisclosed API Scope</span><span>Public directory omits technical API mechanism (e.g., ModMed/MatrixCare/MEDITECH)</span></li>
        <li><span><span class="tier-pill T0">T0</span> Non-API / Network Node / Service / Test</span><span>PCC Network Partners, Epic Payers/Aura/Supply, Netsmart HIEs/Registries, dev/sandbox junk, first-party apps</span></li>
        <li><span><strong>Metadata-Only Writes Audit</strong></span><span>Separates production-disabled write stubs from generic FHIR engines (Kodjin, SmileCDR, Aidbox, FHIRPoint) while preserving verified writes (Medplum 146/146)</span></li>
        <li><span><strong>Canonical Deduplication</strong></span><span>Directory &amp; Heatmap collapse ${fmt(state.data.summary.total_duplicate_tiles || 0)} multi-SKU / dual-listing duplicate tiles into unique apps per EHR</span></li>
        <li><span><strong>Provenance &amp; Link Audit</strong></span><span>100% rows carry SHA-256 hash &amp; UTC timestamp; ${fmt(state.data.summary.portal_urls_checked || 0)} primary vendor URLs audited (${fmt(state.data.summary.portal_urls_dead || 0)} dead)</span></li>
      </ul>
    </div>
  `;
}

export function openMethodologyModal() {
  const backdrop = document.getElementById("methodology-modal-backdrop");
  if (!backdrop) return;
  renderAuditVerificationBlock();
  backdrop.hidden = false;
}

export function closeMethodologyModal() {
  const backdrop = document.getElementById("methodology-modal-backdrop");
  if (backdrop) backdrop.hidden = true;
}

export function populateCorrectionVendorSelect() {
  const sel = document.getElementById("corr-vendor");
  if (!sel || !state.data) return;
  const sorted = [...state.data.vendors].sort((a, b) => a.display_name.localeCompare(b.display_name));
  sel.innerHTML =
    `<option value="__general__">General / Cohort-wide (All 35 EHRs)</option>` +
    sorted.map((v) => `<option value="${esc(v.vendor_id)}">${esc(v.display_name)} (${esc(v.primary_segment)})</option>`).join("");
}

function buildCurrentRecordSnapshot(vendorId, elementKey) {
  if (activeCustomCorrectionSnapshot && (elementKey === "app_listing" || elementKey === "workflow_cell")) {
    return activeCustomCorrectionSnapshot;
  }
  if (!state.data) return "Dataset loading...";
  const v = state.data.vendors.find((x) => x.vendor_id === vendorId);
  if (!v || vendorId === "__general__") {
    const s = state.data.summary || {};
    return (
      `Cohort: ${s.vendor_count || 35} US EHRs · ${fmt(s.total_raw_observations)} raw observations\n` +
      `Unique live SW apps: ${fmt(s.total_adjusted_live_apps)} · Verified API (T1–T3): ${fmt(s.total_verified_api_live_apps)}\n` +
      `Canonical entities: ${fmt(s.total_canonical_entities)} · Primary-source routes: ${fmt(s.total_proprietary_spec_routes)}\n` +
      `Data collected UTC: ${getDataCollectedAt() || "—"}`
    );
  }
  const m = v.metrics;
  const a = v.api_capabilities;
  const t = v.commercial_terms;
  const cov = v.coverage;
  if (elementKey === "portal_links") {
    return (
      `Marketplace URL: ${v.portal_url || "—"}\n` +
      `Developer Portal: ${v.developer_portal_url || "—"}\n` +
      `§170.404 Disclosure: ${v.section_170_404_url || "—"}\n` +
      `Probed FHIR Base URL: ${a.probed_fhir_base_url || "—"}`
    );
  }
  if (elementKey === "coverage_gates") {
    return (
      `Coverage Status: ${cov.coverage_status} (${cov.capture_method})\n` +
      `Retrieved / Reported: ${cov.unique_retrieved_count} / ${cov.portal_reported_total}\n` +
      `Gate Notes: ${cov.gate_notes || "—"}\n` +
      `Benchmark: ${t.published_benchmark_note || "—"} (${t.published_benchmark_source || "—"})`
    );
  }
  if (elementKey === "counts_inflation") {
    return (
      `Raw Tiles: ${fmt(m.raw_count)} → Unique Live SW: ${fmt(m.adjusted_live_apps)} → Verified API (T1–T3): ${fmt(m.verified_api_live_apps)}\n` +
      `Tiers: T3=${m.tiers.T3}, T2=${m.tiers.T2}, T1=${m.tiers.T1}, U=${m.tiers.U}, T0=${m.tiers.T0}\n` +
      `Duplicates: ${fmt(m.duplicate_tiles)} · Inflation: ${m.inflation_pct}% · Multi/Excl: ${m.multi_ehr_apps}/${m.exclusive_apps}`
    );
  }
  if (elementKey === "commercial_terms") {
    return (
      `Commercial Friction: ${t.commercial_friction_level}\n` +
      `Sandbox: ${t.sandbox_access}\n` +
      `Dev Fee: ${t.developer_membership_fee}\n` +
      `Listing Fee: ${t.marketplace_listing_fee}\n` +
      `Provider Fee: ${t.provider_api_fee_note}`
    );
  }
  if (elementKey === "fhir_smart") {
    return (
      `CHPL §g(10): ${a.chpl_active_g10_count} · Lantern Endpoints: ${a.lantern_total_endpoints}\n` +
      `Live FHIR R4 Read / Write: ${a.fhir_read_resource_count} / ${a.fhir_write_resource_count} (total ${a.fhir_total_resources})\n` +
      `SMART Launch: EHR=${a.smart_supports_ehr_launch ? "Yes" : "No"}, Standalone=${a.smart_supports_standalone_launch ? "Yes" : "No"}, v2=${a.smart_supports_v2 ? "Yes" : "No"}\n` +
      `Probed Base URL: ${a.probed_fhir_base_url || "—"}`
    );
  }
  if (elementKey === "proprietary_api") {
    return (
      `Proprietary API Docs: ${v.proprietary_api_docs_url || v.developer_portal_url || "—"}\n` +
      `Summary: ${v.proprietary_api_summary || "—"}`
    );
  }
  return (
    `Vendor: ${v.display_name} (${v.primary_segment})\n` +
    `Marketplace: ${v.marketplace_name} (${cov.coverage_status}) — ${v.portal_url || "—"}\n` +
    `Counts: Raw ${fmt(m.raw_count)} · Unique Live ${fmt(m.adjusted_live_apps)} · Verified API ${fmt(m.verified_api_live_apps)}\n` +
    `Friction: ${t.commercial_friction_level} · FHIR R/W: ${a.fhir_read_resource_count}/${a.fhir_write_resource_count}`
  );
}

export function refreshCorrectionSnapshot() {
  const vid = document.getElementById("corr-vendor")?.value || "__general__";
  const elKey = document.getElementById("corr-element")?.value || "general_vendor";
  const pre = document.getElementById("corr-current-snapshot");
  if (pre) pre.textContent = buildCurrentRecordSnapshot(vid, elKey);
}

export function clearCustomCorrectionSnapshot() {
  activeCustomCorrectionSnapshot = null;
}

export function openCorrectionModal(opts = {}) {
  const backdrop = document.getElementById("correction-modal-backdrop");
  if (!backdrop) return;
  populateCorrectionVendorSelect();
  activeCustomCorrectionSnapshot = opts.customSnapshot || null;

  const vidSel = document.getElementById("corr-vendor");
  const typeSel = document.getElementById("corr-type");
  const elSel = document.getElementById("corr-element");
  const detailIn = document.getElementById("corr-element-detail");
  const propTa = document.getElementById("corr-proposed");
  const sourceIn = document.getElementById("corr-source-url");
  const statusBox = document.getElementById("corr-status-msg");

  if (vidSel) {
    const targetVid =
      opts.vendorId && state.data?.vendors?.some((x) => x.vendor_id === opts.vendorId) ? opts.vendorId : "__general__";
    vidSel.value = targetVid;
  }
  if (elSel) {
    elSel.value = opts.element && CORRECTION_ELEMENT_LABELS[opts.element] ? opts.element : opts.vendorId ? "general_vendor" : "other";
  }
  if (typeSel) {
    typeSel.value = opts.issueType || (opts.element === "portal_links" ? "Missing or Broken Link" : "Incorrect / Outdated Information");
  }
  if (detailIn) detailIn.value = opts.elementDetail || "";
  if (propTa) {
    propTa.value = "";
    propTa.classList.remove("is-invalid");
  }
  if (sourceIn) sourceIn.value = "";
  if (statusBox) {
    statusBox.hidden = true;
    statusBox.classList.remove("is-warn");
    statusBox.textContent = "";
  }

  refreshCorrectionSnapshot();
  backdrop.hidden = false;
  if (propTa) setTimeout(() => propTa.focus(), 40);
}

export function closeCorrectionModal() {
  const backdrop = document.getElementById("correction-modal-backdrop");
  if (backdrop) backdrop.hidden = true;
}

export function collectCorrectionPayload() {
  const vid = document.getElementById("corr-vendor")?.value || "__general__";
  const v = state.data?.vendors?.find((x) => x.vendor_id === vid);
  const ehrName = v ? v.display_name : "General / Cohort-wide";
  const elKey = document.getElementById("corr-element")?.value || "general_vendor";
  const detail = (document.getElementById("corr-element-detail")?.value || "").trim();
  const elBase = CORRECTION_ELEMENT_LABELS[elKey] || elKey;
  const elementFull = detail ? `${elBase} — ${detail}` : elBase;
  const issueType = document.getElementById("corr-type")?.value || "Incorrect / Outdated Information";
  const currentValue = (document.getElementById("corr-current-snapshot")?.textContent || "").trim();
  const proposedUpdate = (document.getElementById("corr-proposed")?.value || "").trim();
  const sourceUrl = (document.getElementById("corr-source-url")?.value || "").trim();
  const reporter = (document.getElementById("corr-reporter")?.value || "").trim();
  const collectedUtc = getDataCollectedAt() || "unknown";
  const pageContext = `View: #${state.activeView} · Data collected UTC: ${collectedUtc} · URL: ${window.location.href}`;
  const title = `[Correction] ${ehrName}: ${detail || elBase}`;
  return { ehrName, issueType, elementFull, currentValue, proposedUpdate, sourceUrl, reporter, pageContext, title };
}

export function buildGitHubCorrectionIssueUrl(p) {
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);
  const params = new URLSearchParams({
    template: "correct-the-record.yml",
    labels: "correct-the-record,triage",
    title: clip(p.title, 120),
    ehr: p.ehrName,
    issue_type: p.issueType,
    element: clip(p.elementFull, 200),
    current_value: clip(p.currentValue, 1200),
    proposed_update: clip(p.proposedUpdate, 2400),
    source_url: clip(p.sourceUrl, 400),
    reporter: clip(p.reporter, 160),
    page_context: clip(p.pageContext, 300),
  });
  return `https://github.com/${CORRECTION_REPO}/issues/new?${params.toString()}`;
}

export function buildMarkdownCorrectionReport(p) {
  return [
    `### ${p.title}`,
    `- **Target EHR / Scope:** ${p.ehrName}`,
    `- **Correction Type:** ${p.issueType}`,
    `- **Specific Element:** ${p.elementFull}`,
    `- **Primary-Source Link:** ${p.sourceUrl || "_Not provided_"}`,
    `- **Reporter / Role:** ${p.reporter || "_Anonymous_"}`,
    `- **Context:** ${p.pageContext}`,
    "",
    "**Current Value on Record:**",
    "```text",
    p.currentValue || "(none)",
    "```",
    "",
    "**Proposed Correction / Update:**",
    p.proposedUpdate || "_Describe update here_",
  ].join("\n");
}

// ---------------- GLOBAL SEARCH OMNIBOX ----------------
export function closeGlobalSearchDropdown() {
  const dd = document.getElementById("global-search-results");
  const input = document.getElementById("global-search");
  if (dd) dd.hidden = true;
  if (input) input.setAttribute("aria-expanded", "false");
}

export function renderGlobalSearchResults(rawQuery) {
  const dd = document.getElementById("global-search-results");
  const input = document.getElementById("global-search");
  if (!dd || !state.data) return;

  const q = (rawQuery || "").trim().toLowerCase();
  if (!q) {
    closeGlobalSearchDropdown();
    return;
  }

  const matchingVendors = state.data.vendors.filter((v) => getVendorModel(v).searchHaystack.includes(q));

  const matchingApps = state.data.canonical_apps
    .filter((a) => !a.svc)
    .filter((a) => `${a.name} ${a.dom || ""}`.toLowerCase().includes(q))
    .sort((a, b) => (b.ec || 0) - (a.ec || 0) || (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0))
    .slice(0, 5);

  const exp = state.data.api_explorer || {};
  const pspecs = exp.proprietary_specs || {};
  const fhirRoutes = exp.fhir_routes || {};
  const vmap = vendorNameMap();
  const smap = vendorShortNameMap();
  const matchingRoutes = [];

  for (const v of state.data.vendors) {
    const ps = pspecs[v.vendor_id];
    if (ps && ps.routes) {
      for (const rt of ps.routes) {
        const hay = `${rt.route} ${rt.name || ""} ${rt.protocol || ""}`.toLowerCase();
        if (hay.includes(q)) {
          matchingRoutes.push({
            mode: "proprietary",
            vid: v.vendor_id,
            vname: v.display_name,
            label: rt.route,
            sub: `${v.short_name || v.display_name} · ${rt.protocol || "Proprietary"}`,
            query: q,
          });
          if (matchingRoutes.length >= 5) break;
        }
      }
    }
    if (matchingRoutes.length >= 5) break;
  }

  if (matchingRoutes.length < 5) {
    const seenFhir = new Set();
    for (const [vid, fr] of Object.entries(fhirRoutes)) {
      if (!fr || !fr.resources) continue;
      for (const r of fr.resources) {
        if (r.type.toLowerCase().includes(q) && !seenFhir.has(`${vid}:${r.type}`)) {
          seenFhir.add(`${vid}:${r.type}`);
          matchingRoutes.push({
            mode: "fhir",
            vid,
            vname: vmap[vid] || vid,
            label: `/${r.type}`,
            sub: `${smap[vid] || vmap[vid] || vid} · Live FHIR R4${r.write ? " (Write)" : " (Read)"}`,
            query: r.type,
          });
          if (matchingRoutes.length >= 5) break;
        }
      }
      if (matchingRoutes.length >= 5) break;
    }
  }

  const parts = [];
  if (matchingVendors.length > 0) {
    parts.push(`<div class="gs-group-title"><span>EHR Ecosystems</span><span class="mono">${matchingVendors.length}</span></div>`);
    for (const v of matchingVendors.slice(0, 5)) {
      const vm = getVendorModel(v);
      const ver = vm.apps.isGated ? "Gated" : `${fmt(vm.apps.verifiedCount)} apps`;
      parts.push(`
        <button type="button" class="gs-item" data-gs-kind="vendor" data-gs-id="${esc(v.vendor_id)}">
          <div class="gs-item-main">
            <div class="gs-item-title">${esc(v.display_name)}</div>
            <div class="gs-item-sub">${esc(vm.careSettingLabel)} &middot; ${esc(v.marketplace_name)}</div>
          </div>
          <span class="mono gs-item-meta">${esc(ver)}</span>
        </button>`);
    }
  }

  if (matchingApps.length > 0) {
    const cmap = categoryNameMap();
    parts.push(`<div class="gs-group-title"><span>Apps</span><span class="mono">Top ${matchingApps.length}</span></div>`);
    for (const app of matchingApps) {
      parts.push(`
        <button type="button" class="gs-item" data-gs-kind="app" data-gs-id="${esc(app.id)}">
          <div class="gs-item-main">
            <div class="gs-item-title">${esc(app.name)}</div>
            <div class="gs-item-sub">${esc(cmap[app.cat] || app.cat)}${app.dom ? ` · ${esc(app.dom)}` : ""}</div>
          </div>
          <span class="mono gs-item-meta">${app.ec} EHR${app.ec === 1 ? "" : "s"} · ${esc(app.tier)}</span>
        </button>`);
    }
  }

  if (matchingRoutes.length > 0) {
    parts.push(`<div class="gs-group-title"><span>API &amp; FHIR Routes</span><span class="mono">Top ${matchingRoutes.length}</span></div>`);
    for (const rt of matchingRoutes) {
      parts.push(`
        <button type="button" class="gs-item" data-gs-kind="route" data-gs-mode="${esc(rt.mode)}" data-gs-vid="${esc(rt.vid)}" data-gs-query="${esc(rt.query)}">
          <div class="gs-item-main">
            <div class="gs-item-title mono">${esc(rt.label)}</div>
            <div class="gs-item-sub">${esc(rt.sub)}</div>
          </div>
          <span class="mono gs-item-meta">Route &rarr;</span>
        </button>`);
    }
  }

  dd.innerHTML = parts.length
    ? parts.join("")
    : `<div class="gs-empty">No EHR, app, or API route matches <strong>${esc(rawQuery)}</strong>.</div>`;

  dd.hidden = false;
  if (input) input.setAttribute("aria-expanded", "true");

  dd.querySelectorAll(".gs-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.gsKind;
      closeGlobalSearchDropdown();
      if (kind === "vendor") {
        state.selectedVendorId = btn.dataset.gsId;
        state.scorecardSearch = "";
        if (input) input.value = "";
        actions.openEhrPage(btn.dataset.gsId);
      } else if (kind === "app") {
        const app = state.data.canonical_apps.find((a) => a.id === btn.dataset.gsId);
        if (app) actions.openAppModal(app);
      } else if (kind === "route") {
        actions.openVendorInRouteBrowser(btn.dataset.gsVid, btn.dataset.gsQuery, btn.dataset.gsMode);
      }
    });
  });
}
