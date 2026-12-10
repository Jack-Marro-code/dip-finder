"""
Dip Finder nightly job.
Runs after market close (GitHub Actions). For every ticker in data/watchlist.json it:
  1. downloads 5 years of daily closes (yfinance, end-of-day)
  2. computes moving averages, z-scores, percentiles, RSI, volatility, skew, kurtosis
  3. checks alert tiers, dedupes with alert_state.json, writes alerts.json
  4. sends one grouped push notification through ntfy (if NTFY_TOPIC is set)
Run locally with:  python scripts/update.py
"""
import json, math, os
from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo
import numpy as np
import pandas as pd
import requests
import yfinance as yf

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
SIGNAL_NAMES = {"ma20": "20-day avg", "ma50": "50-day avg", "ma30": "30-day avg", "ma100": "100-day avg",
                "ma200": "200-day avg", "hi52": "52-week high"}


def load(name, default):
    try:
        with open(os.path.join(DATA, name)) as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def save(name, obj):
    path = os.path.join(DATA, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, separators=(",", ":"))


def r(x, n=2):
    """Round for JSON; NaN/inf become null."""
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else round(x, n)


# ---------- settings ----------
S = {"tiers": [-1.5, -2.0, -2.5], "rearm": -1.0, "rsiStrong": 30,
     "signals": ["ma50", "ma100", "ma200", "hi52"], "notify": "all"}
S.update(load("settings.json", {}))
TIERS = sorted(S["tiers"], reverse=True)          # e.g. [-1.5, -2.0, -2.5]


def finished_days(c, now=None):
    """Drop today's price until the market has closed (4:15pm New York, allowing for late data)."""
    now = now or datetime.now(ZoneInfo("America/New_York"))
    if len(c) and c.index[-1].date() == now.date() and now.time() < time(16, 15):
        return c.iloc[:-1]
    return c


def closes(symbol, period="5y"):
    return finished_days(yf.Ticker(symbol).history(period=period, auto_adjust=True)["Close"].dropna())


def rsi(c, n=14):
    """Wilder's RSI: average up-move vs average down-move over n days, scaled 0-100."""
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn)


def zinfo(gap, window):
    """z = (today's gap - average gap) / standard deviation of gap, over `window` days."""
    g = gap.dropna().iloc[-window:]
    m, s = g.mean(), g.std()
    z = (g.iloc[-1] - m) / s if s and s > 0 else 0.0
    return {"gap": r(g.iloc[-1]), "gMean": r(m), "gStd": r(s), "z": r(z), "days": int(len(g))}


def context(n_fired, n_enabled):
    """Label by how many of your signals are at alert level (depth is shown separately as the tier)."""
    if n_fired == 0:
        return "No discount", "None of your signals are unusually low."
    if n_fired == n_enabled and n_enabled >= 3:
        return "Full discount", "Cheaper than usual on every measure you track."
    if n_fired >= 2 and n_fired * 2 >= n_enabled:
        return "Broad discount", "Cheaper than usual on at least half of your measures."
    return "Mild discount", "Cheaper than usual on only some of your measures."


WINDOWS = {"1M": 21, "3M": 63, "6M": 126, "1Y": 252, "5Y": 1260}
RET_PERIODS = {"1W": 5, "1M": 21, "3M": 63, "6M": 126, "1Y": 252}


def zseries(x, window=252):
    """Rolling z-score: each day compared with the `window` days before it."""
    m, s = x.rolling(window, min_periods=60).mean(), x.rolling(window, min_periods=60).std()
    return ((x - m) / s).replace([np.inf, -np.inf], np.nan).dropna()


def rarity(series):
    """Share of days in the last 5 years at or below today's value. Smaller = rarer."""
    s = series.dropna().iloc[-1260:]
    return r((s <= s.iloc[-1]).mean() * 100, 1) if len(s) else None


def hist(series, bins, rng=None):
    counts, edges = np.histogram(series.dropna(), bins=bins, range=rng)
    return {"edges": [r(e) for e in edges], "counts": [int(x) for x in counts]}


def period_returns(c):
    out = {k: r((c.iloc[-1] / c.iloc[-n - 1] - 1) * 100) for k, n in RET_PERIODS.items() if len(c) > n}
    prior = c[c.index.year < c.index[-1].year]
    if len(prior):
        out["YTD"] = r((c.iloc[-1] / prior.iloc[-1] - 1) * 100)
    return out


