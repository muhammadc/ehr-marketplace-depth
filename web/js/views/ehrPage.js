/* Dedicated per-EHR Dossier Landing Page (/ehr/<vendor_id>/) */

import {
  actions,
  conciseTip,
  esc,
  fmt,
  formatSurveyDate,
  frictionBadge,
  state,
} from "../state.js";
import { WF_META, WF_SHORT_LABEL, getVendorModel, mcpShortBadge } from "../model.js";
import { renderPublicClaimsBlock } from "./apiMatrix.js";

function shortHost(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    const path = u.pathname && u.pathname !== "/" ? u.pathname.replace(/\/$/, "") : "";
    const out = `${u.hostname.replace(/^www\./, "")}${path}`;
    return out.length > 48 ? `${out.slice(0, 45)}…` : out;
  } catch (e) {
    return String(url).replace(/^https?:\/\//, "");
  }
}

/** Extract a clean, readable 1-sentence summary (<= maxLen) for scannable cards. */
function firstSentenceSummary(text, maxLen = 175) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (s.length <= maxLen) return s;
  // Split at first sentence boundary that isn't an abbreviation or URL dot
  const match = s.match(/^(.{36,}?[.!?])(?:\s+[A-Z0-9(]|$)/);
  if (match && match[1].length <= maxLen + 25) return match[1];
  return conciseTip(s, maxLen);
}

/** Pick the bright primary CTA target with sensible fallbacks: dev portal -> signup -> marketplace -> §170.404 fees. */
function resolvePrimaryCta(v, vm) {
  const name = vm.shortName || v.display_name;
  const candidates = [
    {
      key: "dev_portal",
      url: v.developer_portal_url,
      eyebrow: "Primary-source API documentation",
      label: `Visit ${name} Developer Portal`,
    },
    {
      key: "signup",
      url: v.developer_registration_url,
      eyebrow: "Official developer onboarding",
      label: `Open ${name} Developer Signup`,
    },
    {
      key: "marketplace",
      url: v.portal_url,
      eyebrow: "Official partner catalog",
      label: `Visit ${v.marketplace_name || `${name} Marketplace`}`,
    },
    {
      key: "fees",
      url: v.section_170_404_url,
      eyebrow: "Official regulatory fee disclosure",
      label: `View ${name} §170.404 Disclosures`,
    },
  ];
  const primary = candidates.find((c) => c.url && String(c.url).startsWith("http")) || candidates[0];
  const usedUrls = new Set(primary?.url ? [primary.url] : []);

  const secondary = [];
  const pushSec = (label, url) => {
    if (!url || !String(url).startsWith("http") || usedUrls.has(url)) return;
    usedUrls.add(url);
    secondary.push({ label, url });
  };
  pushSec("Developer Signup", v.developer_registration_url);
  pushSec("Marketplace", v.portal_url);
  pushSec("§170.404 Fees", v.section_170_404_url);
  if (primary?.key !== "dev_portal") pushSec("Developer Portal", v.developer_portal_url);

  return { primary, secondary };
}

function buildWorkflowTilesHtml(v) {
  const exp = state.data?.api_explorer || {};
  const wfs = exp.workflows || [];
  const matrix = exp.matrix || {};
  const vid = v.vendor_id;

  return wfs
    .map((wf) => {
      const cell = (matrix[wf.id] || {})[vid] || { status: "none_gated", route: "Not publicly exposed" };
      const st = cell.status || "none_gated";
      const meta = WF_META[st] || WF_META.none_gated;
      const writeable = st === "fhir_rw" || st === "prop_write" || st === "prop_only";
      const tier =
        cell.write_access_tier && cell.write_access_tier !== "no_write" ? cell.write_access_tier : cell.access_tier;
      const accessKind = !writeable ? "none" : tier === "public_self_serve" ? "pub" : "part";
      const protoCls =
        accessKind === "pub"
          ? "ef-pill-teal"
          : accessKind === "part"
          ? "ef-pill-amber"
          : st === "fhir_read"
          ? "ef-pill-slate"
          : "ef-pill-muted";
      const shortName = WF_SHORT_LABEL[wf.id] || wf.label;
      const hint = conciseTip(cell.route || "Not publicly available", 36);

      return `
        <button type="button" class="ehr-wf-tile" data-ehr-wf="${esc(wf.id)}" title="${esc(`${wf.label}: ${meta.label} — ${cell.route || ""}`)}">
          <div class="ehr-wf-tile-top">
            <span class="ehr-wf-tile-name">
              <span class="ehr-wf-dot ehr-wf-dot-${accessKind}" aria-hidden="true"></span>
              <span>${esc(shortName)}</span>
            </span>
            <span class="ehr-wf-proto ${protoCls}">${esc(meta.short)}</span>
          </div>
          <div class="ehr-wf-tile-hint">${esc(hint)}</div>
        </button>`;
    })
    .join("");
}

