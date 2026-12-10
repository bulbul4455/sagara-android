import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { demo, loadAccess, pair, readState, sendCommand, type Access, type Command, type Snapshot } from './gateway'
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
  processComplete: 'Proses pengeringan selesai.',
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
  return hours > 0 ? `${hours} jam ${minutes} menit` : `${minutes} menit ${remainder} detik`
}

function Pairing({ onPaired }: { onPaired: (access: Access) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      onPaired(await pair(String(form.get('address')), String(form.get('code'))))
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Pemasangan belum berhasil.')
    } finally {
      setBusy(false)
    }
  }

  return <details className="panel">
    <summary>Pasangkan HP dengan bantuan teknisi</summary>
    <form onSubmit={submit}>
      <p>Pemasangan ini hanya dilakukan sekali pada HP ini.</p>
      <label htmlFor="address">Alamat gateway</label>
      <input id="address" name="address" type="url" placeholder="https://..." autoCapitalize="none" required />
      <label htmlFor="code">Kode pemasangan</label>
      <input id="code" name="code" type="text" autoCapitalize="none" spellCheck={false} required />
      <button disabled={busy}>{busy ? 'Sedang memasangkan…' : 'Pasangkan HP'}</button>
      {error && <p role="alert" className="warning">{error}</p>}
    </form>
  </details>
}

