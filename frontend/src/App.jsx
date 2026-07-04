import { useCallback, useEffect, useState } from 'react'
import PriceChart from './PriceChart.jsx'

const DEFAULT_TICKERS = 'AAPL,MSFT,GOOGL,AMZN,NVDA,TSLA,META'

// One place to tune every BUY threshold
const BUY_RULES = {
  pe: 30,          // trailing P/E at or under
  forwardPe: 30,   // forward P/E at or under
  peg: 1.5,        // PEG at or under (growth at a reasonable price)
  fcfYield: 4,     // free-cash-flow yield %, at or above
  fcfLow: 1,       // FCF yield under this turns red — priced too rich for cash generated
  heavyCapex: 50,  // capex above this % of OCF = investment cycle is depressing FCF
  revGrowth: 10,   // YoY revenue growth %, at or above
  roe: 15,         // return on equity %, at or above
  roic: 15,        // return on invested capital %, at or above
  rsiOversold: 30,   // RSI at or under = oversold (the buy zone)
  rsiOverbought: 70, // RSI at or over = overbought (chasing); between the two = neutral, Meh
  calmVolume: 1,   // dip volume ratio under this = quiet, orderly dip
  pullback: -10,   // % off 52-wk high at or below = meaningful discount
  nearLow: 20,     // % above 52-wk low at or under = near the bottom of its range
  maxExpense: 0.2, // ETF expense ratio % at or under = cheap to own
}

function BuyBadge({ show, title }) {
  if (!show) return null
  return <span className="signal-badge" title={title}>BUY</span>
}

function MehBadge({ show, title }) {
  if (!show) return null
  return <span className="meh-badge" title={title}>Meh</span>
}

function ExitBadge({ show, title }) {
  if (!show) return null
  return <span className="exit-badge" title={title}>EXIT</span>
}
const RANGE_OPTIONS = { '30d': '30D', '60d': '60D', '90d': '90D', '180d': '180D', '1y': '1Y', '2y': '2Y', '5y': '5Y' }

