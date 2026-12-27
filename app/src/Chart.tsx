import type { Snapshot } from './gateway'

const windowMs = 30 * 60_000

export function Chart({ state, fresh, now }: { state?: Snapshot; fresh: boolean; now: number }) {
  const points = state?.samples.filter(p => p.at >= now - windowMs && p.at <= now) ?? []
  const xScale = (time: number) => 380 - 340 * (now - time) / windowMs
  const values = points.flatMap(p => p.temp === null ? [] : [p.temp])
  const data = fresh ? state?.telemetry : null
  const target = data?.targetTemp ?? 0
  const min = Math.min(20, ...values)
  const max = Math.max(85, target, ...values) + 5
  const y = (v: number) => 215 - 195 * (v - min) / (max - min)
  const segments: { start: number; end: number; path: string; y: number }[] = []
  let last = 0
  for (const p of points) {
    if (p.temp === null) { last = 0; continue }
    const x = xScale(p.at)
    const point = `${x},${y(p.temp)}`
    if (!last || p.at - last > 5500) segments.push({ start: x, end: x, path: `M${point}`, y: y(p.temp) })
    else {
      const segment = segments[segments.length - 1]
      segment.path += ` L${point}`
      segment.end = x
      segment.y = y(p.temp)
    }
    last = p.at
  }
  return <section className="panel chart"><h2>Grafik Suhu Real-Time</h2>
    <div className="temperatures">
      <div><small>Suhu Aktual</small><strong>{data?.sensorOk && data.temp !== null ? `${data.temp.toFixed(1)}°C` : '--'}</strong></div>
      <div><small>Target Suhu</small><strong>{data ? `${target.toFixed(1)}°C` : '--'}</strong></div>
    </div>
    <svg viewBox="0 0 400 245" role="img" aria-label="Grafik suhu aktual dan target dalam 30 menit terakhir">
      <defs><linearGradient id="heat" x2="0" y2="1">
        <stop stopColor="#ff4d00" stopOpacity=".3"/><stop offset="1" stopColor="#ff4d00" stopOpacity=".05"/>
      </linearGradient></defs>
      {[20, 68.75, 117.5, 166.25, 215].map(row => <path key={row} d={`M40 ${row}h340`} stroke="#e5e5e5"/>)}
      {[min, max].map(v => <text key={v} x="32" y={y(v)+3} textAnchor="end">{Math.round(v)}°</text>)}
      {target >= min && <path d={`M40 ${y(target)}h340`} stroke="#17466f" strokeDasharray="5 5" strokeWidth="2"/>}
      {segments.map(({path, start, end, y}, i) => <g key={i}>
        <path d={`${path} L${end} 215 L${start} 215 Z`} fill="url(#heat)"/>
        <path d={path} fill="none" stroke="#ff4d00" strokeWidth="3" strokeLinejoin="round"/>
        <circle cx={end} cy={y} r="4" fill="#ff4d00"/>
      </g>)}
      {[30, 20, 10, 0].map(minutes => <text key={minutes} x={xScale(now - minutes * 60_000)}
        y="238" textAnchor={minutes === 0 ? 'end' : 'middle'}>
        {minutes ? `−${minutes} mnt` : 'Sekarang'}
      </text>)}
    </svg>
  </section>
}
