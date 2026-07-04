# Stock Analyzer

Dashboard that pulls the latest data for a set of stock tickers (via Yahoo Finance)
and shows, per stock: current price, P/E ratio, 50-day moving average, and price
change over 30 / 60 / 90 / 180 days and 1 year. Stocks are laid out across the row
as cards; edit the ticker list in the top bar (persisted in your browser).

- **Backend:** Python / FastAPI / yfinance (`backend/`)
- **Frontend:** React / Vite (`frontend/`)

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

## API

- `GET /api/stocks?tickers=AAPL,MSFT,...` — metrics for each ticker (cached 10 min per symbol)
- `GET /api/history?tickers=AAPL,MSFT,...&range=180d` — aligned daily close series for the
  line chart (`range`: `30d`, `60d`, `90d`, `180d`, `1y`)
- `GET /api/health` — liveness check
