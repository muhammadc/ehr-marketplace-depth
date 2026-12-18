/* View 1: EHR Directory (6-column equal-footing table, slide-over dossier drawer, head-to-head compare, field findings). */

import {
  actions,
  categoryNameMap,
  conciseTip,
  coverageBadge,
  esc,
  fmt,
  formatSurveyDate,
  frictionBadge,
  state,
  vendorShortNameMap,
} from "../state.js";
import {
  DIRECTORY_LENSES,
  SCORECARD_DEFAULT_DIR,
  WF_SHORT_LABEL,
  compareVendorsByKey,
  getVendorModel,
  matchesScorecardLens,
  renderCapPill,
  renderWorkflowMicroBar,
} from "../model.js";
import { syncAriaSort } from "../ui/grid.js";
import {
  renderMcpAiBlock,
  renderPublicClaimsBlock,
  renderRegistrationPricingBlock,
} from "./apiMatrix.js";

function getSortedVendors() {
  const vendors = [...state.data.vendors];
  const sortKey = state.scorecardSort;
  const dir = state.scorecardSortDir || SCORECARD_DEFAULT_DIR[sortKey] || "desc";
  vendors.sort((a, b) => compareVendorsByKey(a, b, sortKey, dir));
  return vendors;
}

function syncScorecardSortUi() {
  const key = state.scorecardSort;
  const dir = state.scorecardSortDir || SCORECARD_DEFAULT_DIR[key] || "desc";
  syncAriaSort("#scorecard-table", "sort-key", key, dir);
  const sortSel = document.getElementById("scorecard-sort");
  if (sortSel && Array.from(sortSel.options).some((opt) => opt.value === key)) {
    sortSel.value = key;
  }
}

export function openVendorDrawer(vendorId) {
  if (!vendorId) return;
  state.selectedVendorId = vendorId;
  state.drawerOpen = true;
  renderScorecard();
  renderVendorDrawer();
  const backdrop = document.getElementById("drawer-backdrop");
  const drawer = document.getElementById("vendor-detail-drawer");
  if (backdrop) {
    backdrop.hidden = false;
    requestAnimationFrame(() => backdrop.classList.add("open"));
  }
  if (drawer) {
    drawer.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => drawer.classList.add("open"));
  }
}

export function closeVendorDrawer() {
  state.drawerOpen = false;
  const backdrop = document.getElementById("drawer-backdrop");
  const drawer = document.getElementById("vendor-detail-drawer");
  if (backdrop) {
    backdrop.classList.remove("open");
    setTimeout(() => {
      if (!state.drawerOpen) backdrop.hidden = true;
    }, 200);
  }
  if (drawer) {
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
  }
}

export function toggleScorecardCompare(vendorId) {
  const idx = state.scorecardCompare.indexOf(vendorId);
  if (idx >= 0) {
    state.scorecardCompare.splice(idx, 1);
  } else if (state.scorecardCompare.length < 4) {
    state.scorecardCompare.push(vendorId);
  }
  renderScorecard();
  renderScorecardCompareBar();
}

export function renderScorecardCompareBar() {
  const bar = document.getElementById("scorecard-compare-bar");
  if (!bar) return;
  const sel = state.scorecardCompare;
  if (sel.length < 2) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  const smap = vendorShortNameMap();
  const names = sel.map((id) => smap[id] || id).join(", ");
  bar.hidden = false;
  bar.innerHTML = `
    <span class="compare-bar-names">Comparing ${sel.length} of 4: <strong>${esc(names)}</strong></span>
    <button type="button" class="compare-bar-btn" id="compare-open-modal-btn">Compare Side-by-Side</button>
    <button type="button" class="compare-bar-clear" id="compare-clear-btn">Clear</button>
  `;
  const openBtn = document.getElementById("compare-open-modal-btn");
  if (openBtn) openBtn.onclick = openCompareModal;
  const clearBtn = document.getElementById("compare-clear-btn");
  if (clearBtn) {
    clearBtn.onclick = () => {
      state.scorecardCompare = [];
      closeCompareModal();
      renderScorecard();
      renderScorecardCompareBar();
    };
  }
}

export function openCompareModal() {
  const backdrop = document.getElementById("compare-modal-backdrop");
  const body = document.getElementById("compare-modal-body");
  if (!backdrop || !body || state.scorecardCompare.length < 2) return;
  const vendors = state.scorecardCompare
    .map((id) => state.data.vendors.find((v) => v.vendor_id === id))
    .filter(Boolean);
  if (vendors.length < 2) return;

  const rowSpec = (label, fn) =>
    `<tr><td class="compare-row-label">${esc(label)}</td>${vendors.map((v) => `<td>${fn(v, getVendorModel(v))}</td>`).join("")}</tr>`;

  body.innerHTML = `
    <table class="compare-table">
      <thead>
        <tr>
          <th>Capability</th>
          ${vendors
            .map((v) => {
              const vm = getVendorModel(v);
              return `<th>${esc(v.display_name)}<div class="cell-sub">${esc(vm.careSettingLabel)}</div></th>`;
            })
            .join("")}
        </tr>
      </thead>
      <tbody>
        ${rowSpec("FHIR R4 (R / W)", (_v, vm) => {
          if (!vm.fhir.hasAnyResources) return "None / Exempt";
          return `<strong>${fmt(vm.fhir.readCount)} R / ${fmt(vm.fhir.writeCount)} W</strong><div class="cell-sub">${esc(vm.fhir.drawerMode)}</div>`;
        })}
        ${rowSpec("12-Workflow Depth", (v, vm) =>
          renderWorkflowMicroBar(vm.workflows.pubCount, vm.workflows.partCount, v.vendor_id)
        )}
        ${rowSpec("Signup Gate", (_v, vm) => esc(vm.signup.label))}
        ${rowSpec("Pricing / §170.404", (_v, vm) =>
          vm.pricing.snippet
            ? `<strong>${esc(vm.pricing.snippet)}</strong><div class="cell-sub">${esc(vm.pricing.meta.short)}</div>`
            : esc(vm.pricing.meta.label)
        )}
        ${rowSpec("SMART / Bulk / Hooks", (_v, vm) =>
          `<div>SMART: <strong>${esc(vm.capabilities.smart.full || "—")}</strong></div><div>Bulk: <strong>${esc(vm.capabilities.bulk.full || "—")}</strong></div><div>Webhooks: <strong>${esc(vm.capabilities.hook.full || "—")}</strong></div>`
        )}
        ${rowSpec("MCP & BYOM AI", (_v, vm) =>
          `<strong>${esc(vm.mcpAi.meta.label)}</strong><div class="cell-sub">${esc(vm.mcpAi.byomMeta.label)}</div>`
        )}
        ${rowSpec("Verified Apps", (v, vm) => {
          if (vm.apps.isGated) return "Catalog Gated";
          const m = v.metrics || {};
          return `<strong>${fmt(m.verified_api_live_apps)}</strong> verified<div class="cell-sub">${fmt(m.adjusted_live_apps)} unique · ${fmt(m.raw_count)} raw</div>`;
        })}
      </tbody>
    </table>
  `;

  state.compareModalOpen = true;
  backdrop.hidden = false;
}

