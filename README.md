# Dip Finder

A private iPhone web app that tells you when stocks on your watchlist are trading **cheaper than usual**.
All prices are **end-of-day** (last market close), refreshed every weekday evening by GitHub Actions. Changing your watchlist or settings only saves the file; numbers update at the next scheduled run, or when you tap **Settings → Run data update now**.

## How it works
- `scripts/update.py` runs after the close (21:30 UTC: 4:30pm ET in winter, 5:30pm in summer), downloads 5 years of prices, computes statistics and alerts, and saves JSON into `data/`.
- The phone app (`index.html`, `app.js`, `style.css`) just reads those JSON files. It is hosted free on GitHub Pages.
- Alerts are pushed to your phone through the free **ntfy** app.

## 1. Test on your computer (VS Code)
1. Install [Python 3.12](https://www.python.org/downloads/) and [VS Code](https://code.visualstudio.com/), plus the **Live Server** extension in VS Code.
2. Open this folder in VS Code → Terminal → New Terminal, then run:
   ```
   pip install -r scripts/requirements.txt
   python scripts/update.py
   ```
   This fills `data/` with real numbers (no push is sent locally).
3. Right-click `index.html` → **Open with Live Server**. Use Chrome/Safari's mobile view (developer tools → device toolbar → iPhone) to preview.
   Adding stocks from the app needs the GitHub setup below; locally you can edit `data/watchlist.json` by hand and re-run step 2.

## 2. Put it on GitHub
1. Create a free account at github.com → **New repository** → name it `dip-finder` → **Public** → Create.
2. In VS Code: Source Control panel → **Publish to GitHub** (or follow the commands GitHub shows on the empty repo page).
3. Repo → **Settings → Pages** → Source: *Deploy from a branch* → Branch `main`, folder `/ (root)` → Save.
   Your app will be at `https://YOUR-USERNAME.github.io/dip-finder/` within a couple of minutes.
4. Repo → **Settings → Actions → General** → Workflow permissions → **Read and write** → Save.

## 3. Push notifications (ntfy)
1. Install **ntfy** from the App Store, tap **+**, and subscribe to a hard-to-guess topic like `dips-k3v9q2x7`. (Anyone who knows the name can read it, so make it random.)
2. Repo → **Settings → Secrets and variables → Actions → New repository secret** → Name `NTFY_TOPIC`, value = your topic name.

## 4. Token so the app can save your watchlist
1. GitHub → your avatar → **Settings → Developer settings → Fine-grained tokens → Generate new token**.
2. Repository access: *Only select repositories* → `dip-finder`. Permissions: **Contents: Read and write**, **Actions: Read and write**. Expiration: 1 year.
3. Copy the token. Open the app on your iPhone → **Settings → GitHub connection** → paste it → Save connection.

## 5. Install on iPhone
Open your app URL in **Safari** → Share button → **Add to Home Screen**. Then: Settings → **Run data update now** to get your first numbers.

## Look and feel
Settings → Appearance has five color schemes (Teal ledger, Midnight terminal, Graphite and amber, Navy broadsheet, Plum and mint), each with light and dark versions. "Match iPhone" follows your phone's dark mode.

## Alert rules (editable in the app)
| Setting | Default | Meaning |
|---|---|---|
| Tier 1 / 2 / 3 | z ≤ −1.5 / −2.0 / −2.5 | How unusually far below the reference the price is, for this stock |
| Re-arm | z > −1.0 | Signal resets so a future dip can alert again |
| Strong | RSI(14) ≤ 30 | The drop happened fast |
| Signals | 50, 100, 200-day avg, 52-week high | 20-day is shown but off for alerts |

**Labels** count how many of your selected signals are at alert level: **No discount** (none), **Mild** (only some), **Broad** (2 or more and at least half), **Full** (all, with 3 or more selected). The tier shows depth.

Updates ignore today's price until 4:15pm New York time, so a manual run during market hours uses the previous close.

You only get an alert when a stock reaches a **new, deeper** tier. The nightly push groups everything into one message.

## Files
```
index.html, style.css, app.js   phone app
manifest.webmanifest, sw.js     home-screen install + offline cache
icons/                          app icons
data/watchlist.json             your stocks (edit in app or by hand)
data/settings.json              alert rules
data/*.json, data/stocks/       written by the nightly job; don't edit
scripts/update.py               data + statistics + alerts + push
.github/workflows/nightly.yml   schedule (weekdays 21:30 UTC)
```

*Not financial advice. "Cheaper than usual" is a prompt to research, not a signal to buy.*