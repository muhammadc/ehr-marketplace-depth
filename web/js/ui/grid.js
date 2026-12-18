/* Shared 2D grid enhancements: Compare 1–5 EHRs toolbar, top horizontal scrollbar, crosshair hover, and sortable headers. */

import { COMPARE_PRESETS, actions, esc, state, vendorNameMap, vendorShortNameMap } from "../state.js";

const gridRegistry = [];

export function getVisibleVendors() {
  if (!state.data) return [];
  const all = state.data.vendors;
  if (!state.compare.active || state.compare.selected.length === 0) return all;
  const byId = {};
  for (const v of all) byId[v.vendor_id] = v;
  return state.compare.selected.map((id) => byId[id]).filter(Boolean);
}

export function toggleCompareVendor(vid) {
  const sel = state.compare.selected;
  const idx = sel.indexOf(vid);
  state.compare.notice = "";
  if (idx >= 0) {
    sel.splice(idx, 1);
    if (sel.length === 0) state.compare.active = false;
  } else {
    if (sel.length >= state.compare.maxCols) {
      state.compare.notice = `Max ${state.compare.maxCols} EHRs can be compared side by side. Unpin one to add another.`;
      renderAllCompareToolbars();
      return;
    }
    sel.push(vid);
  }
  actions.refreshCompareViews();
}

export function applyComparePreset(vendorIds) {
  state.compare.selected = vendorIds.slice(0, state.compare.maxCols);
  state.compare.active = true;
  state.compare.notice = "";
  actions.refreshCompareViews();
}

export function clearCompare() {
  state.compare.selected = [];
  state.compare.active = false;
  state.compare.hideEmptyRows = false;
  state.compare.notice = "";
  actions.refreshCompareViews();
}

export function renderVendorColHeader(v, colIdx, extraClass = "") {
  const isPinned = state.compare.selected.includes(v.vendor_id);
  const cls = [extraClass, "col-pinnable", isPinned ? "is-pinned-col" : ""].filter(Boolean).join(" ");
  const tip = isPinned
    ? `${v.display_name} (Pinned) — Click to unpin`
    : `${v.display_name} — Click header to pin for side-by-side compare`;
  return `<th class="${cls}" data-col-idx="${colIdx}" data-pin-vid="${esc(v.vendor_id)}" title="${esc(tip)}" aria-pressed="${isPinned ? "true" : "false"}">${isPinned ? '<span class="col-pin-check" aria-hidden="true">&#10003;</span>' : ""}${esc(v.short_name || v.display_name)}</th>`;
}

export function bindHeaderPinButtons(tbl) {
  tbl.querySelectorAll("th.col-pinnable[data-pin-vid]").forEach((th) => {
    th.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCompareVendor(th.dataset.pinVid);
    });
  });
}

export function attachCrosshairHover(tbl) {
  if (!tbl || tbl.dataset.crosshairBound === "1") return;
  tbl.dataset.crosshairBound = "1";
  let lastCol = null;
  let lastRow = null;
  const clear = () => {
    if (lastCol) lastCol.classList.remove("col-hover");
    if (lastRow) lastRow.classList.remove("row-hover");
    lastCol = null;
    lastRow = null;
  };
  tbl.addEventListener("mouseover", (e) => {
    const td = e.target.closest("tbody td");
    if (!td) return;
    const tr = td.parentElement;
    const idx = td.cellIndex;
    if (lastRow && lastRow !== tr) lastRow.classList.remove("row-hover");
    if (tr) {
      tr.classList.add("row-hover");
      lastRow = tr;
    }
    const th = tbl.querySelector(`thead th[data-col-idx="${idx}"]`);
    if (lastCol && lastCol !== th) lastCol.classList.remove("col-hover");
    if (th) {
      th.classList.add("col-hover");
      lastCol = th;
    } else {
      lastCol = null;
    }
  });
  tbl.addEventListener("mouseleave", clear);
}

