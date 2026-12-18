/* Dedicated per-EHR Dossier Landing Page (/ehr/<vendor_id>/)
 * Single-column editorial narrative spine (Sunlit Limestone & Dark Basalt).
 */

import {
  actions,
  conciseTip,
  esc,
  fmt,
  formatSurveyDate,
  getDataCollectedAt,
  state,
} from "../state.js";
import { WF_META, WF_SHORT_LABEL, getVendorModel, mcpShortBadge } from "../model.js";

function renderPublicClaimsBlock(v) {
  const claims = v.public_claims || [];
  if (!claims.length) return "";
  const catLabel = { ecosystem: "Ecosystem", fhir_api: "FHIR / API", ai_mcp: "AI / MCP" };
  return `
    <div class="side-section">
      <div class="side-section-head">
        <h4>Public Claims vs. Empirical Verification (${claims.length})</h4>
        <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="general_vendor" data-corr-type="Incorrect / Outdated Information">Suggest edit</button>
      </div>
      ${claims
        .map(
          (clm) => `
        <div class="claim-card">
          <div class="claim-card-head">
            <span class="ef-pill ef-pill-slate">${esc(catLabel[clm.category] || clm.category)}</span>
            <a href="${esc(clm.source_url)}" target="_blank" rel="noopener noreferrer" class="mono" style="font-size:10.5px;">${esc(clm.source_date)} &middot; ${esc((clm.source_title || "Source").slice(0, 38))}${clm.source_title && clm.source_title.length > 38 ? "…" : ""} &nearr;</a>
          </div>
          <div><strong>Claim:</strong> ${esc(clm.claim_summary)}</div>
          <div class="claim-verify-note"><strong>Verified:</strong> ${esc(clm.empirical_verification_note)}</div>
        </div>`
        )
        .join("")}
    </div>
  `;
}

function shortHost(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    const path = u.pathname && u.pathname !== "/" ? u.pathname.replace(/\/$/, "") : "";
    const out = `${u.hostname.replace(/^www\./, "")}${path}`;
    return out.length > 52 ? `${out.slice(0, 49)}…` : out;
  } catch (e) {
    return String(url).replace(/^https?:\/\//, "");
  }
}

/** Extract a clean, readable 1-sentence summary (<= maxLen). */
function firstSentenceSummary(text, maxLen = 175) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (s.length <= maxLen) return s;
  const match = s.match(/^(.{36,}?[.!?])(?:\s+[A-Z0-9(]|$)/);
  if (match && match[1].length <= maxLen + 25) return match[1];
  return conciseTip(s, maxLen);
}

/** Concise parent/group ownership string for the unified header metadata sub-line. */
function formatOwnershipSummary(cf, legalName, displayName) {
  const raw = String(cf?.ownership || "").trim();
  if (raw) {
    if (raw.length > 42) {
      const stripped = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
      if (stripped.length >= 8) return stripped;
    }
    return raw;
  }
  if (legalName && legalName !== displayName) return legalName;
  return "";
}

/** Semantic status pill for Commercial Friction level. */
function renderFrictionStatusPill(level) {
  if (level === "Low") {
    return `<span class="ehr-friction-pill is-low" title="Self-serve sandbox, $0 API entry, minimal listing barriers">Low Commercial Friction</span>`;
  }
  if (level === "Moderate") {
    return `<span class="ehr-friction-pill is-moderate" title="$0 certified FHIR read; write or proprietary APIs require paid tier or review">Medium Commercial Friction</span>`;
  }
  return `<span class="ehr-friction-pill is-high" title="Partner-gated access, steep or undisclosed fees, or no public API">High Commercial Friction</span>`;
}

/** Short MCP label paired with BYOM posture in the 4-column verdict strip. */
function resolveMcpVerdict(ma, vm) {
  const cls = ma.mcp_classification || "none";
  const stage = ma.mcp_stage || "n_a";
  const dir = ma.mcp_direction || "none";
  const byomPosture = ma.byom_posture || "partner_gated_3p_ai";

  let mcpHead = "No MCP";
  let mcpSub = "No runtime MCP server";

  if (cls === "runtime_data_mcp") {
    const dirLbl = dir === "read_write" ? "R/W" : "RO";
    if (stage === "ga") {
      mcpHead = `GA ${dirLbl} MCP`;
      mcpSub = `Official GA ${dirLbl} runtime MCP server`;
    } else if (stage === "pilot_beta") {
      mcpHead = `Pilot ${dirLbl} MCP`;
      mcpSub = `Pilot ${dirLbl} runtime MCP server`;
    } else {
      mcpHead = `2027 ${dirLbl} MCP`;
      mcpSub = `Announced 2027 ${dirLbl} runtime MCP`;
    }
  } else if (cls === "outbound_mcp_client") {
    mcpHead = "Outbound MCP";
    mcpSub = "Outbound MCP client to 3P tools";
  } else if (cls === "docs_mcp_only") {
    mcpHead = "Docs MCP";
    mcpSub = "Docs-only MCP (no runtime data)";
  }

  let byomSub = "3rd-party vendor integrations only";
  if (byomPosture === "open_byom_rw") {
    byomSub = "Open BYOM R/W AI access";
  } else if (byomPosture === "internal_ai_walled_garden") {
    byomSub = "Internal walled-garden AI only";
  }

  const wrappers = ma.third_party_mcp_wrappers || [];
  const wrapNote = wrappers.length > 0 && cls === "none" ? ` · ${wrappers.length} 3P wrapper${wrappers.length === 1 ? "" : "s"}` : "";

  return {
    mcpHead,
    byomHead: vm.mcpAi.byomMeta.short,
    headline: `${mcpHead} · ${vm.mcpAi.byomMeta.short}`,
    subtext: `${mcpSub} · ${byomSub}${wrapNote}`,
  };
}