def analyze(c, spx_c=None):
    y = c.iloc[-252:]                     # last ~1 year of trading days
    p, prev = c.iloc[-1], c.iloc[-2]
    ry = c.pct_change().dropna() * 100
    ry1 = ry.iloc[-252:]

    sig = {}
    for n in (20, 30, 50, 100, 200):
        ma = c.rolling(n).mean()
        gap = (c / ma - 1) * 100
        zs = zseries(gap)
        sig[f"ma{n}"] = {"ref": r(ma.iloc[-1]), **zinfo(gap, 252), "rarity": rarity(zs),
                         "hist": hist(zs.iloc[-1260:].clip(-4, 4), 32, (-4, 4))}
    hi = c.rolling(252, min_periods=20).max()
    drop = (c / hi - 1) * 100
    sig["hi52"] = {"ref": r(hi.iloc[-1]), **zinfo(drop, 1260), "rarity": rarity(drop),
                   "hist": hist(drop.iloc[-1260:], 30)}
    pz = zseries(c)
    y1 = {"z": r((p - y.mean()) / y.std()), "rarity": rarity(pz), "hist": hist(pz.iloc[-1260:].clip(-4, 4), 32, (-4, 4))}

    windows = {}
    for k, n in WINDOWS.items():
        w = c.iloc[-n:]
        windows[k] = {"pct": r((w < p).mean() * 100, 1), "below": int((w < p).sum()), "n": int(len(w)),
                      "lo": r(w.min()), "hi": r(w.max())}

    tail = c.iloc[-1260:]
    chart = {"d": [d.strftime("%Y-%m-%d") for d in tail.index], "c": [r(x) for x in tail]}
    for n in (20, 30, 50, 100, 200):
        chart[f"m{n}"] = [r(x) for x in c.rolling(n).mean().iloc[-1260:]]

    return {
        "price": r(p), "prev": r(prev), "chg": r(p - prev), "chgPct": r((p / prev - 1) * 100),
        "asof": c.index[-1].strftime("%b %d, %Y"),
        "hi52": r(y.max()), "lo52": r(y.min()), "mean52": r(y.mean()), "median52": r(y.median()),
        "std52": r(y.std()), "zPrice": y1["z"], "y1": y1,
        "pctile": windows["1Y"]["pct"], "nDays": int(len(y)), "windows": windows,
        "rsi": r(rsi(c).iloc[-1], 1),
        "avgUp": r(ry1[ry1 > 0].mean()), "avgDn": r(ry1[ry1 < 0].mean()),
        "vol": r(ry1.std() * math.sqrt(252), 1), "dailyStd": r(ry1.std()),
        "skew": r(ry1.skew()), "kurt": r(ry1.kurt()), "ret1d": r(ry1.iloc[-1]),
        "retRarity": r((ry1 <= ry1.iloc[-1]).mean() * 100, 1),
        "returns": period_returns(c), "spxReturns": period_returns(spx_c) if spx_c is not None else {},
        "sig": sig, "priceHist": hist(y, 24), "retHist": hist(ry1, 24), "chart": chart,
    }


def market():
    out, spx, spx_c = {}, None, None
    for name, sym in {"S&P 500": "^GSPC", "Nasdaq": "^IXIC", "Dow": "^DJI"}.items():
        try:
            c = closes(sym, "2y")
            out[name] = {"price": r(c.iloc[-1]), "chgPct": r((c.iloc[-1] / c.iloc[-2] - 1) * 100),
                         "asof": c.index[-1].strftime("%b %d, %Y")}
            if name == "S&P 500":
                spx_c = c
                spx = {"chgPct": out[name]["chgPct"],
                       "vs50": r((c.iloc[-1] / c.rolling(50).mean().iloc[-1] - 1) * 100)}
        except Exception as e:
            print("index failed", sym, e)
    save("indexes.json", out)
    return spx, spx_c


def ticker_list():
    """All US tickers + names from the SEC, used for search autocomplete."""
    try:
        res = requests.get("https://www.sec.gov/files/company_tickers.json",
                           headers={"User-Agent": "DipFinder personal app (github actions)"}, timeout=30)
        rows = sorted({(v["ticker"], v["title"]) for v in res.json().values()})
        save("tickers.json", [[t, n] for t, n in rows])
    except Exception as e:
        print("ticker list failed", e)


