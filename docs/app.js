const STORAGE_SAVED = "dailypulse_saved_v1";
const STORAGE_THEME = "dailypulse_theme_v1";
const STORAGE_AUTOREAD = "dailypulse_autoread_v1";
const STORAGE_LAST_READ = "dailypulse_last_read_v1";

const state = {
  articles: [],
  categories: [],
  activeCategory: "all",
  activeLang: "all",
  search: "",
  savedIds: new Set(JSON.parse(localStorage.getItem(STORAGE_SAVED) || "[]")),
  selectedArticle: null,
  autoRead: localStorage.getItem(STORAGE_AUTOREAD) === "true",
  lastReadId: localStorage.getItem(STORAGE_LAST_READ) || null,
};

const LOCAL_PIPER_BASE =
  window.location.port === "8765" ? "" : "http://127.0.0.1:8765";
const HEADLINE_GAP_MS = 1000;
const SKIP_DEBOUNCE_MS = 260;
const PREFETCH_AHEAD = 2;

const tts = {
  supported: "speechSynthesis" in window || typeof Audio !== "undefined",
  speechSupported: "speechSynthesis" in window,
  piperReady: false,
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
        <div class="card-actions">
          <button class="play-mini" type="button" title="Play from here">▶ Play</button>
          <button class="save-mini ${isSaved ? "saved" : ""}" type="button">${isSaved ? "★ Saved" : "☆ Save"}</button>
        </div>
      </div>
    `;
    card.querySelector(".card-title").textContent = article.title;
    card.querySelector(".card-summary").textContent = article.summary;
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
  els.modalSummary.textContent = article.summary;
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

function getSpokenText(article) {
  return tts.includeSummary
    ? `${article.title}. ${article.summary}`
    : article.title;
}

function getEffectiveLang(article, text) {
  if (/[\u0D00-\u0D7F]/.test(text || article.title || "")) {
    return "ml";
  }
  return "en";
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

function prefetchPiperIndex(idx) {
  if (!tts.active || !tts.piperReady) return;
  if (idx < 0 || idx >= tts.queue.length) return;
  const article = tts.queue[idx];
  const text = article ? getSpokenText(article) : "";
  if (!article || getEffectiveLang(article, text) !== "ml") return;
  if (tts.prefetched.has(idx)) return;

  const entry = { url: null, promise: null };
  entry.promise = fetch(`${LOCAL_PIPER_BASE}/api/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  }).then(async (res) => {
    if (!res.ok) throw new Error(`Piper HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (!tts.active || !tts.prefetched.has(idx)) {
      URL.revokeObjectURL(url);
      throw new Error("Playback stopped");
    }
    entry.url = url;
    return url;
  });
  // Prevent unhandled rejection warnings during background lookahead
  entry.promise.catch(() => {});
  tts.prefetched.set(idx, entry);
}

function prefetchUpcoming(fromIdx) {
  evictOldPrefetch(fromIdx);
  for (let offset = 1; offset <= PREFETCH_AHEAD; offset += 1) {
    prefetchPiperIndex(fromIdx + offset);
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
    saveLastReadId(null);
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
  if (tts.active && tts.queue[tts.index]) {
    els.ttsNowPlaying.textContent = `${tts.index + 1}/${tts.queue.length}: ${tts.queue[tts.index].title}`;
  }
  highlightSpeakingCard();
}

async function speakWithPiperAt(idx, token) {
  prefetchPiperIndex(idx);
  const entry = tts.prefetched.get(idx);
  let url = entry && (entry.url || (await entry.promise));
  if (!url) {
    tts.prefetched.delete(idx);
    prefetchPiperIndex(idx);
    const retryEntry = tts.prefetched.get(idx);
    url = retryEntry && (retryEntry.url || (await retryEntry.promise));
  }
  if (!url) throw new Error("Empty Piper URL");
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

  // Start synthesizing the next headlines into RAM while this one plays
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

  if (lang === "ml") {
    if (!tts.piperReady) {
      await checkLocalPiper();
    }
    if (tts.piperReady) {
      try {
        await speakWithPiperAt(idx, token);
        return;
      } catch {
        // Re-check health instead of permanently disabling Malayalam voice
        await checkLocalPiper();
      }
    }
  }

  if (token !== tts.sessionToken || !tts.active) return;

  // Also prefetch upcoming Malayalam headlines if queue mixes EN & ML
  prefetchUpcoming(idx);

  if (!tts.speechSupported) {
    advanceAfterGap();
    return;
  }

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang === "ml" ? "ml-IN" : "en-IN";
  const voice = pickVoice(lang);
  if (voice) utter.voice = voice;
  utter.rate = 1.0;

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
  if (!tts.piperReady) {
    await checkLocalPiper();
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

  // Stop any playing audio immediately without advancing extra items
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

  // Debounce playback so rapid Next/Prev clicks skip cleanly without playing snippets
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
        speakQueue(list, getResumeIndex(list), false);
        // Fallback for browsers that block speechSynthesis until first user tap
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
      renderArticles();
      updateTTSUI();
    });
  });

  els.search.addEventListener("input", (e) => {
    state.search = e.target.value;
    renderArticles();
    updateTTSUI();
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
