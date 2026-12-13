import { CapacitorHttp, registerPlugin } from '@capacitor/core'
import type { FirebaseAuthenticationPlugin } from '@capacitor-firebase/authentication'
import type { FirebaseMessagingPlugin } from '@capacitor-firebase/messaging'

declare const __SAGARA_DEMO__: boolean
export const demo = __SAGARA_DEMO__
export const auth = registerPlugin<FirebaseAuthenticationPlugin>('FirebaseAuthentication')
export const push = registerPlugin<FirebaseMessagingPlugin>('FirebaseMessaging')
const web = (import.meta.env.VITE_SAGARA_WEB_URL || '').replace(/\/+$/, '')
const gateway = (import.meta.env.VITE_SAGARA_GATEWAY_URL || `${web}/mobile-gateway`).replace(/\/+$/, '')

export type Command =
  | { action: 'start'; targetTemp: number; minutes: number | null }
  | { action: 'setMode'; mode: 'web' | 'manual' }
  | { action: 'setTarget'; targetTemp: number }
  | { action: 'stop' | 'resume' }

export type Snapshot = {
  connected: boolean; online: boolean; fresh: boolean; receivedAt: number | null; now: number
  samples: { at: number; temp: number | null }[]
  telemetry: {
    temp: number | null; targetTemp: number; duty?: number; heaterOn: boolean; sensorOk: boolean
    mode: 'manual' | 'web'; processState: 'idle' | 'running' | 'paused' | 'complete' | 'stopped' | 'error'
    timerRemaining: number; timerDuration?: number; timerWaitingForSetpoint: boolean; jobActive: boolean
  } | null
  alarm: { type: 'overTemp' | 'sensorFail' | 'connectionLost' | 'processComplete' | 'timerComplete'; receivedAt: number } | null
}

export async function api<T>(path: string, data?: unknown, text = false): Promise<{ status: number; data: T }> {
  const method = data === undefined ? 'GET' : 'POST'
  if (demo) {
    const response = await fetch('/simulator' + path, {
      method, headers: { 'X-Sagara-Demo': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify(data), signal: AbortSignal.timeout(13000),
    })
    return { status: response.status, data: await response.json() }
  }
  const base = path.startsWith('/api/') ? web : gateway
  if (!base.startsWith('https://')) throw Error('Alamat HTTPS STB belum diatur pada build APK.')
  const { token } = await auth.getIdToken()
  return CapacitorHttp.request({
    url: base + path, method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data, responseType: text ? 'text' : 'json', connectTimeout: 5000, readTimeout: 15000, disableRedirects: true,
  })
}

export const readState = () => api<Snapshot>('/state')
export const sendCommand = (command: Command) => api<{ code: string; state?: Snapshot }>('/command', command)