def notify(new_alerts, summary):
    topic = os.environ.get("NTFY_TOPIC")
    mode = S.get("notify", "all")
    keep = [a for a in new_alerts if mode == "all" or (mode == "tier2" and a["tier"] >= 2)
            or (mode == "strong" and a["strong"])]
    if not topic or not keep:
        return
    # One line per stock, deepest discount first.
    tickers = sorted({a["ticker"] for a in keep}, key=lambda t: (-summary[t]["maxTier"], t))
    lines = []
    for t in tickers[:8]:
        x = summary[t]
        fast = ", fast drop" if x["strong"] else ""
        lines.append(f"{t} ${x['price']:,.2f} ({x['chgPct']:+.1f}%): {x['label']}, Tier {x['maxTier']}{fast}")
    if len(tickers) > 8:
        lines.append(f"+{len(tickers) - 8} more in the app")
    high = any(a["tier"] >= 3 or a["strong"] for a in keep)
    title = f"{len(tickers)} new discount alert{'s' if len(tickers) > 1 else ''}"
    requests.post(f"https://ntfy.sh/{topic}", data="\n".join(lines).encode("utf-8"), timeout=20, headers={
        "Title": title, "Priority": "high" if high else "default",
        "Tags": "chart_with_downwards_trend", "Click": os.environ.get("APP_URL", "")})


def main():
    watch = [w["t"] for w in load("watchlist.json", {"tickers": []})["tickers"]]
    names = {w["t"]: w.get("n", "") for w in load("watchlist.json", {"tickers": []})["tickers"]}
    state, alerts = load("alert_state.json", {}), load("alerts.json", [])
    known = {a["id"] for a in alerts}
    spx, spx_c = market()
    if not os.path.exists(os.path.join(DATA, "tickers.json")) or pd.Timestamp.today().weekday() == 0:
        ticker_list()

    summary, new = {}, []
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")   # the app shows this in your local time
    for t in watch:
        try:
            c = closes(t)
            if len(c) < 210:
                print("not enough history", t)
                continue
            a = analyze(c, spx_c)
        except Exception as e:
            print("failed", t, e)
            continue
        enabled = [k for k in S["signals"] if k in a["sig"]]
        fired = [k for k in enabled if a["sig"][k]["z"] is not None and a["sig"][k]["z"] <= TIERS[0]]
        label, desc = context(len(fired), len(enabled))
        strong = a["rsi"] is not None and a["rsi"] <= S["rsiStrong"]
        mkt = ""
        if spx:
            mkt = (f" Market: S&P 500 {spx['chgPct']:+.1f}% today and "
                   f"{'also below' if spx['vs50'] < 0 else 'above'} its 50-day avg"
                   f"{' (market-wide weakness)' if spx['vs50'] < 0 else ' (stock-specific dip)'}.")
        a.update(name=names.get(t, ""), fired=fired, label=label, labelDesc=desc, strong=strong, market=mkt.strip(), updated=now)
        st = state.setdefault(t, {})
        levels = {}
        for k in enabled:
            z = a["sig"][k]["z"]
            if z is None:
                continue
            lvl = sum(z <= x for x in TIERS)
            levels[k] = lvl
            if z > S["rearm"]:
                st[k] = 0                                  # recovered: re-arm
            elif lvl > st.get(k, 0):
                st[k] = lvl                                # new, deeper tier: alert
                aid = f"{c.index[-1].date()}-{t}-{k}-{lvl}"
                if aid not in known:
                    new.append({"id": aid, "at": now, "date": c.index[-1].strftime("%Y-%m-%d"), "ticker": t,
                                "signal": k, "tier": lvl, "z": a["sig"][k]["z"], "gapPct": a["sig"][k]["gap"],
                                "strong": strong, "rsi": a["rsi"], "label": label,
                                "ctx": f"{label}: {len(fired)} of {len(enabled)} signals at alert level.{mkt}"})
        a["maxTier"] = max(levels.values(), default=0)
        save(f"stocks/{t}.json", a)
        summary[t] = {k: a[k] for k in ("name", "price", "chg", "chgPct", "asof", "maxTier", "strong", "label")}

    asof = next(iter(summary.values()))["asof"] if summary else None
    save("summary.json", {"asof": asof, "updated": now, "stocks": summary})
    save("alert_state.json", state)
    save("alerts.json", (new + alerts)[:3000])
    print(f"{len(summary)} stocks updated, {len(new)} new alerts")
    notify(new, summary)


if __name__ == "__main__":
    main()