function Dashboard({ access, onRevoked, onPaired }: {
  access: Access
  onRevoked: () => void
  onPaired: (access: Access) => void
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [link, setLink] = useState<'loading' | 'ready' | 'offline'>('loading')
  const [temperature, setTemperature] = useState('')
  const [minutes, setMinutes] = useState('')
  const [review, setReview] = useState<{ targetTemp: number; minutes: number }>()
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<Command['action']>()
  const [needsCheck, setNeedsCheck] = useState(false)
  const activeRequest = useRef<{ action: Command['action'] }>(null)
  const stateEpoch = useRef(0)

  useEffect(() => {
    let alive = true
    let revision = 0
    let task: ReturnType<typeof setTimeout>
    async function refresh() {
      const request = ++revision
      const epoch = stateEpoch.current
      try {
        const result = await readState(access)
        if (!alive || request !== revision || document.hidden) return
        if (result.status === 401) return onRevoked()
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
  }, [access, onRevoked])

  const data = snapshot?.telemetry
  const fresh = link === 'ready' && !!snapshot?.fresh && !!data
  const active = !!data?.jobActive || data?.processState === 'running' || data?.processState === 'paused'
  const remote = fresh && data?.mode === 'web'
  const canHeat = remote && !!data?.sensorOk && data.temp !== null && data.temp < 65
    && data.processState !== 'error' && !pending && !needsCheck
  const canStart = canHeat && !active
  const canResume = canHeat && data.jobActive && data.processState === 'paused'
  const showStop = (active && data?.mode !== 'manual') || !!pending || needsCheck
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
      const { status, data } = await sendCommand(access, command)
      if (activeRequest.current !== request) return
      if (status === 401) return onRevoked()
      if (data.state && !document.hidden) {
        ++stateEpoch.current
        setSnapshot(data.state)
        setLink('ready')
      }
      if (status !== 200 || data.code !== 'confirmed') {
        if (status !== 200 || data.code === 'unconfirmed') setNeedsCheck(true)
        setMessage(errorLabels[data.code] ?? errorLabels.unconfirmed)
        return
      }
      setNeedsCheck(false)
      setMessage({
        start: 'Alat mengonfirmasi pemanasan dimulai.',
        resume: 'Alat mengonfirmasi pemanasan dilanjutkan.',
        stop: 'Alat mengonfirmasi pemanasan berhenti.',
      }[command.action])
    } catch {
      if (activeRequest.current === request) {
        setNeedsCheck(true)
        setMessage(errorLabels.unconfirmed)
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
      setReview({ targetTemp: Number(temperature), minutes: Number(minutes) })
    }
  }

  return <>
    <section className="panel reading" aria-labelledby="title">
      <h1 id="title">Kontrol pengering</h1>
      {demo && <p className="warning">Simulasi. Tidak terhubung ke alat nyata.</p>}
      <p className="status" role="status">{status}</p>
      <div className="temperature">
        <span>{fresh ? 'Suhu saat ini' : 'Suhu terakhir terbaca'}</span>
        <strong>{data?.temp == null ? 'Belum tersedia' : `${data.temp.toLocaleString('id-ID', { maximumFractionDigits: 1 })} °C`}</strong>
      </div>
      {data && <dl>
        <div><dt>Suhu target</dt><dd>{data.targetTemp > 0 ? `${data.targetTemp} °C` : 'Belum diatur'}</dd></div>
        <div><dt>Sisa waktu</dt><dd>{data.timerWaitingForSetpoint ? 'Menunggu suhu target'
          : data.timerRemaining >= 0 ? timer(data.timerRemaining) : 'Tidak ada timer'}</dd></div>
      </dl>}
    </section>
    {snapshot?.alarm && <p className="warning" role="status">Pemberitahuan terakhir: {alarmLabels[snapshot.alarm.type]}</p>}
    {data && fresh && !data.sensorOk && <p className="warning">Sensor suhu bermasalah. Periksa alat secara langsung.</p>}
    {data && fresh && ((data.temp !== null && data.temp >= 65) || data.processState === 'error')
      && <p className="warning">Pemanasan tidak bisa dimulai. Periksa kondisi alat secara langsung.</p>}
    {fresh && data?.mode === 'manual' && <p className="warning">Alat dalam mode manual. Gunakan kontrol pada alat.</p>}
    {showStop && <section className="panel controls" aria-label="Kontrol proses">
      <button className="danger" disabled={!remote || pending === 'stop' || (!active && !needsCheck)}
        onClick={() => void run({ action: 'stop' })}>
        {pending === 'stop' ? 'Sedang menghentikan…' : 'Hentikan pemanasan'}
      </button>
      {!remote && <p className="warning">Penghentian lewat HP tidak tersedia. Gunakan kontrol pada alat.</p>}
      {data?.processState === 'paused' && data.jobActive && <button disabled={!canResume} onClick={() => void run({ action: 'resume' })}>
        Lanjutkan pemanasan
      </button>}
    </section>}
    {message && <p className="notice" role="status">{message}</p>}
    {!active && !pending && <section className="panel" aria-labelledby="settings">
      <h2 id="settings">Atur pemanasan</h2>
      {review ? <div className="controls">
        <p>Suhu target <strong>{review.targetTemp} °C</strong>, selama <strong>{review.minutes} menit</strong>. Waktu dihitung setelah suhu target tercapai.</p>
        <button autoFocus disabled={!canStart} onClick={() => void run({ action: 'start', ...review })}>Konfirmasi mulai</button>
        <button className="secondary" onClick={() => setReview(undefined)}>Kembali ke pengaturan</button>
      </div> : <form onSubmit={reviewStart}>
        <label htmlFor="temperature">Suhu target (°C)</label>
        <input id="temperature" type="number" inputMode="numeric" min="1" max="60" step="1" required
          value={temperature} onChange={(event) => setTemperature(event.target.value)} />
        <label htmlFor="minutes">Durasi (menit)</label>
        <input id="minutes" type="number" inputMode="numeric" min="1" max="1440" step="1" required
          value={minutes} onChange={(event) => setMinutes(event.target.value)} />
        <button disabled={!canStart}>Mulai pemanasan</button>
      </form>}
    </section>}
    {link === 'offline' && !demo && !active && !pending && !needsCheck && <Pairing onPaired={onPaired} />}
  </>
}

function App() {
  const [access, setAccess] = useState<Access>()
  const [loading, setLoading] = useState(true)
  const [revoked, setRevoked] = useState(false)
  const [storageIssue, setStorageIssue] = useState(false)
  const onRevoked = useRef(() => { setRevoked(true); setAccess(undefined) }).current

  useEffect(() => {
    loadAccess().then(setAccess, () => setStorageIssue(true)).finally(() => setLoading(false))
  }, [])

  return <>
    <header><span>SAGARA</span></header>
    <main>
      {access ? <Dashboard key={access.token} access={access} onRevoked={onRevoked} onPaired={setAccess} /> : <>
        <section className="panel reading">
          <h1>Kontrol pengering</h1>
          <p role="status">{loading ? 'Menyiapkan panel kontrol…' : revoked ? 'Akses HP ini dicabut.'
            : storageIssue ? 'Akses HP tidak dapat dibaca. Pasangkan kembali dengan teknisi.' : 'HP belum dipasangkan ke alat.'}</p>
        </section>
        {!loading && <Pairing onPaired={setAccess} />}
      </>}
    </main>
    <footer>Panel kontrol pengering SAGARA</footer>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
