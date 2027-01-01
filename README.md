# DailyPulse — Current Affairs, EEE, Kerala & World Brief

A zero-cost, API-key-free daily news & current affairs Progressive Web App (PWA) built for **mobile phones** and **GitHub Pages**, with optional local neural voice reading on Windows.

## Features
- **⚡ Quick Notes Panel:** Highlights top corroborated & key stories for your current view, with **1-tap Listen** and **📋 Copy** to share/save notes.
- **Bilingual (English + Malayalam):** Filter by `All`, `EN`, or `മലയാളം` (auto-detected per headline script).
- **Tailored Categories:**
  - **EEE & Studies:** IEEE Spectrum, The Hindu Sci-Tech / Energy, Electronics Weekly, Hackaday, arXiv (`eess.SY`), Power/EV/Smart Grid, KSEB & KTU updates.
  - **Jobs & Current Affairs:** Indian Railways / RRB (JE, ALP, NTPC), KSEB recruitment, Kerala PSC, SSC JE, GATE/PSU, LiveMint/Hindu Economy, and exam-focused Current Affairs (EN + ML).
  - **Local:** **Nilambur** and **Kottayam** (English + Malayalam).
  - **Kerala:** The Hindu Kerala, Asianet News, Twentyfour News, New Indian Express, and KTU updates.
  - **India & World:** The Hindu, NDTV India, Indian Express, Asianet India, official PIB releases, BBC News, and Al Jazeera.
  - **Fact Check:** Alt News, BOOM Live, and PIB Fact Check.
- **Real Lead Summaries (No Expiring APIs):** Resolves Google News links and extracts clean 2–3 sentence publisher summaries while filtering paywall/newsletter boilerplate and deduplicating repeated headlines across outlets and categories.
- **Bilingual Voice Reader:** Reads headlines with a 1-second gap, `1.0x / 1.15x / 1.25x` speed, RAM lookahead prefetching, resume-from-last-read, per-card `▶ Play`, and automatic English/Malayalam voice switching (`en-IN-NeerjaNeural` + `ml-IN-SobhanaNeural` locally via `local_tts_server.py`, or native browser speech on mobile).
- **Automated Schedule:** GitHub Actions refreshes `docs/data/news.json` twice daily at **4:00 AM IST** and **6:00 PM IST**.

## Setup on GitHub (Free Hosting)

1. Push this folder to a GitHub repository.
2. In your GitHub repo, go to **Settings → Pages**:
   - **Source:** Deploy from a branch
   - **Branch:** `main` / `/docs`
3. Go to **Actions → DailyPulse News Refresh → Run workflow** to trigger an immediate update (scheduled automatically at **4:00 AM IST** and **6:00 PM IST**).
4. Open your GitHub Pages URL on your phone and tap **Add to Home Screen** to install it as a mobile app.

## Local Laptop Setup (With Bilingual Neural Voice)

```powershell
py -m pip install -r requirements.txt -r requirements-voice.txt
py -m unittest discover -s tests -v
py scripts/fetch_news.py
```

Double-click **`Start-DailyPulse-Voice.bat`** (or run `py scripts/local_tts_server.py`) to open `http://127.0.0.1:8765` with English & Malayalam neural voice support.
