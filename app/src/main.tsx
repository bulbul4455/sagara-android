import { useEffect, useRef, useState, type FormEvent } from 'react'
import { demo, readState, sendCommand, type Command, type Snapshot } from './gateway'
import { Chart } from './Chart'
import { Gauge, Power, PowerOff, Play } from 'lucide-react'
import './styles.css'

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
  const [clock, setClock] = useState(Date.now)
  const updatedAt = useRef(0)
  function applyState(next: Snapshot) {
    updatedAt.current = Date.now()
    setClock(updatedAt.current)
    setSnapshot(next)
    setLink('ready')
  }
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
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
        applyState(result.data)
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

  const age = snapshot?.receivedAt != null
    ? snapshot.now - snapshot.receivedAt + Math.max(0, clock - updatedAt.current) : Infinity
  const data = link === 'ready' && snapshot?.fresh && age < 10000 ? snapshot.telemetry : null
  const fresh = !!data
  const active = !!data?.jobActive || data?.processState === 'running' || data?.processState === 'paused'
  const remote = fresh && data?.mode === 'web'
  const canHeat = remote && !!data?.sensorOk && data.temp !== null && data.temp < 65
    && data.processState !== 'error' && !pending && !needsCheck
  const canStart = canHeat && !active
  const canResume = canHeat && data.jobActive && data.processState === 'paused'
  const paused = data?.processState === 'paused'
  const running = data?.processState === 'running'
  const waiting = data?.timerWaitingForSetpoint
  const timed = data && data.timerRemaining >= 0
  const elapsed = running && !waiting ? Math.max(0, Math.floor(age / 1000)) : 0
  const remaining = timed ? timer(Math.max(0, data.timerRemaining - elapsed)) : running ? 'KONTINU' : '--:--'
  const timerLabel = !data ? 'Tanpa data' : paused ? data.sensorOk ? 'Dijeda' : 'Jeda · Sensor Error'
    : waiting ? 'Menunggu Suhu Target' : running ? timed ? 'Running' : 'Tanpa batas waktu'
    : data.processState === 'complete' ? 'Finished' : data.processState === 'error' ? 'Error' : 'Standby'
  const broker = link === 'ready' && snapshot?.connected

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
        applyState(data.state)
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
      <p>Monitoring dan kendali tungku listrik pengering genteng secara real-time.</p>
      {demo && <p className="warning">Simulasi. Tidak terhubung ke alat nyata.</p>}
      <div className="signals" role="status">
        <span className={fresh ? 'ok' : ''}>ESP32 · {fresh ? 'Online' : 'Tanpa data'}</span>
        <span className={!data ? '' : data.sensorOk ? 'ok' : 'fault'}>Sensor Suhu · {!data ? 'Belum diketahui' : data.sensorOk ? 'OK' : 'Error'}</span>
        <span className={broker ? 'ok' : link === 'loading' ? '' : 'fault'}>MQTT {broker ? 'Connected' : link === 'loading' ? 'Connecting…' : 'Disconnected'}</span>
      </div>
    </section>
    {!fresh && <p className="warning" role="status">{link === 'loading' ? 'Menghubungkan ke alat…' :
      'Status pemanas belum diketahui. Pemanas mungkin masih aktif. Periksa koneksi alat.'}</p>}
    <section className="panel timer-panel">
      <h2>Timer Pengeringan</h2>
      <div className="timer-row">
        <strong role="timer" className={remaining.length > 5 ? 'long' : ''}>{remaining}</strong>
        <span className={paused || waiting ? 'waiting' : running ? 'ok' : ''}>{timerLabel}</span>
      </div>
    </section>
    <div className="metrics">
      <div className="panel duty"><Gauge size={26}/><div><small>Duty Cycle SSR</small>
        <strong>{data?.duty == null ? '--' : `${data.duty.toFixed(1)}%`}</strong>
        <small>{!data ? 'Tanpa data' : data.heaterOn ? 'Heater ON' : 'Heater OFF'}</small></div>
      </div>
      <div className="panel metric" data-state={data?.processState}><Gauge size={20}/><div>
        <small>Status Proses</small><strong>{data?.processState ?? '--'}</strong></div></div>
      <div className="panel metric" data-state={data?.heaterOn ? 'running' : ''}><Power size={20}/><div>
        <small>Heater</small><strong>{!data ? '--' : data.heaterOn ? 'ON' : 'OFF'}</strong></div></div>
    </div>
    {snapshot?.alarm && <p className="warning" role="status">Pemberitahuan terakhir: {alarmLabels[snapshot.alarm.type]}</p>}
    {data && fresh && !data.sensorOk && <p className="warning">Sensor suhu bermasalah. Periksa alat secara langsung.</p>}
    {data && fresh && ((data.temp !== null && data.temp >= 65) || data.processState === 'error')
      && <p className="warning">Pemanasan tidak bisa dimulai. Periksa kondisi alat secara langsung.</p>}
    <section className="panel controls" aria-label="Kontrol proses">
      <h2>Panel Kontrol</h2>
      <div><span id="mode-label">Mode Operasi</span><div className="modes segmented" role="group" aria-labelledby="mode-label">{(['manual', 'web'] as const).map(mode =>
        <button key={mode} className="secondary" aria-pressed={fresh && data.mode === mode}
          disabled={!fresh || active || !!pending || data?.mode === mode}
          onClick={() => void run({ action: 'setMode', mode })}>{mode === 'web' ? 'Web Control' : 'Manual'}</button>)}</div></div>
      {message && <p className="notice" role="status">{message}</p>}
      {review ? <div className="controls">
        <p>Suhu target <strong>{review.targetTemp} °C</strong>. {review.minutes === null ? 'Mode kontinu, tanpa timer.' : `${review.minutes} menit setelah suhu target tercapai.`}</p>
        <button className="start" autoFocus disabled={!canStart} onClick={() => void run({ action: 'start', ...review })}>Konfirmasi mulai</button>
        <button className="secondary" onClick={() => setReview(undefined)}>Kembali ke pengaturan</button>
      </div> : <form onSubmit={reviewStart}>
        <label htmlFor="temperature">Target Suhu (°C)</label>
        <div className="target"><input id="temperature" placeholder="55" type="number" inputMode="numeric" min="1" max="60" step="1" required
          value={temperature} onChange={(event) => setTemperature(event.target.value)} />
        <button type="button" aria-label="Set suhu target" disabled={!canHeat || !Number.isInteger(Number(temperature)) || +temperature < 1 || +temperature > 60}
          onClick={() => void run({ action: 'setTarget', targetTemp: +temperature })}>Set</button></div>
        <label htmlFor="minutes">Durasi Timer (Menit) · Opsional</label>
        <input id="minutes" type="number" inputMode="decimal" min=".1" max="1440" step=".1" placeholder="Kosongkan untuk nyala terus" aria-describedby="timer-help"
          value={minutes} onChange={(event) => { editedMinutes.current = true; setMinutes(event.target.value) }} />
        <p id="timer-help">Jika diisi, timer dimulai otomatis setelah suhu target tercapai. Nilai terakhir dipakai otomatis. Kosongkan untuk mode kontinu.</p>
        {paused && data.jobActive ? <button type="button" className="start" disabled={!canResume} onClick={() => void run({ action: 'resume' })}>
          <Play size={19}/>Lanjutkan Pemanasan
        </button> : <button className="start" disabled={!canStart}><Power size={19}/>Mulai Pemanasan</button>}
      </form>}
      <button className="danger" disabled={!remote || pending === 'stop'}
        onClick={() => void run({ action: 'stop' })}>
        <PowerOff size={19}/>{pending === 'stop' ? 'Sedang menghentikan…' : 'Stop / Emergency'}
      </button>
      {!remote && <p className="help">Penghentian lewat HP tidak tersedia. Gunakan kontrol pada alat.</p>}
    </section>
    <Chart state={snapshot} fresh={fresh} now={snapshot ? snapshot.now + Math.max(0, clock - updatedAt.current) : clock}/>
  </>
}
