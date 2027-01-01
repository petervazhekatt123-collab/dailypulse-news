# DailyPulse — Bilingual EEE, Kerala & World Brief

A zero-cost, API-key-free daily news & engineering briefing Progressive Web App (PWA) built for **mobile phones** and **GitHub Pages**.

## Features
- **Bilingual (English + Malayalam):** Filter by `All`, `EN`, or `മലയാളം`.
- **Tailored Categories:**
  - **EEE & Studies:** IEEE Spectrum, Hackaday, Electronics Weekly, arXiv (`eess.SY`), Power Electronics / EV / Smart Grid / Renewable Energy, KSEB & KTU updates.
  - **Jobs & Current Affairs:** Indian Railways / RRB (JE, ALP, NTPC), KSEB (Sub Engineer / Assistant Engineer / Recruitment), Kerala PSC, SSC JE, GATE/PSU (ISRO, DRDO, BHEL), and exam-focused Current Affairs (English + Malayalam).
  - **Local:** **Nilambur** and **Kottayam** (English + Malayalam).
  - **Kerala:** State news & KTU / Kerala engineering updates.
  - **India:** National news + official PIB releases.
  - **World:** BBC, Al Jazeera, and global headlines.
  - **Fact Check:** BOOM Live, Alt News, and PIB Fact Check.
- **No Expiring APIs:** Uses open RSS/Atom feeds with **extractive lead-sentence summarization** (headline + first 2–3 sentences directly from the publisher).
- **Cross-Source Corroboration & Deep Dives:** Groups matching stories across outlets and provides one-tap links to original articles, Wikipedia, Google Scholar, and IEEE Xplore.
- **Automated Schedule:** GitHub Actions refreshes `docs/data/news.json` twice daily at **4:00 AM IST** and **6:00 PM IST**.

## Setup on GitHub (Free Hosting)

1. Push this folder to a GitHub repository.
2. In your GitHub repo, go to **Settings → Pages**:
   - **Source:** Deploy from a branch
   - **Branch:** `main` / `/docs`
3. Go to **Actions → DailyPulse News Refresh → Run workflow** to trigger your first live update (it will also run automatically at **4:00 AM IST** and **6:00 PM IST**).
4. Open your GitHub Pages URL on your phone and tap **Add to Home Screen** to install it as a mobile app.

## Local Development

```powershell
py -m pip install -r requirements.txt
py -m unittest discover -s tests
py scripts/fetch_news.py
py -m http.server 8000 --directory docs
```
