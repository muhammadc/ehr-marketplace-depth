/* View 4: API, Fees & MCP Matrix + shared dossier reference blocks (Registration/Pricing, MCP/AI, Public Claims). */

import { actions, esc, fmt, frictionBadge, state } from "../state.js";
import { compareVendorsByKey, getVendorModel, mcpShortBadge } from "../model.js";
import { getVisibleVendors, syncAllGridScrollbars, syncAriaSort, toggleCompareVendor } from "../ui/grid.js";

export function renderRegistrationPricingBlock(v, { showActions = true } = {}) {
  const t = v.commercial_terms || {};
  const pr = v.pricing || {};
  const cRead = pr.certified_fhir_read || {};
  const wPart = pr.write_and_partner_apis || {};
  const vm = getVendorModel(v);
  const regUrl = v.developer_registration_url;

  return `
    <div class="side-section">
      <div class="side-section-head">
        <h4>Developer registration &amp; onboarding</h4>
        <span class="ef-pill ef-pill-${vm.signup.tone}">${esc(vm.signup.label)}</span>
      </div>
      <p>${esc(v.registration_notes || t.sandbox_access || "")}</p>
      ${
        showActions
          ? `<div class="side-panel-actions" style="margin:6px 0 0;">
        ${
          regUrl
            ? `<a href="${esc(regUrl)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Register / Sign Up &nearr;</a>`
            : `<span class="ef-pill ef-pill-crimson">No public developer signup</span>`
        }
        <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Developer docs &nearr;</a>
      </div>`
          : !regUrl
          ? `<div class="side-panel-actions" style="margin:6px 0 0;"><span class="ef-pill ef-pill-crimson">No public developer signup</span></div>`
          : ""
      }
    </div>

    <div class="side-section">
      <div class="side-section-head">
        <h4>API Pricing (&sect; 170.404 &amp; Partner)</h4>
        <span class="ef-pill ef-pill-${vm.pricing.meta.tone}">${esc(vm.pricing.meta.label)}</span>
      </div>
      <table class="pricing-mini-table">
        <thead>
          <tr>
            <th class="pricing-col-track">Track</th>
            <th>Developer Fee</th>
            <th>Provider / Practice Fee</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>FHIR read</strong></td>
            <td>${esc(cRead.developer_fee || "—")}</td>
            <td>${esc(cRead.provider_fee || "—")}</td>
          </tr>
          <tr>
            <td><strong>Write &amp; partner</strong></td>
            <td>${esc(wPart.developer_fee || "—")}</td>
            <td>${esc(wPart.provider_fee || "—")}</td>
          </tr>
        </tbody>
      </table>
      <div style="margin-top:6px;display:flex;gap:10px;flex-wrap:wrap;font-size:11px;">
        ${cRead.source_url ? `<a href="${esc(cRead.source_url)}" target="_blank" rel="noopener">Certified fee source &nearr;</a>` : ""}
        ${wPart.source_url && wPart.source_url !== cRead.source_url ? `<a href="${esc(wPart.source_url)}" target="_blank" rel="noopener">Partner fee source &nearr;</a>` : ""}
        <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="commercial_terms" data-corr-type="API / FHIR / Commercial Fee Update">Suggest edit</button>
      </div>
    </div>
  `;
}

