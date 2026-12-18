(() => {
  "use strict";

  const PAGE_BATCH = 48;
  const FAVORITES_KEY = "aesthetic_wallpapers_favorites_v1";

  // Set B2_PUBLIC_BASE to "https://f005.backblazeb2.com/file/wallpaper-collection" once your B2 bucket is public
  const B2_PUBLIC_BASE = "";
  const ACTIVE_CDN_BASE = new URLSearchParams(window.location.search).get("cdn") === "b2"
    ? "https://f005.backblazeb2.com/file/wallpaper-collection"
    : B2_PUBLIC_BASE;

  function assetUrl(relPath) {
    return ACTIVE_CDN_BASE ? `${ACTIVE_CDN_BASE}/${relPath}` : relPath;
  }

  const COLOR_OPTIONS = [
    { id: "all", label: "All colors", hex: "" },
    { id: "monochrome", label: "Dark / Monochrome", hex: "#2a2f3a" },
    { id: "blue", label: "Blue", hex: "#6ea8fe" },
    { id: "cyan", label: "Cyan / Teal", hex: "#89dceb" },
    { id: "purple", label: "Purple", hex: "#cba6f7" },
    { id: "pink", label: "Pink / Magenta", hex: "#f38ba8" },
    { id: "green", label: "Green", hex: "#a6e3a1" },
    { id: "red", label: "Red", hex: "#e64553" },
    { id: "orange", label: "Orange / Amber", hex: "#fab387" },
    { id: "yellow", label: "Yellow / Gold", hex: "#f9e2af" },
  ];

  const CATEGORY_ORDER = [
    "All",
    "+++ Collection",
    "Desktop",
    "Unix",
    "UltraWide",
    "Mobile",
    "Live",
    "Favorites",
  ];

  const state = {
    all: [],
    filtered: [],
    renderedCount: 0,
    category: "All",
    pack: "all",
    theme: "all",
    color: "all",
    tier: "all",
    tag: "",
    query: "",
    sort: "curated",
    shuffleSeed: 1,
    favorites: new Set(),
    activeIndex: -1,
    previewMode: "clean",
    hasUpscaylServer: false,
    upscaled: null,
    cleanZoom: { scale: 1, tx: 0, ty: 0 },
    mobileCrop: { panX: 0.5, panY: 0.5, zoom: 1 },
    colCount: 4,
    colElements: [],
    colHeights: [],
  };

  const el = {
    totalCountLabel: document.getElementById("totalCountLabel"),
    searchInput: document.getElementById("searchInput"),
    searchKbd: document.getElementById("searchKbd"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    brandReset: document.getElementById("brandReset"),
    randomBtn: document.getElementById("randomBtn"),
    categoryTabs: document.getElementById("categoryTabs"),
    colorStrip: document.getElementById("colorStrip"),
    packFilter: document.getElementById("packFilter"),
    themeFilter: document.getElementById("themeFilter"),
    tierFilter: document.getElementById("tierFilter"),
    sortSelect: document.getElementById("sortSelect"),
    resultsSummary: document.getElementById("resultsSummary"),
    activeChips: document.getElementById("activeChips"),
    quickTags: document.getElementById("quickTags"),
    resetFiltersBtn: document.getElementById("resetFiltersBtn"),
    gallery: document.getElementById("gallery"),
    emptyState: document.getElementById("emptyState"),
    emptyResetBtn: document.getElementById("emptyResetBtn"),
    loadMoreWrap: document.getElementById("loadMoreWrap"),
    loadMoreBtn: document.getElementById("loadMoreBtn"),
    loadAllBtn: document.getElementById("loadAllBtn"),
    // Lightbox
    lightbox: document.getElementById("lightbox"),
    lbBackdrop: document.getElementById("lbBackdrop"),
    lbClose: document.getElementById("lbClose"),
    lbStage: document.getElementById("lbStage"),
    lbCanvas: document.getElementById("lbCanvas"),
    lbZoomLayer: document.getElementById("lbZoomLayer"),
    lbImage: document.getElementById("lbImage"),
    lbImageOrig: document.getElementById("lbImageOrig"),
    lbCompareOverlay: document.getElementById("lbCompareOverlay"),
    lbCompareSlider: document.getElementById("lbCompareSlider"),
    lbSpinner: document.getElementById("lbSpinner"),
    lbPrev: document.getElementById("lbPrev"),
    lbNext: document.getElementById("lbNext"),
    lbCounter: document.getElementById("lbCounter"),
    lbCategories: document.getElementById("lbCategories"),
    lbTitle: document.getElementById("lbTitle"),
    lbFilename: document.getElementById("lbFilename"),
    lbDownload: document.getElementById("lbDownload"),
    lbFavBtn: document.getElementById("lbFavBtn"),
    lbFavLabel: document.getElementById("lbFavLabel"),
    lbResolution: document.getElementById("lbResolution"),
    lbTier: document.getElementById("lbTier"),
    lbAspect: document.getElementById("lbAspect"),
    lbFormatSize: document.getElementById("lbFormatSize"),
    lbPalette: document.getElementById("lbPalette"),
    lbTags: document.getElementById("lbTags"),
    copyRawUrlBtn: document.getElementById("copyRawUrlBtn"),
    copyPathBtn: document.getElementById("copyPathBtn"),
    mockDesktopTime: document.getElementById("mockDesktopTime"),
    mockMobileTime: document.getElementById("mockMobileTime"),
    mockMobileDate: document.getElementById("mockMobileDate"),
    mockWin10Time: document.getElementById("mockWin10Time"),
    mockWin10Date: document.getElementById("mockWin10Date"),
    mockWin11Time: document.getElementById("mockWin11Time"),
    mockWin11Date: document.getElementById("mockWin11Date"),
    lbUpscaleBar: document.getElementById("lbUpscaleBar"),
    upscaleModel: document.getElementById("upscaleModel"),
    upscaleScale: document.getElementById("upscaleScale"),
    upscaleBtn: document.getElementById("upscaleBtn"),
    upscaleCompareBtn: document.getElementById("upscaleCompareBtn"),
    lbZoomGroup: document.getElementById("lbZoomGroup"),
    upscaleStatus: document.getElementById("upscaleStatus"),
    lbMobileCropBar: document.getElementById("lbMobileCropBar"),
    cropPanX: document.getElementById("cropPanX"),
    cropPanY: document.getElementById("cropPanY"),
    cropZoom: document.getElementById("cropZoom"),
    cropZoomLabel: document.getElementById("cropZoomLabel"),
    cropResetBtn: document.getElementById("cropResetBtn"),
    mobileCropDownloadBtn: document.getElementById("mobileCropDownloadBtn"),
    toast: document.getElementById("toast"),
  };

  let toastTimer = null;

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2200);
  }

  function favKey(item) {
    return item.src;
  }

  function isFavorited(item) {
    return state.favorites.has(item.src) || state.favorites.has(item.filename);
  }

  function loadFavorites() {
    try {
      const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
      if (Array.isArray(saved)) {
        state.favorites = new Set(saved);
      }
    } catch {
      state.favorites = new Set();
    }
  }

  function saveFavorites() {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify([...state.favorites]));
    } catch {
      // ignore storage quota errors
    }
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(0)} KB`;
    return `${(kb / 1024).toFixed(2)} MB`;
  }

  function formatAspect(w, h) {
    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(w, h);
    const rw = w / g;
    const rh = h / g;
    if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
    return `${(w / Math.max(h, 1)).toFixed(2)}:1`;
  }

  function getColumnCount() {
    const w = window.innerWidth;
    if (w >= 1360) return 5;
    if (w >= 1040) return 4;
    if (w >= 700) return 3;
    return 2;
  }

  function seededHash(id, seed) {
    let x = (id * 2654435761 + seed * 1597334677) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d) >>> 0;
    x ^= x >>> 15;
    return x;
  }

  function computeCategoryCounts() {
    const counts = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, 0]));
    counts.All = state.all.length;
    for (const item of state.all) {
      for (const c of item.categories) {
        if (counts[c] !== undefined) counts[c]++;
      }
      if (isFavorited(item)) {
        counts.Favorites++;
      }
    }
    return counts;
  }

  function renderPackOptions() {
    const packCounts = new Map();
    for (const item of state.all) {
      const pack = item.pack || item.collection || "Aesthetic Repo";
      packCounts.set(pack, (packCounts.get(pack) || 0) + 1);
    }
    const sorted = [...packCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    el.packFilter.innerHTML = `<option value="all">All Packs (${sorted.length})</option>`;
    for (const [pack, count] of sorted) {
      const opt = document.createElement("option");
      opt.value = pack;
      opt.textContent = `${pack} (${count})`;
      el.packFilter.appendChild(opt);
    }
    el.packFilter.value = state.pack;
  }

  function renderThemeOptions() {
    const themeCounts = new Map();
    for (const item of state.all) {
      if (state.pack !== "all" && item.pack !== state.pack) continue;
      if (item.theme) {
        themeCounts.set(item.theme, (themeCounts.get(item.theme) || 0) + 1);
      }
    }
    const sorted = [...themeCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    el.themeFilter.innerHTML = `<option value="all">All Themes (${sorted.length})</option>`;
    for (const [theme, count] of sorted) {
      const opt = document.createElement("option");
      opt.value = theme;
      opt.textContent = `${theme} (${count})`;
      el.themeFilter.appendChild(opt);
    }
    if (state.theme !== "all" && !themeCounts.has(state.theme)) {
      state.theme = "all";
    }
    el.themeFilter.value = state.theme;
  }

  function renderCategoryTabs() {
    const counts = computeCategoryCounts();
    el.categoryTabs.innerHTML = "";
    for (const cat of CATEGORY_ORDER) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cat-tab${state.category === cat ? " active" : ""}`;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(state.category === cat));
      btn.innerHTML = `<span>${escapeHtml(cat)}</span><span class="cat-count">${counts[cat] ?? 0}</span>`;
      btn.addEventListener("click", () => {
        state.category = cat;
        applyFilters();
      });
      el.categoryTabs.appendChild(btn);
    }
  }

  function renderColorStrip() {
    el.colorStrip.innerHTML = "";
    for (const opt of COLOR_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `color-dot${state.color === opt.id ? " active" : ""}`;
      btn.dataset.color = opt.id;
      btn.title = opt.label;
      btn.setAttribute("aria-label", opt.label);
      if (opt.hex) btn.style.backgroundColor = opt.hex;
      btn.addEventListener("click", () => {
        state.color = state.color === opt.id && opt.id !== "all" ? "all" : opt.id;
        renderColorStrip();
        applyFilters();
      });
      el.colorStrip.appendChild(btn);
    }
  }

  function renderQuickTags() {
    const freq = new Map();
    const source = state.category === "+++ Collection"
      ? state.all.filter((i) => i.categories.includes("+++ Collection"))
      : state.all;

    for (const item of source) {
      for (const t of item.tags) {
        freq.set(t, (freq.get(t) || 0) + 1);
      }
    }
    const topTags = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag);

    el.quickTags.innerHTML = "";
    for (const tag of topTags) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `quick-tag${state.tag === tag ? " active" : ""}`;
      btn.textContent = `#${tag}`;
      btn.addEventListener("click", () => {
        state.tag = state.tag === tag ? "" : tag;
        applyFilters();
      });
      el.quickTags.appendChild(btn);
    }
  }

  function renderActiveChips() {
    el.activeChips.innerHTML = "";
    const chips = [];
    if (state.category !== "All") {
      chips.push({ label: `Category: ${state.category}`, clear: () => (state.category = "All") });
    }
    if (state.pack !== "all") {
      chips.push({
        label: `Pack: ${state.pack}`,
        clear: () => {
          state.pack = "all";
          renderThemeOptions();
        },
      });
    }
    if (state.theme !== "all") {
      chips.push({ label: `Theme: ${state.theme}`, clear: () => (state.theme = "all") });
    }
    if (state.color !== "all") {
      const c = COLOR_OPTIONS.find((o) => o.id === state.color);
      chips.push({ label: `Color: ${c ? c.label : state.color}`, clear: () => (state.color = "all") });
    }
    if (state.tier !== "all") {
      chips.push({ label: `Quality: ${state.tier}`, clear: () => (state.tier = "all") });
    }
    if (state.tag) {
      chips.push({ label: `#${state.tag}`, clear: () => (state.tag = "") });
    }
    if (state.query.trim()) {
      chips.push({ label: `"${state.query.trim()}"`, clear: () => (state.query = "") });
    }

    for (const ch of chips) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.innerHTML = `${escapeHtml(ch.label)} <span aria-hidden="true">&times;</span>`;
      btn.addEventListener("click", () => {
        ch.clear();
        syncControlsFromState();
        applyFilters();
      });
      el.activeChips.appendChild(btn);
    }

    el.resetFiltersBtn.classList.toggle("hidden", chips.length === 0);
  }

  function syncControlsFromState() {
    el.searchInput.value = state.query;
    el.clearSearchBtn.classList.toggle("hidden", !state.query);
    el.searchKbd.classList.toggle("hidden", Boolean(state.query));
    el.packFilter.value = state.pack;
    el.themeFilter.value = state.theme;
    el.tierFilter.value = state.tier;
    el.sortSelect.value = state.sort;
    renderColorStrip();
  }

  function resetAllFilters() {
    state.category = "All";
    state.pack = "all";
    state.theme = "all";
    state.color = "all";
    state.tier = "all";
    state.tag = "";
    state.query = "";
    renderThemeOptions();
    syncControlsFromState();
    applyFilters();
  }

  function applyFilters() {
    const q = state.query.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];

    let list = state.all.filter((item) => {
      if (state.category === "Favorites") {
        if (!isFavorited(item)) return false;
      } else if (state.category !== "All") {
        if (!item.categories.includes(state.category)) return false;
      }

      if (state.pack !== "all" && item.pack !== state.pack) return false;
      if (state.theme !== "all" && item.theme !== state.theme) return false;
      if (state.color !== "all" && item.colorFamily !== state.color) return false;
      if (state.tier !== "all" && item.tier !== state.tier) return false;
      if (state.tag && !item.tags.includes(state.tag)) return false;

      if (terms.length > 0) {
        const hay = `${item.title} ${item.filename} ${item.pack || ""} ${item.theme || ""} ${item.collection || ""} ${item.tags.join(" ")} ${item.categories.join(" ")} ${item.tier} ${item.colorFamily}`.toLowerCase();
        for (const t of terms) {
          if (!hay.includes(t)) return false;
        }
      }
      return true;
    });

    if (state.sort === "resolution") {
      list = [...list].sort((a, b) => b.width * b.height - a.width * a.height);
    } else if (state.sort === "size") {
      list = [...list].sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else if (state.sort === "name") {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title));
    } else if (state.sort === "shuffle") {
      list = [...list].sort((a, b) => seededHash(a.id, state.shuffleSeed) - seededHash(b.id, state.shuffleSeed));
    }

    state.filtered = list;
    state.renderedCount = 0;

    renderCategoryTabs();
    renderQuickTags();
    renderActiveChips();

    el.resultsSummary.textContent =
      list.length === state.all.length
        ? `Showing all ${list.length} wallpapers`
        : `${list.length} of ${state.all.length} wallpapers`;

    initMasonryColumns();
    if (list.length === 0) {
      el.emptyState.classList.remove("hidden");
      el.loadMoreWrap.classList.add("hidden");
    } else {
      el.emptyState.classList.add("hidden");
      appendBatch(PAGE_BATCH);
    }
  }

  function initMasonryColumns() {
    state.colCount = getColumnCount();
    el.gallery.style.setProperty("--cols", String(state.colCount));
    el.gallery.innerHTML = "";
    state.colElements = [];
    state.colHeights = [];

    for (let i = 0; i < state.colCount; i++) {
      const col = document.createElement("div");
      col.className = "masonry-col";
      el.gallery.appendChild(col);
      state.colElements.push(col);
      state.colHeights.push(0);
    }
  }

  function createCard(item, index) {
    const card = document.createElement("article");
    card.className = "wall-card";
    card.tabIndex = 0;
    card.dataset.index = String(index);

    const media = document.createElement("div");
    media.className = "wall-media";
    const clampedAspect = Math.max(0.55, Math.min(2.4, item.aspect || 1.77));
    media.style.aspectRatio = String(clampedAspect);
    media.style.backgroundColor = item.palette?.[0] || "#161b26";

    const img = document.createElement("img");
    img.src = assetUrl(item.thumb);
    img.alt = `${item.title} (${item.width}x${item.height})`;
    img.loading = index < 12 ? "eager" : "lazy";
    img.decoding = "async";
    img.addEventListener("load", () => img.classList.add("loaded"));
    if (img.complete) img.classList.add("loaded");

    const topBadge = document.createElement("div");
    topBadge.className = "wall-badge-top";
    if (item.format === "GIF") {
      topBadge.innerHTML = `<span class="badge-pill live">LIVE GIF</span>`;
    } else if (item.theme) {
      topBadge.innerHTML = `<span class="badge-pill">${escapeHtml(item.theme)}</span>`;
    } else if (item.tier === "4K+" || item.primaryCategory === "UltraWide") {
      const label = item.primaryCategory === "UltraWide" ? "ULTRAWIDE" : "4K";
      topBadge.innerHTML = `<span class="badge-pill">${label}</span>`;
    }

    const overlay = document.createElement("div");
    overlay.className = "wall-overlay";

    const fav = isFavorited(item);
    overlay.innerHTML = `
      <div class="wall-overlay-top">
        <button type="button" class="card-action-btn fav-btn${fav ? " favorited" : ""}" data-src="${escapeHtml(item.src)}" aria-label="Toggle favorite" title="Favorite">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
        </button>
        <a href="${assetUrl(item.src)}" download="${escapeHtml(item.filename)}" class="card-action-btn dl-btn" aria-label="Download ${escapeHtml(item.filename)}" title="Download full resolution">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
        </a>
      </div>
      <div class="wall-overlay-bottom">
        <span class="wall-title">${escapeHtml(item.title)}</span>
        <span class="wall-dims">${item.width}&times;${item.height}</span>
      </div>
    `;

    const favBtn = overlay.querySelector(".fav-btn");
    favBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(item);
    });

    const dlBtn = overlay.querySelector(".dl-btn");
    dlBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      showToast(`Downloading ${item.filename}`);
    });

    media.appendChild(img);
    card.appendChild(media);
    card.appendChild(topBadge);
    card.appendChild(overlay);

    card.addEventListener("click", () => openLightbox(index));
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openLightbox(index);
      }
    });

    return { card, estimatedHeight: 1 / clampedAspect };
  }

  function appendBatch(count) {
    const start = state.renderedCount;
    const end = Math.min(state.filtered.length, start + count);
    for (let i = start; i < end; i++) {
      const item = state.filtered[i];
      const { card, estimatedHeight } = createCard(item, i);
      let shortestIdx = 0;
      for (let c = 1; c < state.colHeights.length; c++) {
        if (state.colHeights[c] < state.colHeights[shortestIdx]) {
          shortestIdx = c;
        }
      }
      state.colElements[shortestIdx].appendChild(card);
      state.colHeights[shortestIdx] += estimatedHeight + 0.08;
    }
    state.renderedCount = end;

    const remaining = state.filtered.length - state.renderedCount;
    el.loadMoreWrap.classList.toggle("hidden", remaining <= 0);
    if (remaining > 0) {
      el.loadMoreBtn.textContent = `Load more (${Math.min(PAGE_BATCH, remaining)} of ${remaining} remaining)`;
    }
  }

  function toggleFavorite(item) {
    const key = favKey(item);
    if (isFavorited(item)) {
      state.favorites.delete(key);
      state.favorites.delete(item.filename);
      showToast("Removed from favorites");
    } else {
      state.favorites.add(key);
      showToast("Saved to favorites");
    }
    saveFavorites();
    renderCategoryTabs();

    document.querySelectorAll(`.fav-btn[data-src="${CSS.escape(item.src)}"]`).forEach((btn) => {
      btn.classList.toggle("favorited", isFavorited(item));
    });

    if (state.activeIndex >= 0 && state.filtered[state.activeIndex]?.src === item.src) {
      updateLightboxFavUI(item);
    }

    if (state.category === "Favorites") {
      applyFilters();
    }
  }

  function updateLightboxFavUI(item) {
    const fav = isFavorited(item);
    el.lbFavBtn.classList.toggle("favorited", fav);
    el.lbFavLabel.textContent = fav ? "Favorited" : "Favorite";
  }

  function updateMockClocks() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const shortDate = now.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
    const longDate = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    const time12 = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const slashDate = now.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "numeric" });

    el.mockDesktopTime.textContent = `${hh}:${mm} · ${shortDate}`;
    el.mockMobileTime.textContent = `${hh}:${mm}`;
    el.mockMobileDate.textContent = longDate;
    if (el.mockWin10Time) el.mockWin10Time.textContent = time12;
    if (el.mockWin10Date) el.mockWin10Date.textContent = slashDate;
    if (el.mockWin11Time) el.mockWin11Time.textContent = time12;
    if (el.mockWin11Date) el.mockWin11Date.textContent = slashDate;
  }

  function applyCleanZoom() {
    const isClean = state.previewMode === "clean";
    const z = isClean ? state.cleanZoom.scale : 1;
    el.lbStage.classList.toggle("zoomed", isClean && z > 1);
    el.lbZoomGroup.classList.toggle("hidden", !isClean);

    if (!isClean || z <= 1) {
      state.cleanZoom = { scale: 1, tx: 0, ty: 0 };
      el.lbZoomLayer.style.transform = "";
    } else {
      const rect = el.lbCanvas.getBoundingClientRect();
      const maxTx = ((z - 1) * rect.width) / 2;
      const maxTy = ((z - 1) * rect.height) / 2;
      state.cleanZoom.tx = Math.max(-maxTx, Math.min(maxTx, state.cleanZoom.tx));
      state.cleanZoom.ty = Math.max(-maxTy, Math.min(maxTy, state.cleanZoom.ty));
      el.lbZoomLayer.style.transform = `translate(${state.cleanZoom.tx}px, ${state.cleanZoom.ty}px) scale(${z})`;
    }

    document.querySelectorAll(".zoom-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.zoom) === (isClean ? state.cleanZoom.scale : 1));
    });
    updateCompareClip();
  }

  function setCleanZoom(scale) {
    state.cleanZoom.scale = scale;
    if (scale <= 1) {
      state.cleanZoom.tx = 0;
      state.cleanZoom.ty = 0;
    }
    applyCleanZoom();
  }

  function updateCompareClip() {
    const showCompare = Boolean(
      state.upscaled && state.upscaled.compare && state.previewMode === "clean"
    );
    if (!showCompare) {
      el.lbImageOrig.style.clipPath = "";
      return;
    }
    const s = Math.max(0, Math.min(1, Number(el.lbCompareSlider.value || 50) / 100));
    el.lbCanvas.style.setProperty("--split", `${s * 100}%`);

    const z = state.cleanZoom.scale;
    if (z <= 1) {
      el.lbImageOrig.style.clipPath = `inset(0 ${(1 - s) * 100}% 0 0)`;
    } else {
      const rect = el.lbCanvas.getBoundingClientRect();
      const w = Math.max(rect.width, 1);
      const u = Math.max(0, Math.min(1, 0.5 + ((s - 0.5) * w - state.cleanZoom.tx) / (w * z)));
      el.lbImageOrig.style.clipPath = `inset(0 ${(1 - u) * 100}% 0 0)`;
    }
  }

  function updateCompareOverlay() {
    const showCompare = Boolean(
      state.upscaled && state.upscaled.compare && state.previewMode === "clean"
    );
    el.lbImageOrig.classList.toggle("hidden", !showCompare);
    el.lbCompareOverlay.classList.toggle("hidden", !showCompare);
    updateCompareClip();
  }

  function resetUpscaleUI(item) {
    state.upscaled = null;
    const isGif = item && item.format === "GIF";
    el.lbUpscaleBar.classList.toggle("hidden", Boolean(isGif));
    el.upscaleBtn.disabled = false;
    el.upscaleBtn.textContent = "Upscale";
    el.upscaleCompareBtn.classList.add("hidden");
    el.lbImageOrig.src = "";
    el.lbCompareSlider.value = "50";
    el.lbCanvas.style.setProperty("--split", "50%");
    setCleanZoom(1);
    updateCompareOverlay();
    el.upscaleStatus.textContent = state.hasUpscaylServer ? "Upscayl AI ready" : "EASU+RCAS Super-Res";
  }

  function applyUpscaledView(compareMode) {
    const item = state.filtered[state.activeIndex];
    if (!item || !state.upscaled) return;
    state.upscaled.compare = compareMode;

    el.lbImage.src = state.upscaled.url;
    el.lbImageOrig.src = assetUrl(item.src);
    el.lbDownload.href = state.upscaled.url;
    el.lbDownload.download = state.upscaled.filename;
    el.lbResolution.textContent = `${state.upscaled.width} × ${state.upscaled.height}`;
    el.lbFormatSize.textContent = `PNG · ${formatBytes(state.upscaled.sizeBytes)}`;
    el.upscaleCompareBtn.textContent = compareMode ? "Full Upscaled" : "Compare Split";
    el.upscaleStatus.textContent = `${state.upscaled.scale}x ${state.upscaled.label} (${state.upscaled.width}×${state.upscaled.height})`;
    updateCompareOverlay();
  }

  const MOBILE_FRAME_ASPECT = 9 / 19.5;

  function computeMobileCropRect(natW, natH) {
    const imgAspect = natW / Math.max(natH, 1);
    let baseCropW;
    let baseCropH;
    if (imgAspect > MOBILE_FRAME_ASPECT) {
      baseCropH = natH;
      baseCropW = natH * MOBILE_FRAME_ASPECT;
    } else {
      baseCropW = natW;
      baseCropH = natW / MOBILE_FRAME_ASPECT;
    }
    const zoom = Math.max(1, Math.min(3, state.mobileCrop.zoom));
    const cropW = baseCropW / zoom;
    const cropH = baseCropH / zoom;
    const sx = (natW - cropW) * state.mobileCrop.panX;
    const sy = (natH - cropH) * state.mobileCrop.panY;
    return { sx, sy, cropW, cropH };
  }

  function applyMobileCropPreview() {
    if (state.previewMode !== "mobile") {
      el.lbImage.style.width = "";
      el.lbImage.style.height = "";
      el.lbImage.style.left = "";
      el.lbImage.style.top = "";
      return;
    }
    const item = state.filtered[state.activeIndex];
    const natW = el.lbImage.naturalWidth || item?.width || 1920;
    const natH = el.lbImage.naturalHeight || item?.height || 1080;
    const { sx, sy, cropW, cropH } = computeMobileCropRect(natW, natH);

    el.lbImage.style.width = `${(natW / cropW) * 100}%`;
    el.lbImage.style.height = `${(natH / cropH) * 100}%`;
    el.lbImage.style.left = `${-(sx / cropW) * 100}%`;
    el.lbImage.style.top = `${-(sy / cropH) * 100}%`;
  }

  function syncMobileCropSliders() {
    el.cropPanX.value = String(Math.round(state.mobileCrop.panX * 100));
    el.cropPanY.value = String(Math.round(state.mobileCrop.panY * 100));
    el.cropZoom.value = String(Math.round(state.mobileCrop.zoom * 100));
    el.cropZoomLabel.textContent = `${state.mobileCrop.zoom.toFixed(1)}x`;
    applyMobileCropPreview();
  }

  function resetMobileCrop() {
    state.mobileCrop = { panX: 0.5, panY: 0.5, zoom: 1 };
    syncMobileCropSliders();
  }

  async function downloadMobileCropped() {
    const item = state.filtered[state.activeIndex];
    if (!item) return;

    const srcUrl = state.upscaled ? state.upscaled.url : assetUrl(item.src);
    el.mobileCropDownloadBtn.disabled = true;
    el.mobileCropDownloadBtn.textContent = "Cropping…";

    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = srcUrl;
      });
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      const { sx, sy, cropW, cropH } = computeMobileCropRect(natW, natH);

      const outW = Math.min(2160, Math.max(1080, Math.round(cropW)));
      const outH = Math.round(outW / MOBILE_FRAME_ASPECT);

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, outW, outH);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const stem = item.filename.replace(/\.[^.]+$/, "");
      a.href = blobUrl;
      a.download = `${stem}_mobile_${outW}x${outH}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      showToast(`Downloaded cropped ${outW}×${outH} PNG`);
    } catch (err) {
      console.error("Mobile crop failed:", err);
      showToast("Could not export cropped image");
    } finally {
      el.mobileCropDownloadBtn.disabled = false;
      el.mobileCropDownloadBtn.textContent = "Download Cropped";
    }
  }

  async function upscaleViaCanvas(item, scale) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = assetUrl(item.src);
    });

    const out = typeof window.upscaleImageSuperRes === "function"
      ? await window.upscaleImageSuperRes(img, scale)
      : null;

    if (!out) {
      throw new Error("Super-res upscaler failed");
    }

    const url = URL.createObjectURL(out.blob);
    const stem = item.filename.replace(/\.[^.]+$/, "");
    return {
      url,
      filename: `${stem}_upscaled_${scale}x.png`,
      width: out.width,
      height: out.height,
      sizeBytes: out.blob.size,
      scale,
      label: out.label,
    };
  }

  async function handleUpscale() {
    const item = state.filtered[state.activeIndex];
    if (!item || item.format === "GIF") return;

    const model = el.upscaleModel.value;
    const scale = parseInt(el.upscaleScale.value, 10) || 2;
    const targetSrc = item.src;

    el.upscaleBtn.disabled = true;
    el.upscaleBtn.textContent = "Upscaling…";
    el.upscaleStatus.textContent = state.hasUpscaylServer
      ? `Running ${model} (${scale}x)…`
      : `Upscaling (${scale}x)…`;
    el.lbSpinner.classList.remove("hidden");

    try {
      let result;
      if (state.hasUpscaylServer) {
        const res = await fetch("/api/upscale", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ src: item.src, model, scale }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        result = {
          url: data.url,
          filename: data.filename,
          width: data.width,
          height: data.height,
          sizeBytes: data.sizeBytes,
          scale,
          label: "Upscayl AI",
        };
      } else {
        result = await upscaleViaCanvas(item, scale);
      }

      if (state.filtered[state.activeIndex]?.src !== targetSrc) return;
      state.upscaled = { ...result, compare: true };
      el.upscaleCompareBtn.classList.remove("hidden");
      applyUpscaledView(true);
      showToast(`Upscaled to ${result.width}×${result.height}`);
    } catch (err) {
      console.error("Upscale failed:", err);
      el.upscaleStatus.textContent = "Upscale failed";
      showToast(err.message || "Upscale failed");
    } finally {
      el.lbSpinner.classList.add("hidden");
      el.upscaleBtn.disabled = false;
      el.upscaleBtn.textContent = "Upscale";
    }
  }

  function openLightbox(index) {
    if (index < 0 || index >= state.filtered.length) return;
    state.activeIndex = index;
    const item = state.filtered[index];

    updateMockClocks();
    resetUpscaleUI(item);
    resetMobileCrop();
    el.lightbox.classList.remove("hidden");
    document.body.style.overflow = "hidden";

    el.lbSpinner.classList.remove("hidden");
    el.lbImage.style.opacity = "0.2";
    el.lbImage.onload = () => {
      el.lbSpinner.classList.add("hidden");
      el.lbImage.style.opacity = "1";
      applyMobileCropPreview();
    };
    el.lbImage.src = assetUrl(item.src);
    el.lbImage.alt = item.title;

    el.lbCounter.textContent = `${index + 1} / ${state.filtered.length}`;
    el.lbTitle.textContent = item.title;
    el.lbFilename.textContent = decodeURIComponent(item.src);
    el.lbDownload.href = assetUrl(item.src);
    el.lbDownload.download = item.filename;

    const badges = [...item.categories];
    if (item.pack && item.pack !== "Aesthetic Repo" && !badges.includes(item.pack)) badges.push(item.pack);
    if (item.theme && !badges.includes(item.theme)) badges.push(item.theme);
    el.lbCategories.innerHTML = badges
      .map((c) => `<span class="lb-cat-badge">${escapeHtml(c)}</span>`)
      .join("");

    el.lbResolution.textContent = `${item.width} × ${item.height}`;
    el.lbTier.textContent = item.tier;
    el.lbAspect.textContent = `${formatAspect(item.width, item.height)} (${item.orientation})`;
    el.lbFormatSize.textContent = `${item.format} · ${formatBytes(item.sizeBytes)}`;

    updateLightboxFavUI(item);
    el.copyRawUrlBtn.classList.toggle("hidden", !item.rawUrl);

    el.lbPalette.innerHTML = "";
    for (const hex of item.palette || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-btn";
      btn.title = `Copy ${hex}`;
      btn.innerHTML = `<span class="swatch-color" style="background:${hex}"></span><span>${hex.toUpperCase()}</span>`;
      btn.addEventListener("click", () => copyText(hex.toUpperCase(), `Copied ${hex.toUpperCase()}`));
      el.lbPalette.appendChild(btn);
    }

    el.lbTags.innerHTML = "";
    for (const tag of item.tags || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lb-tag";
      btn.textContent = `#${tag}`;
      btn.addEventListener("click", () => {
        closeLightbox();
        state.tag = tag;
        applyFilters();
      });
      el.lbTags.appendChild(btn);
    }

    setPreviewMode(state.previewMode);
  }

  function closeLightbox() {
    el.lightbox.classList.add("hidden");
    document.body.style.overflow = "";
    state.activeIndex = -1;
  }

  function navigateLightbox(delta) {
    if (state.activeIndex < 0 || state.filtered.length === 0) return;
    const next = (state.activeIndex + delta + state.filtered.length) % state.filtered.length;
    openLightbox(next);
  }

  function setPreviewMode(mode) {
    state.previewMode = mode;
    el.lbStage.dataset.mode = mode;
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    const item = state.filtered[state.activeIndex];
    const showMobileCrop = mode === "mobile" && item && item.format !== "GIF";
    el.lbMobileCropBar.classList.toggle("hidden", !showMobileCrop);
    applyMobileCropPreview();
    applyCleanZoom();
    updateCompareOverlay();
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      showToast("Clipboard unavailable");
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[ch]);
  }

  function bindEvents() {
    let searchTimer = null;
    el.searchInput.addEventListener("input", () => {
      state.query = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !state.query);
      el.searchKbd.classList.toggle("hidden", Boolean(state.query));
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applyFilters(), 140);
    });

    el.clearSearchBtn.addEventListener("click", () => {
      state.query = "";
      syncControlsFromState();
      applyFilters();
      el.searchInput.focus();
    });

    el.brandReset.addEventListener("click", (e) => {
      e.preventDefault();
      resetAllFilters();
    });

    el.resetFiltersBtn.addEventListener("click", resetAllFilters);
    el.emptyResetBtn.addEventListener("click", resetAllFilters);

    el.packFilter.addEventListener("change", () => {
      state.pack = el.packFilter.value;
      renderThemeOptions();
      applyFilters();
    });

    el.themeFilter.addEventListener("change", () => {
      state.theme = el.themeFilter.value;
      applyFilters();
    });

    el.tierFilter.addEventListener("change", () => {
      state.tier = el.tierFilter.value;
      applyFilters();
    });

    el.sortSelect.addEventListener("change", () => {
      state.sort = el.sortSelect.value;
      if (state.sort === "shuffle") {
        state.shuffleSeed = Math.floor(Math.random() * 100000);
      }
      applyFilters();
    });

    el.randomBtn.addEventListener("click", () => {
      if (state.filtered.length === 0) return;
      const randIdx = Math.floor(Math.random() * state.filtered.length);
      openLightbox(randIdx);
    });

    el.loadMoreBtn.addEventListener("click", () => appendBatch(PAGE_BATCH));
    el.loadAllBtn.addEventListener("click", () => appendBatch(state.filtered.length - state.renderedCount));

    el.lbClose.addEventListener("click", closeLightbox);
    el.lbBackdrop.addEventListener("click", closeLightbox);
    el.lbPrev.addEventListener("click", () => navigateLightbox(-1));
    el.lbNext.addEventListener("click", () => navigateLightbox(1));

    el.lbFavBtn.addEventListener("click", () => {
      const item = state.filtered[state.activeIndex];
      if (item) toggleFavorite(item);
    });

    el.copyRawUrlBtn.addEventListener("click", () => {
      const item = state.filtered[state.activeIndex];
      if (item && item.rawUrl) copyText(item.rawUrl, "Copied GitHub Raw URL");
    });

    el.copyPathBtn.addEventListener("click", () => {
      const item = state.filtered[state.activeIndex];
      if (item) copyText(decodeURIComponent(item.src), `Copied ${decodeURIComponent(item.src)}`);
    });

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => setPreviewMode(btn.dataset.mode));
    });

    el.upscaleBtn.addEventListener("click", handleUpscale);
    el.upscaleCompareBtn.addEventListener("click", () => {
      if (state.upscaled) applyUpscaledView(!state.upscaled.compare);
    });

    el.lbCompareSlider.addEventListener("input", () => {
      updateCompareClip();
    });

    document.querySelectorAll(".zoom-btn").forEach((btn) => {
      btn.addEventListener("click", () => setCleanZoom(Number(btn.dataset.zoom) || 1));
    });

    el.cropPanX.addEventListener("input", () => {
      state.mobileCrop.panX = Number(el.cropPanX.value) / 100;
      applyMobileCropPreview();
    });
    el.cropPanY.addEventListener("input", () => {
      state.mobileCrop.panY = Number(el.cropPanY.value) / 100;
      applyMobileCropPreview();
    });
    el.cropZoom.addEventListener("input", () => {
      state.mobileCrop.zoom = Number(el.cropZoom.value) / 100;
      el.cropZoomLabel.textContent = `${state.mobileCrop.zoom.toFixed(1)}x`;
      applyMobileCropPreview();
    });
    el.cropResetBtn.addEventListener("click", resetMobileCrop);
    el.mobileCropDownloadBtn.addEventListener("click", downloadMobileCropped);

    // Drag-to-pan in Lockscreen mode OR Clean zoomed mode, and divider dragging when zoomed
    let dragState = null;
    const compareDivider = el.lbCompareOverlay.querySelector(".compare-divider");
    if (compareDivider) {
      compareDivider.addEventListener("pointerdown", (e) => {
        if (state.previewMode !== "clean" || !state.upscaled?.compare) return;
        e.stopPropagation();
        dragState = { mode: "divider", id: e.pointerId };
        compareDivider.setPointerCapture(e.pointerId);
      });
      compareDivider.addEventListener("pointermove", (e) => {
        if (!dragState || dragState.mode !== "divider" || e.pointerId !== dragState.id) return;
        const rect = el.lbCanvas.getBoundingClientRect();
        const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 100));
        el.lbCompareSlider.value = String(Math.round(pct));
        updateCompareClip();
      });
      const endDiv = (e) => {
        if (dragState && dragState.mode === "divider" && e.pointerId === dragState.id) dragState = null;
      };
      compareDivider.addEventListener("pointerup", endDiv);
      compareDivider.addEventListener("pointercancel", endDiv);
    }

    el.lbCanvas.addEventListener("pointerdown", (e) => {
      if (state.previewMode === "mobile") {
        dragState = {
          mode: "mobile",
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          panX: state.mobileCrop.panX,
          panY: state.mobileCrop.panY,
        };
        el.lbCanvas.classList.add("dragging");
        el.lbCanvas.setPointerCapture(e.pointerId);
      } else if (state.previewMode === "clean" && state.cleanZoom.scale > 1) {
        dragState = {
          mode: "cleanZoom",
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          tx: state.cleanZoom.tx,
          ty: state.cleanZoom.ty,
        };
        el.lbCanvas.classList.add("dragging");
        el.lbCanvas.setPointerCapture(e.pointerId);
      }
    });
    el.lbCanvas.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      if (dragState.mode === "mobile") {
        const rect = el.lbCanvas.getBoundingClientRect();
        const dx = (e.clientX - dragState.startX) / Math.max(rect.width, 1);
        const dy = (e.clientY - dragState.startY) / Math.max(rect.height, 1);
        state.mobileCrop.panX = Math.max(0, Math.min(1, dragState.panX - dx * 0.7));
        state.mobileCrop.panY = Math.max(0, Math.min(1, dragState.panY - dy * 0.7));
        syncMobileCropSliders();
      } else if (dragState.mode === "cleanZoom") {
        state.cleanZoom.tx = dragState.tx + (e.clientX - dragState.startX);
        state.cleanZoom.ty = dragState.ty + (e.clientY - dragState.startY);
        applyCleanZoom();
      }
    });
    const endDrag = (e) => {
      if (!dragState || dragState.mode === "divider" || e.pointerId !== dragState.id) return;
      dragState = null;
      el.lbCanvas.classList.remove("dragging");
    };
    el.lbCanvas.addEventListener("pointerup", endDrag);
    el.lbCanvas.addEventListener("pointercancel", endDrag);

    document.addEventListener("keydown", (e) => {
      const inInput = document.activeElement === el.searchInput || document.activeElement?.tagName === "SELECT";
      if (e.key === "/" && !inInput && el.lightbox.classList.contains("hidden")) {
        e.preventDefault();
        el.searchInput.focus();
        return;
      }

      if (!el.lightbox.classList.contains("hidden")) {
        if (e.key === "Escape") closeLightbox();
        else if (e.key === "ArrowLeft") navigateLightbox(-1);
        else if (e.key === "ArrowRight") navigateLightbox(1);
        else if (e.key.toLowerCase() === "f") {
          const item = state.filtered[state.activeIndex];
          if (item) toggleFavorite(item);
        }
        return;
      }

      if (e.key.toLowerCase() === "r" && !inInput && state.filtered.length > 0) {
        const randIdx = Math.floor(Math.random() * state.filtered.length);
        openLightbox(randIdx);
      }
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const nextCols = getColumnCount();
        if (nextCols !== state.colCount && state.filtered.length > 0) {
          const shown = state.renderedCount;
          initMasonryColumns();
          state.renderedCount = 0;
          appendBatch(shown);
        }
      }, 150);
    });
  }

  async function loadCatalog() {
    if (window.__WALLPAPER_CATALOG__ && Array.isArray(window.__WALLPAPER_CATALOG__.wallpapers)) {
      return window.__WALLPAPER_CATALOG__;
    }
    const res = await fetch("data/wallpapers.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function detectCapabilities() {
    const host = window.location.hostname;
    const forceBrowser = new URLSearchParams(window.location.search).get("upscale") === "browser";
    if (forceBrowser || (host !== "127.0.0.1" && host !== "localhost")) {
      state.hasUpscaylServer = false;
      return;
    }
    try {
      const res = await fetch("/api/capabilities", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        state.hasUpscaylServer = Boolean(data.upscayl);
        if (!el.lightbox.classList.contains("hidden") && !state.upscaled) {
          el.upscaleStatus.textContent = state.hasUpscaylServer ? "Upscayl AI ready" : "EASU+RCAS Super-Res";
        }
      }
    } catch {
      state.hasUpscaylServer = false;
    }
  }

  async function init() {
    loadFavorites();
    renderColorStrip();
    bindEvents();
    detectCapabilities();

    try {
      const catalog = await loadCatalog();
      state.all = catalog.wallpapers || [];
      el.totalCountLabel.textContent = `${state.all.length} curated wallpapers`;
      renderPackOptions();
      renderThemeOptions();
      applyFilters();
    } catch (err) {
      console.error("Failed to load wallpaper catalog:", err);
      el.resultsSummary.textContent = "Could not load wallpaper catalog.";
      el.emptyState.classList.remove("hidden");
    }
  }

  init();
})();
