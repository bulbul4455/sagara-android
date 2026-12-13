import type { Snapshot } from './gateway'

export function Chart({ state, fresh }: { state?: Snapshot; fresh: boolean }) {
  const points = state?.samples ?? []
  const values = points.flatMap(p => p.temp === null ? [] : [p.temp])
  const target = state?.telemetry?.targetTemp || 0
  const min = Math.min(20, ...values)
  const max = Math.max(90, target, ...values)
  const y = (v: number) => 108 - 90 * (v - min) / (max - min)
  let path = ''
  let last = 0
  for (const p of points) {
    if (p.temp === null) { last = 0; continue }
    const x = 34 + 258 * (1 - ((state?.now ?? p.at) - p.at) / 60000)
    path += `${p.at - last > 5500 ? 'M' : 'L'}${x.toFixed(1)},${y(p.temp).toFixed(1)} `
    last = p.at
  }
  return <section className="panel"><h2>Grafik Suhu Real-Time</h2>
    {!values.length ? <p>Belum ada pembacaan suhu dalam 60 detik terakhir.</p> : <>
      <p>{fresh ? 'Suhu aktual' : 'Data terakhir'} · Target {target ? `${target} °C` : 'belum diatur'}</p>
      <svg viewBox="0 0 300 132" role="img" aria-label="Grafik suhu aktual dan target, rentang 60 detik">
        {[min, max].map(v => <g key={v}><text x="0" y={y(v) + 3}>{Math.round(v)}°</text><path d={`M34 ${y(v)}h258`} stroke="#ddd"/></g>)}
        {target > 0 && <path d={`M34 ${y(target)}h258`} stroke="#17466f" strokeDasharray="4 4"/>}
        <path d={path} fill="none" stroke="#b94218" strokeWidth="2.5"/>
        <text x="34" y="128">60 detik lalu</text><text x="292" y="128" textAnchor="end">{fresh ? 'Sekarang' : 'Terakhir'}</text>
      </svg></>}
  </section>
}