export function renderMcpAiBlock(v, compact = false) {
  const ma = v.mcp_and_ai || {};
  const vm = getVendorModel(v);
  const bm = vm.mcpAi.byomMeta;
  const wrappers = ma.third_party_mcp_wrappers || [];
  const nativeAi = ma.native_ai_products || [];
  const cites = ma.citations || [];

  return `
    <div class="side-section">
      <div class="side-section-head">
        <h4>MCP &amp; AI Model Posture (BYOM vs. Internal)</h4>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          ${mcpShortBadge(ma)}
          <span class="ef-pill ef-pill-${bm.tone}">${esc(bm.short)}</span>
        </div>
      </div>
      <p>${esc(ma.mcp_summary || "No official MCP server announced.")}</p>
      ${
        ma.mcp_url
          ? `<p style="margin-top:4px;"><strong>Official MCP URL:</strong> <a href="${esc(ma.mcp_url)}" target="_blank" rel="noopener" class="mono" style="word-break:break-all;">${esc(ma.mcp_url)} &nearr;</a></p>`
          : ""
      }
      <p style="margin-top:5px;"><strong>BYOM Posture (${esc(bm.label)}):</strong> ${esc(ma.byom_summary || "")}</p>
      ${
        !compact && nativeAi.length
          ? `<p style="margin-top:5px;"><strong>Native AI:</strong> ${esc(nativeAi.slice(0, 4).join(" · "))}</p>`
          : ""
      }
      ${
        wrappers.length
          ? `<p style="margin-top:5px;"><strong>3rd-Party MCP Wrappers (${wrappers.length}, not vendor-official):</strong> ${esc(wrappers.slice(0, 3).join("; "))}${wrappers.length > 3 ? ` (+${wrappers.length - 3} more)` : ""}</p>`
          : ""
      }
      ${
        !compact && cites.length
          ? `<div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;font-size:11px;">
              ${cites
                .slice(0, 3)
                .map((c) => `<a href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(c.title)}">${esc(c.date || "")} ${esc((c.title || "Source").slice(0, 34))}${c.title && c.title.length > 34 ? "…" : ""} &nearr;</a>`)
                .join("")}
            </div>`
          : ""
      }
    </div>
  `;
}

export function renderPublicClaimsBlock(v) {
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
            <a href="${esc(clm.source_url)}" target="_blank" rel="noopener" class="mono" style="font-size:10.5px;">${esc(clm.source_date)} &middot; ${esc((clm.source_title || "Source").slice(0, 38))}${clm.source_title && clm.source_title.length > 38 ? "…" : ""} &nearr;</a>
          </div>
          <div><strong>Claim:</strong> ${esc(clm.claim_summary)}</div>
          <div class="claim-verify-note"><strong>Verified:</strong> ${esc(clm.empirical_verification_note)}</div>
        </div>`
        )
        .join("")}
    </div>
  `;
}

