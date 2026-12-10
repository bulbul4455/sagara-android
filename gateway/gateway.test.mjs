import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createGateway } from './server.mjs'
import { simulate } from './simulator.mjs'

test('akses HP dan konfirmasi perintah melalui broker simulasi', async (t) => {
  const simulation = await simulate()
  t.after(() => simulation.close())
  const directory = await mkdtemp(join(tmpdir(), 'sagara-test-'))
  t.after(() => rm(directory, { recursive: true }))
  const gateway = await createGateway({ furnace: simulation.furnace, directory, demo: true, log: () => {} })
  gateway.server.listen(0, '127.0.0.1')
  await once(gateway.server, 'listening')
  t.after(() => new Promise((resolve) => gateway.server.close(resolve)))
  const address = `http://127.0.0.1:${gateway.server.address().port}`
  const post = (path, data, token = '') => fetch(address + path, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })

  assert.equal((await fetch(`${address}/state`)).status, 401)
  const code = gateway.createPairingCode()
  const paired = await post('/pair', { code })
  assert.equal(paired.status, 200)
  const { token } = await paired.json()
  assert.equal((await post('/pair', { code })).status, 403)
  assert.equal((await post('/command', { action: 'stop' })).status, 401)

  async function waitForState(condition) {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (condition(simulation.furnace.snapshot())) return
      await delay(100)
    }
    assert.fail('Simulator belum mengirim status yang diharapkan')
  }

  await waitForState((state) => state.fresh)
  const command = async (data) => (await post('/command', data, token)).json()
  const start = { action: 'start', targetTemp: 35, minutes: 10 }
  assert.equal((await command({ ...start, minutes: 0 })).code, 'invalid')
  simulation.telemetry({ temp: 65 })
  await waitForState((state) => state.telemetry?.temp === 65)
  assert.equal((await command(start)).code, 'unavailable')
  simulation.telemetry({ temp: 28 })
  await waitForState((state) => state.telemetry?.temp === 28)
  const started = await command(start)
  assert.equal(started.code, 'confirmed')
  assert.equal(started.state.telemetry.processState, 'running')
  assert.equal((await command(start)).code, 'busy')
  simulation.telemetry({ processState: 'paused', heaterOn: false })
  await waitForState((state) => state.telemetry?.processState === 'paused')
  assert.equal((await command({ action: 'resume' })).code, 'confirmed')
  const stopped = await command({ action: 'stop' })
  assert.equal(stopped.code, 'confirmed')
  assert.equal(stopped.state.telemetry.processState, 'stopped')
  assert.equal(stopped.state.telemetry.heaterOn, false)

  simulation.publish('status', { online: false }, { retain: true })
  await waitForState((state) => !state.fresh)
  assert.equal((await command(start)).code, 'unavailable')
  await gateway.revoke(gateway.listDevices()[0])
  assert.equal((await post('/command', { action: 'stop' }, token)).status, 401)
  const reopened = await createGateway({ furnace: simulation.furnace, directory, demo: true })
  assert.deepEqual(reopened.listDevices(), [])
})
