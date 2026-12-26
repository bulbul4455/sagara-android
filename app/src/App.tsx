import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Dashboard } from './main'
import { History } from './History'
import { api, auth, demo, push } from './gateway'
import logo from './logo.png'
import { ArrowLeft, History as HistoryIcon, LogOut } from 'lucide-react'

type Session = { uid: string; email: string; role: string }
const simulation = { uid: 'simulator', email: 'Simulasi lokal', role: 'operator' }

async function registerToken(token: string, remove = false) {
  const response = await api('/api/mobile/token', { token, remove })
  if (response.status !== 200) throw Error('Token notifikasi belum tersimpan di STB.')
}

function App() {
  const [session, setSession] = useState<Session>()
  const [signedIn, setSignedIn] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [history, setHistory] = useState(false)
  const [job, setJob] = useState('')
  const [pushStatus, setPushStatus] = useState('')
  const [pushBusy, setPushBusy] = useState(false)
  const [opened, setOpened] = useState<{ jobId: string; uid: string }>()
  const tokenRef = useRef('')
  const registered = useRef(Promise.resolve())

  async function enter(login = false) {
    setBusy(true)
    setError('')
    try {
      if (demo) { setSession(simulation); return }
      const { user } = login ? await auth.signInWithGoogle() : await auth.getCurrentUser()
      setSignedIn(!!user)
      if (!user) return
      // Only force a refresh when an operator explicitly retries after a role change.
      if (signedIn && !login) await auth.getIdToken({ forceRefresh: true })
      const result = await api<{ role: string }>('/session')
      if (result.status === 403) throw Error('Akun belum diberi peran operator atau admin SAGARA.')
      if (result.status !== 200) throw Error('Sesi tidak diterima gateway. Periksa akun dan konfigurasi Firebase.')
      setSession({ uid: user.uid, email: user.email || 'Akun Google', role: result.data.role })
    } catch (e) { setError(e instanceof Error ? e.message : 'Tidak dapat membuka sesi SAGARA.') }
    finally { setBusy(false) }
  }
  useEffect(() => { void enter() }, [])
  const revoke = useCallback(() => {
    setSession(undefined); setHistory(false); setError('Akses akun tidak berlaku. Periksa kembali sesi.')
  }, [])

  useEffect(() => {
    if (demo) return
    const handle = push.addListener('notificationActionPerformed', ({ notification }) => {
      const data = notification.data as { jobId?: string; uid?: string } | undefined
      if (data?.jobId && data.uid) setOpened({ jobId: data.jobId, uid: data.uid })
    })
    return () => { void handle.then(h => h.remove()) }
  }, [])
  useEffect(() => {
    if (!session || !opened) return
    if (opened.uid === session.uid) { setJob(opened.jobId); setHistory(true) }
    setOpened(undefined)
  }, [session, opened])

  const syncToken = useCallback((token: string) => {
    const operation = registered.current.then(async () => {
      await registerToken(token)
      tokenRef.current = token
      setPushStatus('Notifikasi selesai aktif.')
    })
    registered.current = operation.catch(() => {})
    return operation
  }, [])

  useEffect(() => {
    if (!session || demo) return
    let active = true
    async function restore() {
      if ((await push.checkPermissions()).receive !== 'granted') return
      const { token } = await push.getToken()
      if (active) await syncToken(token)
    }
    void restore().catch(() => setPushStatus('Notifikasi belum terhubung. Coba aktifkan kembali.'))
    const refresh = push.addListener('tokenReceived', async ({ token }) => {
      if (active && (await push.checkPermissions()).receive === 'granted') {
        await syncToken(token).catch(() => setPushStatus('Token baru belum tersimpan. Coba aktifkan kembali.'))
      }
    })
    const foreground = push.addListener('notificationReceived', ({ notification }) => {
      const data = notification.data as { uid?: string; jobId?: string } | undefined
      if (data?.uid === session.uid && data.jobId) {
        setPushStatus('Pemanggangan selesai. Buka Riwayat untuk melihat hasilnya.')
      }
    })
    return () => { active = false; void Promise.all([refresh, foreground]).then(handles => handles.forEach(h => void h.remove())) }
  }, [session, syncToken])

  async function enablePush() {
    setPushBusy(true)
    try {
      if ((await push.requestPermissions()).receive !== 'granted') {
        setPushStatus('Izin belum diberikan. Notifikasi bisa diaktifkan melalui setelan Android.')
      } else { await syncToken((await push.getToken()).token) }
    } catch { setPushStatus('Tidak dapat mengaktifkan notifikasi. Periksa internet dan koneksi ke STB.') }
    finally { setPushBusy(false) }
  }
  async function logout() {
    setBusy(true)
    setSession(undefined)
    try {
      await registered.current
      if (tokenRef.current) await registerToken(tokenRef.current, true).catch(() => {})
      await push.deleteToken()
      await push.removeAllDeliveredNotifications()
      await auth.signOut()
      tokenRef.current = ''; setPushStatus(''); setHistory(false); setJob(''); setOpened(undefined)
      setSignedIn(false); setError('')
    } catch { setError('Logout belum selesai. Periksa internet lalu coba Keluar lagi.') }
    finally { setBusy(false) }
  }
  return <>
    <header><div className="topbar">
      <div className="brand"><img src={logo} width="40" height="40" alt=""/><div>SAGARA Dashboard<small>Electric Furnace Control</small></div></div>
      {session && <nav aria-label="Menu SAGARA">
        <button className="secondary" onClick={() => { setHistory(!history); setJob(''); window.scrollTo(0, 0) }}>
          {history ? <ArrowLeft size={17}/> : <HistoryIcon size={17}/>}{history ? 'Kontrol' : 'Riwayat'}
        </button>
        {!demo && <button className="logout" aria-label="Keluar dari akun" onClick={logout} disabled={pushBusy}><LogOut size={20}/></button>}
      </nav>}
    </div></header>
    <main>
      {error && <p role="alert" className="warning">{error}</p>}
      {!session ? <section className="panel"><h1>Login operator</h1>
        <p>{busy ? 'Memeriksa sesi…' : 'Gunakan akun Google yang terdaftar di SAGARA.'}</p>
        {!busy && <button onClick={() => void enter(!signedIn)}>{signedIn ? 'Periksa sesi kembali' : 'Masuk dengan Google'}</button>}
        {signedIn && !busy && <button className="secondary" onClick={logout}>Keluar</button>}
      </section> : <>
        {pushStatus.startsWith('Pemanggangan selesai') && <p className="notice" role="status">{pushStatus}</p>}
        {history ? <History key={job} job={job} clearJob={() => setJob('')}/> : <Dashboard onRevoked={revoke}/>}
        <details className="panel"><summary>Akun dan notifikasi</summary><p>{session.email} · {session.role}</p>
          {!demo && <div className="controls"><p>Terima pemberitahuan saat sesi pemanggangan Anda selesai.</p>
            <button className="secondary" onClick={enablePush} disabled={pushBusy}>{pushBusy ? 'Menghubungkan…' : 'Aktifkan notifikasi selesai'}</button>
            {pushStatus && <p role="status">{pushStatus}</p>}
          </div>}
        </details>
        {!history && <section className="panel guide" aria-labelledby="panduan">
          <h2 id="panduan">Prosedur Penggunaan Alat</h2>
          <ol>
            <li>Pastikan sakelar alat dalam posisi mati dan alat terhubung ke sumber listrik.</li>
            <li>Buka pintu panel listrik dan naikkan tuas MCB ke posisi <strong>ON</strong>. Jangan sentuh kabel atau terminal listrik.</li>
            <li>Tutup pintu panel, lalu nyalakan sakelar alat.</li>
            <li>Buka situs web atau aplikasi SAGARA.</li>
            <li>Masuk dengan akun yang telah diberi akses oleh admin.</li>
            <li>Pilih <strong>Web Control</strong>. Masukkan suhu target, tekan <strong>Set</strong>, lalu isi durasi pengeringan dalam menit.</li>
            <li>Periksa kembali suhu dan durasi, lalu tekan <strong>Mulai Pemanasan</strong>.</li>
          </ol>
          <aside><strong>Jika alat bermasalah:</strong> segera tekan tombol <strong>Emergency</strong> pada alat, lalu putuskan aliran listrik dari sumber utama jika aman dilakukan.</aside>
        </section>}
      </>}
    </main>
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
