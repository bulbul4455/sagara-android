import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { connectFurnace } from './furnace.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const secret = (bytes) => randomBytes(bytes).toString('base64url')

async function body(request) {
  let content = ''
  for await (const chunk of request) {
    content += chunk
    if (content.length > 4096) throw new Error('Request too large')
  }
  return JSON.parse(content || '{}')
}

export async function createGateway({ furnace, directory, tls, demo = false, log = console.log }) {
  if (!tls && !demo) throw new Error('Gateway memerlukan sertifikat dan kunci HTTPS.')
  const path = join(directory, 'devices.json')
  await mkdir(directory, { recursive: true })
  const stored = await readFile(path, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return '{}'
  })
  let devices = new Map(Object.entries(JSON.parse(stored)))
  const codes = new Map()
  let queue = Promise.resolve()

  function changeDevices(change) {
    const operation = queue.then(async () => {
      const next = new Map(devices)
      const result = change(next)
      const temporary = `${path}.tmp`
      await writeFile(temporary, JSON.stringify(Object.fromEntries(next)), { mode: 0o600 })
      await rename(temporary, path)
      devices = next
      return result
    })
    queue = operation.catch(() => {})
    return operation
  }

  function createPairingCode() {
    for (const [key, expires] of codes) {
      if (expires < Date.now()) codes.delete(key)
    }
    const value = secret(9)
    codes.set(hash(value), Date.now() + 5 * 60_000)
    return value
  }

  const serve = async (request, response) => {
    const send = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(value))
    }
    const demoRequest = demo && request.socket.remoteAddress === '127.0.0.1'
      && request.headers['x-sagara-demo'] === '1'
    if (request.method === 'POST' && request.url === '/pair') {
      const { code } = await body(request) ?? {}
      const key = typeof code === 'string' && /^[\w-]{12}$/.test(code) ? hash(code) : ''
      if ((codes.get(key) ?? 0) < Date.now()) return send(403, { code: 'invalid_pairing' })
      codes.delete(key)
      const token = secret(32)
      const id = secret(9)
      try {
        await changeDevices((next) => next.set(hash(token), id))
      } catch (error) {
        console.error('Tidak dapat menyimpan akses HP:', error.message)
        return send(500, { code: 'unavailable' })
      }
      log(`HP dipasangkan. ID akses: ${id}`)
      return send(200, { token })
    }
    const token = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
    const key = token ? hash(token) : ''
    const authorized = () => demoRequest || devices.has(key)
    if (!authorized()) return send(401, { code: 'unauthorized' })
    if (request.method === 'GET' && request.url === '/state') return send(200, furnace.snapshot())
    if (request.method === 'POST' && request.url === '/command') {
      const command = await body(request)
      if (!authorized()) return send(401, { code: 'unauthorized' })
      const result = await furnace.command(command)
      return send(200, { ...result, state: furnace.snapshot() })
    }
    return send(404, { code: 'not_found' })
  }

  function handle(request, response) {
    serve(request, response).catch(() => {
      if (!response.headersSent) {
        response.writeHead(400, { 'Content-Type': 'application/json' })
        response.end('{"code":"invalid"}')
      }
    })
  }
  const server = tls ? https(tls, handle) : http(handle)
  server.requestTimeout = 15_000
  return {
    server,
    createPairingCode,
    listDevices: () => [...devices.values()],
    revoke: (id) => changeDevices((next) => {
      for (const [key, value] of next) if (value === id) next.delete(key)
    }),
  }
}

async function main() {
  const { BROKER_URL, BROKER_USER, BROKER_PASSWORD, TLS_CERT, TLS_KEY } = process.env
  if (!BROKER_URL || !BROKER_USER || !BROKER_PASSWORD || !TLS_CERT || !TLS_KEY) {
    throw new Error('Isi BROKER_URL, BROKER_USER, BROKER_PASSWORD, TLS_CERT, dan TLS_KEY.')
  }
  const broker = new URL(BROKER_URL)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(broker.hostname)
  if (broker.protocol !== 'mqtts:' && (broker.protocol !== 'mqtt:' || !loopback)) {
    throw new Error('Gunakan mqtts:// untuk broker di luar komputer gateway.')
  }
  const tls = { cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY) }
  const furnace = connectFurnace(BROKER_URL, { username: BROKER_USER, password: BROKER_PASSWORD })
  const gateway = await createGateway({ furnace, directory: process.env.DATA_DIR ?? '.data', tls })
  const { createInterface } = await import('node:readline')
  const consoleInput = createInterface({ input: process.stdin, output: process.stdout })
  const port = Number(process.env.PORT ?? 8443)
  gateway.server.listen(port, process.env.HOST ?? '127.0.0.1', () => {
    console.log('Gateway SAGARA siap. Perintah: pair, devices, revoke <ID>.')
  })
  consoleInput.on('line', async (line) => {
    const [action, id] = line.trim().split(/\s+/)
    if (action === 'pair') console.log(`Kode pemasangan (5 menit): ${gateway.createPairingCode()}`)
    if (action === 'devices') console.log(gateway.listDevices().join('\n') || 'Belum ada HP.')
    if (action === 'revoke' && id) {
      try {
        await gateway.revoke(id)
        console.log('Akses HP dicabut.')
      } catch (error) { console.error(error.message) }
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exit(1) })
}
