const STORAGE_SAVED = "dailypulse_saved_v1";
const STORAGE_THEME = "dailypulse_theme_v1";
const STORAGE_AUTOREAD = "dailypulse_autoread_v1";
const STORAGE_LAST_READ = "dailypulse_last_read_v1";
const STORAGE_SPEED = "dailypulse_speed_v1";
const STORAGE_QN_HIDDEN = "dailypulse_qn_hidden_v1";

const SPEED_OPTIONS = [1.0, 1.15, 1.25];

const state = {
  articles: [],
  categories: [],
  categoryLabels: {},
  activeCategory: "all",
  activeLang: "all",
  search: "",
  savedIds: new Set(JSON.parse(localStorage.getItem(STORAGE_SAVED) || "[]")),
  selectedArticle: null,
  autoRead: localStorage.getItem(STORAGE_AUTOREAD) === "true",
  lastReadId: localStorage.getItem(STORAGE_LAST_READ) || null,
  speed: parseFloat(localStorage.getItem(STORAGE_SPEED) || "1.0") || 1.0,
  qnHidden: localStorage.getItem(STORAGE_QN_HIDDEN) === "true",
};

const LOCAL_PIPER_BASE =
  window.location.port === "8765" ? "" : "http://127.0.0.1:8765";
const HEADLINE_GAP_MS = 1000;
const SKIP_DEBOUNCE_MS = 260;
const PREFETCH_AHEAD = 2;

const tts = {
  supported: "speechSynthesis" in window || typeof Audio !== "undefined",
  speechSupported: "speechSynthesis" in window,
  localReady: false,
  localSupportsEn: false,
  audio: null,
  audioUrl: null,
  queue: [],
  index: 0,
  sessionToken: 0,
  includeSummary: false,
  prefetched: new Map(),
  gapTimer: null,
  skipDebounceTimer: null,
  waitingGap: false,
  active: false,
  paused: false,
  pausedDuringGap: false,
};

const els = {
  lastUpdated: document.getElementById("last-updated"),
  tabs: document.getElementById("category-tabs"),
  grid: document.getElementById("articles-grid"),
  search: document.getElementById("search-input"),
  statusBanner: document.getElementById("status-banner"),
  themeToggle: document.getElementById("theme-toggle"),
  qnPanel: document.getElementById("quick-notes-panel"),
  qnSubtitle: document.getElementById("qn-subtitle"),
  qnList: document.getElementById("quick-notes-list"),
  qnListen: document.getElementById("qn-listen"),
  qnCopy: document.getElementById("qn-copy"),
  qnToggle: document.getElementById("qn-toggle"),
  modal: document.getElementById("deep-dive-modal"),
  modalBackdrop: document.getElementById("modal-backdrop"),
  modalClose: document.getElementById("modal-close"),
  modalBadges: document.getElementById("modal-badges"),
  modalTitle: document.getElementById("modal-title"),
  modalMeta: document.getElementById("modal-meta"),
  modalSummary: document.getElementById("modal-summary"),
  modalReadLink: document.getElementById("modal-read-link"),
  modalSpeakBtn: document.getElementById("modal-speak-btn"),
  modalContinueBtn: document.getElementById("modal-continue-btn"),
  modalSaveBtn: document.getElementById("modal-save-btn"),
  modalCorrobWrap: document.getElementById("modal-corroboration"),
  modalCorrobList: document.getElementById("modal-corrob-list"),
  modalDigLinks: document.getElementById("modal-dig-links"),
  ttsPlayAll: document.getElementById("tts-play-all"),
  ttsAutoToggle: document.getElementById("tts-auto-toggle"),
  ttsBar: document.getElementById("tts-bar"),
  ttsModeLabel: document.getElementById("tts-mode-label"),
  ttsNowPlaying: document.getElementById("tts-now-playing"),
  ttsFull: document.getElementById("tts-full"),
  ttsSpeed: document.getElementById("tts-speed"),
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
    const diffMs = Date.now() - d.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin >= 0 && diffMin < 60) {
      return diffMin <= 1 ? "Just now" : `${diffMin}m ago`;
    }
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr >= 1 && diffHr < 12) {
      return `${diffHr}h ago`;
    }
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
  if (state.activeCategory === "all" || state.activeCategory === "saved") {
    const catLabel = state.categoryLabels[article.category];
    if (catLabel) {
      parts.push(`<span class="badge cat">${catLabel}</span>`);
    }
  }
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
    parts.push(`<span class="badge">EEE / Tech</span>`);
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
      renderQuickNotes();
      renderArticles();
      updateTTSUI();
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

