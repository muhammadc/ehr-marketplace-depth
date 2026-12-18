/* View 6: App Explorer & Canonical App Evidence Modal. */

import {
  TIER_RANK,
  actions,
  categoryNameMap,
  esc,
  fmt,
  livenessBadge,
  renderDomainHtml,
  state,
  vendorNameMap,
  vendorShortNameMap,
} from "../state.js";
import { syncAriaSort } from "../ui/grid.js";

export const EXP_SORT_DEFAULT_DIR = {
  name_asc: "asc",
  category: "asc",
  marketplaces: "asc",
  ehrs_desc: "desc",
  tier_desc: "desc",
  status: "desc",
};

export function populateExplorerSelects() {
  const csel = document.getElementById("filter-category");
  if (!csel) return;
  csel.innerHTML = '<option value="">All 14 categories</option>';
  for (const c of state.data.taxonomy) {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.label;
    csel.appendChild(opt);
  }
}

export function syncExplorerInputs() {
  const f = state.explorer;
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && el.value !== val) el.value = val;
  };
  setVal("filter-search", f.search);
  setVal("filter-category", f.category);
  setVal("filter-scope", f.scope);
  setVal("filter-tier", f.tier);
  const sortEl = document.getElementById("filter-sort");
  if (sortEl && Array.from(sortEl.options).some((opt) => opt.value === f.sort) && sortEl.value !== f.sort) {
    sortEl.value = f.sort;
  }
  const hn = document.getElementById("filter-hide-noise");
  if (hn) hn.checked = f.hideNoise;
  const mAll = document.getElementById("ehr-match-all");
  const mAny = document.getElementById("ehr-match-any");
  if (mAll) mAll.classList.toggle("active", f.ehrMatchMode === "all");
  if (mAny) mAny.classList.toggle("active", f.ehrMatchMode === "any");
}

export function toggleExplorerEhr(vendorId) {
  const idx = state.explorer.ehrs.indexOf(vendorId);
  if (idx >= 0) {
    state.explorer.ehrs.splice(idx, 1);
  } else {
    state.explorer.ehrs.push(vendorId);
    state.explorer.ehrDrawerOpen = true;
  }
  state.explorer.fromOverlap = false;
  state.overlapSelection = null;
  state.explorer.page = 1;
  actions.renderOverlapMatrix();
  renderExplorer();
}