export function renderAllCompareToolbars() {
  if (!state.data) return;
  const vmap = vendorNameMap();
  const smap = vendorShortNameMap();
  const sel = state.compare.selected;
  const active = state.compare.active && sel.length > 0;
  const unselected = state.data.vendors.filter((v) => !sel.includes(v.vendor_id));

  document.querySelectorAll("[data-compare-bar]").forEach((bar) => {
    const mode = bar.dataset.compareBar;
    bar.classList.toggle("is-active", active);

    const addOpts =
      sel.length < state.compare.maxCols
        ? `<select class="compare-add-select" aria-label="Add EHR to compare">
             <option value="">+ Add EHR (${sel.length}/${state.compare.maxCols})...</option>
             ${unselected.map((v) => `<option value="${esc(v.vendor_id)}">${esc(v.display_name)}</option>`).join("")}
           </select>`
        : "";

    const presetsHtml = COMPARE_PRESETS.map(
      (p) => `<button type="button" class="preset-btn" data-compare-preset="${esc(p.id)}">${esc(p.label)}</button>`
    ).join("");

    if (sel.length === 0) {
      bar.innerHTML = `
        <div class="compare-inline-bar">
          <div class="compare-inline-left">
            <span class="compare-label">Compare 1&ndash;5 EHRs:</span>
            ${presetsHtml}
          </div>
          <div class="compare-inline-right">
            ${addOpts}
          </div>
        </div>
      `;
    } else {
      const chipsHtml = sel
        .map(
          (id) =>
            `<span class="compare-chip">${esc(smap[id] || vmap[id] || id)}<button type="button" data-unpin-vid="${esc(id)}" aria-label="Remove ${esc(vmap[id] || id)}">&times;</button></span>`
        )
        .join("");

      const hideEmptyHtml =
        (mode === "ecosystem" || mode === "heatmap") && active
          ? `<label class="checkbox-inline">
               <input type="checkbox" class="compare-hide-empty"${state.compare.hideEmptyRows ? " checked" : ""} />
               Hide empty categories
             </label>`
          : "";

      bar.innerHTML = `
        <div class="compare-inline-bar">
          <div class="compare-inline-left">
            <span class="compare-label">Pinned (${sel.length}/${state.compare.maxCols}):</span>
            <div class="compare-chips">${chipsHtml}</div>
            ${addOpts}
          </div>
          <div class="compare-inline-right">
            ${hideEmptyHtml}
            <button type="button" class="compare-cta-btn${active ? " active" : ""}" data-compare-toggle>
              ${active ? `Comparing ${sel.length} of ${state.data.vendors.length} EHRs` : `Compare selected (${sel.length})`}
            </button>
            <button type="button" class="ghost-btn btn-sm" data-compare-reset>Show all ${state.data.vendors.length}</button>
          </div>
        </div>
        ${state.compare.notice ? `<div class="hint-text" style="color:var(--crimson);">${esc(state.compare.notice)}</div>` : ""}
      `;
    }

    bar.querySelectorAll("[data-unpin-vid]").forEach((btn) => {
      btn.addEventListener("click", () => toggleCompareVendor(btn.dataset.unpinVid));
    });
    const addSel = bar.querySelector(".compare-add-select");
    if (addSel) {
      addSel.addEventListener("change", (e) => {
        if (e.target.value) toggleCompareVendor(e.target.value);
      });
    }
    const toggleBtn = bar.querySelector("[data-compare-toggle]");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        if (state.compare.selected.length === 0) return;
        state.compare.active = !state.compare.active;
        state.compare.notice = "";
        actions.refreshCompareViews();
      });
    }
    const resetBtn = bar.querySelector("[data-compare-reset]");
    if (resetBtn) resetBtn.addEventListener("click", clearCompare);
    const hideCb = bar.querySelector(".compare-hide-empty");
    if (hideCb) {
      hideCb.addEventListener("change", (e) => {
        state.compare.hideEmptyRows = e.target.checked;
        actions.renderHeatmap();
        syncAllGridScrollbars();
      });
    }
    bar.querySelectorAll("[data-compare-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = COMPARE_PRESETS.find((p) => p.id === btn.dataset.comparePreset);
        if (preset) applyComparePreset(preset.vendors);
      });
    });
  });
}

export function enhanceGridWrap(wrap) {
  if (!wrap || wrap.dataset.gridInit === "1") return;
  wrap.dataset.gridInit = "1";

  const shell = document.createElement("div");
  shell.className = "grid-shell";
  wrap.parentNode.insertBefore(shell, wrap);

  const topBar = document.createElement("div");
  topBar.className = "grid-top-bar";
  topBar.hidden = true;
  topBar.innerHTML = `<input type="range" class="grid-top-slider" min="0" max="0" value="0" aria-label="Scroll table horizontally" />`;

  shell.appendChild(topBar);
  shell.appendChild(wrap);

  const slider = topBar.querySelector(".grid-top-slider");
  slider.addEventListener("input", () => {
    wrap.scrollLeft = Number(slider.value);
  });
  wrap.addEventListener("scroll", () => {
    if (Number(slider.value) !== Math.round(wrap.scrollLeft)) {
      slider.value = String(Math.round(wrap.scrollLeft));
    }
  });

  function sync() {
    const sw = wrap.scrollWidth;
    const cw = wrap.clientWidth;
    if (cw === 0) return;
    const maxScroll = Math.max(0, sw - cw);
    const hasOverflow = maxScroll > 2;
    topBar.hidden = !hasOverflow;
    if (hasOverflow) {
      slider.max = String(Math.round(maxScroll));
      slider.value = String(Math.round(wrap.scrollLeft));
    }
  }

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(sync);
    ro.observe(wrap);
    const tbl = wrap.querySelector("table");
    if (tbl) ro.observe(tbl);
  }

  gridRegistry.push({ wrap, sync });
  sync();
}

export function initAllGridEnhancements() {
  document.querySelectorAll("[data-grid-enhanced]").forEach(enhanceGridWrap);
}

export function syncAllGridScrollbars() {
  requestAnimationFrame(() => {
    for (const entry of gridRegistry) entry.sync();
  });
}

/** Shared sortable header wiring for any table declaring th.th-sortable[data-*]. */
export function bindSortableHeaders(tableSelector, attrName, onSelect) {
  const dataProp = attrName.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
  document.querySelectorAll(`${tableSelector} thead th.th-sortable[data-${attrName}]`).forEach((th) => {
    th.addEventListener("click", (e) => {
      if (e.target.closest(".th-check-box, .th-info-btn")) return;
      const key = th.dataset[dataProp];
      if (key) onSelect(key);
    });
  });
}

export function syncAriaSort(tableSelector, attrName, activeKey, activeDir) {
  const dataProp = attrName.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
  document.querySelectorAll(`${tableSelector} thead th.th-sortable[data-${attrName}]`).forEach((th) => {
    const active = th.dataset[dataProp] === activeKey;
    th.setAttribute("aria-sort", active ? (activeDir === "asc" ? "ascending" : "descending") : "none");
  });
}
