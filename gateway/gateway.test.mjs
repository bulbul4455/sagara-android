import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createGateway } from './server.mjs'
import { simulate } from './simulator.mjs'

test('akses HP dan konfirmasi perintah melalui broker simulasi', async (t) => {
  const simulation = await simulate()
  t.after(() => simulation.close())
  const token = 'operator-test'
  const gateway = createGateway({ furnace: simulation.furnace, verify: async (value) => {
    if (value === 'no-role') return { uid: 'other' }
    if (value !== token) throw Error()
    return { uid: 'op', role: 'operator' }
  } })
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
  assert.equal((await post('/command', { action: 'stop' }, 'no-role')).status, 403)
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
  assert.equal((await command({ action: 'setMode', mode: 'manual' })).code, 'confirmed')
  assert.equal((await command(start)).code, 'unavailable')
  assert.equal((await command({ action: 'setMode', mode: 'web' })).code, 'confirmed')
  assert.equal((await command({ action: 'setTarget', targetTemp: 36 })).code, 'confirmed')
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
  assert.equal(stopped.state.telemetry.mode, 'manual')
  assert.equal((await command(start)).code, 'unavailable')
  assert.equal(stopped.state.telemetry.heaterOn, false)

  for (const minutes of [0.1, null]) {
    assert.equal((await command({ action: 'setMode', mode: 'web' })).code, 'confirmed')
    assert.equal((await command({ ...start, minutes })).code, 'confirmed')
    assert.equal((await command({ action: 'stop' })).code, 'confirmed')
  }
  simulation.publish('status', { online: false }, { retain: true })
  await waitForState((state) => !state.fresh)
  assert.equal((await command(start)).code, 'unavailable')
})