export function renderExplorerEhrTags() {
  const pillsWrap = document.getElementById("explorer-ehr-tag-pills");
  const tagsBar = document.getElementById("explorer-ehr-tags-bar");
  const toggleBtn = document.getElementById("ehr-filter-toggle-btn");
  const badge = document.getElementById("ehr-filter-badge");
  if (!pillsWrap) return;
  const f = state.explorer;
  const selectedSet = new Set(f.ehrs);

  const isOpen = Boolean(f.ehrDrawerOpen);
  if (tagsBar) tagsBar.hidden = !isOpen;
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-expanded", String(isOpen));
    toggleBtn.classList.toggle("is-active", isOpen || f.ehrs.length > 0);
  }
  if (badge) {
    badge.hidden = f.ehrs.length === 0;
    badge.textContent = String(f.ehrs.length);
  }

  const ehrCounts = new Map();
  for (const v of state.data.vendors) ehrCounts.set(v.vendor_id, 0);
  for (const app of state.data.canonical_apps) {
    if (f.hideNoise && app.svc) continue;
    for (const vid of app.ehrs) {
      ehrCounts.set(vid, (ehrCounts.get(vid) || 0) + 1);
    }
  }

  const totalBase = state.data.canonical_apps.reduce((acc, a) => acc + (f.hideNoise && a.svc ? 0 : 1), 0);
  const allActive = f.ehrs.length === 0;
  let html = `<button type="button" class="ehr-tag-btn ${allActive ? "active" : ""}" data-ehr-tag="__all__">All EHRs <span class="ehr-tag-cnt">${fmt(totalBase)}</span></button>`;

  for (const v of state.data.vendors) {
    const cnt = ehrCounts.get(v.vendor_id) || 0;
    const isAct = selectedSet.has(v.vendor_id);
    html += `<button type="button" class="ehr-tag-btn ${isAct ? "active" : ""} ${cnt === 0 ? "is-zero" : ""}" data-ehr-tag="${esc(v.vendor_id)}" title="${esc(v.display_name)} (${fmt(cnt)} canonical apps)">${esc(v.short_name || v.display_name)} <span class="ehr-tag-cnt">${fmt(cnt)}</span></button>`;
  }
  pillsWrap.innerHTML = html;

  pillsWrap.querySelectorAll(".ehr-tag-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vid = btn.dataset.ehrTag;
      if (vid === "__all__") {
        state.explorer.ehrs = [];
        state.explorer.fromOverlap = false;
        state.overlapSelection = null;
        state.explorer.page = 1;
        actions.renderOverlapMatrix();
        renderExplorer();
      } else {
        toggleExplorerEhr(vid);
      }
    });
  });

  const modeWrap = document.getElementById("ehr-tag-mode-wrap");
  const hint = document.getElementById("ehr-tag-hint");
  if (modeWrap) modeWrap.hidden = f.ehrs.length === 0;
  const mAll = document.getElementById("ehr-match-all");
  const mAny = document.getElementById("ehr-match-any");
  const segGroup = mAll ? mAll.closest(".segmented") : null;
  if (segGroup) segGroup.style.display = f.ehrs.length >= 2 ? "" : "none";
  const matchLbl = modeWrap ? modeWrap.querySelector(".hint-text") : null;
  if (matchLbl) matchLbl.style.display = f.ehrs.length >= 2 ? "" : "none";
  if (mAll) mAll.classList.toggle("active", f.ehrMatchMode === "all");
  if (mAny) mAny.classList.toggle("active", f.ehrMatchMode === "any");

  if (hint) {
    if (f.ehrs.length === 0) {
      hint.textContent = "Select one or more EHRs to filter";
    } else if (f.ehrs.length === 1) {
      const vmap = vendorNameMap();
      hint.textContent = `Showing apps on ${vmap[f.ehrs[0]] || f.ehrs[0]} — select another EHR to intersect`;
    } else {
      hint.textContent =
        f.ehrMatchMode === "all"
          ? `Showing apps listed on all ${f.ehrs.length} selected EHRs`
          : `Showing apps listed on any of the ${f.ehrs.length} selected EHRs`;
    }
  }
}