export function closeCompareModal() {
  state.compareModalOpen = false;
  const backdrop = document.getElementById("compare-modal-backdrop");
  if (backdrop) backdrop.hidden = true;
}

export function renderScorecard() {
  if (!state.data) return;
  syncScorecardSortUi();
  const allSorted = getSortedVendors();
  const q = (state.scorecardSearch || "").trim().toLowerCase();
  const seg = state.scorecardSegment || "all";
  const lens = state.scorecardLens || "all";

  // Update dynamic counts on unified filter + count pills from declarative DIRECTORY_LENSES
  const lensCounts = {};
  document.querySelectorAll("#scorecard-lenses .seg-chip").forEach((btn) => {
    const lid = btn.dataset.lens;
    const def = DIRECTORY_LENSES.find((d) => d.id === lid);
    if (def) {
      const cnt = allSorted.filter((v) => matchesScorecardLens(v, lid)).length;
      lensCounts[lid] = cnt;
      btn.innerHTML = `${esc(def.label)} <span class="seg-count">${cnt}</span>`;
    }
    btn.classList.toggle("active", lid === lens);
  });

  // Conditional explanation caption (only shown when active lens declares one)
  const facadeCaption = document.getElementById("facade-lens-caption");
  if (facadeCaption) {
    const activeLensDef = DIRECTORY_LENSES.find((d) => d.id === lens);
    if (activeLensDef && activeLensDef.caption) {
      facadeCaption.hidden = false;
      facadeCaption.innerHTML = activeLensDef.caption(lensCounts[lens] || 0);
    } else {
      facadeCaption.hidden = true;
    }
  }

  const filtered = allSorted.filter((v) => {
    if (!matchesScorecardLens(v, lens)) return false;
    const vm = getVendorModel(v);
    if (seg !== "all" && vm.careSettingGroup !== seg) return false;
    if (q) {
      const ma = v.mcp_and_ai || {};
      const hay = `${v.display_name} ${v.marketplace_name} ${v.primary_segment} ${v.vendor_id} ${vm.careSettingLabel} ${ma.mcp_classification || ""} ${ma.byom_posture || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const matchCountEl = document.getElementById("scorecard-match-count");
  if (matchCountEl) matchCountEl.textContent = "";

  const footerLeft = document.getElementById("scorecard-footer-left");
  if (footerLeft) {
    const dateStr = formatSurveyDate(state.data.generated_at);
    footerLeft.textContent = `${filtered.length} of ${allSorted.length} US EHRs · ${dateStr} · CC BY 4.0`;
  }

  if (filtered.length > 0 && !filtered.some((v) => v.vendor_id === state.selectedVendorId)) {
    state.selectedVendorId = filtered[0].vendor_id;
  } else if (!state.selectedVendorId && allSorted.length > 0) {
    state.selectedVendorId = allSorted[0].vendor_id;
  }

  const table = document.getElementById("scorecard-table");
  if (table) table.classList.toggle("is-compact", !state.scorecardExpandedCols);
  const colsBtn = document.getElementById("scorecard-cols-toggle");
  if (colsBtn) {
    const colsLbl = colsBtn.querySelector(".dir-cols-label");
    if (colsLbl) colsLbl.textContent = state.scorecardExpandedCols ? "Compact" : "Columns";
    colsBtn.setAttribute("aria-expanded", String(state.scorecardExpandedCols));
    colsBtn.classList.toggle("is-active", state.scorecardExpandedCols);
  }

  const tbody = document.getElementById("scorecard-tbody");
  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="16" style="text-align:center;padding:32px;color:var(--ink-muted);">
          No EHR matches the active filters.
          <button type="button" class="ghost-btn btn-sm" id="scorecard-clear-search" style="margin-left:8px;">Clear filter</button>
        </td>
      </tr>`;
    const clearBtn = document.getElementById("scorecard-clear-search");
    if (clearBtn) {
      clearBtn.onclick = () => {
        state.scorecardSearch = "";
        state.scorecardSegment = "all";
        state.scorecardLens = "all";
        const gIn = document.getElementById("global-search");
        if (gIn) gIn.value = "";
        const segSel = document.getElementById("scorecard-segment-select");
        if (segSel) segSel.value = "all";
        renderScorecard();
      };
    }
    if (state.drawerOpen) renderVendorDrawer();
    renderScorecardCompareBar();
    return;
  }

  const infoSvg = `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`;

  tbody.innerHTML = filtered
    .map((v) => {
      const vm = getVendorModel(v);
      const m = v.metrics;
      const covStatus = v.coverage.coverage_status;
      const isGated = vm.apps.isGated;
      const dup = m.duplicate_tiles || 0;
      const inflPct = m.inflation_pct || 0;
      const lc = vm.apps.legacyCarryover;
      const isSel = state.drawerOpen && state.selectedVendorId === v.vendor_id;
      const isChecked = state.scorecardCompare.includes(v.vendor_id);
      const disableCb = !isChecked && state.scorecardCompare.length >= 4;

      const fhirHtml = `<div class="dir-fhir-cell" title="${esc(vm.fhir.tooltip)}">
        <span class="dir-fhir-rw${!vm.fhir.readCount && !vm.fhir.writeCount ? " is-exempt" : ""}">${fmt(vm.fhir.readCount)} / ${fmt(vm.fhir.writeCount)}</span>
        <span class="${vm.fhir.pillClass}"${vm.fhir.status === "metadata_only" ? ` title="${esc(vm.fhir.tooltip)}"` : ""}>${esc(vm.fhir.pillText)}${vm.fhir.status === "metadata_only" ? infoSvg : ""}</span>
      </div>`;

      const wfHtml = renderWorkflowMicroBar(vm.workflows.pubCount, vm.workflows.partCount, v.vendor_id);

      const priceSpan = vm.pricing.snippet
        ? `<span class="dir-fee-num">${esc(vm.pricing.snippet)}</span>`
        : `<span class="dir-pricing-sub" title="${esc(vm.pricing.meta.label)}">${esc(vm.pricing.meta.short)}</span>`;
      const regPriceTip = `${vm.signup.label} · ${vm.pricing.meta.label}${vm.pricing.snippet ? ` (${vm.pricing.snippet})` : ""}`;
      const regPriceHtml = `<div class="dir-pricing-cell" title="${esc(regPriceTip)}"><span class="dir-pricing-primary">${esc(vm.signup.short)}</span> <span class="dir-pricing-sep">&middot;</span> ${priceSpan}</div>`;

      const mcpHtml = vm.mcpAi.dirIsTealBadge
        ? `<span class="dir-mcp-badge" title="${esc(vm.mcpAi.tooltip)}">${esc(vm.mcpAi.dirLabel)}</span>`
        : `<span class="dir-mcp-text" title="${esc(vm.mcpAi.tooltip)}">${esc(vm.mcpAi.dirLabel)}</span>`;

      let appsHtml = "";
      if (isGated) {
        appsHtml = `<div class="dir-apps-cell"><span class="dir-pill dir-pill-neutral dir-apps-pill" title="No public app catalog — click row for gate note">Catalog Gated</span></div>`;
      } else if (vm.apps.verifiedCount === 0 && vm.apps.undisclosedCount > 0) {
        appsHtml = `<div class="dir-apps-cell" title="${fmt(vm.apps.undisclosedCount)} listings without public API depth — click row for details"><span class="dir-apps-num">0</span><span class="dir-apps-sub">${fmt(vm.apps.undisclosedCount)} undisclosed</span></div>`;
      } else {
        appsHtml = `<div class="dir-apps-cell"><span class="dir-apps-num">${fmt(vm.apps.verifiedCount)}</span>${lc ? `<span class="dir-apps-sub" title="Shared legacy catalog overlap — click row for audit">shared legacy</span>` : ""}</div>`;
      }

      let routesHtml = "";
      if (vm.routes.count > 0) {
        routesHtml = `<span class="dir-routes-val">${fmt(vm.routes.count)}</span><div class="cell-sub">${esc(vm.routes.unitLabel)}</div>`;
      } else if (vm.routes.specTransparency === "closed_post_acute") {
        routesHtml = `<span class="dir-muted-cell">Closed</span>`;
      } else {
        routesHtml = `<span class="dir-muted-cell">Partner</span>`;
      }

      return `
      <tr data-vendor="${esc(v.vendor_id)}" class="${isSel ? "selected-row" : ""}">
        <td class="col-ecosystem">
          <div class="dir-eco-cell">
            <span class="col-check-slot">
              <input type="checkbox" class="compare-row-cb" data-compare-vid="${esc(v.vendor_id)}" aria-label="Compare ${esc(v.display_name)}" ${isChecked ? "checked" : ""} ${disableCb ? "disabled" : ""} />
            </span>
            <span class="dir-eco-text">
              <span class="vendor-cell-name">${esc(v.display_name)}</span> <span class="dir-eco-sep">&middot;</span> <span class="vendor-setting-label">${esc(vm.careSettingLabel)}</span>
            </span>
          </div>
        </td>
        <td class="col-fhir">${fhirHtml}</td>
        <td class="col-wf">${wfHtml}</td>
        <td class="col-pricing">${regPriceHtml}</td>
        <td class="col-mcp">${mcpHtml}</td>
        <td class="col-apps">${appsHtml}</td>
        <td class="num sc-extra-col">${routesHtml}</td>
        <td class="num sc-extra-col">${isGated ? "—" : fmt(m.raw_count)}</td>
        <td class="num sc-extra-col"><strong>${isGated ? "—" : fmt(m.adjusted_live_apps)}</strong></td>
        <td class="num sc-extra-col">${isGated ? "—" : fmt(dup)}</td>
        <td class="num sc-extra-col">${isGated ? "—" : fmt(m.non_api_noise)}</td>
        <td class="num sc-extra-col">${isGated ? "—" : inflPct > 0 ? `&minus;${inflPct.toFixed(1)}%` : "0.0%"}</td>
        <td class="num sc-extra-col">${isGated ? "—" : fmt(m.liveness.dead)}</td>
        <td class="num sc-extra-col">${isGated ? "—" : `${fmt(m.multi_ehr_apps)} / ${fmt(m.exclusive_apps)}`}</td>
        <td class="sc-extra-col">${frictionBadge(v.commercial_terms.commercial_friction_level)}</td>
        <td class="sc-extra-col">${coverageBadge(covStatus)}</td>
      </tr>`;
    })
    .join("");

  tbody.querySelectorAll("tr[data-vendor]").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.closest(".col-check-slot, .compare-row-cb")) return;
      openVendorDrawer(tr.dataset.vendor);
    });
  });

  tbody.querySelectorAll(".compare-row-cb").forEach((cb) => {
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () => toggleScorecardCompare(cb.dataset.compareVid));
  });

  if (state.drawerOpen) renderVendorDrawer();
  renderScorecardCompareBar();
}

