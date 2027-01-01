const STORAGE_SAVED = "dailypulse_saved_v1";
const STORAGE_THEME = "dailypulse_theme_v1";
const STORAGE_AUTOREAD = "dailypulse_autoread_v1";

const state = {
  articles: [],
  categories: [],
  activeCategory: "all",
  activeLang: "all",
  search: "",
  savedIds: new Set(JSON.parse(localStorage.getItem(STORAGE_SAVED) || "[]")),
  selectedArticle: null,
  autoRead: localStorage.getItem(STORAGE_AUTOREAD) === "true",
};

const LOCAL_PIPER_BASE =
  window.location.port === "8765" ? "" : "http://127.0.0.1:8765";

const tts = {
  supported: "speechSynthesis" in window || typeof Audio !== "undefined",
  speechSupported: "speechSynthesis" in window,
  piperReady: false,
  audio: null,
  audioUrl: null,
  queue: [],
  index: 0,
  active: false,
  paused: false,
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
  modalSpeakBtn: document.getElementById("modal-speak-btn"),
  modalSaveBtn: document.getElementById("modal-save-btn"),
  modalCorrobWrap: document.getElementById("modal-corroboration"),
  modalCorrobList: document.getElementById("modal-corrob-list"),
  modalDigLinks: document.getElementById("modal-dig-links"),
  ttsPlayAll: document.getElementById("tts-play-all"),
  ttsAutoToggle: document.getElementById("tts-auto-toggle"),
  ttsBar: document.getElementById("tts-bar"),
  ttsNowPlaying: document.getElementById("tts-now-playing"),
  ttsPrev: document.getElementById("tts-prev"),
  ttsPause: document.getElementById("tts-pause"),
  ttsNext: document.getElementById("tts-next"),
  ttsStop: document.getElementById("tts-stop"),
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
    card.dataset.articleId = article.id;
    if (tts.active && tts.queue[tts.index] && tts.queue[tts.index].id === article.id) {
      card.classList.add("speaking");
    }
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
  els.modalSpeakBtn.onclick = () => speakSingle(article);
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

function pickVoice(lang) {
  if (!tts.speechSupported) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  if (lang === "ml") {
    return (
      voices.find((v) => v.lang.toLowerCase().startsWith("ml-in")) ||
      voices.find((v) => v.lang.toLowerCase().startsWith("ml")) ||
      null
    );
  }
  return (
    voices.find((v) => v.lang.toLowerCase() === "en-in") ||
    voices.find((v) => v.lang.toLowerCase().startsWith("en")) ||
    null
  );
}

async function checkLocalPiper() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(`${LOCAL_PIPER_BASE}/api/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      tts.piperReady = Boolean(data.ready);
    }
  } catch {
    tts.piperReady = false;
  }
}

function clearAudioPlayback() {
  if (tts.audio) {
    tts.audio.onended = null;
    tts.audio.onerror = null;
    tts.audio.pause();
    tts.audio = null;
  }
  if (tts.audioUrl) {
    URL.revokeObjectURL(tts.audioUrl);
    tts.audioUrl = null;
  }
}

function highlightSpeakingCard() {
  document.querySelectorAll(".card.speaking").forEach((el) => el.classList.remove("speaking"));
  const current = tts.queue[tts.index];
  if (!tts.active || !current) return;
  const card = document.querySelector(`.card[data-article-id="${current.id}"]`);
  if (card) {
    card.classList.add("speaking");
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function updateTTSUI() {
  if (!tts.supported) {
    els.ttsPlayAll.classList.add("hidden");
    els.ttsAutoToggle.classList.add("hidden");
    return;
  }
  els.ttsAutoToggle.textContent = state.autoRead ? "🔔" : "🔇";
  els.ttsAutoToggle.title = `Auto-read on open: ${state.autoRead ? "ON" : "OFF"}`;
  els.ttsPlayAll.classList.toggle("active", tts.active);
  els.ttsPlayAll.textContent = tts.active ? "⏹ Stop" : "🔊 Listen";
  els.ttsBar.classList.toggle("hidden", !tts.active);
  els.ttsPause.textContent = tts.paused ? "▶" : "⏸";
  if (tts.active && tts.queue[tts.index]) {
    els.ttsNowPlaying.textContent = `${tts.index + 1}/${tts.queue.length}: ${tts.queue[tts.index].title}`;
  }
  highlightSpeakingCard();
}

async function speakWithPiper(text) {
  const res = await fetch(`${LOCAL_PIPER_BASE}/api/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Piper HTTP ${res.status}`);
  const blob = await res.blob();
  if (!tts.active) return;
  clearAudioPlayback();
  tts.audioUrl = URL.createObjectURL(blob);
  tts.audio = new Audio(tts.audioUrl);
  tts.audio.onended = () => {
    if (!tts.active) return;
    tts.index += 1;
    speakCurrentIndex();
  };
  tts.audio.onerror = () => {
    if (!tts.active) return;
    tts.index += 1;
    speakCurrentIndex();
  };
  await tts.audio.play();
}

async function speakCurrentIndex() {
  if (!tts.supported || !tts.active) return;
  if (tts.index < 0) tts.index = 0;
  if (tts.index >= tts.queue.length) {
    stopSpeech();
    return;
  }

  if (tts.speechSupported) window.speechSynthesis.cancel();
  clearAudioPlayback();

  const article = tts.queue[tts.index];
  const text = `${article.title}. ${article.summary}`;
  tts.paused = false;
  updateTTSUI();

  if (article.lang === "ml" && tts.piperReady) {
    try {
      await speakWithPiper(text);
      return;
    } catch {
      tts.piperReady = false;
    }
  }

  if (!tts.speechSupported) {
    tts.index += 1;
    speakCurrentIndex();
    return;
  }

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = article.lang === "ml" ? "ml-IN" : "en-IN";
  const voice = pickVoice(article.lang);
  if (voice) utter.voice = voice;
  utter.rate = 1.0;

  utter.onend = () => {
    if (!tts.active) return;
    tts.index += 1;
    speakCurrentIndex();
  };
  utter.onerror = () => {
    if (!tts.active) return;
    tts.index += 1;
    speakCurrentIndex();
  };

  window.speechSynthesis.speak(utter);
}

function speakQueue(articles, startIndex = 0) {
  if (!tts.supported || !articles.length) return;
  tts.queue = articles;
  tts.index = startIndex;
  tts.active = true;
  tts.paused = false;
  speakCurrentIndex();
}

function speakSingle(article) {
  speakQueue([article], 0);
}

function stopSpeech() {
  if (tts.speechSupported) window.speechSynthesis.cancel();
  clearAudioPlayback();
  tts.active = false;
  tts.paused = false;
  tts.queue = [];
  tts.index = 0;
  updateTTSUI();
}

function togglePauseSpeech() {
  if (!tts.supported || !tts.active) return;
  if (tts.audio) {
    if (tts.paused) {
      tts.audio.play();
      tts.paused = false;
    } else {
      tts.audio.pause();
      tts.paused = true;
    }
    updateTTSUI();
    return;
  }
  if (!tts.speechSupported) return;
  if (tts.paused) {
    window.speechSynthesis.resume();
    tts.paused = false;
  } else {
    window.speechSynthesis.pause();
    tts.paused = true;
  }
  updateTTSUI();
}

function nextSpeech() {
  if (!tts.active) return;
  tts.index += 1;
  speakCurrentIndex();
}

function prevSpeech() {
  if (!tts.active) return;
  tts.index = Math.max(0, tts.index - 1);
  speakCurrentIndex();
}

async function loadNews() {
  try {
    await checkLocalPiper();
    const res = await fetch("data/news.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.articles = data.articles || [];
    state.categories = data.categories || [];
    els.lastUpdated.textContent = `Updated ${formatTime(data.generated_at)} IST · ${data.total_articles} stories`;
    renderTabs();
    renderArticles();
    updateTTSUI();

    if (state.autoRead && tts.supported) {
      const list = getFilteredArticles();
      if (list.length) {
        speakQueue(list, 0);
        // Fallback for browsers that block speechSynthesis until first user tap
        const resumeOnGesture = () => {
          if (state.autoRead && !window.speechSynthesis.speaking && tts.active) {
            speakCurrentIndex();
          }
        };
        document.addEventListener("pointerdown", resumeOnGesture, { once: true });
      }
    }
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

  els.ttsPlayAll.addEventListener("click", () => {
    if (tts.active) {
      stopSpeech();
    } else {
      speakQueue(getFilteredArticles(), 0);
    }
  });

  els.ttsAutoToggle.addEventListener("click", () => {
    state.autoRead = !state.autoRead;
    localStorage.setItem(STORAGE_AUTOREAD, String(state.autoRead));
    updateTTSUI();
  });

  els.ttsPrev.addEventListener("click", prevSpeech);
  els.ttsPause.addEventListener("click", togglePauseSpeech);
  els.ttsNext.addEventListener("click", nextSpeech);
  els.ttsStop.addEventListener("click", stopSpeech);

  if (tts.speechSupported) {
    window.speechSynthesis.onvoiceschanged = () => {};
  }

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
