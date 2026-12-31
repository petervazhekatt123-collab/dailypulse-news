const STORAGE_SAVED = "dailypulse_saved_v1";
const STORAGE_THEME = "dailypulse_theme_v1";

const state = {
  articles: [],
  categories: [],
  activeCategory: "all",
  activeLang: "all",
  search: "",
  savedIds: new Set(JSON.parse(localStorage.getItem(STORAGE_SAVED) || "[]")),
  selectedArticle: null,
};

const els = {
  lastUpdated: document.getElementById("last-updated"),
  tabs: document.getElementById("category-tabs"),
  grid: document.getElementById("articles-grid"),
  search: document.getElementById("search-input"),
  statusBanner: document.getElementById("status-banner"),
  themeToggle: document.getElementById("theme-toggle"),
  modal: document.getElementById("deep-dive-modal"),
  modalBackdrop: document.getElementById("modal-backdrop"),
  modalClose: document.getElementById("modal-close"),
  modalBadges: document.getElementById("modal-badges"),
  modalTitle: document.getElementById("modal-title"),
  modalMeta: document.getElementById("modal-meta"),
  modalSummary: document.getElementById("modal-summary"),
  modalReadLink: document.getElementById("modal-read-link"),
  modalSaveBtn: document.getElementById("modal-save-btn"),
  modalCorrobWrap: document.getElementById("modal-corroboration"),
  modalCorrobList: document.getElementById("modal-corrob-list"),
  modalDigLinks: document.getElementById("modal-dig-links"),
};

function initTheme() {
  const saved = localStorage.getItem(STORAGE_THEME);
  if (saved === "light") {
    document.body.classList.add("light");
    els.themeToggle.textContent = "☀️";
  }
  els.themeToggle.addEventListener("click", () => {
    const isLight = document.body.classList.toggle("light");
    localStorage.setItem(STORAGE_THEME, isLight ? "light" : "dark");
    els.themeToggle.textContent = isLight ? "☀️" : "🌙";
  });
}

function formatTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-IN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function saveBookmarks() {
  localStorage.setItem(STORAGE_SAVED, JSON.stringify([...state.savedIds]));
}

function toggleSave(articleId) {
  if (state.savedIds.has(articleId)) {
    state.savedIds.delete(articleId);
  } else {
    state.savedIds.add(articleId);
  }
  saveBookmarks();
  renderArticles();
  if (state.selectedArticle && state.selectedArticle.id === articleId) {
    els.modalSaveBtn.textContent = state.savedIds.has(articleId) ? "Saved ★" : "Save ☆";
  }
}

function buildBadges(article) {
  const parts = [];
  parts.push(
    `<span class="badge ${article.lang === "ml" ? "ml" : ""}">${
      article.lang === "ml" ? "മലയാളം" : "EN"
    }</span>`
  );
  if (article.source_count > 1) {
    parts.push(
      `<span class="badge verified">✓ ${article.source_count} sources</span>`
    );
  }
  if (article.trust_tier === "official") {
    parts.push(`<span class="badge official">Official</span>`);
  } else if (article.trust_tier === "factcheck") {
    parts.push(`<span class="badge factcheck">Fact Check</span>`);
  } else if (article.trust_tier === "academic") {
    parts.push(`<span class="badge">ECE / Tech</span>`);
  }
  return parts.join("");
}

function renderTabs() {
  const tabs = [
    { id: "all", label: `All (${state.articles.length})` },
    ...state.categories.map((c) => ({
      id: c.id,
      label: `${c.label} (${c.count})`,
    })),
    { id: "saved", label: `Saved (${state.savedIds.size})` },
  ];

  els.tabs.innerHTML = tabs
    .map(
      (t) =>
        `<button class="tab-btn ${state.activeCategory === t.id ? "active" : ""}" data-cat="${t.id}" type="button">${t.label}</button>`
    )
    .join("");

  els.tabs.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeCategory = btn.dataset.cat;
      renderTabs();
      renderArticles();
    });
  });
}