export function renderVendorDrawer() {
  const drawer = document.getElementById("vendor-detail-drawer");
  if (!drawer || !state.data) return;
  const v = state.data.vendors.find((x) => x.vendor_id === state.selectedVendorId) || state.data.vendors[0];
  if (!v) return;

  const vm = getVendorModel(v);
  const m = v.metrics;
  const a = v.api_capabilities;
  const dup = m.duplicate_tiles || 0;
  const inflPct = m.inflation_pct || 0;
  const tb = m.inflation?.t0_breakdown || {};
  const lc = vm.apps.legacyCarryover;
  const cmap = categoryNameMap();

  const vApps = state.vendorAppsMap[v.vendor_id] || { apps: [], totalExplorerCount: 0 };
  const featuredApps = vApps.apps.slice(0, 4);

  const inflRows = [];
  if (tb.network_nodes > 0) inflRows.push(`<li><span>Network / lab / payer / HIE nodes (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.network_nodes)}</strong></li>`);
  if (dup > 0) inflRows.push(`<li><span>Multi-SKU / duplicate tiles</span><strong class="mono">+${fmt(dup)}</strong></li>`);
  if (tb.test_sandbox_junk > 0) inflRows.push(`<li><span>Dev / staging / test listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.test_sandbox_junk)}</strong></li>`);
  if (tb.first_party > 0) inflRows.push(`<li><span>First-party / affiliate self-listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.first_party)}</strong></li>`);
  if (tb.services_supply_hardware > 0) inflRows.push(`<li><span>Services / supply / hardware (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.services_supply_hardware)}</strong></li>`);
  if ((m.liveness.dead || 0) > 0) inflRows.push(`<li><span>Dead / unreachable external URLs</span><strong class="mono">${fmt(m.liveness.dead)}</strong></li>`);

  const uptime =
    a.lantern_total_endpoints > 0
      ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
      : "—";
  const writeRes = a.fhir_write_resources || [];
  const writeTags = writeRes.slice(0, 14).map((r) => `<span class="res-tag">${esc(r)}</span>`).join("");
  const moreWrite = writeRes.length > 14 ? `<span class="res-tag">+${writeRes.length - 14} more</span>` : "";

  drawer.innerHTML = `
    <div class="dossier-sticky-head">
      <div class="dossier-head-top">
        <div>
          <h3 class="side-panel-title">${esc(v.display_name)}</h3>
          <div class="dossier-subtitle">${esc(vm.careSettingLabel)} &middot; ${esc(v.marketplace_name)}</div>
        </div>
        <button type="button" id="drawer-close-btn" class="modal-close" aria-label="Close EHR dossier">
          <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
      <div class="dossier-head-actions">
        <a href="${esc(v.developer_portal_url || v.portal_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Developer Portal &nearr;</a>
        <a href="${esc(v.portal_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Marketplace &nearr;</a>
        <button type="button" class="inline-flag-btn" id="drawer-correct-btn">Correct the record</button>
      </div>
      <p class="dossier-summary-copy">${esc(vm.summary)}</p>
    </div>

    <div class="dossier-snapshot-grid" aria-label="4-tile numeric snapshot">
      <div class="dossier-snapshot-tile">
        <div class="dossier-snapshot-label">FHIR R/W</div>
        <div class="dossier-snapshot-val">${vm.fhir.hasAnyResources ? `${fmt(vm.fhir.readCount)} / ${fmt(vm.fhir.writeCount)}` : "—"}</div>
        <div class="dossier-snapshot-sub">${esc(vm.fhir.drawerMode)}</div>
      </div>
      <div class="dossier-snapshot-tile">
        <div class="dossier-snapshot-label">Workflows</div>
        <div class="dossier-snapshot-val">${vm.workflows.totalCount}/12</div>
        <div class="dossier-snapshot-sub">${vm.workflows.pubCount} pub &middot; ${vm.workflows.partCount} part</div>
      </div>
      <div class="dossier-snapshot-tile">
        <div class="dossier-snapshot-label">Signup &amp; Fees</div>
        <div class="dossier-snapshot-val">${esc(vm.signup.short)}</div>
        <div class="dossier-snapshot-sub">${esc(vm.pricing.drawerSnap)}</div>
      </div>
      <div class="dossier-snapshot-tile">
        <div class="dossier-snapshot-label">MCP / BYOM</div>
        <div class="dossier-snapshot-val">${esc(vm.mcpAi.drawerSnap)}</div>
        <div class="dossier-snapshot-sub">${esc(vm.mcpAi.byomMeta.short)}</div>
      </div>
    </div>

    <div class="dossier-block">
      <div class="dossier-block-head">
        <h4>Capability Strip</h4>
        <button type="button" class="dossier-inline-link" id="dossier-inspect-routes-inline">${vm.routes.count > 0 ? `${fmt(vm.routes.count)} ${esc(vm.routes.unitLabel)}` : "Routes"} &rarr;</button>
      </div>
      <div class="dossier-cap-strip">
        <div class="dossier-cap-cell" title="${esc(conciseTip(vm.capabilities.clin.route, 88))}">
          <span class="dossier-cap-label">Clinical Docs</span>
          ${renderCapPill(vm.capabilities.clin, false)}
        </div>
        <div class="dossier-cap-cell" title="${esc(conciseTip(vm.capabilities.sched.route, 88))}">
          <span class="dossier-cap-label">Scheduling</span>
          ${renderCapPill(vm.capabilities.sched, false)}
        </div>
        <div class="dossier-cap-cell" title="${esc(conciseTip(vm.capabilities.bill.route, 88))}">
          <span class="dossier-cap-label">Billing / RCM</span>
          ${renderCapPill(vm.capabilities.bill, false)}
        </div>
        <div class="dossier-cap-cell" title="${esc(conciseTip(vm.capabilities.smart.route, 88))}">
          <span class="dossier-cap-label">SMART Launch</span>
          ${renderCapPill(vm.capabilities.smart, false)}
        </div>
        <div class="dossier-cap-cell" title="${esc(conciseTip(vm.capabilities.bulk.route, 88))}">
          <span class="dossier-cap-label">Bulk FHIR</span>
          ${renderCapPill(vm.capabilities.bulk, false)}
        </div>
        <div class="dossier-cap-cell" title="${esc(conciseTip(vm.capabilities.hook.route, 88))}">
          <span class="dossier-cap-label">Public Webhooks</span>
          ${renderCapPill(vm.capabilities.hook, false)}
        </div>
      </div>
    </div>

    <div class="dossier-block">
      <div class="dossier-block-head">
        <h4>Featured Apps on ${esc(vm.shortName)}</h4>
        <span class="mono hint-text">${vm.apps.isGated ? "Gated" : vm.apps.isPartial && vm.apps.verifiedCount === 0 ? `${fmt(vm.apps.undisclosedCount)} U` : `${fmt(vm.apps.verifiedCount)} verified`}</span>
      </div>
      ${
        vm.apps.isGated
          ? `<div class="dossier-blindspot-box"><strong>Marketplace Blind Spot:</strong> ${esc(v.coverage.gate_notes)}</div>`
          : featuredApps.length > 0
          ? `<div class="dossier-apps-list">
              ${featuredApps
                .map(
                  (entry) => `
                <button type="button" class="dossier-app-row" data-dossier-app-id="${esc(entry.id)}">
                  <div class="dossier-app-info">
                    <div class="dossier-app-name">${esc(entry.name)}</div>
                    <div class="dossier-app-domain">${esc(cmap[entry.cat] || entry.cat)}</div>
                  </div>
                  <div class="dossier-app-right">
                    ${entry.ec >= 2 ? `<span class="mono dossier-app-reach">${entry.ec} EHRs</span>` : ""}
                    <span class="tier-pill ${esc(entry.tier)}">${esc(entry.tier)}</span>
                  </div>
                </button>`
                )
                .join("")}
            </div>`
          : `<div class="dossier-blindspot-box">No public software listings observable for ${esc(v.display_name)}.</div>`
      }
    </div>

    <div class="dossier-cta-wrap">
      ${
        !vm.apps.isGated && vApps.totalExplorerCount > 0
          ? `<button type="button" class="primary-cta-btn" id="drawer-explore-btn">Browse all ${fmt(vApps.totalExplorerCount)} ${esc(vm.shortName)} apps &rarr;</button>`
          : vm.routes.count > 0
          ? `<button type="button" class="primary-cta-btn" id="drawer-routes-cta-btn">Inspect ${fmt(vm.routes.count)} ${esc(vm.shortName)} ${esc(vm.routes.unitLabel)} &rarr;</button>`
          : `<a href="${esc(v.developer_registration_url || v.developer_portal_url)}" target="_blank" rel="noopener" class="primary-cta-btn">Open ${esc(vm.shortName)} Developer Portal &nearr;</a>`
      }
    </div>

    <details class="drawer-accordion">
      <summary>MCP &amp; AI Posture</summary>
      <div class="drawer-accordion-body">${renderMcpAiBlock(v, false)}</div>
    </details>

    <details class="drawer-accordion">
      <summary>Fee Schedule &amp; &sect;170.404 Details</summary>
      <div class="drawer-accordion-body">
        ${renderRegistrationPricingBlock(v)}
        <p><strong>Proprietary &amp; partner APIs:</strong> ${esc(v.proprietary_api_summary)}</p>
        <p><a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener">&sect; 170.404 official disclosure &nearr;</a></p>
      </div>
    </details>

    <details class="drawer-accordion">
      <summary>Public Claims vs. Evidence</summary>
      <div class="drawer-accordion-body">
        ${renderPublicClaimsBlock(v) || `<p class="hint-text">No public claims recorded for ${esc(v.display_name)}.</p>`}
        ${
          !vm.apps.isGated
            ? `<div class="side-section" style="margin-top:8px;">
                <div class="side-section-head">
                  <h4>Inflation &amp; Overcounting Audit</h4>
                  <span class="inflation-summary-pill mono">${inflPct > 0 ? `&minus;${inflPct.toFixed(1)}% vs. raw` : "0.0% inflation"}</span>
                </div>
                <p class="inflation-summary-row"><span><strong>Headline &rarr; Unique Live:</strong> <span class="mono">${fmt(m.raw_count)} &rarr; ${fmt(m.adjusted_live_apps)}</span></span></p>
                ${inflRows.length > 0 ? `<ul class="inflation-list">${inflRows.join("")}</ul>` : `<p class="hint-text">No T0 noise, duplicate tiles, or dead URLs detected.</p>`}
                ${lc ? `<div class="carryover-alert"><strong>Legacy Spinoff Carryover:</strong> ${esc(lc.note)}</div>` : ""}
              </div>`
            : ""
        }
        <p style="margin-top:8px;"><strong>Blind-spot &amp; gate disclosures:</strong> ${esc(v.coverage.gate_notes)}</p>
      </div>
    </details>

    <details class="drawer-accordion">
      <summary>CHPL IDs &amp; Technical Provenance</summary>
      <div class="drawer-accordion-body">
        ${v.product_scope_note ? `<p><strong>Product scope &amp; CHPL:</strong> ${esc(v.product_scope_note)}</p>` : ""}
        <p><strong>CHPL &sect;g(10) active:</strong> ${vm.isExempt ? "Exempt" : fmt(a.chpl_active_g10_count)} &middot; <strong>Lantern/SBUL:</strong> ${fmt(a.lantern_total_endpoints)} (${uptime})</p>
        ${a.fhir_facade_note ? `<p><strong>Verification note:</strong> ${esc(a.fhir_facade_note)}</p>` : ""}
        ${writeTags ? `<div style="margin:6px 0;"><strong>Verified FHIR R4 writes (${fmt(writeRes.length)}):</strong><div class="api-res-list" style="margin-top:4px;">${writeTags}${moreWrite}</div></div>` : ""}
        <p><strong>Capture method:</strong> <code>${esc(v.coverage.capture_method)}</code> (${fmt(v.coverage.unique_retrieved_count)} retrieved / ${fmt(v.coverage.portal_reported_total)} reported)</p>
        <p><strong>Audited UTC:</strong> <span class="mono">${esc(v.coverage.audited_at)}</span></p>
        <p><strong>Live FHIR probed:</strong> <span class="mono">${esc(a.probed_fhir_base_url || "—")}</span></p>
        <p><strong>URL liveness:</strong> Live ${fmt(m.liveness.live)} &middot; Dead ${fmt(m.liveness.dead)} &middot; No public URL ${fmt(m.liveness.no_url)}</p>
        <p>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="portal_links" data-corr-type="Missing or Broken Link">Spot a broken or missing link? Suggest update &rarr;</button>
        </p>
      </div>
    </details>
  `;

  const closeBtn = document.getElementById("drawer-close-btn");
  if (closeBtn) closeBtn.onclick = closeVendorDrawer;

  drawer.querySelectorAll("[data-dossier-app-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const app = state.data.canonical_apps.find((x) => x.id === btn.dataset.dossierAppId);
      if (app) actions.openAppModal(app);
    });
  });

  const exploreBtn = document.getElementById("drawer-explore-btn");
  if (exploreBtn) exploreBtn.onclick = () => actions.openVendorInAppExplorer(v.vendor_id);

  const routesInlineBtn = document.getElementById("dossier-inspect-routes-inline");
  if (routesInlineBtn) routesInlineBtn.onclick = () => actions.openVendorInRouteBrowser(v.vendor_id, "", vm.routes.count > 0 ? "proprietary" : "fhir");

  const routesCtaBtn = document.getElementById("drawer-routes-cta-btn");
  if (routesCtaBtn) routesCtaBtn.onclick = () => actions.openVendorInRouteBrowser(v.vendor_id, "", "proprietary");

  const corrBtn = document.getElementById("drawer-correct-btn");
  if (corrBtn) corrBtn.onclick = () => actions.openCorrectionModal({ vendorId: v.vendor_id, element: "general_vendor" });

  drawer.querySelectorAll("[data-corr-el]").forEach((btn) => {
    btn.addEventListener("click", () => {
      actions.openCorrectionModal({
        vendorId: btn.dataset.corrVendor || v.vendor_id,
        element: btn.dataset.corrEl || "general_vendor",
        issueType: btn.dataset.corrType || "Incorrect / Outdated Information",
      });
    });
  });
}

