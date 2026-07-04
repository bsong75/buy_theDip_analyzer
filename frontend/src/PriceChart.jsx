import { useMemo, useRef, useState } from 'react'

// Fixed categorical slot order — colors follow the ticker, never its rank.
const MAX_SERIES = 8
const seriesColor = (i) => `var(--series-${i + 1})`

const W = 960
const H = 360
const M = { top: 16, right: 16, bottom: 30, left: 60 }

function niceTicks(min, max, count = 5) {
  if (!isFinite(min) || !isFinite(max)) return []
  if (min === max) { min -= 1; max += 1 }
  const step0 = (max - min) / (count - 1)
  const mag = Math.pow(10, Math.floor(Math.log10(step0)))
  const step = ([1, 2, 2.5, 5, 10].find((c) => c * mag >= step0) || 10) * mag
  const lo = Math.floor(min / step) * step
  const ticks = []
  for (let v = lo; v <= max + step * 0.5; v += step) ticks.push(v)
  return ticks
}

function fmtDate(iso, style = 'short') {
  const d = new Date(`${iso}T00:00:00`)
  if (style === 'monthYear') return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
  if (style === 'full') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function fmtValue(v, mode) {
  if (v === null || v === undefined) return '—'
  if (mode === 'indexed') return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

export default function PriceChart({ dates, series, mode, showMA50 = false, showMA200 = false }) {
  const svgRef = useRef(null)
  const [hoverIdx, setHoverIdx] = useState(null)
  const [focusSym, setFocusSym] = useState(null)
  // On first load only the first ticker's line is drawn; the others start
  // toggled off and can be enabled from the legend.
  const [hiddenSyms, setHiddenSyms] = useState(
    () => new Set(series.slice(1).map((s) => s.symbol)),
  )

  const toggleSym = (symbol) => {
    setHiddenSyms((prev) => {
      const next = new Set(prev)
      if (next.has(symbol)) next.delete(symbol)
      else next.add(symbol)
      return next
    })
  }

  // Slot index is assigned before filtering so a ticker keeps its color
  // when other lines are toggled off.
  const slots = useMemo(
    () => series.slice(0, MAX_SERIES).map((s, i) => ({ ...s, slot: i })),
    [series],
  )

  const plotted = useMemo(() => {
    const shown = slots.filter((s) => !hiddenSyms.has(s.symbol))
    if (mode !== 'indexed') return shown
    // Index each series to its first close in range: % change from range start.
    // MAs are indexed to the same base so they stay comparable to their price line.
    return shown.map((s) => {
      const base = s.values.find((v) => v !== null)
      const toIdx = (v) => (v === null || v === undefined || !base ? null : ((v - base) / base) * 100)
      return {
        ...s,
        values: s.values.map(toIdx),
        ma_50: s.ma_50 ? s.ma_50.map(toIdx) : undefined,
        ma_200: s.ma_200 ? s.ma_200.map(toIdx) : undefined,
      }
    })
  }, [slots, hiddenSyms, mode])

  // MA overlays share the ticker's hue; line style tells them apart
  const maLayers = [
    { key: 'ma_50', label: 'MA50', note: 'dashed = 50-day MA', cls: 'ma-line', keyCls: 'ma-key', show: showMA50 },
    { key: 'ma_200', label: 'MA200', note: 'dotted = 200-day MA', cls: 'ma200-line', keyCls: 'ma200-key', show: showMA200 },
  ].filter((l) => l.show)

  const { yMin, yMax, ticks } = useMemo(() => {
    const all = plotted
      .flatMap((s) => [
        ...s.values,
        ...maLayers.flatMap((l) => s[l.key] ?? []),
      ])
      .filter((v) => v !== null)
    if (all.length === 0) return { yMin: 0, yMax: 1, ticks: [] }
    const min = Math.min(...all)
    const max = Math.max(...all)
    const t = niceTicks(min, max)
    return {
      yMin: Math.min(min, t[0] ?? min),
      yMax: Math.max(max, t[t.length - 1] ?? max),
      ticks: t,
    }
  }, [plotted, showMA50, showMA200]) // eslint-disable-line react-hooks/exhaustive-deps

  const n = dates.length
  if (n < 2 || slots.length === 0) return <div className="chart-empty">No history to chart.</div>

  // Past ~13 months, day-of-month axis labels stop being meaningful
  const longSpan =
    new Date(dates[n - 1]) - new Date(dates[0]) > 400 * 24 * 3600 * 1000

  const x = (i) => M.left + (i / (n - 1)) * (W - M.left - M.right)
  const y = (v) => M.top + (1 - (v - yMin) / (yMax - yMin)) * (H - M.top - M.bottom)

  // ~6 x-axis labels, always including the first and last date
  const xTickStep = Math.max(1, Math.round((n - 1) / 5))
  const xTicks = []
  for (let i = 0; i < n; i += xTickStep) xTicks.push(i)
  if (xTicks[xTicks.length - 1] !== n - 1) xTicks.push(n - 1)

  const pathFor = (values) => {
    let d = ''
    let pen = false
    values.forEach((v, i) => {
      if (v === null) { pen = false; return }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      pen = true
    })
    return d
  }

  const idxFromPointer = (e) => {
    const rect = svgRef.current.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * W
    const frac = (px - M.left) / (W - M.left - M.right)
    return Math.max(0, Math.min(n - 1, Math.round(frac * (n - 1))))
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowRight') { setHoverIdx((i) => Math.min(n - 1, (i ?? 0) + 1)); e.preventDefault() }
    if (e.key === 'ArrowLeft') { setHoverIdx((i) => Math.max(0, (i ?? n - 1) - 1)); e.preventDefault() }
    if (e.key === 'Escape') setHoverIdx(null)
  }

  const tooltipRows = hoverIdx === null ? [] :
    plotted
      .map((s) => ({
        symbol: s.symbol,
        value: s.values[hoverIdx],
        mas: maLayers.map((l) => ({ label: l.label, value: s[l.key]?.[hoverIdx] ?? null })),
        color: seriesColor(s.slot),
      }))
      .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))

  const tooltipOnLeft = hoverIdx !== null && x(hoverIdx) > W * 0.62

  return (
    <div className="chart-wrap">
      <div className="legend" role="list">
        {slots.map((s) => {
          const off = hiddenSyms.has(s.symbol)
          return (
            <button
              key={s.symbol}
              type="button"
              role="listitem"
              className={`legend-chip ${off ? 'off' : ''} ${!off && focusSym && focusSym !== s.symbol ? 'dimmed' : ''}`}
              aria-pressed={!off}
              title={off ? `Show ${s.symbol}` : `Hide ${s.symbol}`}
              onClick={() => toggleSym(s.symbol)}
              onMouseEnter={() => setFocusSym(s.symbol)}
              onMouseLeave={() => setFocusSym(null)}
              onFocus={() => setFocusSym(s.symbol)}
              onBlur={() => setFocusSym(null)}
            >
              <span className="line-key" style={{ background: seriesColor(s.slot) }} aria-hidden="true" />
              {s.symbol}
            </button>
          )
        })}
        {maLayers.map((l) => (
          <span className="legend-note" key={l.key}>
            <span className={`line-key ${l.keyCls}`} aria-hidden="true" /> {l.note}
          </span>
        ))}
        {series.length > MAX_SERIES && (
          <span className="legend-note">first {MAX_SERIES} of {series.length} shown</span>
        )}
      </div>

      <div className="chart-stage">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="chart-svg"
          role="img"
          aria-label={`${mode === 'indexed' ? 'Percent change' : 'Price'} over time for ${plotted.map((s) => s.symbol).join(', ')}`}
          tabIndex={0}
          onMouseMove={(e) => setHoverIdx(idxFromPointer(e))}
          onMouseLeave={() => setHoverIdx(null)}
          onKeyDown={onKeyDown}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="gridline" x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} />
              <text className="axis-text" x={M.left - 8} y={y(t) + 4} textAnchor="end">
                {mode === 'indexed'
                  ? `${t >= 0 ? '+' : ''}${Number(t.toFixed(1))}%`
                  : `$${t.toLocaleString('en-US')}`}
              </text>
            </g>
          ))}
          {mode === 'indexed' && yMin < 0 && yMax > 0 && (
            <line className="baseline" x1={M.left} x2={W - M.right} y1={y(0)} y2={y(0)} />
          )}
          {xTicks.map((i) => (
            <text key={i} className="axis-text" x={x(i)} y={H - 8} textAnchor="middle">
              {fmtDate(dates[i], longSpan ? 'monthYear' : 'short')}
            </text>
          ))}

          {maLayers.map((l) =>
            plotted.map((s) => s[l.key] && (
              <path
                key={`${s.symbol}-${l.key}`}
                d={pathFor(s[l.key])}
                className={l.cls}
                stroke={seriesColor(s.slot)}
                opacity={focusSym && focusSym !== s.symbol ? 0.15 : 0.65}
              />
            )),
          )}
          {plotted.map((s) => (
            <path
              key={s.symbol}
              d={pathFor(s.values)}
              className="series-line"
              stroke={seriesColor(s.slot)}
              opacity={focusSym && focusSym !== s.symbol ? 0.2 : 1}
            />
          ))}

          {hoverIdx !== null && (
            <g>
              <line className="crosshair" x1={x(hoverIdx)} x2={x(hoverIdx)} y1={M.top} y2={H - M.bottom} />
              {plotted.map((s) =>
                s.values[hoverIdx] !== null && (
                  <circle
                    key={s.symbol}
                    cx={x(hoverIdx)}
                    cy={y(s.values[hoverIdx])}
                    r={4}
                    fill={seriesColor(s.slot)}
                    className="hover-dot"
                  />
                ),
              )}
            </g>
          )}
        </svg>

        {hoverIdx !== null && tooltipRows.length > 0 && (
          <div
            className="tooltip"
            style={{
              left: `${(x(hoverIdx) / W) * 100}%`,
              transform: tooltipOnLeft ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)',
            }}
          >
            <div className="tooltip-date">{fmtDate(dates[hoverIdx], 'full')}</div>
            {tooltipRows.map((r) => (
              <div className="tooltip-row" key={r.symbol}>
                <span className="line-key" style={{ background: r.color }} aria-hidden="true" />
                <span className="tooltip-value">{fmtValue(r.value, mode)}</span>
                <span className="tooltip-sym">{r.symbol}</span>
                {r.mas.map((m) => m.value !== null && (
                  <span className="tooltip-ma" key={m.label}>{m.label} {fmtValue(m.value, mode)}</span>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <details className="data-table">
        <summary>View data table</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                {plotted.map((s) => <th key={s.symbol}>{s.symbol}</th>)}
                {maLayers.flatMap((l) =>
                  plotted.map((s) => <th key={`${s.symbol}-${l.key}`}>{s.symbol} {l.label}</th>),
                )}
              </tr>
            </thead>
            <tbody>
              {dates.map((d, i) => (
                <tr key={d}>
                  <td>{d}</td>
                  {plotted.map((s) => <td key={s.symbol}>{fmtValue(s.values[i], mode)}</td>)}
                  {maLayers.flatMap((l) =>
                    plotted.map((s) => (
                      <td key={`${s.symbol}-${l.key}`}>{fmtValue(s[l.key]?.[i] ?? null, mode)}</td>
                    )),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