function getFilteredArticles() {
  const q = state.search.trim().toLowerCase();
  return state.articles.filter((a) => {
    if (state.activeCategory === "saved") {
      if (!state.savedIds.has(a.id)) return false;
    } else if (state.activeCategory !== "all" && a.category !== state.activeCategory) {
      return false;
    }

    if (state.activeLang !== "all" && a.lang !== state.activeLang) {
      return false;
    }

    if (q) {
      const hay = `${a.title} ${a.summary} ${a.source}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderArticles() {
  const list = getFilteredArticles();
  if (!list.length) {
    els.grid.innerHTML = `<div class="card"><p class="card-summary">No stories match your current filter. Try switching language or category.</p></div>`;
    return;
  }

  els.grid.innerHTML = "";
  for (const article of list) {
    const card = document.createElement("article");
    card.className = "card";
    const isSaved = state.savedIds.has(article.id);
    card.innerHTML = `
      <div class="badges">${buildBadges(article)}</div>
      <h2 class="card-title"></h2>
      <p class="card-summary"></p>
      <div class="card-footer">
        <span></span>
        <button class="save-mini ${isSaved ? "saved" : ""}" type="button">${isSaved ? "★ Saved" : "☆ Save"}</button>
      </div>
    `;
    card.querySelector(".card-title").textContent = article.title;
    card.querySelector(".card-summary").textContent = article.summary;
    card.querySelector(".card-footer span").textContent = `${article.source} · ${formatTime(article.published_at)}`;

    const saveBtn = card.querySelector(".save-mini");
    saveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSave(article.id);
      renderTabs();
    });

    card.addEventListener("click", () => openModal(article));
    els.grid.appendChild(card);
  }
}

function openModal(article) {
  state.selectedArticle = article;
  els.modalBadges.innerHTML = buildBadges(article);
  els.modalTitle.textContent = article.title;
  els.modalMeta.textContent = `${article.source} · ${formatTime(article.published_at)}`;
  els.modalSummary.textContent = article.summary;
  els.modalReadLink.href = article.link;
  els.modalSaveBtn.textContent = state.savedIds.has(article.id) ? "Saved ★" : "Save ☆";
  els.modalSaveBtn.onclick = () => {
    toggleSave(article.id);
    renderTabs();
  };

  if (article.corroborated_by && article.corroborated_by.length > 0) {
    els.modalCorrobWrap.classList.remove("hidden");
    els.modalCorrobList.innerHTML = article.corroborated_by
      .map(
        (c) =>
          `<li><a href="${c.link}" target="_blank" rel="noopener noreferrer">${c.source}: ${c.title} ↗</a></li>`
      )
      .join("");
  } else {
    els.modalCorrobWrap.classList.add("hidden");
    els.modalCorrobList.innerHTML = "";
  }

  const encodedQuery = encodeURIComponent(article.title);
  const digLinks = [
    {
      label: "Wikipedia Search ↗",
      url: `https://en.wikipedia.org/w/index.php?search=${encodedQuery}`,
    },
    {
      label: "Google Scholar ↗",
      url: `https://scholar.google.com/scholar?q=${encodedQuery}`,
    },
  ];
  if (article.category === "studies_ece") {
    digLinks.unshift({
      label: "IEEE Xplore ↗",
      url: `https://ieeexplore.ieee.org/search/searchresult.jsp?queryText=${encodedQuery}`,
    });
  }
  els.modalDigLinks.innerHTML = digLinks
    .map(
      (d) =>
        `<a class="dig-link" href="${d.url}" target="_blank" rel="noopener noreferrer">${d.label}</a>`
    )
    .join("");

  els.modal.classList.remove("hidden");
}

function closeModal() {
  els.modal.classList.add("hidden");
  state.selectedArticle = null;
}

async function loadNews() {
  try {
    const res = await fetch("data/news.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.articles = data.articles || [];
    state.categories = data.categories || [];
    els.lastUpdated.textContent = `Updated ${formatTime(data.generated_at)} IST · ${data.total_articles} stories`;
    renderTabs();
    renderArticles();
  } catch (err) {
    els.statusBanner.classList.remove("hidden");
    els.statusBanner.textContent =
      "Could not fetch live news.json yet. Run scripts/fetch_news.py or check your connection.";
    els.lastUpdated.textContent = "Offline / No data";
  }
}

function initEvents() {
  document.querySelectorAll(".lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".lang-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.activeLang = btn.dataset.lang;
      renderArticles();
    });
  });

  els.search.addEventListener("input", (e) => {
    state.search = e.target.value;
    renderArticles();
  });

  els.modalBackdrop.addEventListener("click", closeModal);
  els.modalClose.addEventListener("click", closeModal);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

initTheme();
initEvents();
loadNews();