const KEY_FINDINGS_STORAGE_KEY = "ehr_spelunking_findings_collapsed";

function syncKeyFindingsStripUi(collapsed) {
  const strip = document.getElementById("key-findings-strip");
  const toggleBtn = document.getElementById("key-findings-toggle");
  const caret = document.getElementById("key-findings-caret");
  if (strip) strip.hidden = collapsed;
  if (toggleBtn) toggleBtn.setAttribute("aria-expanded", String(!collapsed));
  if (caret) caret.innerHTML = collapsed ? "&#9656;" : "&#9662;";
}

export function initKeyFindingsStrip() {
  const strip = document.getElementById("key-findings-strip");
  const toggleBtn = document.getElementById("key-findings-toggle");
  const closeBtn = document.getElementById("key-findings-close");
  if (!strip && !toggleBtn) return;

  let collapsed = false;
  try {
    collapsed = localStorage.getItem(KEY_FINDINGS_STORAGE_KEY) === "1";
  } catch (e) {}
  syncKeyFindingsStripUi(collapsed);

  const setCollapsed = (nextCollapsed) => {
    collapsed = Boolean(nextCollapsed);
    syncKeyFindingsStripUi(collapsed);
    try {
      if (collapsed) {
        localStorage.setItem(KEY_FINDINGS_STORAGE_KEY, "1");
      } else {
        localStorage.removeItem(KEY_FINDINGS_STORAGE_KEY);
      }
    } catch (e) {}
  };

  if (toggleBtn && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = "1";
    toggleBtn.addEventListener("click", () => setCollapsed(!collapsed));
  }
  if (closeBtn && !closeBtn.dataset.bound) {
    closeBtn.dataset.bound = "1";
    closeBtn.addEventListener("click", () => setCollapsed(true));
  }
}