export function renderApiMatrix() {
  const tbody = document.getElementById("api-matrix-tbody");
  if (!tbody || !state.data) return;
  const vendors = [...getVisibleVendors()];
  if (state.apiMatrixSort) {
    vendors.sort((a, b) => compareVendorsByKey(a, b, state.apiMatrixSort, state.apiMatrixSortDir));
  }
  syncAriaSort("#api-matrix-table", "api-sort", state.apiMatrixSort, state.apiMatrixSortDir);

  if (!state.selectedApiVendorId || !vendors.some((v) => v.vendor_id === state.selectedApiVendorId)) {
    state.selectedApiVendorId = vendors.length > 0 ? vendors[0].vendor_id : null;
  }

  tbody.innerHTML = vendors
    .map((v) => {
      const vm = getVendorModel(v);
      const a = v.api_capabilities;
      const t = v.commercial_terms;
      const ma = v.mcp_and_ai || {};
      const isPinned = state.compare.selected.includes(v.vendor_id);
      const isSel = state.selectedApiVendorId === v.vendor_id;
      const uptime =
        a.lantern_total_endpoints > 0
          ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
          : "—";

      let fhirCell = `<span class="hint-text">${vm.isExempt ? "Exempt" : "None"}</span>`;
      if (vm.fhir.hasAnyResources) {
        const tierSub =
          vm.fhir.status === "public_write"
            ? '<span class="ef-pill ef-pill-teal">Public W</span>'
            : vm.fhir.status === "partner_write"
            ? '<span class="ef-pill ef-pill-amber">Partner W</span>'
            : vm.fhir.status === "metadata_only"
            ? `<span class="ef-sub" title="${esc(vm.fhir.tooltip)}">W disabled</span>`
            : `<span class="ef-sub" title="${esc(vm.fhir.tooltip)}">${esc(vm.fhir.pillText)}</span>`;
        fhirCell = `<div class="ef-cell-stack">
          <strong>${fmt(vm.fhir.readCount)} / ${fmt(vm.fhir.writeCount)}</strong>
          ${tierSub}
        </div>`;
      }

      return `
      <tr data-vendor="${esc(v.vendor_id)}" class="${isSel ? "selected-row" : ""}">
        <td>
          <div class="api-row-head">
            <input type="checkbox" class="api-row-pin" data-pin-vid="${esc(v.vendor_id)}" title="Pin ${esc(v.display_name)} to Compare Side by Side"${isPinned ? " checked" : ""} />
            <div>
              <div class="vendor-cell-name" title="${esc(v.display_name)}">${esc(v.display_name)}</div>
              <div class="vendor-cell-sub" title="${esc(v.primary_segment)}">${esc(vm.careSettingLabel)}</div>
            </div>
          </div>
        </td>
        <td class="num">
          ${vm.isExempt ? '<span class="badge badge-neutral">Exempt</span>' : `<strong>${fmt(a.chpl_active_g10_count)}</strong>`}
        </td>
        <td class="num">
          <strong>${fmt(a.lantern_total_endpoints)}</strong>
          <div class="vendor-cell-sub">${uptime}</div>
        </td>
        <td class="num">${fhirCell}</td>
        <td>
          <div class="ef-cell-stack">
            <span class="ef-pill ef-pill-${vm.signup.tone}" title="${esc(vm.signup.label)}">${esc(vm.signup.short)}</span>
            <span class="ef-sub" title="${esc(vm.pricing.meta.label)}">${esc(vm.pricing.meta.short)}</span>
          </div>
        </td>
        <td>
          <div class="ef-cell-stack">
            ${mcpShortBadge(ma)}
            <span class="ef-sub" title="${esc(vm.mcpAi.byomMeta.label)}">${esc(vm.mcpAi.byomMeta.short)}</span>
          </div>
        </td>
        <td>${frictionBadge(t.commercial_friction_level)}</td>
      </tr>`;
    })
    .join("");

  tbody.querySelectorAll(".api-row-pin[data-pin-vid]").forEach((cb) => {
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () => toggleCompareVendor(cb.dataset.pinVid));
  });
  tbody.querySelectorAll("tr[data-vendor]").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.closest("input, a, button")) return;
      state.selectedApiVendorId = tr.dataset.vendor;
      tbody.querySelectorAll("tr").forEach((r) => r.classList.toggle("selected-row", r === tr));
      renderApiDetailDrawer();
      if (window.innerWidth <= 1120) {
        const drw = document.getElementById("api-detail-drawer");
        if (drw) drw.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  renderApiDetailDrawer();
  syncAllGridScrollbars();
  renderAuditVerificationBlock();
}

