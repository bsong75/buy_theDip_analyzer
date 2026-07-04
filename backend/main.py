"""Stock Analyzer API — pulls latest data via yfinance and computes metrics."""

import time
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import yfinance as yf
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="Stock Analyzer API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DEFAULT_TICKERS = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "TSLA", "META"]
CHANGE_WINDOWS = {"30d": 30, "60d": 60, "90d": 90, "180d": 180, "1y": 365}
# Chart ranges: the card windows plus longer lookbacks (chart-only)
RANGE_WINDOWS = {**CHANGE_WINDOWS, "2y": 730, "5y": 1825}
CACHE_TTL_SECONDS = 600

_hist_cache: dict[str, tuple[float, pd.DataFrame]] = {}
_metrics_cache: dict[str, tuple[float, dict]] = {}


def _parse_tickers(tickers: str) -> list[str]:
    return list(dict.fromkeys(t.strip().upper() for t in tickers.split(",") if t.strip()))


def _get_hist(symbol: str) -> pd.DataFrame:
    """Daily close + volume for the last 10 years, cached so metrics and history
    share one fetch. 10y leaves 50 trading days of MA warm-up ahead of a 5y chart range."""
    now = time.time()
    hit = _hist_cache.get(symbol)
    if hit and now - hit[0] < CACHE_TTL_SECONDS:
        return hit[1]
    hist = yf.Ticker(symbol).history(period="10y", auto_adjust=True)
    if hist.empty:
        return pd.DataFrame(columns=["Close", "Volume"])
    hist = hist[["Close", "Volume"]]
    _hist_cache[symbol] = (now, hist)
    return hist


def _get_closes(symbol: str) -> pd.Series:
    return _get_hist(symbol)["Close"].dropna()


def _pct_change(closes: pd.Series, days: int) -> float | None:
    """Percent change between the latest close and the close ~`days` calendar days ago."""
    if closes.empty:
        return None
    target = closes.index[-1] - pd.Timedelta(days=days)
    past = closes[closes.index <= target]
    if past.empty:
        return None
    then = float(past.iloc[-1])
    if then == 0:
        return None
    return round((float(closes.iloc[-1]) - then) / then * 100, 2)


def _rsi(closes: pd.Series, period: int = 14) -> float | None:
    """Wilder-smoothed RSI of the latest close."""
    if len(closes) < period + 1:
        return None
    delta = closes.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / period, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / period, adjust=False).mean()
    last_gain, last_loss = float(gain.iloc[-1]), float(loss.iloc[-1])
    if last_loss == 0:
        return 100.0
    rs = last_gain / last_loss
    return round(100 - 100 / (1 + rs), 2)


def _roic(tk: yf.Ticker) -> float | None:
    """ROIC ≈ EBIT × (1 − effective tax rate) / invested capital, from the
    latest annual statements. Yahoo doesn't publish ROIC directly."""
    try:
        inc = tk.income_stmt
        bs = tk.balance_sheet
        ebit = float(inc.loc["EBIT"].iloc[0])
        pretax = float(inc.loc["Pretax Income"].iloc[0])
        tax = float(inc.loc["Tax Provision"].iloc[0])
        rate = min(max(tax / pretax, 0.0), 0.5) if pretax else 0.21
        invested = float(bs.loc["Invested Capital"].iloc[0])
        if invested <= 0:
            return None
        return round(ebit * (1 - rate) / invested * 100, 2)
    except Exception:
        return None  # statement rows vary by company; skip rather than fail