function getQuickNoteArticles(list) {
  if (!list.length) return [];
  const scored = [...list].sort((a, b) => {
    const tierScore = (x) =>
      (x.source_count > 1 ? 30 : 0) +
      (x.trust_tier === "official" ? 20 : 0) +
      (x.summary ? 10 : 0);
    const diff = tierScore(b) - tierScore(a);
    if (diff !== 0) return diff;
    return (b.published_at || "").localeCompare(a.published_at || "");
  });
  return scored.slice(0, 6);
}

function renderQuickNotes() {
  const list = getFilteredArticles();
  const notes = getQuickNoteArticles(list);
  if (!notes.length || state.activeCategory === "saved") {
    els.qnPanel.classList.add("hidden");
    return;
  }

  els.qnPanel.classList.remove("hidden");
  const catName =
    state.activeCategory === "all"
      ? "Top Highlights Across All Feeds"
      : `${state.categoryLabels[state.activeCategory] || ""} Highlights`;
  els.qnSubtitle.textContent = `${catName} (${notes.length})`;
  els.qnToggle.textContent = state.qnHidden ? "Show" : "Hide";
  els.qnList.classList.toggle("hidden", state.qnHidden);

  if (state.qnHidden) {
    els.qnList.innerHTML = "";
    return;
  }

  els.qnList.innerHTML = "";
  notes.forEach((article, idx) => {
    const li = document.createElement("li");
    li.className = "qn-item";
    const snippet = article.summary
      ? article.summary.split(/(?<=[.!?।])\s+/)[0]
      : `${article.source} · ${formatTime(article.published_at)}`;
    li.innerHTML = `
      <span class="qn-num">${idx + 1}.</span>
      <div class="qn-body">
        <strong></strong>
        <span></span>
      </div>
    `;
    li.querySelector(".qn-body strong").textContent = article.title;
    li.querySelector(".qn-body span").textContent = snippet;
    li.addEventListener("click", () => openModal(article));
    els.qnList.appendChild(li);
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
    const hasSummary = Boolean(article.summary && article.summary.trim());
    card.innerHTML = `
      <div class="badges">${buildBadges(article)}</div>
      <h2 class="card-title"></h2>
      ${hasSummary ? '<p class="card-summary"></p>' : ""}
      <div class="card-footer">
        <span></span>
        <div class="card-actions">
          <button class="play-mini" type="button" title="Play from here">▶ Play</button>
          <button class="save-mini ${isSaved ? "saved" : ""}" type="button">${isSaved ? "★ Saved" : "☆ Save"}</button>
        </div>
      </div>
    `;
    card.querySelector(".card-title").textContent = article.title;
    if (hasSummary) {
      card.querySelector(".card-summary").textContent = article.summary;
    }
    card.querySelector(".card-footer span").textContent = `${article.source} · ${formatTime(article.published_at)}`;

    const playBtn = card.querySelector(".play-mini");
    playBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      playFromArticle(article.id);
    });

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
  els.modalSummary.textContent = article.summary || "Open the original article below for full details.";
  els.modalReadLink.href = article.link;
  els.modalSpeakBtn.onclick = () => speakSingle(article);
  els.modalContinueBtn.onclick = () => {
    closeModal();
    playFromArticle(article.id);
  };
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
  if (article.category === "studies_eee") {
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

async function checkLocalTTS() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(`${LOCAL_PIPER_BASE}/api/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      tts.localReady = Boolean(data.ready);
      tts.localSupportsEn = Boolean(data.supports_en);
    }
  } catch {
    tts.localReady = false;
    tts.localSupportsEn = false;
  }
}

function getSpokenText(article) {
  return tts.includeSummary && article.summary
    ? `${article.title}. ${article.summary}`
    : article.title;
}

function getEffectiveLang(article, text) {
  if (/[\u0D00-\u0D7F]/.test(text || article.title || "")) {
    return "ml";
  }
  return "en";
}

function shouldUseLocalServer(lang) {
  if (!tts.localReady) return false;
  return lang === "ml" || tts.localSupportsEn;
}

function getEdgeRateString() {
  const pct = Math.round((state.speed - 1.0) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function clearGapTimer() {
  if (tts.gapTimer !== null) {
    clearTimeout(tts.gapTimer);
    tts.gapTimer = null;
  }
  tts.waitingGap = false;
}

function clearAudioPlayback() {
  if (tts.audio) {
    tts.audio.onended = null;
    tts.audio.onerror = null;
    tts.audio.pause();
    tts.audio = null;
  }
  tts.audioUrl = null;
}

function clearPrefetchCache() {
  for (const entry of tts.prefetched.values()) {
    if (entry.url) URL.revokeObjectURL(entry.url);
  }
  tts.prefetched.clear();
}

function evictOldPrefetch(currentIdx) {
  for (const [idx, entry] of tts.prefetched.entries()) {
    if (idx < currentIdx - 1) {
      if (entry.url) URL.revokeObjectURL(entry.url);
      tts.prefetched.delete(idx);
    }
  }
}

function prefetchIndex(idx) {
  if (!tts.active || idx < 0 || idx >= tts.queue.length) return;
  const article = tts.queue[idx];
  if (!article) return;
  const text = getSpokenText(article);
  const lang = getEffectiveLang(article, text);
  if (!shouldUseLocalServer(lang)) return;
  if (tts.prefetched.has(idx)) return;

  const entry = { url: null, promise: null };
  entry.promise = fetch(`${LOCAL_PIPER_BASE}/api/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, lang, rate: getEdgeRateString() }),
  }).then(async (res) => {
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (!tts.active || !tts.prefetched.has(idx)) {
      URL.revokeObjectURL(url);
      throw new Error("Playback stopped");
    }
    entry.url = url;
    return url;
  });
  entry.promise.catch(() => {});
  tts.prefetched.set(idx, entry);
}