export function getFilteredExplorerApps() {
  const f = state.explorer;
  const q = f.search.trim().toLowerCase();
  const vmap = vendorNameMap();

  const filtered = state.data.canonical_apps.filter((app) => {
    if (f.hideNoise && app.svc) return false;
    if (f.ehrs.length > 0) {
      if (f.ehrMatchMode === "any") {
        if (!f.ehrs.some((e) => app.ehrs.includes(e))) return false;
      } else {
        if (!f.ehrs.every((e) => app.ehrs.includes(e))) return false;
      }
    }
    if (f.category && app.cat !== f.category) return false;
    if (f.scope === "multi" && app.ec < 2) return false;
    if (f.scope === "five_plus" && app.ec < 5) return false;
    if (f.scope === "exclusive" && app.ec !== 1) return false;
    if (f.tier && app.tier !== f.tier) return false;
    if (q) {
      const ehrNames = app.ehrs.map((e) => vmap[e] || e).join(" ");
      const hay = `${app.name} ${app.dom || ""} ${app.obs.map((o) => o.n).join(" ")} ${ehrNames}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const cmap = categoryNameMap();
  const dir = f.sortDir || EXP_SORT_DEFAULT_DIR[f.sort] || "desc";
  const mult = dir === "asc" ? 1 : -1;

  syncAriaSort("#explorer-table", "exp-sort", f.sort, dir);

  const appStatusRank = (app) => (app.live ? 3 : app.obs.every((o) => o.liv === "no_url") ? 2 : 1);

  filtered.sort((a, b) => {
    let cmp = 0;
    if (f.sort === "name_asc") {
      cmp = a.name.localeCompare(b.name);
    } else if (f.sort === "category") {
      cmp = (cmap[a.cat] || a.cat).localeCompare(cmap[b.cat] || b.cat);
    } else if (f.sort === "tier_desc") {
      cmp = (TIER_RANK[a.tier] || 0) - (TIER_RANK[b.tier] || 0) || a.ec - b.ec;
    } else if (f.sort === "marketplaces") {
      const ma = a.ehrs.map((e) => vmap[e] || e).sort().join(", ");
      const mb = b.ehrs.map((e) => vmap[e] || e).sort().join(", ");
      cmp = ma.localeCompare(mb);
    } else if (f.sort === "status") {
      cmp = appStatusRank(a) - appStatusRank(b);
    } else {
      cmp = a.ec - b.ec || (TIER_RANK[a.tier] || 0) - (TIER_RANK[b.tier] || 0);
    }
    return cmp ? mult * cmp : a.name.localeCompare(b.name);
  });
  return filtered;
}

export function exportExplorerCsv() {
  const filtered = getFilteredExplorerApps();
  const vmap = vendorNameMap();
  const cmap = categoryNameMap();
  const csvEsc = (val) => {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["App / Vendor", "Primary Domain", "Category", "EHR Count", "Tagged EHR Marketplaces", "Max Depth Tier", "Link Status"];
  const lines = [header.join(",")];
  for (const app of filtered) {
    const status = app.live
      ? "Live URL"
      : app.obs.every((o) => o.liv === "no_url")
      ? "No Public URL"
      : "Unverified/Dead";
    const ehrsStr = app.ehrs.map((e) => vmap[e] || e).join("; ");
    lines.push(
      [
        csvEsc(app.name),
        csvEsc(app.dom || ""),
        csvEsc(cmap[app.cat] || app.cat),
        app.ec,
        csvEsc(ehrsStr),
        csvEsc(app.tier),
        csvEsc(status),
      ].join(",")
    );
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ehr_app_explorer_${filtered.length}_apps.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function renderExplorer() {
  const f = state.explorer;
  const vmap = vendorNameMap();
  const smap = vendorShortNameMap();
  const cmap = categoryNameMap();

  syncExplorerInputs();
  renderExplorerEhrTags();
  const filtered = getFilteredExplorerApps();
  const total = filtered.length;

  const banner = document.getElementById("overlap-active-filter");
  if (banner) {
    if (f.fromOverlap && state.overlapSelection) {
      const { va, vb } = state.overlapSelection;
      const isPair = va !== vb;
      banner.hidden = false;
      banner.innerHTML = `
        <div>
          <strong>${isPair ? "Overlap intersection:" : "Overlap diagonal:"}</strong>
          ${isPair ? `${esc(vmap[va] || va)} &cap; ${esc(vmap[vb] || vb)}` : esc(vmap[va] || va)}
          &mdash; <span class="mono"><strong>${fmt(total)}</strong></span> ${isPair ? "apps listed on both EHRs" : "unique software apps"}
        </div>
        <div class="controls-inline">
          <button type="button" class="ghost-btn btn-sm" id="back-to-overlap-btn">&larr; Back to Overlap</button>
          <button type="button" class="ghost-btn btn-sm" id="clear-pair-btn">Clear filter</button>
        </div>
      `;
      document.getElementById("back-to-overlap-btn").onclick = () => {
        actions.switchView("overlap");
        window.scrollTo({ top: 0, behavior: "smooth" });
      };
      document.getElementById("clear-pair-btn").onclick = () => {
        state.overlapSelection = null;
        state.explorer.ehrs = [];
        state.explorer.ehrDrawerOpen = false;
        state.explorer.fromOverlap = false;
        state.explorer.page = 1;
        actions.renderOverlapMatrix();
        renderExplorer();
      };
    } else {
      banner.hidden = true;
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / f.pageSize));
  if (f.page > totalPages) f.page = totalPages;
  const start = (f.page - 1) * f.pageSize;
  const slice = filtered.slice(start, start + f.pageSize);
  const activeEhrSet = new Set(f.ehrs);

  const sumStrip = document.getElementById("explorer-summary-strip");
  if (sumStrip) {
    let multiCnt = 0;
    let t3Cnt = 0;
    const coveredEhrs = new Set();
    for (const app of filtered) {
      if (app.ec >= 2) multiCnt += 1;
      if (app.tier === "T3") t3Cnt += 1;
      for (const e of app.ehrs) coveredEhrs.add(e);
    }
    sumStrip.innerHTML = `
      <span id="explorer-count-label" class="mono"><strong class="accent-num">${fmt(total)}</strong> apps</span>
      <span class="meta-sep" aria-hidden="true">&middot;</span>
      <span class="mono"><strong>${fmt(multiCnt)}</strong> multi-EHR</span>
      <span class="meta-sep" aria-hidden="true">&middot;</span>
      <span class="mono"><strong>${fmt(t3Cnt)}</strong> T3 embedded</span>
      <span class="meta-sep" aria-hidden="true">&middot;</span>
      <span class="mono"><strong>${coveredEhrs.size}</strong> / ${state.data.vendors.length} EHRs</span>
    `;
  }

  const tbody = document.getElementById("explorer-tbody");
  if (slice.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--ink-muted);">No apps match the current filter combination. Try clearing an EHR tag or switching Match mode to <strong>Any (OR)</strong>.</td></tr>`;
  } else {
    tbody.innerHTML = slice
      .map((app) => {
        const ehrBestTier = {};
        for (const o of app.obs) {
          const cur = ehrBestTier[o.v];
          if (!cur || (TIER_RANK[o.t] || 0) > (TIER_RANK[cur] || 0)) {
            ehrBestTier[o.v] = o.t;
          }
        }
        const chips = app.ehrs
          .map((e) => {
            const isAct = activeEhrSet.has(e);
            const t = ehrBestTier[e] || app.tier;
            return `<button type="button" class="ehr-chip is-clickable ${isAct ? "is-active" : ""}" data-chip-ehr="${esc(e)}" title="${esc(vmap[e] || e)} &middot; ${esc(t)} (click to filter)">${esc(smap[e] || vmap[e] || e)}</button>`;
          })
          .join("");
        const domHtml = renderDomainHtml(app);
        const livHtml = app.live
          ? '<span class="badge badge-complete">Live</span>'
          : app.obs.every((o) => o.liv === "no_url")
          ? '<span class="badge badge-neutral">No URL</span>'
          : '<span class="badge badge-partial">Unverified</span>';
        return `
        <tr data-cid="${esc(app.id)}">
          <td>
            <div class="explorer-app-name">${esc(app.name)}</div>
            <div class="explorer-app-dom">${domHtml}</div>
          </td>
          <td>${esc(cmap[app.cat] || app.cat)}</td>
          <td class="num"><strong>${app.ec}</strong></td>
          <td>${chips}</td>
          <td><span class="tier-pill ${esc(app.tier)}">${esc(app.tier)}</span></td>
          <td>${livHtml}</td>
        </tr>`;
      })
      .join("");
  }

  tbody.querySelectorAll("tr[data-cid]").forEach((tr) => {
    tr.addEventListener("click", (ev) => {
      if (ev.target.closest("a") || ev.target.closest("button[data-chip-ehr]")) return;
      const app = state.data.canonical_apps.find((a) => a.id === tr.dataset.cid);
      if (app) openAppModal(app);
    });
  });

  tbody.querySelectorAll("button[data-chip-ehr]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      toggleExplorerEhr(btn.dataset.chipEhr);
    });
  });

  const pag = document.getElementById("explorer-pagination");
  pag.innerHTML = `
    <div>Showing ${total === 0 ? 0 : start + 1}&ndash;${Math.min(total, start + f.pageSize)} of ${fmt(total)}</div>
    <div class="controls-inline">
      <button class="ghost-btn btn-sm" id="pg-prev" ${f.page <= 1 ? "disabled" : ""}>&larr; Prev</button>
      <span class="mono">Page ${f.page} / ${totalPages}</span>
      <button class="ghost-btn btn-sm" id="pg-next" ${f.page >= totalPages ? "disabled" : ""}>Next &rarr;</button>
    </div>
  `;
  document.getElementById("pg-prev").onclick = () => {
    if (state.explorer.page > 1) {
      state.explorer.page -= 1;
      renderExplorer();
      const tbl = document.getElementById("explorer-table");
      if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  document.getElementById("pg-next").onclick = () => {
    if (state.explorer.page < totalPages) {
      state.explorer.page += 1;
      renderExplorer();
      const tbl = document.getElementById("explorer-table");
      if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
}

export function openAppModal(app) {
  const vmap = vendorNameMap();
  const cmap = categoryNameMap();
  document.getElementById("modal-title").textContent = app.name;
  const domPart = app.dom
    ? ` &middot; <a href="https://${esc(app.dom)}" target="_blank" rel="noopener">${esc(app.dom)} &nearr;</a>` +
      (app.ds === "supplemented"
        ? ` <span class="supp-tag" title="${esc(app.dsn || "")}">Supplemented via public search</span>`
        : "")
    : "";
  document.getElementById("modal-sub").innerHTML =
    `${esc(cmap[app.cat] || app.cat)} &middot; ${app.ec} EHR marketplace(s) &middot; Max Depth <span class="tier-pill ${esc(app.tier)}">${esc(app.tier)}</span>${domPart}`;

  const suppNotice =
    app.ds === "supplemented"
      ? `<div class="obs-item obs-item-warn">
           <strong>Domain provenance note:</strong> ${esc(app.dsn)}
         </div>`
      : "";
  const body = document.getElementById("modal-body");
  body.innerHTML =
    suppNotice +
    app.obs
      .map(
        (o) => `
      <div class="obs-item">
        <div class="obs-top">
          <div><strong>${esc(vmap[o.v] || o.v)}</strong> &mdash; ${esc(o.n)}</div>
          <div class="controls-inline">
            <span class="tier-pill ${esc(o.t)}">${esc(o.t)}</span>
            ${livenessBadge(o.liv)}
          </div>
        </div>
        <div class="obs-evidence"><strong>Depth evidence:</strong> ${esc(o.ev)}</div>
        <div class="obs-meta">
          ${o.lu ? `<a href="${esc(o.lu)}" target="_blank" rel="noopener">Marketplace listing &nearr;</a>` : ""}
          ${o.fu ? `<a href="${esc(o.fu)}" target="_blank" rel="noopener">External URL &nearr;</a>` : ""}
        </div>
        <details class="tech-details">
          <summary>Audit Trail &amp; SHA-256</summary>
          <div class="tech-details-body">
            <span>Resolution: <code>${esc(o.rm)}</code> (${o.rc})</span> &middot;
            <span>SHA-256: <code>${esc(o.sha)}&hellip;</code></span> &middot;
            <span>Fetched: <span class="mono">${esc(o.ts)}</span></span> &middot;
            <a href="${esc(o.su)}" target="_blank" rel="noopener">Raw source &nearr;</a>
          </div>
        </details>
      </div>`
      )
      .join("") +
    `<div class="modal-correct-bar">
       <span class="dossier-correct-copy">Spot a missing EHR, wrong depth tier, or broken link for <strong>${esc(app.name)}</strong>?</span>
       <button type="button" id="app-modal-correct-btn" class="ghost-btn btn-sm">Correct this listing &rarr;</button>
     </div>`;

  const appCorrBtn = document.getElementById("app-modal-correct-btn");
  if (appCorrBtn) {
    appCorrBtn.onclick = () => {
      document.getElementById("app-modal-backdrop").hidden = true;
      const obsLines = app.obs
        .slice(0, 8)
        .map((o) => `  - ${vmap[o.v] || o.v}: "${o.n}" [${o.t}, ${o.liv}]${o.lu ? ` (${o.lu})` : ""}`)
        .join("\n");
      const snap =
        `App: ${app.name}\n` +
        `Domain: ${app.dom || "None"} (${app.ds || "marketplace"})\n` +
        `Category: ${cmap[app.cat] || app.cat}\n` +
        `EHRs (${app.ec}): ${app.ehrs.map((id) => vmap[id] || id).join(", ")}\n` +
        `Max Depth Tier: ${app.tier}\n` +
        `Observations:\n${obsLines}${app.obs.length > 8 ? `\n  ... (+${app.obs.length - 8} more)` : ""}`;
      actions.openCorrectionModal({
        vendorId: app.ehrs.length === 1 ? app.ehrs[0] : "__general__",
        element: "app_listing",
        elementDetail: `${app.name}${app.dom ? ` (${app.dom})` : ""}`,
        issueType: "Missing or Misclassified App Listing",
        customSnapshot: snap,
      });
    };
  }

  document.getElementById("app-modal-backdrop").hidden = false;
}
