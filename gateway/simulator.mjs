import { createServer } from 'node:net'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import aedes from 'aedes'
import mqtt from 'mqtt'
import { connectFurnace } from './furnace.mjs'
import { createGateway } from './server.mjs'

export async function simulate() {
  const broker = aedes()
  const server = createServer(broker.handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `mqtt://127.0.0.1:${server.address().port}`
  const device = mqtt.connect(url, { will: { topic: 'furnace/status', payload: '{"online":false}', retain: true } })
  await once(device, 'connect')
  let data = {
    temp: 28, targetTemp: 0, duty: 0, heaterOn: false, sensorOk: true, mode: 'web',
    processState: 'idle', timerRemaining: -1, timerWaitingForSetpoint: false, jobActive: false,
  }
  const publish = (topic, value, options) => device.publish(`furnace/${topic}`, JSON.stringify(value), options)
  const telemetry = (patch) => {
    data = { ...data, ...patch }
    publish('telemetry', data)
  }
  await device.subscribeAsync('furnace/command')
  device.on('message', (_, payload) => {
    const { commandId, action, targetTemp, seconds, mode } = JSON.parse(payload.toString())
    publish('command/ack', { commandId, success: true })
    if (action === 'setMode') telemetry({ mode })
    if (action === 'setTarget') telemetry({ targetTemp })
    if (action === 'start') telemetry({
      targetTemp, duty: 85, heaterOn: true, processState: 'running', jobActive: true,
      timerRemaining: seconds || -1, timerWaitingForSetpoint: seconds > 0 && data.temp < targetTemp,
    })
    if (action === 'resume') telemetry({ processState: 'running', heaterOn: true })
    if (action === 'stop') telemetry({
      mode: 'manual', heaterOn: false, duty: 0, processState: 'stopped', jobActive: false,
      timerRemaining: -1, timerWaitingForSetpoint: false,
    })
  })
  publish('status', { online: true }, { retain: true })
  const heartbeat = setInterval(() => {
    if (data.processState !== 'running') return telemetry()
    const temp = Math.min(Math.max(data.temp, data.targetTemp), data.temp + 1)
    if (data.timerRemaining < 0) return telemetry({ temp })
    const remaining = data.timerWaitingForSetpoint ? data.timerRemaining : Math.max(0, data.timerRemaining - 1)
    if (remaining <= 0) {
      publish('alarm', { type: 'timerComplete' })
      return telemetry({ temp, mode: 'manual', processState: 'complete', duty: 0, heaterOn: false, jobActive: false, timerRemaining: 0 })
    }
    telemetry({ temp, timerRemaining: remaining, timerWaitingForSetpoint: temp < data.targetTemp })
  }, 1000)
  const furnace = connectFurnace(url)
  return {
    furnace, telemetry, publish,
    close: async () => {
      clearInterval(heartbeat)
      furnace.close()
      await device.endAsync(true)
      await new Promise((resolve) => broker.close(resolve))
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

async function main() {
  const simulator = await simulate()
  const gateway = createGateway({ furnace: simulator.furnace, demo: true })
  gateway.server.listen(8787, '127.0.0.1', () => console.log('Simulator SAGARA: http://127.0.0.1:8787'))
  process.once('SIGINT', async () => {
    gateway.server.close()
    await simulator.close()
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exit(1) })
}