function renderAuditVerificationBlock() {
  const el = document.getElementById("audit-verification-block");
  if (!el || el.dataset.rendered === "1") return;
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
      <h3>How &ldquo;Commercial Friction&rdquo; &amp; Pricing Transparency Are Defined</h3>
      <p class="section-desc">
        Each vendor&rsquo;s <strong>Friction</strong> rating synthesizes four primary-source criteria extracted from its mandatory ASTP/ONC &sect; 170.404 API fee/business-practice disclosures, actual developer registration flow, and partner fee schedules: (1) <strong>sandbox &amp; signup self-service</strong>, (2) <strong>developer membership &amp; setup fees</strong>, (3) <strong>marketplace validation &amp; listing gates</strong>, and (4) <strong>per-call, per-provider, or per-facility production fees</strong> for write-capable APIs.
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
          <div><span class="badge friction-moderate">Moderate Friction</span></div>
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
            <li><strong>Per-facility / per-call production fees</strong> (e.g., PointClickCare $65/app/facility/mo; Tebra $3k/yr + $0.005&ndash;$0.01/call) or closed post-acute APIs exempt from ONC &sect; 170.315(g)(10)</li>
          </ul>
        </div>
      </div>
    </div>
    <div class="audit-card">
      <h3>Phase 3 Canary Entity-Resolution Audit</h3>
      <p class="section-desc" style="margin-bottom:10px;">
        Automated recall &amp; single-entity resolution test across ${canaries.length} pre-defined multi-EHR apps:
        <strong>${multiCanaries.length}</strong> spanned &ge;2 EHRs, and <strong>${mergedCleanly}/${multiCanaries.length}</strong> resolved cleanly to a single canonical entity.
      </p>
      <ul class="audit-list">${canaryListHtml}</ul>
    </div>
    <div class="audit-card">
      <h3>Integration Depth Rubric &amp; Audit Invariants</h3>
      <ul class="audit-list">
        <li><span><span class="tier-pill T3">T3</span> Embedded Workflow</span><span>SMART EHR Launch, CDS Hooks, Native EHR UI (e.g., Epic Toolbox / Hyperspace)</span></li>
        <li><span><span class="tier-pill T2">T2</span> Bidirectional / Write API</span><span>Write/update APIs, Epic prodClientId, athena/Veradigm/Altera/DrChrono/PCC APIs</span></li>
        <li><span><span class="tier-pill T1">T1</span> Read-Only FHIR / Exchange</span><span>Veradigm/Greenway/Altera read-only FHIR tracks, Epic read-only apps, USCDI/C-CDA exchange</span></li>
        <li><span><span class="tier-pill U">U</span> Undisclosed API Scope</span><span>Public directory omits technical API mechanism (e.g., ModMed/MatrixCare/MEDITECH)</span></li>
        <li><span><span class="tier-pill T0">T0</span> Non-API / Network Node / Service / Test</span><span>PCC Network Partners, Epic Payers/Aura/Supply, Netsmart HIEs/Registries, dev/sandbox junk, first-party apps</span></li>
        <li><span><strong>Metadata-Only Writes Audit</strong></span><span>Separates production-disabled write stubs from generic FHIR engines (Kodjin, SmileCDR, Aidbox, FHIRPoint) while preserving verified writes (Medplum 146/146)</span></li>
        <li><span><strong>Canonical Deduplication</strong></span><span>Scorecard &amp; Heatmap collapse ${fmt(state.data.summary.total_duplicate_tiles || 0)} multi-SKU / dual-listing duplicate tiles into unique apps per EHR</span></li>
        <li><span><strong>Provenance &amp; Link Audit</strong></span><span>100% rows carry SHA-256 hash &amp; UTC timestamp; ${fmt(state.data.summary.portal_urls_checked || 0)} primary vendor URLs audited (${fmt(state.data.summary.portal_urls_dead || 0)} dead)</span></li>
      </ul>
    </div>
  `;
}

export function renderApiDetailDrawer() {
  const drawer = document.getElementById("api-detail-drawer");
  if (!drawer || !state.data) return;
  const v = state.data.vendors.find((x) => x.vendor_id === state.selectedApiVendorId) || state.data.vendors[0];
  if (!v) return;
  const vm = getVendorModel(v);
  const a = v.api_capabilities;
  const t = v.commercial_terms;
  const uptime =
    a.lantern_total_endpoints > 0
      ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
      : "—";

  const writeRes = a.fhir_write_resources || [];
  const writeTags = writeRes.slice(0, 18).map((r) => `<span class="res-tag">${esc(r)}</span>`).join("");
  const moreWrite = writeRes.length > 18 ? `<span class="res-tag">+${writeRes.length - 18} more</span>` : "";

  drawer.innerHTML = `
    <div class="side-panel-kicker">
      <span>API, Pricing &amp; MCP dossier</span>
      ${frictionBadge(t.commercial_friction_level)}
    </div>
    <h3 class="side-panel-title">${esc(v.display_name)}</h3>
    <div class="vendor-cell-sub">${esc(v.primary_segment)} &middot; ${esc(v.marketplace_name)}</div>
    ${v.product_scope_note ? `<div class="dossier-scope-note">${esc(v.product_scope_note)}</div>` : ""}

    <div class="side-panel-actions">
      ${v.developer_registration_url ? `<a href="${esc(v.developer_registration_url)}" target="_blank" rel="noopener" class="ghost-btn">Sign up &nearr;</a>` : ""}
      <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn">Developer portal &nearr;</a>
      <a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener" class="ghost-btn">&sect; 170.404 fees &nearr;</a>
    </div>

    <div class="side-metrics-grid side-metrics-grid-2">
      <div class="side-metric-tile">
        <div class="side-metric-label">CHPL &sect;g(10)</div>
        <div class="side-metric-val">${vm.isExempt ? "Exempt" : fmt(a.chpl_active_g10_count)}</div>
      </div>
      <div class="side-metric-tile">
        <div class="side-metric-label">Lantern / SBUL</div>
        <div class="side-metric-val">${fmt(a.lantern_total_endpoints)} <span class="side-metric-sub">(${uptime})</span></div>
      </div>
      <div class="side-metric-tile">
        <div class="side-metric-label">Verified FHIR R / W</div>
        <div class="side-metric-val">${a.fhir_total_resources ? `${fmt(vm.fhir.readCount)} / ${fmt(vm.fhir.writeCount)}` : "—"}</div>
      </div>
      <div class="side-metric-tile">
        <div class="side-metric-label">SMART write scopes</div>
        <div class="side-metric-val">${fmt(a.smart_write_scopes_count)} / ${fmt(a.smart_scopes_count)}</div>
      </div>
    </div>

    ${renderRegistrationPricingBlock(v, { showActions: false })}

    ${renderMcpAiBlock(v, false)}

    <div class="side-section">
      <div class="side-section-head">
        <h4>Proprietary &amp; partner API surface</h4>
        <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="proprietary_api" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated proprietary API docs or routes">Suggest edit</button>
      </div>
      <p>${esc(v.proprietary_api_summary)}</p>
    </div>

    <div class="side-section">
      <div class="side-section-head">
        <h4>Verified FHIR R4 write resources (${fmt(writeRes.length)})</h4>
        <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="fhir_smart" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated FHIR R4 read/write or SMART launch capabilities">Suggest edit</button>
      </div>
      ${a.fhir_facade_note ? `<p class="hint-text" style="margin:0 0 6px;"><strong>Verification Note:</strong> ${esc(a.fhir_facade_note)}</p>` : ""}
      ${
        writeTags
          ? `<div class="api-res-list">${writeTags}${moreWrite}</div>`
          : `<p class="hint-text">${vm.isExempt ? "Exempt post-acute EHR (proprietary REST / HL7v2)" : a.fhir_total_resources ? "Verified read-only public FHIR R4 surface (no confirmed third-party FHIR writes)" : "No publicly reachable FHIR /metadata endpoint"}</p>`
      }
    </div>

    ${renderPublicClaimsBlock(v)}

    <details class="tech-details">
      <summary>SMART capabilities &amp; technical endpoints</summary>
      <div class="tech-details-body">
        <p><strong>EHR launch:</strong> ${a.smart_supports_ehr_launch ? "Yes" : "No"} &middot; <strong>Standalone:</strong> ${a.smart_supports_standalone_launch ? "Yes" : "No"} &middot; <strong>SMART v2:</strong> ${a.smart_supports_v2 ? "Yes" : "No"}</p>
        <p><strong>Lantern median latency:</strong> ${a.lantern_median_response_sec ? `${a.lantern_median_response_sec}s` : "—"}</p>
        <p><strong>CHPL certified products:</strong> ${esc((a.chpl_products || []).join(", ") || "None / Exempt")}</p>
        <p><strong>Probed FHIR base URL:</strong> <span class="mono" style="word-break:break-all;">${esc(a.probed_fhir_base_url || "—")}</span></p>
      </div>
    </details>

    <div class="dossier-correct-bar">
      <span class="dossier-correct-copy">Outdated fees, MCP posture, or FHIR endpoint for <strong>${esc(v.display_name)}</strong>?</span>
      <button type="button" class="ghost-btn btn-sm" id="api-drawer-correct-btn">Correct the record &rarr;</button>
    </div>
  `;

  const apiCorrBtn = document.getElementById("api-drawer-correct-btn");
  if (apiCorrBtn) {
    apiCorrBtn.onclick = () =>
      actions.openCorrectionModal({
        vendorId: v.vendor_id,
        element: "commercial_terms",
        issueType: "API / FHIR / Commercial Fee Update",
      });
  }
  drawer.querySelectorAll("[data-corr-el]").forEach((btn) => {
    btn.addEventListener("click", () => {
      actions.openCorrectionModal({
        vendorId: btn.dataset.corrVendor || v.vendor_id,
        element: btn.dataset.corrEl || "commercial_terms",
        issueType: btn.dataset.corrType || "API / FHIR / Commercial Fee Update",
      });
    });
  });
}
