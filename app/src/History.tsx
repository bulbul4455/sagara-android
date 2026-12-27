import { useEffect, useState } from 'react'
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { api, demo } from './gateway'

type Row = {
  job_id: string; device_id: string; started_at: number; finished_at: number; target_temp: number
  status: string; total_duration_sec: number; operator_email: string | null; completion_reason: string
  temp_min: number | null; temp_max: number | null; temp_avg: number | null
}
const labels: Record<string, string> = {
  success: 'Selesai', stopped: 'Dihentikan', interrupted: 'Terinterupsi', error: 'Gangguan', timeout: 'Batas waktu',
}
const dateTime = (epoch: number) => epoch ? new Date(epoch * 1000).toLocaleString('id-ID') : 'Belum tersedia'

function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds < 0 || !Number.isFinite(seconds)) return '—'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const rest = seconds % 60
  return [hours && `${hours} jam`, minutes && `${minutes} menit`, rest && `${rest} detik`]
    .filter(Boolean).join(' ') || '0 detik'
}

export function History({ job, clearJob }: { job: string; clearJob: () => void }) {
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<{ data: Row[]; total: number }>()
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const query = new URLSearchParams({ limit: '20', offset: String(offset) })
  if (job) query.set('jobId', job)
  if (status) query.set('status', status)
  if (from) query.set('from', String(new Date(`${from}T00:00:00`).getTime() / 1000))
  if (to) query.set('to', String(new Date(`${to}T23:59:59`).getTime() / 1000))
  const params = query.toString()
  useEffect(() => {
    let current = true
    setResult(undefined)
    setError('')
    if (demo) { setResult({ data: [], total: 0 }); return }
    api<{ data: Row[]; total: number }>(`/api/history?${params}`).then(response => {
      if (response.status !== 200) throw Error('Riwayat tidak dapat diakses. Periksa koneksi atau akses akun.')
      if (current) setResult(response.data)
    }).catch(e => { if (current) setError(e.message) })
    return () => { current = false }
  }, [params, version])

  async function exportCsv() {
    setExporting(true)
    setError('')
    try {
      const response = await api<string>(`/api/history/export?${params}`, undefined, true)
      if (response.status !== 200) throw Error('Ekspor gagal. Persempit tanggal atau coba lagi nanti.')
      const file = await Filesystem.writeFile({ directory: Directory.Cache,
        path: `riwayat-sagara-${Date.now()}.csv`, data: response.data, encoding: Encoding.UTF8 })
      await Share.share({ title: 'Riwayat SAGARA', files: [file.uri] })
    } catch (e) { setError(e instanceof Error ? e.message : 'Gagal membagikan CSV.') }
    finally { setExporting(false) }
  }
  return <>
    <h1>Riwayat pengeringan</h1>
    {job ? <button className="secondary" onClick={clearJob}>Lihat semua sesi</button> :
      <details className="panel"><summary>Filter dan ekspor</summary>
        <label>Status<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0) }}>
          <option value="">Semua status</option>{Object.entries(labels).map(([key, label]) =>
            <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Dari tanggal<input type="date" max={to} value={from} onChange={e => { setFrom(e.target.value); setOffset(0) }}/></label>
        <label>Sampai tanggal<input type="date" min={from} value={to} onChange={e => { setTo(e.target.value); setOffset(0) }}/></label>
        <button disabled={exporting || !result?.total} onClick={exportCsv}>{exporting ? 'Menyiapkan CSV…' : 'Bagikan CSV'}</button>
      </details>}
    {error && <p className="warning" role="alert">{error} <button onClick={() => setVersion(v => v + 1)}>Coba lagi</button></p>}
    {!result && !error && <p role="status">Memuat riwayat…</p>}
    {result?.total === 0 && <p className="panel">{demo ? 'Simulasi tidak menyimpan riwayat STB.' : 'Tidak ada sesi yang cocok.'}</p>}
    {result?.data.map(row => <details className="panel session" key={row.job_id} open={!!job || undefined}>
      <summary>{dateTime(row.finished_at)}<small>{row.device_id} · {labels[row.status] ?? row.status}</small></summary>
      <dl>{Object.entries({
        'ID sesi': row.job_id, 'Mulai': dateTime(row.started_at), 'Target': `${row.target_temp} °C`,
        'Durasi total': formatDuration(row.total_duration_sec), 'Alasan berakhir': row.completion_reason,
        'Suhu min / rata-rata / maks (°C)': [row.temp_min, row.temp_avg, row.temp_max].map(t => t ?? '–').join(' / '),
        'Operator': row.operator_email || 'Tidak tercatat',
      }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>)}
    {result && result.total > 20 && <div className="modes">
      <button disabled={!offset} onClick={() => setOffset(offset - 20)}>Sebelumnya</button>
      <button disabled={offset + 20 >= result.total} onClick={() => setOffset(offset + 20)}>Berikutnya</button>
    </div>}
  </>
}
