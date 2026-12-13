import { useEffect, useRef, useState, type FormEvent } from 'react'
import { demo, readState, sendCommand, type Command, type Snapshot } from './gateway'
import { Chart } from './Chart'
import './styles.css'

const statusLabels = {
  idle: 'Alat siap',
  running: 'Sedang memanaskan',
  paused: 'Pemanasan dijeda',
  complete: 'Pengeringan selesai',
  stopped: 'Pemanasan berhenti',
  error: 'Alat mengalami gangguan',
}

const alarmLabels = {
  overTemp: 'Alat melaporkan suhu terlalu tinggi.',
  sensorFail: 'Alat melaporkan gangguan sensor suhu.',
  connectionLost: 'Alat melaporkan gangguan koneksi.',
  processComplete: 'Proses berakhir karena batas waktu alat.',
  timerComplete: 'Waktu pengeringan selesai.',
}

const errorLabels: Record<string, string> = {
  busy: 'Alat sedang memproses perintah lain. Periksa status alat.',
  unavailable: 'Kontrol tidak tersedia. Periksa koneksi dan mode alat.',
  rejected: 'Alat menolak perintah. Periksa status alat.',
  invalid: 'Perintah tidak valid. Periksa pengaturan.',
  unconfirmed: 'Alat belum mengonfirmasi perintah. Periksa alat secara langsung.',
}

function timer(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainder = seconds % 60
  return [ ...(hours ? [hours] : []), minutes, remainder ].map(n => String(n).padStart(2, '0')).join(':')
}