def _analyze(symbol: str) -> dict:
    tk = yf.Ticker(symbol)
    hist = _get_hist(symbol)
    closes = hist["Close"].dropna()
    if closes.empty:
        return {"symbol": symbol, "error": f"No price data found for '{symbol}'"}

    price = float(closes.iloc[-1])
    ma_50 = round(float(closes.tail(50).mean()), 2) if len(closes) >= 50 else None
    ma_200 = round(float(closes.tail(200).mean()), 2) if len(closes) >= 200 else None

    # "Buy the dip" setup: long-term uptrend intact (price above a 200-day MA
    # that is higher than a month ago) while price has pulled back to within
    # 2% of the 50-day MA or below it.
    dip_setup, ma_200_rising = None, None
    if ma_200 is not None and len(closes) >= 220:
        ma_200_month_ago = float(closes.iloc[:-20].tail(200).mean())
        ma_200_rising = bool(ma_200 > ma_200_month_ago)
        dip_setup = bool(
            price > ma_200 and ma_200_rising and price <= ma_50 * 1.02
        )

    # Momentum & participation, from the price history we already hold
    rsi_14 = _rsi(closes)

    volumes = hist["Volume"].dropna()
    volume_ratio = None  # 5-day avg volume vs 3-month avg: is this dip quiet or a stampede?
    if len(volumes) >= 63:
        base_vol = float(volumes.tail(63).mean())
        if base_vol > 0:
            volume_ratio = round(float(volumes.tail(5).mean()) / base_vol, 2)

    low_52w = float(closes.tail(252).min())
    above_52w_low = round((price - low_52w) / low_52w * 100, 2) if low_52w > 0 else None
    high_52w = float(closes.tail(252).max())
    off_52w_high = round((price - high_52w) / high_52w * 100, 2) if high_52w > 0 else None

    name, pe_ratio, peg_ratio, revenue_growth, roe = symbol, None, None, None, None
    forward_pe, fcf_yield, capex_pct_ocf = None, None, None
    quote_type, expense_ratio, fund_yield, nav_premium = "EQUITY", None, None, None
    try:
        info = tk.info
        name = info.get("shortName") or info.get("longName") or symbol
        quote_type = info.get("quoteType") or "EQUITY"
        # Closed-end trusts (e.g. PSLV) publish NAV; market price can drift
        # above/below the metal actually held. Yahoo labels some as EQUITY,
        # so check outside the fund branch.
        nav = info.get("navPrice")
        if nav:
            nav_premium = round((price / float(nav) - 1) * 100, 2)
        if quote_type in ("ETF", "MUTUALFUND"):
            raw_er = info.get("netExpenseRatio")
            if raw_er is None:
                raw_er = info.get("annualReportExpenseRatio")
            if raw_er is not None:
                er = float(raw_er)
                # Yahoo reports this as a fraction (0.0003) or percent (0.03)
                # depending on endpoint; ETF fees under 0.02% don't exist.
                expense_ratio = round(er * 100, 2) if er < 0.02 else round(er, 2)
            y = info.get("yield") or info.get("trailingAnnualDividendYield")
            if y is not None:
                fund_yield = round(float(y) * 100, 2)
        pe = info.get("trailingPE")
        pe_ratio = round(float(pe), 2) if pe is not None else None
        peg = info.get("trailingPegRatio") or info.get("pegRatio")
        peg_ratio = round(float(peg), 2) if peg is not None else None
        rg = info.get("revenueGrowth")
        revenue_growth = round(float(rg) * 100, 2) if rg is not None else None
        r = info.get("returnOnEquity")
        roe = round(float(r) * 100, 2) if r is not None else None
        fpe = info.get("forwardPE")
        forward_pe = round(float(fpe), 2) if fpe is not None else None
        fcf, mcap = info.get("freeCashflow"), info.get("marketCap")
        if fcf and mcap:
            fcf_yield = round(float(fcf) / float(mcap) * 100, 2)
        # Capex isn't published directly, but FCF = OCF - capex, so the share
        # of operating cash being reinvested is (OCF - FCF) / OCF.
        ocf = info.get("operatingCashflow")
        if fcf and ocf and float(ocf) > 0:
            capex_pct_ocf = round((float(ocf) - float(fcf)) / float(ocf) * 100, 2)
    except Exception:
        pass  # info endpoint is flaky; price metrics still stand

    # Funds have no income statement; skip the two statement fetches
    roic = _roic(tk) if quote_type == "EQUITY" else None

    return {
        "symbol": symbol,
        "name": name,
        "quote_type": quote_type,
        "expense_ratio": expense_ratio,
        "fund_yield": fund_yield,
        "nav_premium": nav_premium,
        "ma_200_rising": ma_200_rising,
        "price": round(price, 2),
        "pe_ratio": pe_ratio,
        "ma_50": ma_50,
        "above_ma_50": price > ma_50 if ma_50 else None,
        "ma_200": ma_200,
        "dip_setup": dip_setup,
        "peg_ratio": peg_ratio,
        "forward_pe": forward_pe,
        "fcf_yield": fcf_yield,
        "capex_pct_ocf": capex_pct_ocf,
        "revenue_growth": revenue_growth,
        "roe": roe,
        "roic": roic,
        "rsi_14": rsi_14,
        "volume_ratio": volume_ratio,
        "above_52w_low": above_52w_low,
        "off_52w_high": off_52w_high,
        "changes": {label: _pct_change(closes, days) for label, days in CHANGE_WINDOWS.items()},
        "as_of": closes.index[-1].isoformat(),
    }


def _analyze_cached(symbol: str) -> dict:
    now = time.time()
    hit = _metrics_cache.get(symbol)
    if hit and now - hit[0] < CACHE_TTL_SECONDS:
        return hit[1]
    try:
        result = _analyze(symbol)
    except Exception as exc:
        return {"symbol": symbol, "error": str(exc)}
    if "error" not in result:
        _metrics_cache[symbol] = (now, result)
    return result


@app.get("/api/stocks")
def get_stocks(tickers: str = Query(default=",".join(DEFAULT_TICKERS))):
    symbols = _parse_tickers(tickers)
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_analyze_cached, symbols))
    return {"stocks": results, "generated_at": pd.Timestamp.utcnow().isoformat()}


@app.get("/api/history")
def get_history(
    tickers: str = Query(default=",".join(DEFAULT_TICKERS)),
    range: str = Query(default="180d"),
):
    """Aligned daily close series for charting: one shared date axis, one values
    array per symbol (null where a symbol has no close for that date)."""
    days = RANGE_WINDOWS.get(range, 180)
    symbols = _parse_tickers(tickers)

    with ThreadPoolExecutor(max_workers=8) as pool:
        all_closes = list(pool.map(_get_closes, symbols))

    frames = {sym: closes for sym, closes in zip(symbols, all_closes) if not closes.empty}
    if not frames:
        return {"dates": [], "series": [], "range": range}

    df = pd.concat(frames, axis=1).sort_index()
    # Rolling means over the full fetched history, then sliced — so each MA is
    # well-defined from the first day of any range.
    ma50_df = df.rolling(window=50, min_periods=50).mean()
    ma200_df = df.rolling(window=200, min_periods=200).mean()
    cutoff = df.index[-1] - pd.Timedelta(days=days)
    df = df[df.index >= cutoff]
    ma50_df = ma50_df.loc[df.index]
    ma200_df = ma200_df.loc[df.index]

    def _clean(col):
        return [round(float(v), 2) if pd.notna(v) else None for v in col]

    return {
        "dates": [d.date().isoformat() for d in df.index],
        "series": [
            {
                "symbol": sym,
                "values": _clean(df[sym]),
                "ma_50": _clean(ma50_df[sym]),
                "ma_200": _clean(ma200_df[sym]),
            }
            for sym in symbols
            if sym in frames
        ],
        "range": range,
    }


@app.get("/api/health")
def health():
    return {"status": "ok"}