function prefetchUpcoming(fromIdx) {
  evictOldPrefetch(fromIdx);
  for (let offset = 1; offset <= PREFETCH_AHEAD; offset += 1) {
    prefetchIndex(fromIdx + offset);
  }
}

function saveLastReadId(articleId) {
  state.lastReadId = articleId || null;
  if (articleId) {
    localStorage.setItem(STORAGE_LAST_READ, articleId);
  } else {
    localStorage.removeItem(STORAGE_LAST_READ);
  }
}

function getResumeIndex(list) {
  if (!state.lastReadId || !list.length) return 0;
  const found = list.findIndex((a) => a.id === state.lastReadId);
  return found >= 0 ? found : 0;
}

function playFromArticle(articleId) {
  const list = getFilteredArticles();
  if (!list.length) return;
  const idx = Math.max(0, list.findIndex((a) => a.id === articleId));
  speakQueue(list, idx, false);
}

function clearSkipDebounce() {
  if (tts.skipDebounceTimer !== null) {
    clearTimeout(tts.skipDebounceTimer);
    tts.skipDebounceTimer = null;
  }
}

function advanceAfterGap() {
  if (!tts.active) return;
  if (tts.index + 1 >= tts.queue.length) {
    if (!tts.includeSummary) {
      saveLastReadId(null);
    }
    stopSpeech();
    return;
  }
  clearGapTimer();
  tts.waitingGap = true;
  tts.gapTimer = setTimeout(() => {
    tts.gapTimer = null;
    tts.waitingGap = false;
    if (!tts.active || tts.paused) return;
    tts.index += 1;
    speakCurrentIndex();
  }, HEADLINE_GAP_MS);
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
  if (tts.active) {
    els.ttsPlayAll.textContent = "⏹ Stop";
  } else {
    const resumeIdx = getResumeIndex(getFilteredArticles());
    els.ttsPlayAll.textContent = resumeIdx > 0 ? `▶ Resume #${resumeIdx + 1}` : "🔊 Listen";
  }
  els.ttsBar.classList.toggle("hidden", !tts.active);
  els.ttsPause.textContent = tts.paused ? "▶" : "⏸";
  els.ttsSpeed.textContent = `${state.speed}x`;
  if (tts.active && tts.queue[tts.index]) {
    const current = tts.queue[tts.index];
    const effLang = getEffectiveLang(current, getSpokenText(current));
    els.ttsModeLabel.textContent =
      effLang === "ml" ? "🔊 Reading Brief · മലയാളം" : "🔊 Reading Brief · English";
    els.ttsNowPlaying.textContent = `${tts.index + 1}/${tts.queue.length}: ${current.title}`;
  }
  highlightSpeakingCard();
}