export function renderEhrDossierPage(vendorId) {
  const container = document.getElementById("view-ehr-dossier");
  if (!container || !state.data) return;

  const v = state.data.vendors.find((x) => x.vendor_id === vendorId) || state.data.vendors[0];
  if (!v) return;
  state.selectedVendorId = v.vendor_id;

  const vm = getVendorModel(v);
  const a = v.api_capabilities || {};
  const m = v.metrics || {};
  const t = v.commercial_terms || {};
  const pr = v.pricing || {};
  const cRead = pr.certified_fhir_read || {};
  const wPart = pr.write_and_partner_apis || {};
  const ma = v.mcp_and_ai || {};
  const cf = v.company_facts || {};
  const cov = v.coverage || {};
  const tb = m.inflation?.t0_breakdown || {};
  const lc = vm.apps.legacyCarryover;
  const dup = m.duplicate_tiles || 0;
  const inflPct = m.inflation_pct || 0;

  const totalExplorerCount = state.data.canonical_apps.reduce(
    (acc, app) => acc + (!app.svc && app.ehrs.includes(v.vendor_id) ? 1 : 0),
    0
  );

  const uptime =
    a.lantern_total_endpoints > 0
      ? `${((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1)}% up`
      : null;
  const surveyDate = formatSurveyDate(state.data.generated_at);
  const { primary, secondary } = resolvePrimaryCta(v, vm);
  const isCompared = state.scorecardCompare.includes(v.vendor_id);

  // Build 12-segment microbar for KPI tile
  let microSegs = "";
  for (let i = 0; i < 12; i++) {
    const cls = i < vm.workflows.pubCount ? "seg-pub" : i < vm.workflows.totalCount ? "seg-part" : "seg-none";
    microSegs += `<span class="wf-seg ${cls}"></span>`;
  }

  // Concise fees & registration summaries + whether full disclosure drawer is helpful
  const regShort = firstSentenceSummary(v.registration_notes || t.sandbox_access || "", 150);
  const readDevShort = firstSentenceSummary(cRead.developer_fee || "—", 120);
  const readProvShort = firstSentenceSummary(cRead.provider_fee || "—", 120);
  const writeDevShort = firstSentenceSummary(wPart.developer_fee || "—", 120);
  const writeProvShort = firstSentenceSummary(wPart.provider_fee || "—", 120);
  const hasLongFeeDetails =
    (v.registration_notes || "").length > 155 ||
    (cRead.developer_fee || "").length > 125 ||
    (cRead.provider_fee || "").length > 125 ||
    (wPart.developer_fee || "").length > 125 ||
    (wPart.provider_fee || "").length > 125;

  // Concise MCP & BYOM summaries + full expandable drawer
  const mcpFull = ma.mcp_summary || "No official MCP server announced.";
  const byomFull = ma.byom_summary || "Standard partner-gated third-party AI posture.";
  const mcpShort = firstSentenceSummary(mcpFull, 165);
  const byomShort = firstSentenceSummary(byomFull, 165);
  const wrappers = ma.third_party_mcp_wrappers || [];
  const nativeAi = ma.native_ai_products || [];
  const cites = ma.citations || [];
  const hasMcpDrawerDetails =
    mcpFull.length > mcpShort.length ||
    byomFull.length > byomShort.length ||
    nativeAi.length > 0 ||
    wrappers.length > 0 ||
    cites.length > 0;

  // Marketplace proportional strata bar
  const tiers = m.tiers || {};
  const tierTotal = Math.max(1, (tiers.T3 || 0) + (tiers.T2 || 0) + (tiers.T1 || 0) + (tiers.U || 0));
  const strataHtml = [
    { val: tiers.T3 || 0, color: "var(--tier-t3)" },
    { val: tiers.T2 || 0, color: "var(--tier-t2)" },
    { val: tiers.T1 || 0, color: "var(--tier-t1)" },
    { val: tiers.U || 0, color: "var(--swatch-unsup)" },
  ]
    .filter((s) => s.val > 0)
    .map((s) => `<span style="width:${((100 * s.val) / tierTotal).toFixed(1)}%;background:${s.color};"></span>`)
    .join("");

  // Standards capability chips
  const stdChips = [
    a.smart_supports_ehr_launch
      ? { lbl: "SMART EHR Launch", on: true }
      : { lbl: "No SMART EHR Launch", on: false },
    a.smart_supports_standalone_launch
      ? { lbl: "SMART Standalone", on: true }
      : { lbl: "No SMART Standalone", on: false },
    a.smart_supports_v2 ? { lbl: "SMART v2", on: true } : null,
    vm.capabilities.bulk.tone !== "none"
      ? { lbl: `Bulk FHIR (${vm.capabilities.bulk.full})`, on: true }
      : { lbl: "No Bulk FHIR", on: false },
    vm.capabilities.hook.tone !== "none"
      ? { lbl: "Public Webhooks", on: true }
      : { lbl: "No Public Webhooks", on: false },
  ].filter(Boolean);

  // Verified primary-source links list
  const primarySources = [
    { lbl: "Developer Portal", url: v.developer_portal_url },
    { lbl: "Developer Signup", url: v.developer_registration_url },
    { lbl: "§170.404 Fee Disclosure", url: v.section_170_404_url },
    { lbl: "App Marketplace", url: v.portal_url },
    { lbl: "Probed FHIR Base", url: a.probed_fhir_base_url },
  ].filter((x) => x.url && String(x.url).startsWith("http"));

  // Deep audit accordions data
  const writeRes = a.fhir_write_resources || [];
  const writeTags = writeRes.map((r) => `<span class="res-tag">${esc(r)}</span>`).join("");
  const inflRows = [];
  if (tb.network_nodes > 0) inflRows.push(`<li><span>Network / lab / payer / HIE nodes (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.network_nodes)}</strong></li>`);
  if (dup > 0) inflRows.push(`<li><span>Multi-SKU / duplicate tiles</span><strong class="mono">+${fmt(dup)}</strong></li>`);
  if (tb.test_sandbox_junk > 0) inflRows.push(`<li><span>Dev / staging / test listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.test_sandbox_junk)}</strong></li>`);
  if (tb.first_party > 0) inflRows.push(`<li><span>First-party / affiliate self-listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.first_party)}</strong></li>`);
  if (tb.services_supply_hardware > 0) inflRows.push(`<li><span>Services / supply / hardware (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.services_supply_hardware)}</strong></li>`);
  if ((m.liveness?.dead || 0) > 0) inflRows.push(`<li><span>Dead / unreachable external URLs</span><strong class="mono">${fmt(m.liveness.dead)}</strong></li>`);

  const claimsCount = (v.public_claims || []).length;
  const markets = cf.markets_served || [];

  container.innerHTML = `
    <article class="ehr-page" data-ehr-page="${esc(v.vendor_id)}">
      <!-- 1. TOP NAVIGATION & SHARE BAR -->
      <div class="ehr-topbar">
        <div class="ehr-topbar-left">
          <button type="button" class="ehr-back-btn" id="ehr-back-to-directory">
            <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
            <span>Back to EHR Directory</span>
          </button>
          <nav class="ehr-breadcrumb" aria-label="Breadcrumb">
            <span>EHR Directory</span>
            <span class="ehr-breadcrumb-sep">/</span>
            <span class="ehr-breadcrumb-current">${esc(v.display_name)}</span>
          </nav>
        </div>

        <div class="ehr-topbar-actions">
          <button type="button" class="ghost-btn" id="ehr-copy-share-btn" data-share-vid="${esc(v.vendor_id)}">
            <svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
            <span id="ehr-copy-share-label">Copy share link</span>
          </button>
          <button type="button" class="ghost-btn${isCompared ? " is-active" : ""}" id="ehr-compare-toggle-btn">
            <span>${isCompared ? "In compare" : "Compare EHR"}</span>
          </button>
          <button type="button" class="ghost-btn" id="ehr-correct-btn">
            <span>Suggest edit</span>
          </button>
        </div>
      </div>

      <!-- 2. BREATHABLE HERO + BRIGHT NEXT SUGGESTED ACTION CARD -->
      <header class="ehr-hero">
        <div class="ehr-hero-main">
          <div class="ehr-hero-kicker">
            <span class="ehr-setting-tag">${esc(vm.careSettingLabel)}</span>
            <span>&middot;</span>
            <span>${esc(v.marketplace_name)}</span>
            <span>&middot;</span>
            ${frictionBadge(t.commercial_friction_level)}
          </div>
          <h2 class="ehr-hero-title">${esc(v.display_name)}</h2>
          <p class="ehr-hero-verdict">${esc(vm.summary)}</p>
          <div class="ehr-hero-meta">
            <span>${vm.isExempt ? "CHPL §g(10): Exempt" : `${fmt(a.chpl_active_g10_count)} active CHPL §g(10) cert${a.chpl_active_g10_count === 1 ? "" : "s"}`}</span>
            ${a.lantern_total_endpoints > 0 ? `<span class="ehr-hero-meta-dot">&middot;</span><span>${fmt(a.lantern_total_endpoints)} Lantern endpoints${uptime ? ` (${uptime})` : ""}</span>` : ""}
            <span class="ehr-hero-meta-dot">&middot;</span>
            <span>Audited ${esc(surveyDate)}</span>
          </div>
        </div>

        <aside class="ehr-cta-card" aria-label="Official vendor API documentation">
          <div class="ehr-cta-eyebrow">${esc(primary.eyebrow)}</div>
          <a href="${esc(primary.url)}" target="_blank" rel="noopener noreferrer" class="primary-cta-btn ehr-cta-primary" id="ehr-primary-cta">
            <span>${esc(primary.label)}</span>
            <span aria-hidden="true">&nearr;</span>
          </a>
          <div class="ehr-cta-host" title="${esc(primary.url)}">${esc(shortHost(primary.url))}</div>
          ${
            secondary.length > 0
              ? `<div class="ehr-cta-secondary">
                  ${secondary
                    .map(
                      (s) =>
                        `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" class="ghost-btn">${esc(s.label)} &nearr;</a>`
                    )
                    .join("")}
                </div>`
              : ""
          }
        </aside>
      </header>

      <!-- 3. 4-TILE SCANNABLE TELEMETRY BAR -->
      <section class="ehr-kpi-grid" aria-label="Core capability snapshot">
        <div class="ehr-kpi-card">
          <div class="ehr-kpi-label">FHIR R4 (Read / Write)</div>
          <div class="ehr-kpi-row">
            <span class="ehr-kpi-val">${vm.fhir.hasAnyResources ? `${fmt(vm.fhir.readCount)} / ${fmt(vm.fhir.writeCount)}` : "0 / 0"}</span>
            <span class="${vm.fhir.pillClass}" style="margin-top:0;">${esc(vm.fhir.pillText)}</span>
          </div>
          <div class="ehr-kpi-sub">${esc(vm.fhir.status === "public_write" ? "Public self-serve FHIR writes verified" : vm.fhir.status === "partner_write" ? "Write resources require partner approval" : vm.fhir.status === "metadata_only" ? "/metadata write stubs disabled in production" : vm.fhir.status === "exempt" ? "Exempt from ONC §170.315(g)(10)" : "Certified read-only FHIR R4 surface")}</div>
        </div>

        <div class="ehr-kpi-card">
          <div class="ehr-kpi-label">12-Workflow Write Depth</div>
          <div class="ehr-kpi-row">
            <span class="ehr-kpi-val">${vm.workflows.totalCount} / 12</span>
            <span class="ehr-kpi-sub">${vm.workflows.pubCount} pub &middot; ${vm.workflows.partCount} part</span>
          </div>
          <div class="ehr-kpi-microbar" aria-hidden="true">${microSegs}</div>
        </div>

        <div class="ehr-kpi-card">
          <div class="ehr-kpi-label">Signup &amp; Fees</div>
          <div class="ehr-kpi-row">
            <span class="ehr-kpi-val-text">${esc(vm.signup.short)}</span>
            <span class="mono" style="color:var(--ink-secondary);">${esc(vm.pricing.drawerSnap)}</span>
          </div>
          <div class="ehr-kpi-sub">${esc(vm.signup.label)} &middot; ${esc(vm.pricing.meta.label)}</div>
        </div>

        <div class="ehr-kpi-card">
          <div class="ehr-kpi-label">MCP &amp; BYOM AI</div>
          <div class="ehr-kpi-row">
            <span class="ehr-kpi-val-text">${esc(vm.mcpAi.drawerSnap)}</span>
            <span class="ef-pill ef-pill-${vm.mcpAi.byomMeta.tone}">${esc(vm.mcpAi.byomMeta.short)}</span>
          </div>
          <div class="ehr-kpi-sub">${esc(vm.mcpAi.meta.label)}${wrappers.length > 0 ? ` · ${wrappers.length} 3P wrapper${wrappers.length === 1 ? "" : "s"}` : ""}</div>
        </div>
      </section>

      <!-- 4. BREATHABLE 2-COLUMN EDITORIAL BODY -->
      <div class="ehr-body-grid">
        <!-- LEFT COLUMN -->
        <div class="ehr-col-left">
          <!-- A. 12-WORKFLOW API COVERAGE -->
          <section class="ehr-card">
            <div class="ehr-card-head">
              <div>
                <h3 class="ehr-card-title">12-Workflow API Coverage</h3>
                <p class="ehr-card-sub">Standardized clinical, scheduling, billing, and event actions &mdash; click any tile to inspect routes</p>
              </div>
              <button type="button" class="dir-quiet-link" id="ehr-inspect-routes-btn">
                ${vm.routes.count > 0 ? `Inspect ${fmt(vm.routes.count)} ${esc(vm.routes.unitLabel)} &rarr;` : "Open Route Explorer &rarr;"}
              </button>
            </div>
            <div class="ehr-wf-legend">
              <span class="dir-legend-item"><span class="dir-swatch swatch-pub" aria-hidden="true"></span>Public Self-Serve</span>
              <span class="dir-legend-item"><span class="dir-swatch swatch-part" aria-hidden="true"></span>Partner-Gated</span>
              <span class="dir-legend-item"><span class="dir-swatch swatch-unsup" aria-hidden="true"></span>Read-Only / Gap</span>
            </div>
            <div class="ehr-wf-grid" id="ehr-wf-grid">${buildWorkflowTilesHtml(v)}</div>
          </section>

          <!-- B. REGISTRATION & FEE SCHEDULE (§170.404) -->
          <section class="ehr-card">
            <div class="ehr-card-head">
              <div>
                <h3 class="ehr-card-title">Registration &amp; Fee Schedule (&sect;170.404)</h3>
                <p class="ehr-card-sub">${esc(regShort)}</p>
              </div>
              <span class="ef-pill ef-pill-${vm.pricing.meta.tone}">${esc(vm.pricing.meta.label)}</span>
            </div>

            <div class="ehr-fee-table-wrap">
              <table class="ehr-fee-table">
                <thead>
                  <tr>
                    <th>API Track</th>
                    <th>Developer Fee</th>
                    <th>Provider / Practice Fee</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td class="ehr-fee-track">FHIR Read</td>
                    <td class="ehr-fee-cell">${esc(readDevShort)}</td>
                    <td class="ehr-fee-cell">${esc(readProvShort)}</td>
                  </tr>
                  <tr>
                    <td class="ehr-fee-track">Write &amp; Partner</td>
                    <td class="ehr-fee-cell">${esc(writeDevShort)}</td>
                    <td class="ehr-fee-cell">${esc(writeProvShort)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            ${
              hasLongFeeDetails
                ? `<details class="ehr-inline-drawer" id="ehr-fees-details-drawer">
                    <summary>Read full onboarding &amp; &sect;170.404 fee notes</summary>
                    <div class="ehr-inline-drawer-body">
                      <p><strong>Onboarding (${esc(vm.signup.label)}):</strong> ${esc(v.registration_notes || t.sandbox_access || "—")}</p>
                      <p><strong>Certified FHIR Read &mdash; Developer:</strong> ${esc(cRead.developer_fee || "—")}</p>
                      <p><strong>Certified FHIR Read &mdash; Provider:</strong> ${esc(cRead.provider_fee || "—")}</p>
                      <p><strong>Write &amp; Partner &mdash; Developer:</strong> ${esc(wPart.developer_fee || "—")}</p>
                      <p><strong>Write &amp; Partner &mdash; Provider:</strong> ${esc(wPart.provider_fee || "—")}</p>
                      ${v.proprietary_api_summary ? `<p><strong>Proprietary API surface:</strong> ${esc(v.proprietary_api_summary)}</p>` : ""}
                    </div>
                  </details>`
                : ""
            }
          </section>

          <!-- C. CONCISE MCP & AI ACCESS POSTURE + EXPANDABLE FULL DRAWER -->
          <section class="ehr-card" id="ehr-mcp-section">
            <div class="ehr-card-head">
              <div>
                <h3 class="ehr-card-title">MCP &amp; AI Access Posture</h3>
                <p class="ehr-card-sub">Official Model Context Protocol support and third-party AI model access</p>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${mcpShortBadge(ma)}
                <span class="ef-pill ef-pill-${vm.mcpAi.byomMeta.tone}">${esc(vm.mcpAi.byomMeta.short)}</span>
              </div>
            </div>

            <div class="ehr-mcp-summary-grid">
              <div class="ehr-mcp-box">
                <div class="ehr-mcp-box-title">Official MCP Server</div>
                <p class="ehr-mcp-box-copy">${esc(mcpShort)}</p>
                ${
                  ma.mcp_url
                    ? `<a href="${esc(ma.mcp_url)}" target="_blank" rel="noopener noreferrer" class="ehr-mcp-url">${esc(shortHost(ma.mcp_url))} &nearr;</a>`
                    : ""
                }
              </div>
              <div class="ehr-mcp-box">
                <div class="ehr-mcp-box-title">Bring-Your-Own-Model (BYOM)</div>
                <p class="ehr-mcp-box-copy">${esc(byomShort)}</p>
                ${
                  nativeAi.length || wrappers.length
                    ? `<div class="ehr-mcp-meta-line">${[
                        nativeAi.length ? `${nativeAi.length} native AI product${nativeAi.length === 1 ? "" : "s"}` : "",
                        wrappers.length ? `${wrappers.length} 3rd-party wrapper${wrappers.length === 1 ? "" : "s"}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}</div>`
                    : ""
                }
              </div>
            </div>

            ${
              hasMcpDrawerDetails
                ? `<details class="ehr-inline-drawer" id="ehr-mcp-details-drawer">
                    <summary>Read full MCP &amp; AI analysis${cites.length ? `, wrappers & citations (${cites.length})` : ""}</summary>
                    <div class="ehr-inline-drawer-body">
                      <p><strong>Official MCP Analysis:</strong> ${esc(mcpFull)}</p>
                      ${ma.mcp_url ? `<p><strong>MCP Reference URL:</strong> <a href="${esc(ma.mcp_url)}" target="_blank" rel="noopener noreferrer" class="mono" style="word-break:break-all;">${esc(ma.mcp_url)} &nearr;</a></p>` : ""}
                      <p><strong>BYOM Posture (${esc(vm.mcpAi.byomMeta.label)}):</strong> ${esc(byomFull)}</p>
                      ${nativeAi.length ? `<p><strong>Native AI Products:</strong> ${esc(nativeAi.join(" · "))}</p>` : ""}
                      ${wrappers.length ? `<p><strong>3rd-Party MCP Wrappers (not vendor-official):</strong> ${esc(wrappers.join("; "))}</p>` : ""}
                      ${
                        cites.length
                          ? `<div style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap;font-size:11.5px;">
                              ${cites
                                .map(
                                  (c) =>
                                    `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" title="${esc(c.title)}">${esc(c.date || "")} ${esc(conciseTip(c.title || "Source", 44))} &nearr;</a>`
                                )
                                .join("")}
                            </div>`
                          : ""
                      }
                    </div>
                  </details>`
                : ""
            }
          </section>
        </div>

        <!-- RIGHT COLUMN -->
        <div class="ehr-col-right">
          <!-- D. COMPANY FACTS -->
          <section class="ehr-card" id="ehr-company-facts">
            <div class="ehr-card-head">
              <div>
                <h3 class="ehr-card-title">Company Facts</h3>
                <p class="ehr-card-sub">${esc(v.primary_segment)}</p>
              </div>
            </div>
            <dl class="ehr-facts-list">
              ${cf.founded ? `<div class="ehr-fact-row"><dt class="ehr-fact-label">Founded</dt><dd class="ehr-fact-val mono" style="margin:0;">${esc(cf.founded)}</dd></div>` : ""}
              ${cf.headquarters ? `<div class="ehr-fact-row"><dt class="ehr-fact-label">Headquarters</dt><dd class="ehr-fact-val" style="margin:0;">${esc(cf.headquarters)}</dd></div>` : ""}
              ${cf.ownership ? `<div class="ehr-fact-row"><dt class="ehr-fact-label">Ownership</dt><dd class="ehr-fact-val" style="margin:0;">${esc(cf.ownership)}</dd></div>` : ""}
              ${v.legal_name && v.legal_name !== v.display_name ? `<div class="ehr-fact-row"><dt class="ehr-fact-label">Legal entity</dt><dd class="ehr-fact-val" style="margin:0;">${esc(v.legal_name)}</dd></div>` : ""}
              <div class="ehr-fact-row"><dt class="ehr-fact-label">Care setting</dt><dd class="ehr-fact-val" style="margin:0;">${esc(vm.careSettingLabel)}</dd></div>
            </dl>
            ${
              markets.length
                ? `<div class="ehr-markets-wrap" aria-label="Markets served">
                    ${markets.map((mk) => `<span class="ehr-market-chip">${esc(mk)}</span>`).join("")}
                  </div>`
                : ""
            }
          </section>

          <!-- E. MARKETPLACE FOOTPRINT (FACTUAL AUDIT — NO FEATURED APPS) -->
          <section class="ehr-card" id="ehr-marketplace-footprint">
            <div class="ehr-card-head">
              <div>
                <h3 class="ehr-card-title">Marketplace Footprint</h3>
                <p class="ehr-card-sub">${esc(v.marketplace_name)}</p>
              </div>
              ${
                !vm.apps.isGated
                  ? `<span class="inflation-summary-pill mono">${inflPct > 0 ? `&minus;${inflPct.toFixed(1)}% vs. raw` : "0.0% inflation"}</span>`
                  : `<span class="dir-pill dir-pill-neutral" style="margin-top:0;">Catalog Gated</span>`
              }
            </div>

            ${
              vm.apps.isGated
                ? `<div class="dossier-blindspot-box" style="margin-bottom:14px;"><strong>Marketplace Blind Spot:</strong> ${esc(cov.gate_notes || "No public app catalog available.")}</div>`
                : `
                <div class="ehr-funnel-grid">
                  <div class="ehr-funnel-tile">
                    <div class="ehr-funnel-label">Raw tiles</div>
                    <div class="ehr-funnel-val">${fmt(m.raw_count)}</div>
                  </div>
                  <div class="ehr-funnel-tile">
                    <div class="ehr-funnel-label">Unique live</div>
                    <div class="ehr-funnel-val">${fmt(m.adjusted_live_apps)}</div>
                  </div>
                  <div class="ehr-funnel-tile">
                    <div class="ehr-funnel-label">Verified API</div>
                    <div class="ehr-funnel-val is-accent">${fmt(m.verified_api_live_apps)}</div>
                  </div>
                </div>
                <div class="ehr-strata-bar" aria-hidden="true">${strataHtml}</div>
                <div class="ehr-strata-legend">
                  <span>T3: ${fmt(tiers.T3 || 0)}</span>
                  <span>T2: ${fmt(tiers.T2 || 0)}</span>
                  <span>T1: ${fmt(tiers.T1 || 0)}</span>
                  <span>U: ${fmt(tiers.U || 0)}</span>
                </div>
                <div class="ehr-reach-row">
                  <span>Cross-EHR reach</span>
                  <span class="mono"><strong>${fmt(m.multi_ehr_apps || 0)}</strong> multi-EHR &middot; <strong>${fmt(m.exclusive_apps || 0)}</strong> exclusive</span>
                </div>
                ${lc ? `<div class="carryover-alert" style="margin:0 0 14px;"><strong>Legacy Carryover:</strong> ${esc(lc.note)}</div>` : ""}
              `
            }

            ${
              !vm.apps.isGated && totalExplorerCount > 0
                ? `<button type="button" class="ghost-btn" id="ehr-explore-apps-btn" style="width:100%;">Browse all ${fmt(totalExplorerCount)} ${esc(vm.shortName)} apps in App Explorer &rarr;</button>`
                : vm.routes.count > 0
                ? `<button type="button" class="ghost-btn" id="ehr-explore-routes-btn" style="width:100%;">Inspect ${fmt(vm.routes.count)} ${esc(vm.shortName)} ${esc(vm.routes.unitLabel)} &rarr;</button>`
                : ""
            }
          </section>

          <!-- F. STANDARDS & VERIFIED PRIMARY SOURCES -->
          <section class="ehr-card">
            <div class="ehr-card-head">
              <div>
                <h3 class="ehr-card-title">Standards &amp; Verified Sources</h3>
                <p class="ehr-card-sub">Live probed capabilities and primary-source vendor links</p>
              </div>
              <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="portal_links" data-corr-type="Missing or Broken Link">Report link</button>
            </div>
            <div class="ehr-standards-chips">
              ${stdChips
                .map((c) => `<span class="ef-pill ${c.on ? "ef-pill-teal" : "ef-pill-muted"}">${esc(c.lbl)}</span>`)
                .join("")}
            </div>
            <div class="ehr-source-list">
              ${primarySources
                .map(
                  (src) => `
                  <div class="ehr-source-row">
                    <span class="ehr-source-label">${esc(src.lbl)}</span>
                    <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer" class="ehr-source-link" title="${esc(src.url)}">${esc(shortHost(src.url))} &nearr;</a>
                  </div>`
                )
                .join("")}
            </div>
          </section>
        </div>
      </div>

      <!-- 5. DEEP AUDIT DISCLOSURES (COLLAPSED BY DEFAULT FOR BREATHING ROOM) -->
      <section class="ehr-deep-audits" aria-label="Deep provenance disclosures">
        <div class="ehr-deep-kicker">Deep Audit Disclosures</div>

        <details class="ehr-deep-accordion">
          <summary>Public Claims vs. Empirical Verification (<span class="mono">${claimsCount}</span>)</summary>
          <div class="ehr-deep-accordion-body">
            ${renderPublicClaimsBlock(v) || `<p class="hint-text">No public claims recorded for ${esc(v.display_name)}.</p>`}
          </div>
        </details>

        <details class="ehr-deep-accordion">
          <summary>Verified FHIR R4 Write Resources (<span class="mono">${fmt(writeRes.length)}</span>) &amp; Live Endpoint Details</summary>
          <div class="ehr-deep-accordion-body">
            <p><strong>Live FHIR probed:</strong> <span class="mono">${esc(a.probed_fhir_base_url || "—")}</span></p>
            <p><strong>SMART write scopes:</strong> <span class="mono">${fmt(a.smart_write_scopes_count || 0)} / ${fmt(a.smart_scopes_count || 0)}</span></p>
            ${a.fhir_facade_note ? `<p><strong>Facade verification note:</strong> ${esc(a.fhir_facade_note)}</p>` : ""}
            ${
              writeTags
                ? `<div style="margin-top:8px;"><strong>Verified FHIR R4 write resources (${fmt(writeRes.length)}):</strong><div class="api-res-list" style="margin-top:6px;">${writeTags}</div></div>`
                : `<p class="hint-text">${vm.isExempt ? "Exempt from ONC §170.315(g)(10) certified FHIR requirements." : "0 verified third-party FHIR R4 write resources."}</p>`
            }
          </div>
        </details>

        <details class="ehr-deep-accordion">
          <summary>Inflation Breakdown, CHPL Scope &amp; Capture Provenance</summary>
          <div class="ehr-deep-accordion-body">
            ${v.product_scope_note ? `<p><strong>Product scope &amp; CHPL:</strong> ${esc(v.product_scope_note)}</p>` : ""}
            ${
              !vm.apps.isGated
                ? `<div style="margin:10px 0;">
                    <p><strong>Inflation &amp; Overcounting Audit:</strong> <span class="mono">${fmt(m.raw_count)} &rarr; ${fmt(m.adjusted_live_apps)}</span> (${inflPct > 0 ? `&minus;${inflPct.toFixed(1)}% vs. raw` : "0.0% inflation"})</p>
                    ${inflRows.length > 0 ? `<ul class="inflation-list">${inflRows.join("")}</ul>` : `<p class="hint-text">No T0 noise, duplicate tiles, or dead URLs detected.</p>`}
                  </div>`
                : ""
            }
            <p><strong>Blind-spot &amp; gate disclosures:</strong> ${esc(cov.gate_notes || "—")}</p>
            <p><strong>Capture method:</strong> <code>${esc(cov.capture_method || "—")}</code> (${fmt(cov.unique_retrieved_count)} retrieved / ${fmt(cov.portal_reported_total)} reported)</p>
            <p><strong>Audited UTC:</strong> <span class="mono">${esc(cov.audited_at || "—")}</span> &middot; <strong>URL liveness:</strong> Live ${fmt(m.liveness?.live || 0)} &middot; Dead ${fmt(m.liveness?.dead || 0)} &middot; No public URL ${fmt(m.liveness?.no_url || 0)}</p>
          </div>
        </details>
      </section>
    </article>
  `;

  // Wire page interactions
  const backBtn = document.getElementById("ehr-back-to-directory");
  if (backBtn) backBtn.onclick = () => actions.backToDirectory();

  const shareBtn = document.getElementById("ehr-copy-share-btn");
  if (shareBtn) {
    shareBtn.onclick = async () => {
      const shareUrl = actions.getEhrShareUrl(v.vendor_id);
      const lbl = document.getElementById("ehr-copy-share-label");
      try {
        await navigator.clipboard.writeText(shareUrl);
      } catch (e) {}
      shareBtn.classList.add("is-copied");
      if (lbl) lbl.textContent = "Share link copied ✓";
      setTimeout(() => {
        shareBtn.classList.remove("is-copied");
        if (lbl) lbl.textContent = "Copy share link";
      }, 1800);
    };
  }

  const cmpBtn = document.getElementById("ehr-compare-toggle-btn");
  if (cmpBtn) {
    cmpBtn.onclick = () => {
      actions.toggleScorecardCompare(v.vendor_id);
      const nowIn = state.scorecardCompare.includes(v.vendor_id);
      cmpBtn.classList.toggle("is-active", nowIn);
      cmpBtn.innerHTML = `<span>${nowIn ? "In compare" : "Compare EHR"}</span>`;
    };
  }

  const corrBtn = document.getElementById("ehr-correct-btn");
  if (corrBtn) {
    corrBtn.onclick = () => actions.openCorrectionModal({ vendorId: v.vendor_id, element: "general_vendor" });
  }

  const exploreAppsBtn = document.getElementById("ehr-explore-apps-btn");
  if (exploreAppsBtn) exploreAppsBtn.onclick = () => actions.openVendorInAppExplorer(v.vendor_id);

  const inspectRoutesBtn = document.getElementById("ehr-inspect-routes-btn");
  if (inspectRoutesBtn) {
    inspectRoutesBtn.onclick = () =>
      actions.openVendorInRouteBrowser(v.vendor_id, "", vm.routes.count > 0 ? "proprietary" : "fhir");
  }

  const exploreRoutesBtn = document.getElementById("ehr-explore-routes-btn");
  if (exploreRoutesBtn) {
    exploreRoutesBtn.onclick = () => actions.openVendorInRouteBrowser(v.vendor_id, "", "proprietary");
  }

  container.querySelectorAll("[data-ehr-wf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.apiExplorer.selectedWfCell = { wfId: btn.dataset.ehrWf, vendorId: v.vendor_id };
      actions.renderWorkflowMatrix();
      actions.switchApiSubtab("wf_matrix");
      actions.switchView("api-explorer");
      const tbl = document.getElementById("wf-matrix-table");
      if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });

  container.querySelectorAll("[data-corr-el]").forEach((btn) => {
    btn.addEventListener("click", () => {
      actions.openCorrectionModal({
        vendorId: btn.dataset.corrVendor || v.vendor_id,
        element: btn.dataset.corrEl || "general_vendor",
        issueType: btn.dataset.corrType || "Incorrect / Outdated Information",
      });
    });
  });
}