export function renderFieldFindings() {
  const grid = document.getElementById("field-findings-grid");
  const band = document.getElementById("field-findings-band");
  const toggleBtn = document.getElementById("findings-toggle-btn");
  if (!state.data) return;

  const d = state.data;
  const summ = d.summary;
  const nVendors = d.vendors.length;
  const vById = Object.fromEntries(d.vendors.map((v) => [v.vendor_id, v]));

  const pubFhir = summ.fhir_public_write_vendors || 0;
  const partFhir = summ.fhir_partner_write_vendors || 0;
  const facadeCnt = d.vendors.filter((v) => v.api_capabilities.is_fhir_engine_facade).length;

  const rtMcp = summ.official_runtime_mcp_vendors || 0;
  const docsMcp = d.vendors.filter((v) => v.mcp_and_ai?.mcp_classification === "docs_mcp_only").length;
  const outMcp = d.vendors.filter((v) => v.mcp_and_ai?.mcp_classification === "outbound_mcp_client").length;
  const openByom = summ.open_byom_rw_vendors || 0;

  const transpPrice = summ.transparent_pricing_vendors || 0;
  const opaquePrice = d.vendors.filter((v) => v.pricing?.pricing_transparency === "opaque_nda_quote").length;
  const highFric = d.vendors.filter((v) => v.commercial_terms.commercial_friction_level === "High").length;
  const lowFricVendors = d.vendors
    .filter((v) => v.commercial_terms.commercial_friction_level === "Low")
    .map((v) => v.short_name || v.display_name);

  const ae = d.api_explorer;
  const wfCount = (wfId, status) =>
    Object.values((ae.matrix && ae.matrix[wfId]) || {}).filter((c) => c.status === status).length;
  const smartFhir = wfCount("embedded_ui_cds", "fhir_rw");
  const bulkFhir = wfCount("bulk_export", "fhir_rw");
  const webhookGated = wfCount("webhooks_events", "none_gated");

  const swApps = d.canonical_apps.filter((a) => !a.svc);
  const maxEhrs = swApps.reduce((mx, a) => Math.max(mx, a.ec || 0), 0);
  const ceilingNames = swApps
    .filter((a) => a.ec === maxEhrs)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => a.name.replace(/,?\s*Inc\.?$/i, ""))
    .slice(0, 3);
  const exclSw = swApps.filter((a) => a.ec === 1).length;
  const exclPct = ((100 * exclSw) / Math.max(1, swApps.length)).toFixed(1);

  // Hydrate top collapsible 4-column Key Findings strip dynamically from dataset
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText("kf-val-writes", `${pubFhir} of ${nVendors}`);
  setText("kf-sub-writes", `${partFhir} require partner gates · ${facadeCnt} advertise disabled /metadata writes`);
  setText("kf-val-fees", `${opaquePrice} of ${nVendors}`);
  setText("kf-sub-fees", `${transpPrice} publish fee schedules · only ${lowFricVendors.length} reach low commercial friction`);
  setText("kf-val-mcp", `${rtMcp} of ${nVendors}`);
  setText("kf-sub-mcp", `Official EHR-data MCP servers · ${openByom} allow open BYOM R/W AI`);
  setText("kf-val-apps", `${exclPct}%`);
  setText("kf-sub-apps", `Max reach across all ${nVendors} ecosystems is ${maxEhrs} public marketplaces`);

  if (!grid) return;

  const healthieRoutes = ae.proprietary_specs.healthie?.route_count || 0;
  const charmTools = ae.proprietary_specs.charmhealth?.route_count || 0;
  const medplumWrites = vById.medplum ? vById.medplum.api_capabilities.fhir_write_resource_count : 0;
  const openOrPartial = Object.values(ae.proprietary_specs).filter((p) => p.route_count > 0).length;

  const cards = [
    {
      id: "fhir_writes",
      tone: "",
      stat: `${pubFhir} pub · ${partFhir} part`,
      title: "Public vs. partner FHIR R4 writes",
      desc: `Only Medplum (146) & Canvas (21) allow public self-serve FHIR writes; ${partFhir} are partner-gated & ${facadeCnt} advertise metadata-only writes disabled in production`,
      cta: "Sort by FHIR writes →",
    },
    {
      id: "mcp_byom",
      tone: "",
      stat: `${rtMcp} MCP · ${openByom} BYOM`,
      title: "Official MCP & bring-your-own-model",
      desc: `${rtMcp} runtime EHR MCP (Medplum, CharmHealth, athena, Epic 2027), ${outMcp} outbound client (Oracle), ${docsMcp} docs-only; ${openByom} Open BYOM R/W`,
      cta: "Sort by MCP & AI →",
    },
    {
      id: "friction_wall",
      tone: "tone-crimson",
      stat: `${transpPrice} / ${nVendors} $ fees`,
      title: "Pricing transparency & friction wall",
      desc: `${transpPrice} publish concrete $ schedules while ${highFric} enforce High friction; only ${lowFricVendors.length} (${lowFricVendors.join(", ")}) are Low`,
      cta: "Inspect fees & MCP →",
    },
    {
      id: "webhook_gap",
      tone: "tone-amber",
      stat: `${webhookGated} / ${nVendors}`,
      title: "Public webhook / event gap",
      desc: `${webhookGated} EHRs lack public webhooks, vs. ${smartFhir}/${nVendors} SMART Launch & ${bulkFhir}/${nVendors} Bulk FHIR`,
      cta: "Workflow matrix →",
    },
    {
      id: "ceiling",
      tone: "",
      stat: `${maxEhrs} / ${nVendors}`,
      title: "Multi-EHR ecosystem ceiling",
      desc: `${ceilingNames.join(" & ")} peak at ${maxEhrs} EHRs; ${exclPct}% of unique software apps remain single-EHR exclusive`,
      cta: "Explore multi-EHR →",
    },
    {
      id: "open_spec",
      tone: "",
      stat: `${fmt(summ.total_proprietary_spec_routes)} specs`,
      title: "Unit-typed open-spec paradox",
      desc: `${openOrPartial}/${nVendors} publish specs: Healthie (${healthieRoutes} GraphQL ops), Medplum (${medplumWrites} FHIR W), CharmHealth (${charmTools} MCP tools)`,
      cta: "Search routes →",
    },
  ];

  const teaser = document.getElementById("findings-summary-teaser");
  if (teaser) {
    teaser.textContent = `${pubFhir} public + ${partFhir} partner FHIR write EHRs · ${rtMcp} official runtime MCP · ${transpPrice}/${nVendors} published fee schedules · ${fmt(summ.total_proprietary_spec_routes)} unit-typed specs`;
  }

  grid.innerHTML = cards
    .map(
      (c) => `
    <button type="button" class="finding-card ${c.tone}" data-finding-id="${esc(c.id)}">
      <div class="finding-top">
        <span class="finding-stat">${esc(c.stat)}</span>
        <span class="finding-cta">${esc(c.cta)}</span>
      </div>
      <div class="finding-title">${esc(c.title)}</div>
      <div class="finding-desc">${esc(c.desc)}</div>
    </button>`
    )
    .join("");

  grid.querySelectorAll(".finding-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fid = btn.dataset.findingId;
      if (fid === "fhir_writes" || fid === "mcp_byom") {
        state.scorecardSort = fid === "fhir_writes" ? "fhir_write" : "mcp_byom";
        state.scorecardSortDir = "desc";
        state.scorecardSearch = "";
        state.scorecardSegment = "all";
        state.scorecardLens = "all";
        const gIn = document.getElementById("global-search");
        if (gIn) gIn.value = "";
        const segSel = document.getElementById("scorecard-segment-select");
        if (segSel) segSel.value = "all";
        openVendorDrawer("medplum");
        const tbl = document.getElementById("scorecard-table");
        if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else if (fid === "ceiling") {
        state.overlapSelection = null;
        state.explorer.search = "";
        state.explorer.ehrs = [];
        state.explorer.ehrDrawerOpen = false;
        state.explorer.scope = "multi";
        state.explorer.category = "";
        state.explorer.tier = "";
        state.explorer.fromOverlap = false;
        state.explorer.page = 1;
        actions.renderOverlapMatrix();
        actions.renderExplorer();
        actions.switchView("app-explorer");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (fid === "friction_wall") {
        state.selectedApiVendorId = "medplum";
        actions.renderApiMatrix();
        actions.switchView("api-matrix");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (fid === "webhook_gap") {
        state.apiExplorer.selectedWfCell = { wfId: "webhooks_events", vendorId: "healthie" };
        actions.renderWorkflowMatrix();
        actions.switchApiSubtab("wf_matrix");
        actions.switchView("api-explorer");
        const tbl = document.getElementById("wf-matrix-table");
        if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "center" });
      } else if (fid === "open_spec") {
        actions.openVendorInRouteBrowser("charmhealth", "", "proprietary");
      }
    });
  });

  if (toggleBtn && band && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = "1";
    toggleBtn.addEventListener("click", () => {
      const collapsed = band.classList.toggle("is-collapsed");
      toggleBtn.setAttribute("aria-expanded", String(!collapsed));
      toggleBtn.textContent = collapsed ? "Show findings" : "Hide findings";
    });
  }
}

