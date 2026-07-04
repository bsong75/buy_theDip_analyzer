# Stock Analyzer

Dashboard that pulls the latest data for a set of tickers (via Yahoo Finance) and
turns it into buy/wait verdicts. Each stock gets a tile of valuation, trend,
quality, and momentum metrics with **BUY** / **Meh** badges driven by tunable
rules; a spotlight panel explains how to read the selected ticker; and a separate
trend-following section handles commodity vehicles where the value rules don't
apply.

- **Backend:** Python / FastAPI / yfinance (`backend/`)
- **Frontend:** React / Vite (`frontend/`)

## How it works

```mermaid
flowchart LR
    subgraph browser [Browser]
        UI["React dashboard<br/>chart · spotlight · tiles · trend trades"]
    end

    subgraph docker [Docker Compose]
        FE["nginx frontend<br/>:5173"]
        BE["FastAPI backend<br/>:8000"]
        CACHE[("in-memory cache<br/>10 min per symbol")]
    end

    YF[("Yahoo Finance")]

    UI -- "/api/stocks<br/>/api/history" --> FE
    FE -- "proxy /api" --> BE
    BE <--> CACHE
    BE -- "10y daily closes + volume" --> YF
    BE -- "fundamentals (quote summary)" --> YF
    BE -- "annual statements (ROIC)" --> YF

    BE -- "metrics + badges data" --> UI
    UI -- "BUY_RULES applied client-side<br/>badges · tallies · interpretation" --> UI
```

One price-history fetch per symbol feeds everything — the chart, the moving
averages, RSI, volume ratio, and the 52-week distances — so adding features
hasn't added Yahoo calls. Fundamentals and annual statements are separate,
flakier endpoints; their metrics degrade to `—` independently when Yahoo
hiccups.

## Features

### Price movement chart

Line chart of daily closes for every ticker, with 30d–5y ranges, a Price $ / %
Change toggle (indexed to range start for fair comparison), optional 50-day and
200-day moving-average overlays, hover crosshair with tooltip, and click-to-hide
legend chips. The whole chart can be collapsed when you just want the tiles.

![Price movement chart](pic1_graph_chart.png)

### Spotlight: one ticker, explained

A deep-dive panel for the selected ticker: every metric with its value, its badge,
and a **"BUY when"** cheat-sheet column stating the rule in plain language.
Beside it, a rule-based **"How to read"** panel writes the interpretation —
trend verdict with concrete entry prices off the moving averages, valuation and
quality reads, the capex-vs-FCF story, and a bottom line.

![Spotlight ticker with cheat sheet and interpretation](pic2_highlight_ticker.png)

### Compare tickers

The board lays the tiles across the row — metrics grouped into Valuation, Trend,
Quality, and Momentum & Dip. A tally next to each company name (e.g. `8/13 BUY,
2/13 Meh`) makes the strongest candidates scannable at a glance, and the × on
each tile drops a ticker from the comparison. ETFs are detected automatically and
show fund metrics (expense ratio, yield) instead of company fundamentals.

![Ticker comparison board](pic3_compare_tickers.png)

### Trend Trades: commodities & metals

Commodity vehicles (COPX, PSLV, …) are macro cycles, not compounding businesses,
so they get their own section with inverted logic: trend and momentum metrics
only, **BUY** on strength above a rising 200-day MA, a NAV premium/discount row
for physical trusts, and a red **EXIT** badge when the trend breaks — buy
strength, respect the exit, never average down.

![Precious metals trend trades section](pic4_precious_metals.png)

## Run with Docker

```sh
docker compose up --build
```

Open http://localhost:5173. The nginx frontend proxies `/api` to the backend container.

## Run locally (dev)

Backend:

```sh
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Frontend (proxies `/api` to `localhost:8000` via Vite):

```sh
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

## Tuning the rules

Every threshold behind the badges — P/E limit, PEG cap, FCF-yield bar, RSI
oversold/overbought bounds, capex heaviness, and the rest — lives in the
`BUY_RULES` object at the top of `frontend/src/App.jsx`. Changing a number there
updates the badges, the header tallies, the cheat-sheet text, and the
interpretation panel together. Metric rows themselves (labels, tooltips, rules,
badge logic) are defined once in `METRIC_GROUPS` / `TREND_METRICS` in the same
file.

## API

- `GET /api/stocks?tickers=AAPL,MSFT,...` — metrics for each ticker (cached 10 min per symbol)
- `GET /api/history?tickers=AAPL,MSFT,...&range=180d` — aligned daily close + moving-average
  series for the chart (`range`: `30d`, `60d`, `90d`, `180d`, `1y`, `2y`, `5y`)
- `GET /api/health` — liveness check

Data comes from Yahoo Finance via `yfinance` (unofficial, end-of-day). Prices and
price-derived metrics come from the chart API; fundamentals come from the flakier
quote-summary endpoint, so an occasional `—` in a fundamentals row is Yahoo, not
a bug.