async function speakWithLocalAt(idx, token) {
  prefetchIndex(idx);
  const entry = tts.prefetched.get(idx);
  let url = entry && (entry.url || (await entry.promise));
  if (!url) {
    tts.prefetched.delete(idx);
    prefetchIndex(idx);
    const retryEntry = tts.prefetched.get(idx);
    url = retryEntry && (retryEntry.url || (await retryEntry.promise));
  }
  if (!url) throw new Error("Empty local audio URL");
  if (!tts.active || tts.index !== idx || token !== tts.sessionToken) return;

  clearAudioPlayback();
  tts.audioUrl = url;
  tts.audio = new Audio(url);
  tts.audio.onended = () => {
    if (token !== tts.sessionToken || !tts.active) return;
    advanceAfterGap();
  };
  tts.audio.onerror = () => {
    if (token !== tts.sessionToken || !tts.active) return;
    advanceAfterGap();
  };

  prefetchUpcoming(idx);
  await tts.audio.play();
}

async function speakCurrentIndex() {
  if (!tts.supported || !tts.active) return;
  clearGapTimer();
  if (tts.index < 0) tts.index = 0;
  if (tts.index >= tts.queue.length) {
    stopSpeech();
    return;
  }

  const idx = tts.index;
  const token = ++tts.sessionToken;
  if (tts.speechSupported) window.speechSynthesis.cancel();
  clearAudioPlayback();

  const article = tts.queue[idx];
  if (!tts.includeSummary) {
    saveLastReadId(article.id);
  }
  const text = getSpokenText(article);
  const lang = getEffectiveLang(article, text);
  tts.paused = false;
  updateTTSUI();

  if (!tts.localReady) {
    await checkLocalTTS();
  }

  if (shouldUseLocalServer(lang)) {
    try {
      await speakWithLocalAt(idx, token);
      return;
    } catch (err) {
      if (err && err.name === "NotAllowedError") {
        tts.paused = true;
        updateTTSUI();
        return;
      }
      console.warn("Local TTS failed, checking health:", err);
      await checkLocalTTS();
    }
  }

  if (token !== tts.sessionToken || !tts.active) return;
  prefetchUpcoming(idx);

  if (!tts.speechSupported) {
    advanceAfterGap();
    return;
  }

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang === "ml" ? "ml-IN" : "en-IN";
  const voice = pickVoice(lang);
  if (voice) utter.voice = voice;
  utter.rate = state.speed;

  utter.onend = () => {
    if (token !== tts.sessionToken || !tts.active) return;
    advanceAfterGap();
  };
  utter.onerror = () => {
    if (token !== tts.sessionToken || !tts.active) return;
    advanceAfterGap();
  };

  window.speechSynthesis.speak(utter);
}

async function speakQueue(articles, startIndex = 0, includeSummary = false) {
  if (!tts.supported || !articles.length) return;
  clearSkipDebounce();
  clearGapTimer();
  clearAudioPlayback();
  clearPrefetchCache();
  tts.sessionToken += 1;
  tts.queue = articles;
  tts.index = Math.max(0, Math.min(startIndex, articles.length - 1));
  tts.includeSummary = includeSummary;
  tts.active = true;
  tts.paused = false;
  tts.pausedDuringGap = false;
  if (!tts.localReady) {
    await checkLocalTTS();
  }
  if (!tts.active) return;
  speakCurrentIndex();
}

function speakSingle(article) {
  speakQueue([article], 0, true);
}

function stopSpeech() {
  clearSkipDebounce();
  clearGapTimer();
  tts.sessionToken += 1;
  if (tts.speechSupported) window.speechSynthesis.cancel();
  clearAudioPlayback();
  clearPrefetchCache();
  tts.active = false;
  tts.paused = false;
  tts.pausedDuringGap = false;
  tts.queue = [];
  tts.index = 0;
  updateTTSUI();
}