function fmtMoney(v) {
  if (v === null || v === undefined) return '—'
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

function fmtNum(v) {
  if (v === null || v === undefined) return '—'
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

function fmtPct(v) {
  if (v === null || v === undefined) return '—'
  return `${v.toFixed(1)}%`
}

function Rsi({ value }) {
  if (value === null || value === undefined) return <span className="delta muted">—</span>
  const state = value <= BUY_RULES.rsiOversold ? 'up' : value >= BUY_RULES.rsiOverbought ? 'down' : ''
  const note = value <= BUY_RULES.rsiOversold ? 'oversold' : value >= BUY_RULES.rsiOverbought ? 'overbought' : null
  return (
    <span className={`delta ${state}`}>
      {value.toFixed(0)}
      {note && <span className={`ma-badge ${state}`}>{note}</span>}
    </span>
  )
}

// Volume reads differently on the way up vs. down, so only color it on a dip:
// a quiet dip (<1x) is routine profit-taking, a loud one (>1.5x) is distribution.
function VolumeRatio({ value, dipping }) {
  if (value === null || value === undefined) return <span className="delta muted">—</span>
  const state = dipping ? (value < 1 ? 'up' : value > 1.5 ? 'down' : '') : ''
  return <span className={`delta ${state}`}>{value.toFixed(2)}×</span>
}

function Delta({ value }) {
  if (value === null || value === undefined) return <span className="delta muted">—</span>
  const dir = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
  const arrow = value > 0 ? '▲' : value < 0 ? '▼' : '·'
  return (
    <span className={`delta ${dir}`}>
      <span className="delta-arrow" aria-hidden="true">{arrow}</span>
      {Math.abs(value).toFixed(2)}%
    </span>
  )
}

// Every metric row, grouped by what question it answers. Both the spotlight
// tile and the board tiles render from this config, so they always agree.
const METRIC_GROUPS = [
  {
    name: 'Valuation',
    metrics: [
      {
        key: 'pe',
        label: 'P/E Ratio',
        longLabel: 'Price-to-Earnings Ratio',
        title: 'Trailing 12-month price-to-earnings',
        value: (s) => fmtNum(s.pe_ratio),
        ddClass: (s) => (s.pe_ratio > BUY_RULES.pe ? 'pe-high' : ''),
        buy: (s) => s.pe_ratio !== null && s.pe_ratio <= BUY_RULES.pe,
        buyTitle: `Within your P/E limit of ${BUY_RULES.pe}`,
        rule: `≤ ${BUY_RULES.pe} — not overpaying for current earnings`,
      },
      {
        key: 'forward_pe',
        equityOnly: true,
        label: 'Fwd P/E',
        longLabel: 'Forward Price-to-Earnings',
        title: "Price vs next year's estimated earnings — lower than trailing P/E means earnings are expected to grow",
        value: (s) => fmtNum(s.forward_pe),
        buy: (s) => s.forward_pe !== null && s.forward_pe > 0 && s.forward_pe <= BUY_RULES.forwardPe,
        buyTitle: `Forward P/E within your limit of ${BUY_RULES.forwardPe}`,
        rule: `≤ ${BUY_RULES.forwardPe} — still reasonable on next year's earnings`,
      },
      {
        key: 'peg',
        equityOnly: true,
        label: 'PEG Ratio',
        longLabel: 'Price/Earnings-to-Growth',
        title: 'P/E ÷ earnings growth — under ~1.5 is growth at a reasonable price',
        value: (s) => fmtNum(s.peg_ratio),
        buy: (s) => s.peg_ratio !== null && s.peg_ratio > 0 && s.peg_ratio <= BUY_RULES.peg,
        buyTitle: `PEG at or under ${BUY_RULES.peg} — growth at a reasonable price`,
        rule: `≤ ${BUY_RULES.peg} — price is fair for its growth rate`,
      },
    ],
  },
  {
    name: 'Trend',
    metrics: [
      {
        key: 'ma50',
        label: '50-Day MA',
        longLabel: '50-Day Moving Average',
        title: 'Average close over the last 50 trading days',
        value: (s) => (
          <>
            {fmtMoney(s.ma_50)}
            {s.above_ma_50 !== null && (
              <span className={`ma-badge ${s.above_ma_50 ? 'up' : 'down'}`}>
                {s.above_ma_50 ? 'above' : 'below'}
              </span>
            )}
          </>
        ),
        buy: (s) => !!s.dip_setup,
        buyTitle: 'Buy-the-dip setup: price within 2% of the 50-day MA (or below it) while above a rising 200-day MA',
        rule: 'dips to the 50-day while the 200-day rises — a pullback inside a healthy uptrend',
      },
      {
        key: 'ma200',
        label: '200-Day MA',
        longLabel: '200-Day Moving Average',
        title: 'Average close over the last 200 trading days — the long-term trend line',
        value: (s) => (
          <>
            {fmtMoney(s.ma_200)}
            {s.ma_200 !== null && (
              <span className={`ma-badge ${s.price > s.ma_200 ? 'up' : 'down'}`}>
                {s.price > s.ma_200 ? 'above' : 'below'}
              </span>
            )}
          </>
        ),
        buy: (s) => s.ma_200 !== null && s.price > s.ma_200,
        buyTitle: 'Price above the 200-day MA — long-term uptrend regime',
        rule: 'price above it — the long-term tide is rising',
      },
    ],
  },
  {
    name: 'Quality',
    metrics: [
      {
        key: 'expense_ratio',
        etfOnly: true,
        label: 'Expense Ratio',
        longLabel: 'Expense Ratio (annual fee)',
        title: "The fund's annual fee, taken out of returns — the one guaranteed number in investing",
        value: (s) => (s.expense_ratio !== null && s.expense_ratio !== undefined ? `${s.expense_ratio.toFixed(2)}%` : '—'),
        buy: (s) => s.expense_ratio !== null && s.expense_ratio <= BUY_RULES.maxExpense,
        buyTitle: `Expense ratio at or under ${BUY_RULES.maxExpense}% — cheap to own`,
        rule: `≤ ${BUY_RULES.maxExpense}% — fees compound against you forever`,
      },
      {
        key: 'fund_yield',
        etfOnly: true,
        context: true,
        label: 'Yield',
        longLabel: 'Distribution Yield',
        title: 'Trailing distributions ÷ price — income paid while you hold',
        value: (s) => fmtPct(s.fund_yield),
        buy: () => false,
        buyTitle: '',
        rule: 'context — income while you wait',
      },
      {
        key: 'fcf_yield',
        equityOnly: true,
        label: 'FCF Yield',
        longLabel: 'Free Cash Flow Yield',
        title: 'Free cash flow ÷ market cap — higher means more real cash generated per dollar of price',
        value: (s) => fmtPct(s.fcf_yield),
        // Red only when the low yield has no investment excuse; if heavy capex
        // explains it, the Meh badge takes over instead.
        ddClass: (s) =>
          s.fcf_yield !== null &&
          s.fcf_yield < BUY_RULES.fcfLow &&
          !(s.capex_pct_ocf > BUY_RULES.heavyCapex)
            ? 'val-warn'
            : '',
        buy: (s) => s.fcf_yield !== null && s.fcf_yield >= BUY_RULES.fcfYield,
        buyTitle: `FCF yield of ${BUY_RULES.fcfYield}%+ — strong cash generation for the price`,
        meh: (s) =>
          s.fcf_yield !== null &&
          s.fcf_yield < BUY_RULES.fcfYield &&
          s.capex_pct_ocf !== null &&
          s.capex_pct_ocf > BUY_RULES.heavyCapex,
        mehTitle: `Low FCF yield, but ${BUY_RULES.heavyCapex}%+ of operating cash is going into investment — tolerable, not cheap. Check Rev Growth and ROIC.`,
        rule: `≥ ${BUY_RULES.fcfYield}% — 1% = $100 for $1 of annual cash generation`,
      },
      {
        key: 'capex_ocf',
        equityOnly: true,
        label: 'Capex/OCF',
        longLabel: 'Capex % of Operating Cash Flow',
        title: 'Share of operating cash flow spent on capital expenditures — high means FCF is depressed by investment, not by a weak business',
        sub: true,
        context: true, // qualifies FCF Yield; never earns a badge, excluded from the score
        value: (s) => fmtPct(s.capex_pct_ocf),
        buy: () => false,
        buyTitle: '',
        rule: 'context — over 50% means heavy investment is depressing FCF',
      },
      {
        key: 'rev_growth',
        equityOnly: true,
        label: 'Rev Growth',
        longLabel: 'Revenue Growth (YoY)',
        title: 'Year-over-year revenue growth',
        value: (s) => <Delta value={s.revenue_growth} />,
        buy: (s) => s.revenue_growth !== null && s.revenue_growth >= BUY_RULES.revGrowth,
        buyTitle: `Revenue growing ${BUY_RULES.revGrowth}%+ year over year`,
        rule: `≥ ${BUY_RULES.revGrowth}% YoY — the business is still expanding`,
      },
      {
        key: 'roe',
        equityOnly: true,
        label: 'ROE',
        longLabel: 'Return on Equity',
        title: 'Return on equity',
        value: (s) => fmtPct(s.roe),
        buy: (s) => s.roe !== null && s.roe >= BUY_RULES.roe,
        buyTitle: `ROE of ${BUY_RULES.roe}%+`,
        rule: `≥ ${BUY_RULES.roe}% — shareholder capital is working hard`,
      },
      {
        key: 'roic',
        equityOnly: true,
        label: 'ROIC',
        longLabel: 'Return on Invested Capital',
        title: 'Return on invested capital ≈ after-tax EBIT ÷ invested capital; sustained 15%+ marks a durable franchise',
        value: (s) => fmtPct(s.roic),
        buy: (s) => s.roic !== null && s.roic >= BUY_RULES.roic,
        buyTitle: `ROIC of ${BUY_RULES.roic}%+ — durable franchise territory`,
        rule: `≥ ${BUY_RULES.roic}% — the mark of a durable franchise`,
      },
    ],
  },
  {
    name: 'Momentum & Dip',
    metrics: [
      {
        key: 'rsi',
        label: 'RSI (14d)',
        longLabel: 'Relative Strength Index (14-day)',
        title: '14-day RSI: under 30 = oversold, over 70 = overbought',
        value: (s) => <Rsi value={s.rsi_14} />,
        buy: (s) => s.rsi_14 !== null && s.rsi_14 <= BUY_RULES.rsiOversold,
        buyTitle: `RSI at or under ${BUY_RULES.rsiOversold} — oversold`,
        meh: (s) =>
          s.rsi_14 !== null &&
          s.rsi_14 > BUY_RULES.rsiOversold &&
          s.rsi_14 < BUY_RULES.rsiOverbought,
        mehTitle: 'Neutral zone — no side in control, not a timing signal either way',
        rule: '70+: up days dominated, overbought · ~50: no side in control · <30: down days dominated, oversold',
      },
      {
        key: 'volume',
        label: 'Vol 5d/3mo',
        longLabel: 'Volume vs 3-Month Average',
        title: 'Avg volume last 5 days vs last 3 months — on a dip, under 1x reads as calm profit-taking, over 1.5x as heavy selling',
        value: (s) => (
          <VolumeRatio value={s.volume_ratio} dipping={s.dip_setup || s.above_ma_50 === false} />
        ),
        buy: (s) =>
          (s.dip_setup || s.above_ma_50 === false) &&
          s.volume_ratio !== null &&
          s.volume_ratio < BUY_RULES.calmVolume,
        buyTitle: 'Quiet dip: volume below its 3-month norm while price pulls back',
        rule: `< ${BUY_RULES.calmVolume}× on a dip — calm profit-taking, not an exodus`,
      },
      {
        key: 'off_high',
        label: 'Off 52-wk High',
        longLabel: 'Below 52-Week High',
        title: 'How far price sits below its 52-week high — how deep the current pullback is',
        value: (s) => fmtPct(s.off_52w_high),
        buy: (s) => s.off_52w_high !== null && s.off_52w_high <= BUY_RULES.pullback,
        buyTitle: `Pulled back ${Math.abs(BUY_RULES.pullback)}%+ from its 52-week high`,
        rule: `≤ ${BUY_RULES.pullback}% — a real discount from the peak`,
      },
      {
        key: 'above_low',
        label: 'Off 52-wk Low',
        longLabel: 'Above 52-Week Low',
        title: 'How far price sits above its 52-week low',
        value: (s) => (s.above_52w_low !== null ? `+${fmtPct(s.above_52w_low)}` : '—'),
        buy: (s) => s.above_52w_low !== null && s.above_52w_low <= BUY_RULES.nearLow,
        buyTitle: `Within ${BUY_RULES.nearLow}% of its 52-week low`,
        meh: (s) => s.above_52w_low !== null && s.above_52w_low > BUY_RULES.nearLow,
        mehTitle: `More than ${BUY_RULES.nearLow}% above its 52-week low — not in the bargain zone`,
        rule: `≤ +${BUY_RULES.nearLow}% above the low — near the bottom of its yearly range`,
      },
    ],
  },
]

// Trend Trades section: commodity vehicles are macro cycles, not compounding
// businesses. Buy strength, respect the exit, never average down — so no
// valuation, no quality, no dip-setup. Trend and momentum only.
const TREND_METRICS = [
  {
    key: 'regime',
    label: '200-Day MA',
    title: 'The long-term trend line — the only thesis a commodity trade has',
    value: (s) => (
      <>
        {fmtMoney(s.ma_200)}
        {s.ma_200 !== null && (
          <span className={`ma-badge ${s.price > s.ma_200 ? 'up' : 'down'}`}>
            {s.price > s.ma_200 ? 'above' : 'below'}
          </span>
        )}
      </>
    ),
    buy: (s) => s.ma_200 !== null && s.price > s.ma_200 && !!s.ma_200_rising,
    buyTitle: 'Price above a rising 200-day MA — uptrend regime; trend-following entry',
    exit: (s) => s.ma_200 !== null && s.price < s.ma_200,
    exitTitle: 'Price below the 200-day MA — regime broken. Trend discipline says exit, not average down.',
  },
  {
    key: 'cross',
    label: '50 vs 200 MA',
    title: '50-day above the 200-day (golden cross) confirms the uptrend; below (death cross) warns',
    value: (s) =>
      s.ma_50 !== null && s.ma_200 !== null
        ? (s.ma_50 > s.ma_200 ? 'golden cross' : 'death cross')
        : '—',
    buy: (s) => s.ma_50 !== null && s.ma_200 !== null && s.ma_50 > s.ma_200,
    buyTitle: '50-day above 200-day — momentum confirms the trend',
  },
  {
    key: 'nav',
    label: 'NAV Premium',
    title: 'Market price vs the value of the metal held — negative means buying the metal at a discount',
    applies: (s) => s.nav_premium !== null && s.nav_premium !== undefined,
    value: (s) => `${s.nav_premium > 0 ? '+' : ''}${s.nav_premium?.toFixed(2)}%`,
    buy: (s) => s.nav_premium !== null && s.nav_premium <= 0,
    buyTitle: 'Trading at or below the value of the metal it holds',
  },
  {
    key: 'expense_ratio',
    label: 'Expense Ratio',
    title: "The fund's annual fee",
    applies: (s) => s.expense_ratio !== null && s.expense_ratio !== undefined,
    context: true,
    value: (s) => `${s.expense_ratio?.toFixed(2)}%`,
    buy: () => false,
    buyTitle: '',
  },
  {
    key: 'rsi',
    label: 'RSI (14d)',
    title: 'Momentum only — in a trend trade, oversold below the 200-day is danger, not a bargain',
    context: true,
    value: (s) => <Rsi value={s.rsi_14} />,
    buy: () => false,
    buyTitle: '',
  },
  {
    key: 'volume',
    label: 'Vol 5d/3mo',
    title: 'Participation vs the 3-month norm',
    context: true,
    value: (s) => <VolumeRatio value={s.volume_ratio} dipping={s.above_ma_50 === false} />,
    buy: () => false,
    buyTitle: '',
  },
  {
    key: 'off_high',
    label: 'Off 52-wk High',
    title: 'Distance below the 52-week high — context only; a deep discount is NOT a buy signal for commodities',
    context: true,
    value: (s) => fmtPct(s.off_52w_high),
    buy: () => false,
    buyTitle: '',
  },
  {
    key: 'above_low',
    label: 'Off 52-wk Low',
    title: 'Distance above the 52-week low — context only',
    context: true,
    value: (s) => (s.above_52w_low !== null ? `+${fmtPct(s.above_52w_low)}` : '—'),
    buy: () => false,
    buyTitle: '',
  },
]

const isFund = (s) => s.quote_type === 'ETF' || s.quote_type === 'MUTUALFUND'

// ETFs are baskets, not businesses: company fundamentals don't apply, and
// fund rows (fees, yield) don't apply to single stocks.
const metricsFor = (stock, metrics) =>
  metrics.filter((m) => (isFund(stock) ? !m.equityOnly : !m.etfOnly))

const rowsFor = (stock, metrics) =>
  metricsFor(stock, metrics ?? METRIC_GROUPS.flatMap((g) => g.metrics)).filter(
    (m) => (m.applies ? m.applies(stock) : true),
  )

function ScoreSummary({ stock, metrics }) {
  const scored = rowsFor(stock, metrics).filter((m) => !m.context)
  const buys = scored.filter((m) => m.buy(stock)).length
  const mehs = scored.filter((m) => m.meh && m.meh(stock)).length
  const exits = scored.filter((m) => m.exit && m.exit(stock)).length
  return (
    <span className="score-summary" title="How many metrics currently earn each badge">
      <span className="score-buy">{buys}/{scored.length} BUY</span>
      {exits > 0
        ? <span className="score-exit">EXIT</span>
        : <span className="score-meh">{mehs}/{scored.length} Meh</span>}
    </span>
  )
}

function MetricRow({ m, stock }) {
  return (
    <div className={`metric ${m.sub ? 'metric-sub' : ''}`}>
      <dt title={m.title}>{m.label}</dt>
      <dd className={m.ddClass ? m.ddClass(stock) : ''}>
        {m.value(stock)}
        <BuyBadge show={m.buy(stock)} title={m.buyTitle} />
        {m.meh && <MehBadge show={m.meh(stock)} title={m.mehTitle} />}
        {m.exit && <ExitBadge show={m.exit(stock)} title={m.exitTitle} />}
      </dd>
    </div>
  )
}

function RemoveButton({ symbol, onRemove }) {
  if (!onRemove) return null
  return (
    <button
      type="button"
      className="card-remove"
      onClick={onRemove}
      aria-label={`Remove ${symbol} from comparison`}
      title="Remove from comparison"
    >
      ×
    </button>
  )
}

function StockCard({ stock, metrics, onRemove }) {
  if (stock.error) {
    return (
      <article className="card card-error">
        <RemoveButton symbol={stock.symbol} onRemove={onRemove} />
        <header className="card-head">
          <h2>{stock.symbol}</h2>
        </header>
        <p className="error-text">{stock.error}</p>
      </article>
    )
  }
  return (
    <article className="card">
      <RemoveButton symbol={stock.symbol} onRemove={onRemove} />
      <header className="card-head">
        <h2>{stock.symbol}</h2>
        <div className="card-sub">
          <span className="company">{stock.name}</span>
          <ScoreSummary stock={stock} metrics={metrics} />
        </div>
      </header>
      <div className="price">{fmtMoney(stock.price)}</div>
      <dl className="metrics">
        {rowsFor(stock, metrics).map((m) => (
          <MetricRow key={m.key} m={m} stock={stock} />
        ))}
      </dl>
    </article>
  )
}

// Rule-based read of one ticker, mirroring how the badges are meant to be
// combined: trend gates timing, valuation gates price, quality explains,
// capex excuses (or doesn't), RSI and volume time the dip.
function interpret(s) {
  const lines = []
  const fund = isFund(s)
  const above200 = s.ma_200 !== null && s.price > s.ma_200
  const rising = !!s.ma_200_rising
  let cheap = 0
  let qual = 0

  if (s.dip_setup) {
    lines.push(['Trend', `Pulled back to the 50-day inside a rising long-term trend — the buy-the-dip setup is live. At or below ${fmtMoney(s.ma_50)} (the 50-day) is a great entry; if it keeps falling toward ${fmtMoney(s.ma_200)} (the 200-day), reassess rather than average down.`])
  } else if (above200 && s.above_ma_50) {
    lines.push(['Trend', `Healthy uptrend — price above both averages${rising ? ', 200-day rising' : ''}. The entry to wait for is a dip to ${fmtMoney(s.ma_50)} (the 50-day).`])
  } else if (above200) {
    lines.push(['Trend', `Correction inside an intact long-term trend — a dip forming. Back above ${fmtMoney(s.ma_50)} (the 50-day) confirms the bounce; ${fmtMoney(s.ma_200)} (the 200-day) is the line that must hold.`])
  } else if (s.ma_50 !== null && s.ma_200 !== null && s.ma_50 < s.ma_200 && !rising) {
    lines.push(['Trend', `Bear structure — price under the 50-day, 50 under the 200, 200-day falling. A downtrend, not a dip: no price is a bargain here until it closes back above ${fmtMoney(s.ma_200)} (the 200-day) and holds.`])
  } else if (s.ma_200 !== null) {
    lines.push(['Trend', `Below the long-term trend line — treat the discount with suspicion until price reclaims ${fmtMoney(s.ma_200)} (the 200-day).`])
  }

  if (fund) {
    if (s.expense_ratio !== null && s.expense_ratio !== undefined) {
      lines.push(['Cost', `Expense ratio ${s.expense_ratio.toFixed(2)}% — ${s.expense_ratio <= BUY_RULES.maxExpense ? 'cheap to own.' : 'on the pricey side for an index fund.'}`])
    }
  } else {
    const peOk = s.pe_ratio !== null && s.pe_ratio <= BUY_RULES.pe
    const fpeOk = s.forward_pe !== null && s.forward_pe > 0 && s.forward_pe <= BUY_RULES.forwardPe
    const pegOk = s.peg_ratio !== null && s.peg_ratio > 0 && s.peg_ratio <= BUY_RULES.peg
    cheap = [peOk, fpeOk, pegOk].filter(Boolean).length
    const vals = `P/E ${fmtNum(s.pe_ratio)}, forward ${fmtNum(s.forward_pe)}, PEG ${fmtNum(s.peg_ratio)}`
    if (cheap >= 2) lines.push(['Valuation', `Attractive — ${vals}. Price is not the obstacle.`])
    else if (cheap === 0) lines.push(['Valuation', `Rich — ${vals}. A dip from here is a smaller discount than it looks.`])
    else lines.push(['Valuation', `Mixed — ${vals}.`])

    qual = [
      s.roe !== null && s.roe >= BUY_RULES.roe,
      s.roic !== null && s.roic >= BUY_RULES.roic,
      s.revenue_growth !== null && s.revenue_growth >= BUY_RULES.revGrowth,
    ].filter(Boolean).length
    if (qual >= 2) {
      lines.push(['Quality', `Engine intact — ROE ${fmtPct(s.roe)}, ROIC ${fmtPct(s.roic)}, revenue ${s.revenue_growth > 0 ? '+' : ''}${fmtPct(s.revenue_growth)} YoY.`])
    } else {
      lines.push(['Quality', `Soft — ROE ${fmtPct(s.roe)}, ROIC ${fmtPct(s.roic)}, revenue ${fmtPct(s.revenue_growth)} YoY. The "it will recover" assumption needs a second look.`])
    }

    if (s.fcf_yield !== null && s.fcf_yield < BUY_RULES.fcfYield) {
      if (s.capex_pct_ocf !== null && s.capex_pct_ocf > BUY_RULES.heavyCapex) {
        lines.push(['Cash', `FCF yield is thin (${fmtPct(s.fcf_yield)}) mostly because ${fmtPct(s.capex_pct_ocf)} of operating cash goes to capex — the market is pricing doubt about that bet, and ROIC is the referee.`])
      } else {
        lines.push(['Cash', `FCF yield ${fmtPct(s.fcf_yield)} with no heavy-capex excuse — cash generation is poor for the price.`])
      }
    }
  }

  if (s.rsi_14 !== null) {
    if (s.rsi_14 <= BUY_RULES.rsiOversold) {
      lines.push(['Timing', `RSI ${s.rsi_14.toFixed(0)} — oversold. If the trend rows agree, the dip is ripe.`])
    } else if (s.rsi_14 >= BUY_RULES.rsiOverbought) {
      lines.push(['Timing', `RSI ${s.rsi_14.toFixed(0)} — overbought; late to this move.`])
    } else {
      let t = `RSI ${s.rsi_14.toFixed(0)} — neutral, the move is orderly.`
      if (s.above_ma_50 === false && s.volume_ratio !== null && s.volume_ratio > 1.5) t += ' Heavy volume on the way down leans toward distribution.'
      else if (s.above_ma_50 === false && s.volume_ratio !== null && s.volume_ratio < 1) t += ' Quiet volume on the dip reads as orderly profit-taking.'
      lines.push(['Timing', t])
    }
  }

  if (fund) {
    lines.push(['Bottom line', above200
      ? 'Regime is up — dips toward the averages are addable for a broad fund.'
      : 'Regime broken — even for an index, wait for the reclaim rather than guessing the bottom.'])
  } else if (s.dip_setup && cheap >= 2 && qual >= 2) {
    lines.push(['Bottom line', 'This is the target setup — quality, sane price, dipping inside an uptrend.'])
  } else if (!above200 && cheap >= 2 && qual >= 2) {
    lines.push(['Bottom line', 'Cheap quality in a downtrend — watchlist, not entry. The signal is a reclaimed 200-day, not a lower price.'])
  } else if (above200 && !s.dip_setup) {
    lines.push(['Bottom line', 'Trend intact but no dip — patience; buying here is chasing.'])
  } else if (!above200) {
    lines.push(['Bottom line', 'Neither the trend nor enough fundamentals argue for it — pass for now.'])
  } else {
    lines.push(['Bottom line', 'Mixed picture — let the trend rows gate the decision.'])
  }

  return lines
}

// Single-ticker deep-dive between the chart and the board: same metrics as the
// tiles plus a "BUY when" column — the cheat sheet for evaluating one stock.
function Spotlight({ stocks }) {
  const valid = stocks.filter((s) => !s.error)
  const [sym, setSym] = useState('')
  const stock = valid.find((s) => s.symbol === sym) ?? valid[0]
  if (!stock) return null
  return (
    <div className="spotlight-row">
    <section className="card spotlight">
      <header className="spotlight-head">
        <select
          value={stock.symbol}
          onChange={(e) => setSym(e.target.value)}
          aria-label="Spotlight ticker"
        >
          {valid.map((s) => <option key={s.symbol}>{s.symbol}</option>)}
        </select>
        <span className="company">{stock.name}</span>
        <ScoreSummary stock={stock} />
        <span className="spotlight-price">{fmtMoney(stock.price)}</span>
      </header>
      <div className="srow shead">
        <span>Metric</span><span>BUY when</span><span>Value</span>
      </div>
      {METRIC_GROUPS.map((g) => {
        const visible = metricsFor(stock, g.metrics)
        if (visible.length === 0) return null
        return (
        <div key={g.name}>
          <div className="sgroup">{g.name}</div>
          {visible.map((m) => (
            <div className={`srow ${m.sub ? 'srow-sub' : ''}`} key={m.key}>
              <span className="slabel" title={m.title}>{m.longLabel || m.label}</span>
              <span className="srule">{m.rule}</span>
              <span className={`svalue ${m.ddClass ? m.ddClass(stock) : ''}`}>
                {m.value(stock)}
                <BuyBadge show={m.buy(stock)} title={m.buyTitle} />
                {m.meh && <MehBadge show={m.meh(stock)} title={m.mehTitle} />}
              </span>
            </div>
          ))}
        </div>
        )
      })}
    </section>
    <aside className="card read-card">
      <h3>How to read {stock.symbol}</h3>
      {interpret(stock).map(([tag, text], i) => (
        <p className="read-line" key={i}>
          <span className="read-tag">{tag}</span>
          {text}
        </p>
      ))}
    </aside>
    </div>
  )
}

const DEFAULT_TREND_TICKERS = 'COPX,PSLV'

export default function App() {
  const [tickers, setTickers] = useState(() => localStorage.getItem('tickers') || DEFAULT_TICKERS)
  const [draft, setDraft] = useState(() => localStorage.getItem('tickers') || DEFAULT_TICKERS)
  const [stocks, setStocks] = useState([])
  const [trendTickers, setTrendTickers] = useState(() => localStorage.getItem('trendTickers') || DEFAULT_TREND_TICKERS)
  const [trendDraft, setTrendDraft] = useState(() => localStorage.getItem('trendTickers') || DEFAULT_TREND_TICKERS)
  const [trendStocks, setTrendStocks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [range, setRange] = useState('180d')
  const [mode, setMode] = useState('price')
  const [showChart, setShowChart] = useState(() => localStorage.getItem('showChart') !== 'false')
  const [showMA50, setShowMA50] = useState(() => localStorage.getItem('showMA50') === 'true')
  const [showMA200, setShowMA200] = useState(() => localStorage.getItem('showMA200') === 'true')
  const [history, setHistory] = useState(null)
  const [historyLoading, setHistoryLoading] = useState(false)

  const load = useCallback(async (symbols) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/stocks?tickers=${encodeURIComponent(symbols)}`)
      if (!res.ok) throw new Error(`API returned ${res.status}`)
      const data = await res.json()
      setStocks(data.stocks)
      setUpdatedAt(new Date())
    } catch (err) {
      setError(`Could not load stock data: ${err.message}. Is the backend running?`)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadHistory = useCallback(async (symbols, rng) => {
    setHistoryLoading(true)
    try {
      const res = await fetch(`/api/history?tickers=${encodeURIComponent(symbols)}&range=${rng}`)
      if (!res.ok) throw new Error(`API returned ${res.status}`)
      setHistory(await res.json())
    } catch {
      setHistory(null) // stock cards surface the error; the chart just hides
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  const loadTrend = useCallback(async (symbols) => {
    if (!symbols) { setTrendStocks([]); return }
    try {
      const res = await fetch(`/api/stocks?tickers=${encodeURIComponent(symbols)}`)
      if (!res.ok) throw new Error(`API returned ${res.status}`)
      const data = await res.json()
      setTrendStocks(data.stocks)
    } catch {
      setTrendStocks([]) // main board surfaces connectivity problems
    }
  }, [])

  useEffect(() => { load(tickers) }, [tickers, load])
  useEffect(() => { loadTrend(trendTickers) }, [trendTickers, loadTrend])
  useEffect(() => {
    if (showChart) loadHistory(tickers, range)
  }, [tickers, range, showChart, loadHistory])

  const toggleChart = () => {
    setShowChart((v) => {
      localStorage.setItem('showChart', String(!v))
      return !v
    })
  }

  const persistToggle = (key, setter) => () => {
    setter((v) => {
      localStorage.setItem(key, String(!v))
      return !v
    })
  }
  const toggleMA50 = persistToggle('showMA50', setShowMA50)
  const toggleMA200 = persistToggle('showMA200', setShowMA200)

  const applyTickers = (e) => {
    e.preventDefault()
    const cleaned = draft.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean).join(',')
    if (!cleaned) return
    localStorage.setItem('tickers', cleaned)
    setDraft(cleaned)
    setTickers(cleaned)
  }

  const removeTicker = (sym) => {
    const next = tickers.split(',').filter((t) => t !== sym).join(',')
    localStorage.setItem('tickers', next)
    setDraft(next)
    setTickers(next)
  }

  const applyTrendTickers = (e) => {
    e.preventDefault()
    const cleaned = trendDraft.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean).join(',')
    localStorage.setItem('trendTickers', cleaned)
    setTrendDraft(cleaned)
    setTrendTickers(cleaned)
  }

  return (
    <div className="app">
      <header className="topbar">
        <h1>Stock Analyzer</h1>
        <form className="controls" onSubmit={applyTickers}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Tickers, comma separated (e.g. AAPL,MSFT)"
            aria-label="Ticker symbols"
            spellCheck={false}
          />
          <button type="submit">Update</button>
          <button
            type="button"
            onClick={() => { load(tickers); loadTrend(trendTickers) }}
            disabled={loading}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </form>
        {updatedAt && <span className="updated">Updated {updatedAt.toLocaleTimeString()}</span>}
      </header>

      {error && <div className="banner">{error}</div>}
      {loading && stocks.length === 0 && <div className="loading">Loading stock data…</div>}

      <main>
        <section className="chart-card" style={{ opacity: historyLoading ? 0.5 : 1 }}>
          <div className="chart-header">
            <h2>Price movement</h2>
            <div className="filter-row">
              {showChart && (
                <>
                  <div className="segmented" role="group" aria-label="Time range">
                    {Object.entries(RANGE_OPTIONS).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={range === key ? 'active' : ''}
                        onClick={() => setRange(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="segmented" role="group" aria-label="Value mode">
                    <button
                      type="button"
                      className={mode === 'price' ? 'active' : ''}
                      onClick={() => setMode('price')}
                    >
                      Price $
                    </button>
                    <button
                      type="button"
                      className={mode === 'indexed' ? 'active' : ''}
                      onClick={() => setMode('indexed')}
                    >
                      % Change
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`chart-toggle ${showMA50 ? 'active' : ''}`}
                    onClick={toggleMA50}
                    aria-pressed={showMA50}
                  >
                    50-day MA
                  </button>
                  <button
                    type="button"
                    className={`chart-toggle ${showMA200 ? 'active' : ''}`}
                    onClick={toggleMA200}
                    aria-pressed={showMA200}
                  >
                    200-day MA
                  </button>
                </>
              )}
              <button
                type="button"
                className="chart-toggle"
                onClick={toggleChart}
                aria-expanded={showChart}
              >
                {showChart ? 'Hide chart' : 'Show chart'}
              </button>
            </div>
          </div>
          {showChart && history && history.series.length > 0 && (
            <PriceChart
              dates={history.dates}
              series={history.series}
              mode={mode}
              showMA50={showMA50}
              showMA200={showMA200}
            />
          )}
          {showChart && history && history.series.length === 0 && (
            <div className="chart-empty">No history available for these tickers.</div>
          )}
        </section>

        {stocks.length > 0 && <Spotlight stocks={stocks} />}

        <div className="board">
          {stocks.map((s) => (
            <StockCard key={s.symbol} stock={s} onRemove={() => removeTicker(s.symbol)} />
          ))}
        </div>

        <section className="trend-section">
          <div className="trend-head">
            <h2>Trend Trades</h2>
            <span className="trend-note">
              commodities &amp; metals — buy strength, respect the EXIT, never average down
            </span>
            <form className="controls" onSubmit={applyTrendTickers}>
              <input
                value={trendDraft}
                onChange={(e) => setTrendDraft(e.target.value)}
                placeholder="Trend tickers (e.g. COPX,PSLV)"
                aria-label="Trend trade ticker symbols"
                spellCheck={false}
              />
              <button type="submit">Update</button>
            </form>
          </div>
          {trendStocks.length > 0 && (
            <div className="board">
              {trendStocks.map((s) => (
                <StockCard key={s.symbol} stock={s} metrics={TREND_METRICS} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