/** Clean 1-line summary for Signup & Pricing column of the 4-column verdict strip. */
function resolveSignupPricingSubtext(v, pr) {
  const reg = v.registration_mechanism || "partner_application_gate";
  const pt = pr.pricing_transparency || "opaque_nda_quote";

  let regPhrase = "Manual partner application";
  if (reg === "instant_self_serve") {
    regPhrase = "Instant self-serve signup";
  } else if (reg === "click_through_review") {
    regPhrase = pt === "opaque_nda_quote" ? "Manual partner application" : "Click-through developer review";
  } else if (reg === "email_or_pdf_packet") {
    regPhrase = "Email / PDF onboarding packet";
  } else if (reg === "closed_no_registration") {
    regPhrase = "No public developer signup";
  }

  let feePhrase = "No public fee schedule";
  if (pt === "verified_zero") {
    feePhrase = "Verified $0 API entry";
  } else if (pt === "published_dollar_schedule") {
    feePhrase = "Published §170.404 fee schedule";
  } else if (pt === "plan_gated_published") {
    feePhrase = "Plan-gated published pricing";
  } else if (pt === "exempt_closed") {
    feePhrase = "Non-CEHRT exempt · closed";
  }

  return `${regPhrase} · ${feePhrase}`;
}

/** Derive the 3 Primary Audit Findings cards dynamically from empirical vendor data. */
function buildAuditFindings(v, vm, a, m, t, pr, cov, lc, inflPct) {
  // 1. Left: API / FHIR write verification reality check
  let leftTitle = "Read-Only Certified FHIR Surface";
  let leftCopy = `${fmt(vm.fhir.readCount)} readable FHIR R4 resources verified with 0 live writes; clinical write-back relies on ${
    vm.routes.count > 0 ? `${fmt(vm.routes.count)} proprietary ${vm.routes.unitLabel}` : "partner-gated proprietary APIs"
  }.`;

  if (a.is_fhir_engine_facade) {
    const rawW = a.fhir_raw_metadata_write_count || 0;
    leftTitle = "Metadata-Only Writes Reconciled";
    leftCopy = `Production /metadata advertises ${
      rawW > 0 ? `${fmt(rawW)} ` : ""
    }FHIR R4 write operations from an underlying engine, but verified as disabled in production (0 live writes).`;
  } else if (vm.fhir.status === "public_write") {
    leftTitle = "Public Self-Serve FHIR Writes";
    leftCopy = `${fmt(vm.fhir.writeCount)} live writable FHIR R4 resources (${fmt(vm.fhir.readCount)} read) verified via live CapabilityStatement and SMART scopes with self-serve access.`;
  } else if (vm.fhir.status === "partner_write") {
    leftTitle = "Partner-Gated FHIR R4 Writes";
    leftCopy = `${fmt(vm.fhir.writeCount)} writable FHIR R4 resources (${fmt(vm.fhir.readCount)} read) verified; production write-back requires commercial partner enrollment and approval.`;
  } else if (vm.isExempt) {
    leftTitle = "ONC §170.315(g)(10) Exempt Platform";
    leftCopy =
      vm.routes.count > 0
        ? `Non-CEHRT platform exempt from mandatory ONC FHIR certification; exposes ${fmt(vm.routes.count)} proprietary ${vm.routes.unitLabel}.`
        : "Non-CEHRT platform exempt from mandatory ONC §170.315(g)(10) certification with no publicly accessible third-party API.";
  }

  // 2. Center: Catalog & Ecosystem Footprint reality check
  let centerTitle = "Verified Ecosystem Footprint";
  let centerCopy = `${fmt(m.verified_api_live_apps)} verified API apps from ${fmt(m.raw_count)} raw listings (${inflPct.toFixed(
    1
  )}% inflation); ${fmt(m.multi_ehr_apps || 0)} multi-EHR and ${fmt(m.exclusive_apps || 0)} exclusive.`;

  if (lc) {
    centerTitle = `${lc.pct}% Shared Legacy Footprint`;
    centerCopy = `${fmt(m.verified_api_live_apps)} verified apps; ${firstSentenceSummary(lc.note, 175)}`;
  } else if (vm.apps.isGated) {
    centerTitle = "Marketplace Catalog Gated";
    centerCopy = firstSentenceSummary(
      cov.gate_notes || "No publicly browsable third-party app marketplace catalog is published for external audit.",
      175
    );
  } else if (inflPct >= 20) {
    centerTitle = `${inflPct.toFixed(1)}% Catalog Inflation Audited`;
    centerCopy = `${fmt(m.raw_count)} raw listings reduced to ${fmt(m.verified_api_live_apps)} verified API apps after excluding ${fmt(
      m.non_api_noise || 0
    )} T0 noise and ${fmt(m.duplicate_tiles || 0)} duplicate tiles.`;
  } else if (m.tiers?.U > 0 && m.verified_api_live_apps < m.adjusted_live_apps) {
    centerTitle = "Undisclosed Integration Depth";
    centerCopy = `${fmt(m.adjusted_live_apps)} unique live listings audited, but ${fmt(
      m.tiers.U
    )} lack public technical API tier disclosures (${fmt(m.verified_api_live_apps)} verified T1–T3).`;
  }

  // 3. Right: Commercial Friction & access terms
  const friction = t.commercial_friction_level || "Moderate";
  const pt = pr.pricing_transparency || "opaque_nda_quote";
  let rightTitle = "Medium Commercial Friction";
  let rightCopy = `${vm.signup.label}: Certified FHIR read access available, while write APIs and commercial terms require partner review.`;

  if (friction === "High") {
    rightTitle = "Commercial Friction Wall";
    if (pt === "opaque_nda_quote") {
      rightCopy =
        "Opaque Partner Gate: Fee schedule obscured behind manual partner program application; no public pricing schedule or self-serve registration.";
    } else if (pt === "exempt_closed") {
      rightCopy =
        "Closed Ecosystem: No self-serve developer registration, public sandbox, or third-party API pricing schedule is published.";
    } else {
      rightCopy = `${vm.signup.label}: Published ${vm.pricing.drawerSnap} fees paired with partner-gated onboarding and per-practice activation barriers.`;
    }
  } else if (friction === "Moderate") {
    rightTitle = "Medium Commercial Friction";
    if (pt === "opaque_nda_quote") {
      rightCopy = `${vm.signup.label}: Fee schedule unpublished behind partner review; certified FHIR read access available without public write pricing.`;
    } else {
      rightCopy = `${vm.signup.label}: Published ${vm.pricing.drawerSnap} pricing schedule; production write APIs and marketplace listing require partner approval.`;
    }
  } else {
    rightTitle = "Low Commercial Friction";
    rightCopy = `${vm.signup.label}: Transparent ${vm.pricing.drawerSnap} pricing with open developer docs and minimal barriers to sandbox and API integration.`;
  }

  return [
    { title: leftTitle, copy: leftCopy },
    { title: centerTitle, copy: centerCopy },
    { title: rightTitle, copy: rightCopy },
  ];
}