function togglePauseSpeech() {
  if (!tts.supported || !tts.active) return;
  if (tts.waitingGap) {
    clearGapTimer();
    tts.paused = true;
    tts.pausedDuringGap = true;
    updateTTSUI();
    return;
  }
  if (tts.paused && tts.pausedDuringGap) {
    tts.pausedDuringGap = false;
    tts.paused = false;
    tts.index += 1;
    speakCurrentIndex();
    return;
  }
  if (tts.audio) {
    if (tts.paused) {
      if (tts.audio.ended) {
        tts.index += 1;
        speakCurrentIndex();
        return;
      }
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

function jumpToStep(delta) {
  if (!tts.active || !tts.queue.length) return;
  const target = tts.index + delta;
  if (target < 0) {
    tts.index = 0;
  } else if (target >= tts.queue.length) {
    saveLastReadId(null);
    stopSpeech();
    return;
  } else {
    tts.index = target;
  }

  clearSkipDebounce();
  clearGapTimer();
  tts.sessionToken += 1;
  if (tts.speechSupported) window.speechSynthesis.cancel();
  clearAudioPlayback();
  tts.paused = false;
  tts.pausedDuringGap = false;

  const targetArticle = tts.queue[tts.index];
  if (targetArticle && !tts.includeSummary) {
    saveLastReadId(targetArticle.id);
  }
  updateTTSUI();
  prefetchUpcoming(tts.index - 1);

  tts.skipDebounceTimer = setTimeout(() => {
    tts.skipDebounceTimer = null;
    if (tts.active) speakCurrentIndex();
  }, SKIP_DEBOUNCE_MS);
}

function nextSpeech() {
  jumpToStep(1);
}

function prevSpeech() {
  jumpToStep(-1);
}

function cycleSpeed() {
  const curIdx = SPEED_OPTIONS.indexOf(state.speed);
  state.speed = SPEED_OPTIONS[(curIdx + 1) % SPEED_OPTIONS.length];
  localStorage.setItem(STORAGE_SPEED, String(state.speed));
  clearPrefetchCache();
  updateTTSUI();
  if (tts.active && !tts.paused) {
    speakCurrentIndex();
  }
}

async function copyQuickNotes() {
  const notes = getQuickNoteArticles(getFilteredArticles());
  if (!notes.length) return;
  const lines = notes.map((a, idx) => {
    const firstSentence = a.summary
      ? a.summary.split(/(?<=[.!?।])\s+/)[0]
      : a.source;
    return `${idx + 1}. ${a.title}\n   — ${firstSentence}\n   ${a.link}`;
  });
  const text = `DailyPulse Quick Notes\n\n${lines.join("\n\n")}`;
  try {
    await navigator.clipboard.writeText(text);
    const old = els.qnCopy.textContent;
    els.qnCopy.textContent = "✓ Copied";
    setTimeout(() => {
      els.qnCopy.textContent = old;
    }, 1500);
  } catch {
    // Clipboard blocked in non-secure context
  }
}

async function loadNews() {
  try {
    await checkLocalTTS();
    const res = await fetch("data/news.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.articles = data.articles || [];
    state.categories = data.categories || [];
    state.categoryLabels = {};
    for (const c of state.categories) {
      state.categoryLabels[c.id] = c.label;
    }
    els.lastUpdated.textContent = `Updated ${formatTime(data.generated_at)} · ${data.total_articles} stories`;
    renderTabs();
    renderQuickNotes();
    renderArticles();
    updateTTSUI();

    if (state.autoRead && tts.supported) {
      const list = getFilteredArticles();
      if (list.length) {
        speakQueue(list, getResumeIndex(list), false);
        const resumeOnGesture = () => {
          const isSpeaking =
            (tts.speechSupported && window.speechSynthesis.speaking) ||
            (tts.audio && !tts.audio.paused);
          if (state.autoRead && !isSpeaking && tts.active) {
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
      renderQuickNotes();
      renderArticles();
      updateTTSUI();
    });
  });

  els.search.addEventListener("input", (e) => {
    state.search = e.target.value;
    renderQuickNotes();
    renderArticles();
    updateTTSUI();
  });

  els.qnListen.addEventListener("click", () => {
    const notes = getQuickNoteArticles(getFilteredArticles());
    if (notes.length) speakQueue(notes, 0, false);
  });
  els.qnCopy.addEventListener("click", copyQuickNotes);
  els.qnToggle.addEventListener("click", () => {
    state.qnHidden = !state.qnHidden;
    localStorage.setItem(STORAGE_QN_HIDDEN, String(state.qnHidden));
    renderQuickNotes();
  });

  els.ttsPlayAll.addEventListener("click", () => {
    if (tts.active) {
      stopSpeech();
    } else {
      const list = getFilteredArticles();
      speakQueue(list, getResumeIndex(list), false);
    }
  });

  els.ttsAutoToggle.addEventListener("click", () => {
    state.autoRead = !state.autoRead;
    localStorage.setItem(STORAGE_AUTOREAD, String(state.autoRead));
    updateTTSUI();
  });

  els.ttsFull.addEventListener("click", () => {
    const current = tts.queue[tts.index];
    if (!current) return;
    openModal(current);
    speakSingle(current);
  });
  els.ttsSpeed.addEventListener("click", cycleSpeed);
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
  const isLocal =
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost";
  if (isLocal) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
  } else {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

initTheme();
initEvents();
loadNews();