export function positionWorkflowPopover() {
  const panel = document.getElementById("wf-rubric-panel");
  const trigger = document.getElementById("wf-col-info-btn");
  if (!panel || !trigger || panel.hidden) return;
  const th = trigger.closest("th") || trigger;
  const tr = trigger.getBoundingClientRect();
  const thRect = th.getBoundingClientRect();
  const pw = panel.offsetWidth || 440;
  const ph = panel.offsetHeight || 260;
  const margin = 12;
  let left = Math.max(margin, Math.min(thRect.left, window.innerWidth - pw - margin));
  let top = tr.bottom + 8;
  if (top + ph > window.innerHeight - margin) {
    top = Math.max(margin, tr.top - ph - 8);
  }
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

export function closeWorkflowPopover() {
  const panel = document.getElementById("wf-rubric-panel");
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  document.querySelectorAll('[data-toggle-target="wf-rubric-panel"]').forEach((el) => {
    if (el.hasAttribute("aria-expanded")) {
      el.setAttribute("aria-expanded", "false");
    }
  });
}

export function renderWorkflowRubricPanel() {
  const grid = document.getElementById("wf-rubric-grid");
  const preview = document.getElementById("wf-rubric-preview");
  const defaultPreview = "Hover a workflow for details, or click to inspect in the 35×12 matrix";
  const wfs = state.data?.api_explorer?.workflows || [];
  if (grid && wfs.length) {
    grid.innerHTML = wfs
      .map((wf, i) => {
        const shortName = WF_SHORT_LABEL[wf.id] || wf.label;
        const cleanDesc = (wf.description || "").replace(/\.$/, "");
        return `
      <button type="button" class="wf-rubric-item" data-wf-id="${esc(wf.id)}" data-wf-desc="${esc(cleanDesc)}" title="${esc(wf.label)}: ${esc(cleanDesc)}">
        <span class="wf-rubric-num mono">${i + 1}</span>
        <span class="wf-rubric-name">${esc(shortName)}</span>
      </button>`;
      })
      .join("");

    grid.querySelectorAll(".wf-rubric-item").forEach((btn) => {
      const showPreview = () => {
        if (!preview) return;
        const wf = wfs.find((w) => w.id === btn.dataset.wfId);
        preview.textContent = wf ? `${wf.label} — ${btn.dataset.wfDesc}` : btn.dataset.wfDesc || defaultPreview;
        preview.classList.add("is-active");
      };
      const resetPreview = () => {
        if (!preview) return;
        preview.textContent = defaultPreview;
        preview.classList.remove("is-active");
      };
      btn.addEventListener("mouseenter", showPreview);
      btn.addEventListener("focus", showPreview);
      btn.addEventListener("mouseleave", resetPreview);
      btn.addEventListener("blur", resetPreview);
      btn.addEventListener("click", () => {
        closeWorkflowPopover();
        actions.switchApiSubtab("wf_matrix");
        actions.switchView("api-explorer");
        const row = document.querySelector(`#wf-matrix-table tr[data-wf="${CSS.escape(btn.dataset.wfId)}"]`);
        if (row) {
          row.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
    });
  }

  const openMatrixBtn = document.getElementById("wf-rubric-open-matrix");
  if (openMatrixBtn && !openMatrixBtn.dataset.bound) {
    openMatrixBtn.dataset.bound = "1";
    openMatrixBtn.addEventListener("click", () => {
      closeWorkflowPopover();
      actions.switchApiSubtab("wf_matrix");
      actions.switchView("api-explorer");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }
}

