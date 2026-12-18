/* Views 2 & 3: Category Density Heatmap + Cross-EHR Overlap Matrix. */

import {
  DEAD_STATUSES,
  TIER_RANK,
  VERIFIED_TIERS,
  actions,
  categoryNameMap,
  esc,
  fmt,
  isDarkTheme,
  livenessBadge,
  metricLabel,
  renderDomainHtml,
  state,
  vendorNameMap,
} from "../state.js";
import {
  attachCrosshairHover,
  bindHeaderPinButtons,
  getVisibleVendors,
  renderVendorColHeader,
  syncAllGridScrollbars,
} from "../ui/grid.js";

function getHeatmapCellObservations(vendorId, catId, metric) {
  if (metric === "raw") {
    return state.allObservations
      .filter((item) => item.obs.v === vendorId && item.obs.c === catId)
      .map((item) => ({ ...item, dupTiles: 0 }));
  }
  const byCanon = new Map();
  for (const item of state.allObservations) {
    const o = item.obs;
    if (o.v !== vendorId || o.svc) continue;
    let grp = byCanon.get(item.app.id);
    if (!grp) {
      grp = { app: item.app, items: [], isLive: false };
      byCanon.set(item.app.id, grp);
    }
    grp.items.push(item);
    if (!DEAD_STATUSES.has(o.liv)) grp.isLive = true;
  }

  const out = [];
  for (const grp of byCanon.values()) {
    if (!grp.isLive) continue;
    grp.items.sort((a, b) => {
      const ra = TIER_RANK[a.obs.t] || 0;
      const rb = TIER_RANK[b.obs.t] || 0;
      if (rb !== ra) return rb - ra;
      const an = a.obs.n || "";
      const bn = b.obs.n || "";
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    const best = grp.items[0];
    if (best.obs.c !== catId) continue;
    if (metric === "verified_api" && !VERIFIED_TIERS.has(best.obs.t)) continue;
    out.push({ app: grp.app, obs: best.obs, dupTiles: grp.items.length - 1 });
  }
  return out;
}

export function renderHeatmap() {
  if (!state.data) return;
  const allVendors = state.data.vendors;
  const metric = state.heatmapMetric;
  const metricField =
    metric === "raw"
      ? "raw_count"
      : metric === "adjusted_live"
      ? "adjusted_live_apps"
      : "verified_api_live_apps";
  const vendors = [...getVisibleVendors()].sort((a, b) => {
    const aGated = a.coverage.coverage_status === "gated_unavailable";
    const bGated = b.coverage.coverage_status === "gated_unavailable";
    if (aGated !== bGated) return aGated ? 1 : -1;
    const diff = (b.metrics[metricField] || 0) - (a.metrics[metricField] || 0);
    if (diff !== 0) return diff;
    return a.display_name.localeCompare(b.display_name);
  });
  const isComparing = state.compare.active && state.compare.selected.length > 0;
  const hm = state.data.heatmap;
  const sel = state.heatmapSelection;

  let maxVal = 1;
  for (const cat of state.data.taxonomy) {
    if (cat.id === "services_consulting_other" && metric !== "raw") continue;
    for (const v of allVendors) {
      const val = ((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0;
      if (val > maxVal) maxVal = val;
    }
  }

  const headerCells = vendors.map((v, idx) => renderVendorColHeader(v, idx + 1, "hm-vcol")).join("");
  const dark = isDarkTheme();

  const rowsHtml = state.data.taxonomy
    .map((cat) => {
      const rowSum = vendors.reduce((acc, v) => acc + (((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0), 0);
      if (isComparing && state.compare.hideEmptyRows && rowSum === 0) return "";
      const rowCells = vendors
        .map((v) => {
          if (v.coverage.coverage_status === "gated_unavailable") {
            return `<td class="hm-cell hm-gated" title="${esc(v.display_name)}: ${esc(v.coverage.gate_notes)}">Gated</td>`;
          }
          const val = ((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0;
          const intensity = val === 0 ? 0 : Math.min(1, Math.log1p(val) / Math.log1p(maxVal));
          const bg =
            val === 0
              ? dark
                ? "#171A1D"
                : "#F9F8F5"
              : dark
              ? `rgba(13, 148, 136, ${(0.16 + intensity * 0.72).toFixed(2)})`
              : `rgba(15, 118, 110, ${(0.08 + intensity * 0.78).toFixed(2)})`;
          const fg = dark
            ? val === 0
              ? "#64748B"
              : intensity > 0.6
              ? "#FFFFFF"
              : "#F4F4F5"
            : intensity > 0.52
            ? "#FFFFFF"
            : "#18181B";
          const isSel = sel && sel.vendorId === v.vendor_id && sel.catId === cat.id;
          return `<td class="hm-cell${isSel ? " hm-selected" : ""}" data-vendor="${esc(v.vendor_id)}" data-cat="${esc(cat.id)}" style="background:${bg};color:${fg}" title="${esc(v.display_name)} · ${esc(cat.label)}: ${val} (${metricLabel(metric)}) — Click to inspect listings">${val}</td>`;
        })
        .join("");
      return `
        <tr>
          <td title="${esc(cat.description)}">
            <div class="hm-cat-name"><span>${esc(cat.label)}</span><span class="hm-info-dot" aria-hidden="true"><svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span></div>
          </td>
          ${rowCells}
          <td class="num"><strong>${fmt(rowSum)}</strong></td>
        </tr>`;
    })
    .join("");

  const tbl = document.getElementById("heatmap-table");
  tbl.classList.toggle("is-comparing", isComparing);
  tbl.innerHTML = `
    <thead>
      <tr>
        <th data-col-idx="0">Standardized Functional Domain</th>
        ${headerCells}
        <th class="num" data-col-idx="${vendors.length + 1}">${isComparing ? "Selected Total" : "Cohort Total"}</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  `;

  bindHeaderPinButtons(tbl);
  attachCrosshairHover(tbl);

  tbl.querySelectorAll(".hm-cell[data-vendor]").forEach((cell) => {
    cell.addEventListener("click", () => {
      state.heatmapSelection = {
        vendorId: cell.dataset.vendor,
        catId: cell.dataset.cat,
        search: "",
        page: 1,
        pageSize: 25,
      };
      renderHeatmap();
      const panel = document.getElementById("heatmap-drilldown");
      if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  renderHeatmapDrilldown();
  syncAllGridScrollbars();
}

export function renderHeatmapDrilldown() {
  const panel = document.getElementById("heatmap-drilldown");
  if (!panel) return;
  const sel = state.heatmapSelection;
  if (!sel) {
    panel.hidden = true;
    return;
  }

  const vmap = vendorNameMap();
  const cmap = categoryNameMap();
  const catObj = state.data.taxonomy.find((c) => c.id === sel.catId);
  const metric = state.heatmapMetric;
  const allMatching = getHeatmapCellObservations(sel.vendorId, sel.catId, metric);
  const q = (sel.search || "").trim().toLowerCase();
  const filtered = q
    ? allMatching.filter((item) => {
        const hay = `${item.obs.n} ${item.app.name} ${item.app.dom || ""} ${item.obs.ev || ""}`.toLowerCase();
        return hay.includes(q);
      })
    : allMatching;

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / sel.pageSize));
  if (sel.page > totalPages) sel.page = totalPages;
  const start = (sel.page - 1) * sel.pageSize;
  const slice = filtered.slice(start, start + sel.pageSize);

  panel.hidden = false;
  panel.innerHTML = `
    <div class="drilldown-header">
      <div>
        <div class="drilldown-title-row">
          <h3>${esc(vmap[sel.vendorId] || sel.vendorId)} &middot; ${esc(cmap[sel.catId] || sel.catId)}</h3>
          <span class="badge badge-complete mono">${fmt(allMatching.length)} exact ${metric === "raw" ? "listings" : "unique apps"}</span>
          <span class="badge badge-neutral">${esc(metricLabel(metric))}</span>
        </div>
        <div class="hint-text" style="margin-top:4px;">
          ${catObj ? `${esc(catObj.description)} &mdash; ` : ""}Select any row to open its full audit provenance modal
        </div>
      </div>
      <div class="controls-inline">
        <input type="search" id="hm-dd-search" class="text-input" style="min-width:200px;height:32px;" placeholder="Filter ${fmt(allMatching.length)} entries" value="${esc(sel.search)}" />
        <button type="button" id="hm-dd-close" class="ghost-btn btn-sm">Close</button>
      </div>
    </div>
    ${
      total === 0
        ? `<div class="hint-text" style="padding:18px 0;text-align:center;">No entries match this coordinate under <strong>${esc(metricLabel(metric))}</strong>${q ? ` and search "${esc(q)}"` : ""}. Try switching to <em>Unique Live SW</em> or <em>Raw Listings</em> above.</div>`
        : `
    <div class="table-wrap">
      <table class="data-table drilldown-table">
        <thead>
          <tr>
            <th>Marketplace Listing</th>
            <th>Primary Domain</th>
            <th>Depth</th>
            <th>Depth Evidence</th>
            <th>Link Status</th>
            <th>Links</th>
          </tr>
        </thead>
        <tbody id="hm-dd-tbody">
          ${slice
            .map(
              (item) => `
            <tr data-cid="${esc(item.app.id)}">
              <td>
                <strong>${esc(item.obs.n)}</strong>
                ${item.dupTiles > 0 ? `<span class="dup-pill" title="This vendor/app has ${item.dupTiles + 1} tiles on this EHR (collapsed to 1 unique app)">+${item.dupTiles} dup ${item.dupTiles === 1 ? "tile" : "tiles"}</span>` : ""}
                ${item.app.ec >= 2 ? `<span class="ehr-chip" style="margin-left:6px;">${item.app.ec} EHRs</span>` : ""}
              </td>
              <td class="mono">${renderDomainHtml(item.app)}</td>
              <td><span class="tier-pill ${esc(item.obs.t)}">${esc(item.obs.t)}</span></td>
              <td style="max-width:340px;font-size:12px;color:var(--ink-secondary);">${esc(item.obs.ev)}</td>
              <td>${livenessBadge(item.obs.liv)}</td>
              <td style="white-space:nowrap;font-size:12px;">
                ${item.obs.lu ? `<a href="${esc(item.obs.lu)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Listing &nearr;</a>` : ""}
              </td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
    <div class="pagination-bar">
      <div class="mono">Showing ${start + 1}&ndash;${Math.min(total, start + sel.pageSize)} of ${fmt(total)} matching listings</div>
      <div class="controls-inline">
        <button type="button" class="ghost-btn" id="hm-dd-prev" ${sel.page <= 1 ? "disabled" : ""}>&larr; Prev</button>
        <span class="mono">Page ${sel.page} / ${totalPages}</span>
        <button type="button" class="ghost-btn" id="hm-dd-next" ${sel.page >= totalPages ? "disabled" : ""}>Next &rarr;</button>
      </div>
    </div>`
    }
  `;

  const searchInput = document.getElementById("hm-dd-search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      state.heatmapSelection.search = e.target.value;
      state.heatmapSelection.page = 1;
      renderHeatmapDrilldown();
      const fresh = document.getElementById("hm-dd-search");
      if (fresh) {
        fresh.focus();
        fresh.setSelectionRange(fresh.value.length, fresh.value.length);
      }
    });
  }

  const closeBtn = document.getElementById("hm-dd-close");
  if (closeBtn) {
    closeBtn.onclick = () => {
      state.heatmapSelection = null;
      renderHeatmap();
    };
  }

  const prevBtn = document.getElementById("hm-dd-prev");
  if (prevBtn) {
    prevBtn.onclick = () => {
      if (state.heatmapSelection.page > 1) {
        state.heatmapSelection.page -= 1;
        renderHeatmapDrilldown();
      }
    };
  }

  const nextBtn = document.getElementById("hm-dd-next");
  if (nextBtn) {
    nextBtn.onclick = () => {
      if (state.heatmapSelection.page < totalPages) {
        state.heatmapSelection.page += 1;
        renderHeatmapDrilldown();
      }
    };
  }

  panel.querySelectorAll("#hm-dd-tbody tr").forEach((tr) => {
    tr.addEventListener("click", () => {
      const app = state.data.canonical_apps.find((a) => a.id === tr.dataset.cid);
      if (app) actions.openAppModal(app);
    });
  });
}

export function renderOverlapMatrix() {
  if (!state.data) return;
  const allVendors = state.data.vendors;
  const mat = state.data.overlap_matrix;
  const vendors = [...getVisibleVendors()].sort((a, b) => {
    const aGated = a.coverage.coverage_status === "gated_unavailable";
    const bGated = b.coverage.coverage_status === "gated_unavailable";
    if (aGated !== bGated) return aGated ? 1 : -1;
    const aDiag = (mat[a.vendor_id] || {})[a.vendor_id] || 0;
    const bDiag = (mat[b.vendor_id] || {})[b.vendor_id] || 0;
    if (bDiag !== aDiag) return bDiag - aDiag;
    const diff = (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0);
    if (diff !== 0) return diff;
    return a.display_name.localeCompare(b.display_name);
  });
  const isComparing = state.compare.active && state.compare.selected.length > 0;
  const dark = isDarkTheme();
  const osel = state.overlapSelection;

  let maxOff = 1;
  for (const a of allVendors) {
    for (const b of allVendors) {
      if (a.vendor_id !== b.vendor_id) {
        const val = (mat[a.vendor_id] || {})[b.vendor_id] || 0;
        if (val > maxOff) maxOff = val;
      }
    }
  }

  const head = `<tr><th data-col-idx="0">EHR</th>${vendors.map((v, idx) => renderVendorColHeader(v, idx + 1)).join("")}</tr>`;
  const body = vendors
    .map((a) => {
      const aGated = a.coverage.coverage_status === "gated_unavailable";
      const cells = vendors
        .map((b) => {
          const bGated = b.coverage.coverage_status === "gated_unavailable";
          if (aGated || bGated) {
            return `<td class="hint-text" title="Unobservable due to marketplace gate">—</td>`;
          }
          const val = (mat[a.vendor_id] || {})[b.vendor_id] || 0;
          const isSel =
            osel &&
            ((osel.va === a.vendor_id && osel.vb === b.vendor_id) ||
              (osel.va === b.vendor_id && osel.vb === a.vendor_id));
          if (a.vendor_id === b.vendor_id) {
            return `<td class="overlap-diag mono${isSel ? " overlap-selected" : ""}" data-va="${esc(a.vendor_id)}" data-vb="${esc(b.vendor_id)}" title="${esc(a.display_name)}: ${val} unique canonical software entities — Click to filter below">${fmt(val)}</td>`;
          }
          const alpha = val === 0 ? 0 : (0.08 + (val / maxOff) * 0.68).toFixed(2);
          const bg =
            val === 0
              ? "transparent"
              : dark
              ? `rgba(13, 148, 136, ${alpha})`
              : `rgba(15, 118, 110, ${alpha})`;
          const fg = dark
            ? val === 0
              ? "#64748B"
              : val / maxOff > 0.6
              ? "#FFFFFF"
              : "#F4F4F5"
            : val / maxOff > 0.56
            ? "#FFFFFF"
            : "#18181B";
          return `<td class="overlap-pair${isSel ? " overlap-selected" : ""}" data-va="${esc(a.vendor_id)}" data-vb="${esc(b.vendor_id)}" style="background:${bg};color:${fg}" title="${esc(a.display_name)} ∩ ${esc(b.display_name)}: ${val} shared apps — Click to filter directory">${val}</td>`;
        })
        .join("");
      return `<tr><td>${esc(a.display_name)}</td>${cells}</tr>`;
    })
    .join("");

  const tbl = document.getElementById("overlap-table");
  tbl.classList.toggle("is-comparing", isComparing);
  tbl.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;

  bindHeaderPinButtons(tbl);
  attachCrosshairHover(tbl);
  syncAllGridScrollbars();

  tbl.querySelectorAll("td[data-va][data-vb]").forEach((td) => {
    td.addEventListener("click", () => {
      const va = td.dataset.va;
      const vb = td.dataset.vb;
      state.overlapSelection = { va, vb };
      state.explorer.search = "";
      state.explorer.category = "";
      state.explorer.tier = "";
      state.explorer.scope = "all";
      state.explorer.hideNoise = true;
      state.explorer.ehrs = va === vb ? [va] : [va, vb];
      state.explorer.ehrMatchMode = "all";
      state.explorer.ehrDrawerOpen = true;
      state.explorer.fromOverlap = true;
      state.explorer.page = 1;
      renderOverlapMatrix();
      actions.renderExplorer();
      actions.switchView("app-explorer");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
}
