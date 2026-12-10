import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'

declare const __SAGARA_DEMO__: boolean
export const demo = __SAGARA_DEMO__

export type Access = { url: string; token: string }
export type Command =
  | { action: 'start'; targetTemp: number; minutes: number }
  | { action: 'stop' | 'resume' }

export type Snapshot = {
  connected: boolean
  online: boolean
  fresh: boolean
  receivedAt: number | null
  telemetry: {
    temp: number | null
    targetTemp: number
    heaterOn: boolean
    sensorOk: boolean
    mode: 'manual' | 'web'
    processState: 'idle' | 'running' | 'paused' | 'complete' | 'stopped' | 'error'
    timerRemaining: number
    timerWaitingForSetpoint: boolean
    jobActive: boolean
  } | null
  alarm: {
    type: 'overTemp' | 'sensorFail' | 'connectionLost' | 'processComplete' | 'timerComplete'
    receivedAt: number
  } | null
}

const native = Capacitor.isNativePlatform()
const vault = registerPlugin<{
  load(): Promise<{ access?: Access }>
  save(input: { access: Access }): Promise<void>
}>('SagaraVault')

export async function loadAccess() {
  if (demo) return { url: '/simulator', token: '' }
  return native ? (await vault.load()).access : undefined
}

type Result<T> = { status: number; data: T }

async function request<T>(access: Access, path: string, data?: unknown): Promise<Result<T>> {
  const url = access.url + path
  const method = data === undefined ? 'GET' : 'POST'
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  if (demo) headers['X-Sagara-Demo'] = '1'
  else if (access.token) headers.Authorization = `Bearer ${access.token}`

  if (native) {
    return CapacitorHttp.request({
      url, method, headers, data, responseType: 'json',
      connectTimeout: 3000, readTimeout: path === '/command' ? 12000 : 4000, disableRedirects: true,
    })
  }
  if (!demo) throw new Error('Buka aplikasi Android untuk memasangkan HP.')
  const response = await fetch(url, {
    method, headers, body: JSON.stringify(data), signal: AbortSignal.timeout(path === '/command' ? 12000 : 4000),
  })
  return { status: response.status, data: await response.json() }
}

export async function pair(address: string, code: string) {
  let url: URL
  try {
    url = new URL(address.trim())
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw new Error()
    }
  } catch {
    throw new Error('Masukkan alamat HTTPS gateway yang diberikan teknisi.')
  }
  if (!native) throw new Error('Buka aplikasi Android untuk memasangkan HP.')
  const result = await request<{ token?: string }>({ url: url.origin, token: '' }, '/pair', { code: code.trim() })
    .catch(() => { throw new Error('Tidak bisa menghubungi gateway. Periksa Wi-Fi dan alamat bersama teknisi.') })
  if (result.status === 403) throw new Error('Kode tidak berlaku. Minta kode baru dari teknisi.')
  if (result.status !== 200 || !result.data.token) throw new Error('Pemasangan belum berhasil.')
  const access = { url: url.origin, token: result.data.token }
  await vault.save({ access })
  return access
}

export const readState = (access: Access) => request<Snapshot>(access, '/state')
export const sendCommand = (access: Access, command: Command) =>
  request<{ code: string; state?: Snapshot }>(access, '/command', command)