/** Unit label helper for workflow cards. */
function shortRouteUnit(routeUnit, count) {
  if (routeUnit === "graphql_operations") return count === 1 ? "op" : "ops";
  if (routeUnit === "mcp_tools") return count === 1 ? "tool" : "tools";
  if (routeUnit === "soap_actions") return count === 1 ? "op" : "ops";
  return count === 1 ? "route" : "routes";
}

/** Build the 3x4 grid of 12 standardized workflow cards. */
function buildWorkflowTilesHtml(v) {
  const exp = state.data?.api_explorer || {};
  const wfs = exp.workflows || [];
  const matrix = exp.matrix || {};
  const pSpec = (exp.proprietary_specs || {})[v.vendor_id] || {};
  const routeUnit = pSpec.route_unit || "";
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
      const shortName = WF_SHORT_LABEL[wf.id] || wf.label;

      const matchedProp = cell.matched_prop_count || 0;
      const fhirUnique = new Set([
        ...(cell.fhir_read || []),
        ...(cell.fhir_write || []),
        ...(cell.fhir_ops || []),
      ]).size;

      let pillClass = "is-unsup";
      let pillText = "Unsupported";

      if (accessKind === "pub") {
        pillClass = "is-pub";
        if (matchedProp > 0) {
          pillText = `Public · ${matchedProp} ${shortRouteUnit(routeUnit, matchedProp)}`;
        } else if (fhirUnique > 0) {
          pillText = `Public · ${fhirUnique} ${fhirUnique === 1 ? "route" : "routes"}`;
        } else {
          pillText = `Public · ${meta.short}`;
        }
      } else if (accessKind === "part") {
        pillClass = "is-part";
        if (matchedProp > 0) {
          pillText = `Partner · ${matchedProp} ${shortRouteUnit(routeUnit, matchedProp)}`;
        } else if (fhirUnique > 0) {
          pillText = `Partner · ${fhirUnique} ${fhirUnique === 1 ? "route" : "routes"}`;
        } else {
          pillText = `Partner · ${meta.short}`;
        }
      }

      const tip = `${wf.label}: ${meta.label} — ${cell.route || "Not publicly available"}`;

      return `
        <button type="button" class="ehr-wf-tile" data-ehr-wf="${esc(wf.id)}" title="${esc(tip)}">
          <span class="ehr-wf-tile-name">${esc(shortName)}</span>
          <span class="ehr-wf-status-pill ${pillClass}">${esc(pillText)}</span>
        </button>`;
    })
    .join("");
}