export function Dashboard({ onRevoked }: {
  onRevoked: () => void
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [link, setLink] = useState<'loading' | 'ready' | 'offline'>('loading')
  const [temperature, setTemperature] = useState('')
  const [minutes, setMinutes] = useState('')
  const [review, setReview] = useState<{ targetTemp: number; minutes: number | null }>()
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<Command['action']>()
  const [needsCheck, setNeedsCheck] = useState(false)
  const activeRequest = useRef<{ action: Command['action'] }>(null)
  const stateEpoch = useRef(0)
  const editedMinutes = useRef(false)
  const target = snapshot?.telemetry?.targetTemp
  const duration = snapshot?.telemetry?.timerDuration
  useEffect(() => {
    if (target) setTemperature(String(target))
  }, [target])
  useEffect(() => {
    if (!editedMinutes.current && duration && duration % 6 === 0 && duration <= 86400) {
      setMinutes(String(duration / 60))
    }
  }, [duration])

  useEffect(() => {
    let alive = true
    let revision = 0
    let task: ReturnType<typeof setTimeout>
    async function refresh() {
      const request = ++revision
      const epoch = stateEpoch.current
      try {
        const result = await readState()
        if (!alive || request !== revision || document.hidden) return
        if ([401, 403].includes(result.status)) return onRevoked()
        if (epoch !== stateEpoch.current) return
        if (result.status !== 200) throw new Error()
        setSnapshot(result.data)
        setLink('ready')
      } catch {
        if (alive && request === revision && epoch === stateEpoch.current) setLink('offline')
      } finally {
        if (alive && request === revision && !document.hidden) task = setTimeout(refresh, 1200)
      }
    }

    function visibilityChanged() {
      ++revision
      clearTimeout(task)
      setLink('loading')
      setReview(undefined)
      if (!document.hidden) void refresh()
    }

    void refresh()
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      alive = false
      clearTimeout(task)
      document.removeEventListener('visibilitychange', visibilityChanged)
    }
  }, [onRevoked])

  const data = snapshot?.telemetry
  const fresh = link === 'ready' && !!snapshot?.fresh && !!data
  const active = !!data?.jobActive || data?.processState === 'running' || data?.processState === 'paused'
  const remote = fresh && data?.mode === 'web'
  const canHeat = remote && !!data?.sensorOk && data.temp !== null && data.temp < 65
    && data.processState !== 'error' && !pending && !needsCheck
  const canStart = canHeat && !active
  const canResume = canHeat && data.jobActive && data.processState === 'paused'
  const status = fresh ? statusLabels[data.processState] : ({
    loading: 'Menghubungkan ke alat…',
    offline: 'Koneksi terputus',
    ready: snapshot?.connected && snapshot.online ? 'Menunggu data terbaru' : 'Alat tidak terhubung',
  }[link])

  async function run(command: Command) {
    if (activeRequest.current && (command.action !== 'stop' || activeRequest.current.action === 'stop')) return
    const request = { action: command.action }
    activeRequest.current = request
    setReview(undefined)
    setPending(command.action)
    setMessage('Menunggu konfirmasi dari alat…')
    try {
      const { status, data } = await sendCommand(command)
      if (activeRequest.current !== request) return
      if ([401, 403].includes(status)) return onRevoked()
      if (data.state && !document.hidden) {
        ++stateEpoch.current
        setSnapshot(data.state)
        setLink('ready')
      }
      if (status !== 200 || data.code !== 'confirmed') {
        if (status !== 200 || data.code === 'unconfirmed') setNeedsCheck(true)
        setMessage(command.action === 'stop' && data.code === 'unconfirmed'
          ? 'Penghentian belum terkonfirmasi. Periksa alat secara langsung.' : errorLabels[data.code] ?? errorLabels.unconfirmed)
        return
      }
      setNeedsCheck(false)
      setMessage({
        start: 'Alat mengonfirmasi pemanasan dimulai.',
        resume: 'Alat mengonfirmasi pemanasan dilanjutkan.',
        stop: 'Alat mengonfirmasi pemanasan berhenti.',
        setTarget: 'Suhu target dikonfirmasi alat.',
        setMode: 'Mode operasi dikonfirmasi alat.',
      }[command.action])
    } catch {
      if (activeRequest.current === request) {
        setNeedsCheck(true)
        setMessage(command.action === 'stop' ? 'Penghentian belum terkonfirmasi. Periksa alat secara langsung.' : errorLabels.unconfirmed)
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setPending(undefined)
      }
    }
  }

  function reviewStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (canStart) {
      setMessage('')
      setReview({ targetTemp: Number(temperature), minutes: minutes === '' ? null : Number(minutes) })
    }
  }

  return <>
    <section className="intro" aria-labelledby="title">
      <h1 id="title">Kontrol Furnace</h1>
      {demo && <p className="warning">Simulasi. Tidak terhubung ke alat nyata.</p>}
      <div className="signals">{[
        ['ESP32', link === 'ready' && snapshot?.connected ? snapshot.online ? 'Online' : 'Offline' : 'Belum diketahui'],
        ['Sensor Suhu', fresh ? data.sensorOk ? 'Siap' : 'Error' : 'Belum diketahui'],
        ['MQTT', link === 'ready' ? snapshot?.connected ? 'Terhubung' : 'Terputus' : 'Belum diketahui'],
      ].map(([label, value]) => <span key={label} data-ok={['Siap', 'Online', 'Terhubung'].includes(value)}>{label}: {value}</span>)}</div>
    </section>
    <section className="panel reading">
      <div className="temperature">
        <span>Timer Pengeringan{data && !fresh ? ' · Data terakhir' : ''}</span>
        <strong>{!data ? '--:--' : data.timerRemaining >= 0 ? timer(data.timerRemaining) : active ? 'Kontinu' : 'Standby'}</strong>
        <p className="status" role="status">{status}</p>
        {data?.timerWaitingForSetpoint && <p>Menunggu suhu target</p>}
      </div>
      {data && !fresh && <p className="warning">Data terakhir. Kondisi heater saat ini belum diketahui.</p>}
      <dl>
        <div><dt>Suhu aktual</dt><dd>{data?.temp == null ? 'Belum tersedia' : `${data.temp} °C`}</dd></div>
        <div><dt>Target suhu</dt><dd>{data?.targetTemp ? `${data.targetTemp} °C` : 'Belum diatur'}</dd></div>
        <div><dt>Duty cycle SSR</dt><dd>{data?.duty == null ? 'Belum tersedia' : `${data.duty.toFixed(1)}%`}</dd></div>
        <div><dt>Heater</dt><dd>{!data ? 'Belum diketahui' : data.heaterOn ? 'ON' : 'OFF'}</dd></div>
      </dl>
    </section>
    {snapshot?.alarm && <p className="warning" role="status">Pemberitahuan terakhir: {alarmLabels[snapshot.alarm.type]}</p>}
    {data && fresh && !data.sensorOk && <p className="warning">Sensor suhu bermasalah. Periksa alat secara langsung.</p>}
    {data && fresh && ((data.temp !== null && data.temp >= 65) || data.processState === 'error')
      && <p className="warning">Pemanasan tidak bisa dimulai. Periksa kondisi alat secara langsung.</p>}
    {fresh && data?.mode === 'manual' && <p className="warning">Alat dalam mode manual. Gunakan kontrol pada alat.</p>}
    <section className="panel controls" aria-label="Kontrol proses">
      <h2>Panel Kontrol</h2>
      <span>Mode operasi</span><div className="modes">{(['manual', 'web'] as const).map(mode =>
        <button key={mode} className="secondary" aria-pressed={fresh && data.mode === mode}
          disabled={!fresh || active || !!pending || data?.mode === mode}
          onClick={() => void run({ action: 'setMode', mode })}>{mode === 'web' ? 'Web Control' : 'Manual'}</button>)}</div>
      <button className="danger" disabled={!remote || pending === 'stop'}
        onClick={() => void run({ action: 'stop' })}>
        {pending === 'stop' ? 'Sedang menghentikan…' : 'Stop / Emergency'}
      </button>
      {!remote && <p className="warning">Penghentian lewat HP tidak tersedia. Gunakan kontrol pada alat.</p>}
      {data?.processState === 'paused' && data.jobActive && <button disabled={!canResume} onClick={() => void run({ action: 'resume' })}>
        Lanjutkan pemanasan
      </button>}
    </section>
    {message && <p className="notice" role="status">{message}</p>}
    <section className="panel" aria-labelledby="settings">
      <h2 id="settings">Atur pemanasan</h2>
      {review ? <div className="controls">
        <p>Suhu target <strong>{review.targetTemp} °C</strong>. {review.minutes === null ? 'Mode kontinu, tanpa timer.' : `${review.minutes} menit setelah suhu target tercapai.`}</p>
        <button autoFocus disabled={!canStart} onClick={() => void run({ action: 'start', ...review })}>Konfirmasi mulai</button>
        <button className="secondary" onClick={() => setReview(undefined)}>Kembali ke pengaturan</button>
      </div> : <form onSubmit={reviewStart}>
        <label htmlFor="temperature">Suhu target (°C)</label>
        <input id="temperature" type="number" inputMode="numeric" min="1" max="60" step="1" required
          value={temperature} onChange={(event) => setTemperature(event.target.value)} />
        <button type="button" className="secondary" disabled={!canHeat || !Number.isInteger(Number(temperature)) || +temperature < 1 || +temperature > 60}
          onClick={() => void run({ action: 'setTarget', targetTemp: +temperature })}>Set suhu target</button>
        <label htmlFor="minutes">Durasi timer (menit, opsional)</label>
        <input id="minutes" type="number" inputMode="decimal" min=".1" max="1440" step=".1" placeholder="Kosongkan untuk mode kontinu"
          value={minutes} onChange={(event) => { editedMinutes.current = true; setMinutes(event.target.value) }} />
        <button className="start" disabled={!canStart}>Mulai pemanasan</button>
      </form>}
    </section>
    <Chart state={snapshot} fresh={fresh}/>
  </>
}
