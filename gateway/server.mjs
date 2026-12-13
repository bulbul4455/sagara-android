import { readFileSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { pathToFileURL } from 'node:url'
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { connectFurnace } from './furnace.mjs'

export function createGateway({ furnace, verify, tls, demo = false }) {
  async function serve(req, res) {
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(value))
    }
    let user
    if (demo && req.socket.remoteAddress === '127.0.0.1' && req.headers['x-sagara-demo'] === '1') {
      user = { uid: 'simulator', role: 'operator' }
    } else {
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
      if (!token || !verify) return send(401, { code: 'unauthorized' })
      try { user = await verify(token, req.method === 'POST') }
      catch { return send(401, { code: 'unauthorized' }) }
    }
    if (!['operator', 'admin'].includes(user.role)) return send(403, { code: 'forbidden' })
    if (req.method === 'GET' && req.url === '/state') return send(200, furnace.snapshot())
    if (req.method === 'GET' && req.url === '/session') return send(200, { role: user.role })
    if (req.method !== 'POST' || req.url !== '/command') return send(404, { code: 'not_found' })
    let content = ''
    for await (const chunk of req) {
      content += chunk
      if (content.length > 4096) return send(413, { code: 'invalid' })
    }
    let command
    try { command = JSON.parse(content) } catch { return send(400, { code: 'invalid' }) }
    const result = await furnace.command(command, user)
    send(200, { ...result, state: furnace.snapshot() })
  }
  const handler = (req, res) => serve(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(503)
    res.end()
  })
  const server = tls ? https(tls, handler) : http(handler)
  server.requestTimeout = 15_000
  return { server }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { BROKER_URL, BROKER_USER, BROKER_PASSWORD, TLS_CERT, TLS_KEY } = process.env
  if (!BROKER_URL || !BROKER_USER || !BROKER_PASSWORD) throw new Error('Isi kredensial broker gateway.')
  const broker = new URL(BROKER_URL)
  if (broker.protocol !== 'mqtts:' && !(broker.protocol === 'mqtt:' && ['127.0.0.1', 'localhost', '[::1]'].includes(broker.hostname))) {
    throw new Error('Broker di luar STB harus memakai mqtts://.')
  }
  const { FIREBASE_ADMIN_PROJECT_ID: projectId, FIREBASE_ADMIN_CLIENT_EMAIL: clientEmail,
    FIREBASE_ADMIN_PRIVATE_KEY: privateKey } = process.env
  const credential = privateKey ? cert({ projectId, clientEmail, privateKey: privateKey.replace(/\\n/g, '\n') }) : applicationDefault()
  const auth = getAuth(initializeApp({ credential }))
  const tls = TLS_CERT || TLS_KEY ? { cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY) } : null
  const furnace = connectFurnace(BROKER_URL, { username: BROKER_USER, password: BROKER_PASSWORD })
  createGateway({ furnace, tls, verify: (token, revoked) => auth.verifyIdToken(token, revoked) })
    .server.listen(Number(process.env.PORT || 8443), tls ? process.env.HOST || '127.0.0.1' : '127.0.0.1')
}