/** Build the quiet inline "Verified primary sources" strip under the right action buttons. */
function buildPrimarySourceLinks(v) {
  const links = [
    { lbl: "Portal", url: v.developer_portal_url },
    { lbl: "Developer Signup", url: v.developer_registration_url },
    { lbl: "§170.404 Fees", url: v.section_170_404_url },
    { lbl: "Marketplace", url: v.portal_url },
  ].filter((x) => x.url && String(x.url).startsWith("http"));

  if (links.length === 0) return "";
  return `
    <div class="ehr-verified-sources">
      <span class="ehr-vs-prefix">Verified primary sources:</span>
      ${links
        .map(
          (src) =>
            `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer" class="ehr-vs-link" title="${esc(src.url)}">${esc(src.lbl)} &nearr;</a>`
        )
        .join('<span class="ehr-vs-sep" aria-hidden="true">&middot;</span>')}
    </div>`;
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

  const apiExp = state.data.api_explorer || {};
  const fhirRouteMeta = (apiExp.fhir_routes || {})[v.vendor_id] || {};
  const propSpecMeta = (apiExp.proprietary_specs || {})[v.vendor_id] || {};
  const fhirGetResources = fhirRouteMeta.resources || [];

  const totalExplorerCount = state.data.canonical_apps.reduce(
    (acc, app) => acc + (!app.svc && app.ehrs.includes(v.vendor_id) ? 1 : 0),
    0
  );
  const displayAppCount = m.adjusted_live_apps || totalExplorerCount;

  // Route Explorer CTA count & target mode (prefer proprietary spec routes; fall back to probed FHIR routes)
  const fhirGetCount = a.fhir_read_resource_count || fhirGetResources.length || 0;
  const inspectRoutesCount = vm.routes.count > 0 ? vm.routes.count : fhirGetCount;
  const inspectRoutesMode = vm.routes.count > 0 ? "proprietary" : "fhir";

  const vendorStamps = [
    m.fetched_at,
    cov.audited_at,
    fhirRouteMeta.fetched_at,
    propSpecMeta.fetched_at,
  ].filter(Boolean);
  vendorStamps.sort();
  const surveyDate = formatSurveyDate(vendorStamps[vendorStamps.length - 1] || getDataCollectedAt());
  const isCompared = state.scorecardCompare.includes(v.vendor_id);

  // Unified Metadata Sub-line items (merging Company Facts under the title)
  const ownerLabel = formatOwnershipSummary(cf, v.legal_name, v.display_name);
  const metaItems = [];
  if (ownerLabel) metaItems.push(ownerLabel);
  metaItems.push(
    vm.isExempt
      ? "Exempt from ASTP/ONC §170.315(g)(10)"
      : `${fmt(a.chpl_active_g10_count)} ASTP/ONC §170.315(g)(10) certified module${a.chpl_active_g10_count === 1 ? "" : "s"}`
  );
  if (a.lantern_total_endpoints > 0) {
    metaItems.push(`${fmt(a.lantern_total_endpoints)} Lantern production FHIR endpoint${a.lantern_total_endpoints === 1 ? "" : "s"}`);
  }
  metaItems.push(`Primary-Source Verified ${surveyDate}`);

  // 4-Column Verdict Strip derived content
  const fhirTagClass =
    vm.fhir.status === "public_write"
      ? "is-pub"
      : vm.fhir.status === "partner_write"
      ? "is-part"
      : "is-neutral";
  const fhirTagHtml =
    vm.fhir.status === "metadata_only"
      ? `<span class="ehr-v-tag ${fhirTagClass}" title="${esc(vm.fhir.tooltip)}">Read-only &middot; W disabled <span class="ehr-info-glyph" aria-hidden="true">&#9432;</span></span>`
      : `<span class="ehr-v-tag ${fhirTagClass}" title="${esc(vm.fhir.tooltip)}">${esc(vm.fhir.pillText)}</span>`;
  const fhirVerdictSub =
    vm.fhir.status === "metadata_only"
      ? "Generic FHIR metadata stubs reconciled to 0 live writes"
      : vm.fhir.status === "public_write"
      ? "Public self-serve FHIR R4 write resources verified live"
      : vm.fhir.status === "partner_write"
      ? "Partner-gated FHIR R4 writes require program approval"
      : vm.fhir.status === "exempt"
      ? "Exempt from ONC §170.315(g)(10) certified FHIR API"
      : vm.fhir.status === "read_only"
      ? "Certified read-only FHIR R4 surface (0 live writes)"
      : "No publicly reachable FHIR R4 endpoint verified";

  let microSegs = "";
  for (let i = 0; i < 12; i++) {
    const cls = i < vm.workflows.pubCount ? "seg-pub" : i < vm.workflows.totalCount ? "seg-part" : "seg-none";
    microSegs += `<span class="wf-seg ${cls}"></span>`;
  }
  const wfUnsup = Math.max(0, 12 - vm.workflows.totalCount);
  const signupPricingSub = resolveSignupPricingSubtext(v, pr);
  const mcpVerdict = resolveMcpVerdict(ma, vm);

  // Primary Audit Findings (3 columns)
  const auditFindings = buildAuditFindings(v, vm, a, m, t, pr, cov, lc, inflPct);

  // Ecosystem & Marketplace Footprint metrics
  const excludedCount = (m.non_api_noise || 0) + dup;
  const excludedTip = `${fmt(m.non_api_noise || 0)} T0 non-API noise + ${fmt(dup)} duplicate tiles`;

  // Accordion 1 data: Live FHIR endpoints & verified resource routes
  const uptime =
    a.lantern_total_endpoints > 0
      ? `${((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1)}% HTTP 200`
      : null;
  const stdChips = [
    a.smart_supports_ehr_launch ? { lbl: "SMART EHR Launch", on: true } : { lbl: "No SMART EHR Launch", on: false },
    a.smart_supports_standalone_launch ? { lbl: "SMART Standalone", on: true } : { lbl: "No SMART Standalone", on: false },
    a.smart_supports_v2 ? { lbl: "SMART v2", on: true } : null,
    vm.capabilities.bulk.tone !== "none" ? { lbl: `Bulk FHIR (${vm.capabilities.bulk.full})`, on: true } : { lbl: "No Bulk FHIR", on: false },
    vm.capabilities.hook.tone !== "none" ? { lbl: "Public Webhooks", on: true } : { lbl: "No Public Webhooks", on: false },
  ].filter(Boolean);
  const writeRes = a.fhir_write_resources || [];
  const writeTags = writeRes.map((r) => `<span class="res-tag">${esc(r)}</span>`).join("");
  const getTags = fhirGetResources.map((r) => `<span class="res-tag is-read">${esc(r.type)}</span>`).join("");

  // Accordion 2 data: CHPL certs, Company Provenance, Primary SHA-256 Hashes, Inflation Audit
  const uniqueChplProducts = Array.from(new Set(a.chpl_products || []));
  const markets = cf.markets_served || [];
  const inflRows = [];
  if (tb.network_nodes > 0) inflRows.push(`<li><span>Network / lab / payer / HIE nodes (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.network_nodes)}</strong></li>`);
  if (dup > 0) inflRows.push(`<li><span>Multi-SKU / duplicate tiles</span><strong class="mono">+${fmt(dup)}</strong></li>`);
  if (tb.test_sandbox_junk > 0) inflRows.push(`<li><span>Dev / staging / test listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.test_sandbox_junk)}</strong></li>`);
  if (tb.first_party > 0) inflRows.push(`<li><span>First-party / affiliate self-listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.first_party)}</strong></li>`);
  if (tb.services_supply_hardware > 0) inflRows.push(`<li><span>Services / supply / hardware (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.services_supply_hardware)}</strong></li>`);
  if ((m.liveness?.dead || 0) > 0) inflRows.push(`<li><span>Dead / unreachable external URLs</span><strong class="mono">${fmt(m.liveness.dead)}</strong></li>`);

  // Accordion 3 data: Full §170.404 Fees, MCP & AI Analysis, and Public Claims
  const mcpFull = ma.mcp_summary || "No official MCP server announced.";
  const byomFull = ma.byom_summary || "Standard partner-gated third-party AI posture.";
  const wrappers = ma.third_party_mcp_wrappers || [];
  const nativeAi = ma.native_ai_products || [];
  const cites = ma.citations || [];
  const claimsCount = (v.public_claims || []).length;

  const plusIconSvg = `<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
  const checkIconSvg = `<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;

  container.innerHTML = `
    <article class="ehr-page" data-ehr-page="${esc(v.vendor_id)}">
      <!-- 1. TOP BREADCRUMB ROW & QUIET ACTIONS -->
      <div class="ehr-topbar">
        <div class="ehr-topbar-left">
          <button type="button" class="ehr-back-link" id="ehr-back-to-directory">
            <svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>
            <span>Back to EHR Directory</span>
          </button>
          <nav class="ehr-breadcrumb" aria-label="Breadcrumb">
            <span>EHR Directory</span>
            <span class="ehr-breadcrumb-sep">/</span>
            <span class="ehr-breadcrumb-current">${esc(v.display_name)}</span>
          </nav>
        </div>

        <div class="ehr-topbar-actions">
          <button type="button" class="ehr-quiet-action" id="ehr-copy-share-btn" data-share-vid="${esc(v.vendor_id)}">
            <svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/></svg>
            <span id="ehr-copy-share-label">Share dossier</span>
          </button>
          <button type="button" class="ehr-quiet-action" id="ehr-correct-btn">
            <svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
            <span>Suggest edit</span>
          </button>
        </div>
      </div>

      <!-- 2. HEADER: TITLE, BADGES, UNIFIED METADATA SUB-LINE & INTERNAL ACTION BAR -->
      <header class="ehr-header-band">
        <div class="ehr-identity">
          <div class="ehr-title-row">
            <h2 class="ehr-hero-title">${esc(v.display_name)}</h2>
            <span class="ehr-setting-tag">${esc(vm.careSettingLabel)}</span>
            ${renderFrictionStatusPill(t.commercial_friction_level)}
          </div>
          <p class="ehr-meta-subline">${metaItems.map((item) => `<span>${esc(item)}</span>`).join('<span class="ehr-meta-sep" aria-hidden="true">&bull;</span>')}</p>
        </div>

        <div class="ehr-action-bar">
          <div class="ehr-action-buttons">
            <button type="button" class="ehr-btn-primary${isCompared ? " is-active" : ""}" id="ehr-compare-toggle-btn">
              ${isCompared ? checkIconSvg : plusIconSvg}
              <span>${isCompared ? "In Compare" : "Add to Compare"}</span>
            </button>
            <button type="button" class="ehr-btn-secondary" id="ehr-inspect-routes-btn">
              <span>${inspectRoutesCount > 0 ? `Inspect ${fmt(inspectRoutesCount)} Routes` : "Open Route Explorer"}</span>
              <span aria-hidden="true">&rarr;</span>
            </button>
            ${
              !vm.apps.isGated && displayAppCount > 0
                ? `<button type="button" class="ehr-btn-secondary" id="ehr-browse-apps-btn">
                    <span>Browse ${fmt(displayAppCount)} Apps</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>`
                : `<button type="button" class="ehr-btn-secondary is-muted" id="ehr-browse-apps-btn" disabled title="${esc(cov.gate_notes || "Marketplace catalog is gated / unavailable")}">
                    <span>${vm.apps.isGated ? "Catalog Gated" : "0 Public Apps"}</span>
                  </button>`
            }
          </div>
          ${buildPrimarySourceLinks(v)}
        </div>
      </header>

      <!-- 3. 4-COLUMN VERDICT STRIP (SINGLE FLAT UNBOXED CARD WITH HAIRLINE DIVIDERS) -->
      <section class="ehr-verdict-strip" aria-label="Core capability verdict">
        <div class="ehr-verdict-col">
          <div class="ehr-verdict-kicker">FHIR R4 READ/WRITE</div>
          <div class="ehr-verdict-main">
            <span class="ehr-v-num">${fmt(vm.fhir.readCount)} <span class="ehr-v-slash">/</span> <span class="${vm.fhir.writeCount === 0 ? "ehr-v-zero" : ""}">${fmt(vm.fhir.writeCount)}</span></span>
            ${fhirTagHtml}
          </div>
          <div class="ehr-verdict-sub">${esc(fhirVerdictSub)}</div>
        </div>

        <div class="ehr-verdict-col">
          <div class="ehr-verdict-kicker">12-WORKFLOW COVERAGE</div>
          <div class="ehr-verdict-main">
            <span class="ehr-v-num">${vm.workflows.totalCount} <span class="ehr-v-slash">/ 12</span></span>
            <div class="ehr-wf-microgrid" title="${esc(vm.workflows.tooltip)}" aria-hidden="true">${microSegs}</div>
          </div>
          <div class="ehr-verdict-sub">${vm.workflows.pubCount} public self-serve &middot; ${vm.workflows.partCount} partner-gated &middot; ${wfUnsup} unsupported</div>
        </div>

        <div class="ehr-verdict-col">
          <div class="ehr-verdict-kicker">SIGNUP &amp; PRICING</div>
          <div class="ehr-verdict-main">
            <span class="ehr-v-headline">${esc(vm.signup.short)}<span class="ehr-v-dot">&middot;</span>${esc(vm.pricing.drawerSnap)}</span>
          </div>
          <div class="ehr-verdict-sub">${esc(signupPricingSub)}</div>
        </div>

        <div class="ehr-verdict-col">
          <div class="ehr-verdict-kicker">MCP &amp; BYOM AI</div>
          <div class="ehr-verdict-main">
            <span class="ehr-v-headline">${esc(mcpVerdict.mcpHead)}<span class="ehr-v-dot">&middot;</span>${esc(mcpVerdict.byomHead)}</span>
          </div>
          <div class="ehr-verdict-sub">${esc(mcpVerdict.subtext)}</div>
        </div>
      </section>

      <!-- 4. PRIMARY AUDIT FINDINGS & EMPIRICAL VERIFICATION (3-COLUMN REALITY CHECK) -->
      <section class="ehr-section-card ehr-audit-section" id="ehr-audit-findings" aria-label="Primary audit findings and empirical verification">
        <div class="ehr-section-head-inline">
          <svg class="ui-icon ehr-section-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
          <h3 class="ehr-section-title">Primary Audit Findings &amp; Empirical Verification</h3>
        </div>
        <div class="ehr-findings-grid">
          ${auditFindings
            .map(
              (f) => `
              <div class="ehr-finding-box">
                <h4 class="ehr-finding-title">${esc(f.title)}</h4>
                <p class="ehr-finding-copy">${esc(f.copy)}</p>
              </div>`
            )
            .join("")}
        </div>
      </section>

      <!-- 5. 12-WORKFLOW API COVERAGE (3 ROWS x 4 COLUMNS) -->
      <section class="ehr-section-card ehr-wf-section" aria-label="12-Workflow API Coverage">
        <div class="ehr-section-head">
          <h3 class="ehr-section-title">12-Workflow API Coverage</h3>
          <p class="ehr-section-sub">Measures protocol, FHIR capability, and access tier across 12 standardized healthcare IT workflows</p>
        </div>
        <div class="ehr-wf-grid" id="ehr-wf-grid">${buildWorkflowTilesHtml(v)}</div>
      </section>

      <!-- 6. ECOSYSTEM & MARKETPLACE FOOTPRINT (WIDE HORIZONTAL BAND) -->
      <section class="ehr-section-card ehr-footprint-section" id="ehr-marketplace-footprint" aria-label="Ecosystem and Marketplace Footprint">
        <h3 class="ehr-section-title">Ecosystem &amp; Marketplace Footprint</h3>
        <div class="ehr-footprint-band">
          ${
            vm.apps.isGated
              ? `<div class="ehr-footprint-gated">
                  <span class="ehr-wf-status-pill is-unsup">Catalog Gated</span>
                  <span class="ehr-footprint-gated-note">${esc(firstSentenceSummary(cov.gate_notes || "No publicly browsable third-party app catalog is published.", 180))}</span>
                </div>`
              : `<div class="ehr-footprint-metrics">
                  <div class="ehr-foot-metric">
                    <span class="ehr-foot-val">${fmt(m.raw_count)}</span>
                    <span class="ehr-foot-lbl">Raw Listings</span>
                  </div>
                  <div class="ehr-foot-metric">
                    <span class="ehr-foot-val">${fmt(m.verified_api_live_apps)}</span>
                    <span class="ehr-foot-lbl">Verified API Apps (T1&ndash;T3)</span>
                  </div>
                  <div class="ehr-foot-metric" title="${esc(excludedTip)}">
                    <span class="ehr-foot-val">${fmt(excludedCount)}</span>
                    <span class="ehr-foot-lbl">Excluded T0 Noise</span>
                  </div>
                  <div class="ehr-foot-metric">
                    <span class="ehr-foot-val">${fmt(m.multi_ehr_apps || 0)}</span>
                    <span class="ehr-foot-lbl">Multi-EHR Overlaps</span>
                  </div>
                </div>`
          }
          <div class="ehr-footprint-cta">
            ${
              !vm.apps.isGated && displayAppCount > 0
                ? `<button type="button" class="ehr-btn-secondary" id="ehr-explore-apps-btn">
                    <span>View all ${fmt(displayAppCount)} Apps in App Explorer</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>`
                : inspectRoutesCount > 0
                ? `<button type="button" class="ehr-btn-secondary" id="ehr-explore-routes-btn">
                    <span>Inspect ${fmt(inspectRoutesCount)} Routes in Route Explorer</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>`
                : ""
            }
          </div>
        </div>
      </section>

      <!-- 7. TECHNICAL EVIDENCE & DISCLOSURES (COLLAPSIBLE BOTTOM ACCORDIONS) -->
      <section class="ehr-deep-audits" aria-label="Technical evidence and disclosures">
        <div class="ehr-deep-kicker">Technical Evidence &amp; Disclosures</div>

        <details class="ehr-deep-accordion" id="ehr-acc-endpoints">
          <summary>
            <span class="ehr-acc-icon" aria-hidden="true"></span>
            <span class="ehr-acc-title">Live FHIR Endpoints &amp; Verified Resource Routes (${fmt(a.lantern_total_endpoints || 0)} endpoints, ${fmt(fhirGetCount)} GET paths)</span>
          </summary>
          <div class="ehr-deep-accordion-body">
            <div class="ehr-standards-chips">
              ${stdChips
                .map((c) => `<span class="ef-pill ${c.on ? "ef-pill-teal" : "ef-pill-muted"}">${esc(c.lbl)}</span>`)
                .join("")}
            </div>
            <p>
              <strong>Live FHIR probed:</strong>
              ${
                a.probed_fhir_base_url
                  ? `<a href="${esc(a.probed_fhir_base_url)}" target="_blank" rel="noopener noreferrer" class="mono">${esc(a.probed_fhir_base_url)} &nearr;</a>`
                  : `<span class="mono">&mdash;</span>`
              }
              ${a.fhir_version ? ` &middot; <strong>FHIR:</strong> <span class="mono">v${esc(a.fhir_version)}</span>` : ""}
              ${uptime ? ` &middot; <strong>Lantern reachability:</strong> <span class="mono">${esc(uptime)}</span>` : ""}
              ${a.lantern_median_response_sec ? ` &middot; <strong>Median latency:</strong> <span class="mono">${Number(a.lantern_median_response_sec).toFixed(2)}s</span>` : ""}
            </p>
            <p><strong>SMART write scopes:</strong> <span class="mono">${fmt(a.smart_write_scopes_count || 0)} / ${fmt(a.smart_scopes_count || 0)}</span></p>
            ${a.fhir_facade_note ? `<p><strong>Facade verification note:</strong> ${esc(a.fhir_facade_note)}</p>` : ""}
            ${v.proprietary_api_summary ? `<p><strong>Proprietary API surface:</strong> ${esc(v.proprietary_api_summary)}</p>` : ""}
            ${
              writeTags
                ? `<div class="ehr-acc-subblock"><strong>Verified FHIR R4 write resources (${fmt(writeRes.length)}):</strong><div class="api-res-list">${writeTags}</div></div>`
                : `<p class="hint-text">${vm.isExempt ? "Exempt from ONC §170.315(g)(10) certified FHIR requirements." : "0 verified third-party FHIR R4 write resources."}</p>`
            }
            ${
              getTags
                ? `<div class="ehr-acc-subblock"><strong>Verified FHIR R4 GET resource paths (${fmt(fhirGetResources.length)}):</strong><div class="api-res-list">${getTags}</div></div>`
                : ""
            }
          </div>
        </details>

        <details class="ehr-deep-accordion" id="ehr-acc-certification">
          <summary>
            <span class="ehr-acc-icon" aria-hidden="true"></span>
            <span class="ehr-acc-title">ASTP/ONC §170.315(g)(10) Certification &amp; Primary SHA-256 Hashes</span>
          </summary>
          <div class="ehr-deep-accordion-body">
            <div class="ehr-prov-grid">
              <div class="ehr-prov-item"><span class="ehr-prov-k">Legal entity</span><span class="ehr-prov-v">${esc(v.legal_name || v.display_name)}</span></div>
              ${cf.founded ? `<div class="ehr-prov-item"><span class="ehr-prov-k">Founded</span><span class="ehr-prov-v mono">${esc(cf.founded)}</span></div>` : ""}
              ${cf.headquarters ? `<div class="ehr-prov-item"><span class="ehr-prov-k">Headquarters</span><span class="ehr-prov-v">${esc(cf.headquarters)}</span></div>` : ""}
              ${cf.ownership ? `<div class="ehr-prov-item"><span class="ehr-prov-k">Ownership</span><span class="ehr-prov-v">${esc(cf.ownership)}</span></div>` : ""}
              ${markets.length ? `<div class="ehr-prov-item"><span class="ehr-prov-k">Markets served</span><span class="ehr-prov-v">${esc(markets.join(" · "))}</span></div>` : ""}
              ${
                uniqueChplProducts.length
                  ? `<div class="ehr-prov-item"><span class="ehr-prov-k">Certified CHPL §g(10) modules (${fmt(a.chpl_active_g10_count)})</span><span class="ehr-prov-v">${esc(uniqueChplProducts.join(" · "))}</span></div>`
                  : `<div class="ehr-prov-item"><span class="ehr-prov-k">CHPL §170.315(g)(10)</span><span class="ehr-prov-v">${vm.isExempt ? "Exempt (non-CEHRT)" : "None active"}</span></div>`
              }
            </div>

            ${v.product_scope_note ? `<p><strong>Product scope &amp; CHPL:</strong> ${esc(v.product_scope_note)}</p>` : ""}

            <div class="ehr-acc-subblock">
              <strong>Primary-Source SHA-256 Capture Hashes:</strong>
              <ul class="ehr-hash-list">
                <li>
                  <span>FHIR R4 <code>/metadata</code></span>
                  <span class="mono">${fhirRouteMeta.sha256 ? esc(fhirRouteMeta.sha256) : "N/A"}${fhirRouteMeta.fetched_at ? ` · ${esc(fhirRouteMeta.fetched_at)}` : ""}</span>
                </li>
                <li>
                  <span>Proprietary API Spec</span>
                  <span class="mono">${propSpecMeta.sha256 ? esc(propSpecMeta.sha256) : "Partner-gated / unpublished"}${propSpecMeta.fetched_at ? ` · ${esc(propSpecMeta.fetched_at)}` : ""}</span>
                </li>
                <li>
                  <span>Marketplace Capture</span>
                  <span class="mono"><code>${esc(cov.capture_method || "—")}</code> · ${fmt(cov.unique_retrieved_count)} / ${fmt(cov.portal_reported_total)} · ${esc(cov.audited_at || "—")}</span>
                </li>
              </ul>
            </div>

            ${
              !vm.apps.isGated
                ? `<div class="ehr-acc-subblock">
                    <p><strong>Inflation &amp; Overcounting Audit:</strong> <span class="mono">${fmt(m.raw_count)} &rarr; ${fmt(m.adjusted_live_apps)}</span> (${inflPct > 0 ? `&minus;${inflPct.toFixed(1)}% vs. raw` : "0.0% inflation"})</p>
                    ${inflRows.length > 0 ? `<ul class="inflation-list">${inflRows.join("")}</ul>` : `<p class="hint-text">No T0 noise, duplicate tiles, or dead URLs detected.</p>`}
                  </div>`
                : ""
            }

            <p><strong>Blind-spot &amp; gate disclosures:</strong> ${esc(cov.gate_notes || "—")}</p>
            <p><strong>URL liveness:</strong> Live <span class="mono">${fmt(m.liveness?.live || 0)}</span> &middot; Dead <span class="mono">${fmt(m.liveness?.dead || 0)}</span> &middot; No public URL <span class="mono">${fmt(m.liveness?.no_url || 0)}</span></p>
          </div>
        </details>

        <details class="ehr-deep-accordion" id="ehr-acc-disclosures">
          <summary>
            <span class="ehr-acc-icon" aria-hidden="true"></span>
            <span class="ehr-acc-title">§170.404 Fee Disclosures, MCP &amp; AI Analysis &amp; Public Claims (${claimsCount})</span>
          </summary>
          <div class="ehr-deep-accordion-body">
            <div class="ehr-acc-subblock">
              <strong>Registration &amp; §170.404 Fee Schedule (${esc(vm.signup.label)} · ${esc(vm.pricing.meta.label)}):</strong>
              <p style="margin-top:6px;">${esc(v.registration_notes || t.sandbox_access || "—")}</p>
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
                      <td class="ehr-fee-cell">${esc(cRead.developer_fee || "—")}</td>
                      <td class="ehr-fee-cell">${esc(cRead.provider_fee || "—")}</td>
                    </tr>
                    <tr>
                      <td class="ehr-fee-track">Write &amp; Partner</td>
                      <td class="ehr-fee-cell">${esc(wPart.developer_fee || "—")}</td>
                      <td class="ehr-fee-cell">${esc(wPart.provider_fee || "—")}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="ehr-acc-subblock">
              <div class="ehr-mcp-acc-head">
                <strong>MCP &amp; Bring-Your-Own-Model (BYOM) AI Analysis</strong>
                <span class="ehr-mcp-acc-badges">${mcpShortBadge(ma)} <span class="ef-pill ef-pill-${vm.mcpAi.byomMeta.tone}">${esc(vm.mcpAi.byomMeta.short)}</span></span>
              </div>
              <p><strong>Official MCP:</strong> ${esc(mcpFull)}</p>
              ${ma.mcp_url ? `<p><strong>MCP Reference URL:</strong> <a href="${esc(ma.mcp_url)}" target="_blank" rel="noopener noreferrer" class="mono" style="word-break:break-all;">${esc(shortHost(ma.mcp_url))} &nearr;</a></p>` : ""}
              <p><strong>BYOM Posture (${esc(vm.mcpAi.byomMeta.label)}):</strong> ${esc(byomFull)}</p>
              ${nativeAi.length ? `<p><strong>Native AI Products:</strong> ${esc(nativeAi.join(" · "))}</p>` : ""}
              ${wrappers.length ? `<p><strong>3rd-Party MCP Wrappers (not vendor-official):</strong> ${esc(wrappers.join("; "))}</p>` : ""}
              ${
                cites.length
                  ? `<div class="ehr-cites-row">
                      ${cites
                        .map(
                          (c) =>
                            `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" title="${esc(c.title)}">${esc(c.date || "")} ${esc(conciseTip(c.title || "Source", 46))} &nearr;</a>`
                        )
                        .join("")}
                    </div>`
                  : ""
              }
            </div>

            <div class="ehr-acc-subblock">
              <strong>Public Claims vs. Empirical Verification (${claimsCount}):</strong>
              <div style="margin-top:8px;">
                ${renderPublicClaimsBlock(v) || `<p class="hint-text">No public claims recorded for ${esc(v.display_name)}.</p>`}
              </div>
            </div>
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
      if (lbl) lbl.textContent = "Link copied ✓";
      setTimeout(() => {
        shareBtn.classList.remove("is-copied");
        if (lbl) lbl.textContent = "Share dossier";
      }, 1800);
    };
  }

  const cmpBtn = document.getElementById("ehr-compare-toggle-btn");
  if (cmpBtn) {
    cmpBtn.onclick = () => {
      actions.toggleScorecardCompare(v.vendor_id);
      const nowIn = state.scorecardCompare.includes(v.vendor_id);
      cmpBtn.classList.toggle("is-active", nowIn);
      cmpBtn.innerHTML = `${nowIn ? checkIconSvg : plusIconSvg}<span>${nowIn ? "In Compare" : "Add to Compare"}</span>`;
    };
  }

  const corrBtn = document.getElementById("ehr-correct-btn");
  if (corrBtn) {
    corrBtn.onclick = () => actions.openCorrectionModal({ vendorId: v.vendor_id, element: "general_vendor" });
  }

  const browseAppsBtn = document.getElementById("ehr-browse-apps-btn");
  if (browseAppsBtn && !browseAppsBtn.disabled) {
    browseAppsBtn.onclick = () => actions.openVendorInAppExplorer(v.vendor_id);
  }

  const exploreAppsBtn = document.getElementById("ehr-explore-apps-btn");
  if (exploreAppsBtn) exploreAppsBtn.onclick = () => actions.openVendorInAppExplorer(v.vendor_id);

  const inspectRoutesBtn = document.getElementById("ehr-inspect-routes-btn");
  if (inspectRoutesBtn) {
    inspectRoutesBtn.onclick = () => actions.openVendorInRouteBrowser(v.vendor_id, "", inspectRoutesMode);
  }

  const exploreRoutesBtn = document.getElementById("ehr-explore-routes-btn");
  if (exploreRoutesBtn) {
    exploreRoutesBtn.onclick = () => actions.openVendorInRouteBrowser(v.vendor_id, "", inspectRoutesMode);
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
