import { randomInt } from 'node:crypto'
import mqtt from 'mqtt'

const topic = {
  command: 'furnace/command',
  ack: 'furnace/command/ack',
  telemetry: 'furnace/telemetry',
  status: 'furnace/status',
  alarm: 'furnace/alarm',
}

const states = ['idle', 'running', 'paused', 'complete', 'stopped', 'error']
const alarms = ['overTemp', 'sensorFail', 'connectionLost', 'processComplete', 'timerComplete']
const failure = (code) => ({ code })

export function isCommand(value) {
  if (value?.action === 'stop' || value?.action === 'resume') return true
  if (value?.action === 'setMode') return ['manual', 'web'].includes(value.mode)
  if (!Number.isInteger(value?.targetTemp) || value.targetTemp < 1 || value.targetTemp > 60) return false
  if (value.action === 'setTarget') return true
  return value.action === 'start' && (value.minutes === null ||
    (typeof value.minutes === 'number' && Number.isInteger(value.minutes * 10) && value.minutes >= 0.1 && value.minutes <= 1440))
}

export function connectFurnace(url, credentials) {
  const client = mqtt.connect(url, { ...credentials, clean: true, queueQoSZero: false })
  let subscribed = false
  let online = false
  let telemetry = null
  let receivedAt = null
  let alarm = null
  let pending = null
  let samples = []

  function finish(result) {
    if (!pending) return
    clearTimeout(pending.timer)
    const { resolve } = pending
    pending = null
    resolve(result)
  }

  function snapshot() {
    const connected = client.connected && subscribed
    const fresh = connected && online && receivedAt !== null && Date.now() - receivedAt < 10_000
    const now = Date.now()
    return { connected, online, fresh, receivedAt, now, telemetry, alarm, samples: samples.filter(p => now - p.at <= 60_000) }
  }

  client.on('connect', () => {
    client.subscribe([topic.status, topic.telemetry, topic.ack, topic.alarm], (error, grants) => {
      subscribed = !error && grants?.every(({ qos }) => qos < 128)
    })
  })
  client.on('close', () => {
    subscribed = false
    online = false
    receivedAt = null
    finish(failure('unconfirmed'))
  })
  client.on('error', (error) => console.error('MQTT:', error.message))
  client.on('message', (channel, payload, packet) => {
    let message
    try { message = JSON.parse(payload.toString()) } catch { return }
    if (!message || typeof message !== 'object') return

    if (channel === topic.status) {
      online = message.online === true
      if (!online) {
        receivedAt = null
        finish(failure('unconfirmed'))
      }
    }
    if (channel === topic.alarm && !packet.retain && alarms.includes(message.type)) {
      alarm = { type: message.type, receivedAt: Date.now() }
    }
    if (channel === topic.ack && !packet.retain && pending && message.commandId === pending.id) {
      if (message.success !== true) finish(failure('rejected'))
      else pending.acknowledged = true
    }
    if (channel !== topic.telemetry || packet.retain) return
    if (!states.includes(message.processState) || !['manual', 'web'].includes(message.mode)
      || typeof message.heaterOn !== 'boolean' || typeof message.sensorOk !== 'boolean'
      || typeof message.jobActive !== 'boolean' || !Number.isFinite(message.targetTemp)
      || !Number.isInteger(message.timerRemaining) || typeof message.timerWaitingForSetpoint !== 'boolean') return
    receivedAt = Date.now()
    telemetry = {
      ...message,
      temp: message.sensorOk && Number.isFinite(message.temp) ? message.temp : null,
    }
    samples = samples.filter(p => receivedAt - p.at <= 60_000)
    samples.push({ at: receivedAt, temp: telemetry.temp })
    if (!pending?.acknowledged || !online) return
    // Firmware 1.3.2 returns to manual; earlier firmware stays in web mode.
    const stopped = telemetry.processState === 'stopped'
      && !telemetry.jobActive && !telemetry.heaterOn
    const running = telemetry.mode === 'web' && telemetry.processState === 'running' && telemetry.jobActive
    const expected = { stop: stopped, start: running && telemetry.targetTemp === pending.targetTemp,
      resume: running, setMode: telemetry.mode === pending.mode, setTarget: telemetry.targetTemp === pending.targetTemp }
    if (expected[pending.action]) finish({ code: 'confirmed' })
  })

  function command(input, operator) {
    if (!isCommand(input)) return failure('invalid')
    const { fresh, telemetry: current } = snapshot()
    if (!fresh || (input.action !== 'setMode' && current.mode !== 'web')) return failure('unavailable')
    if (input.action === 'setMode' && current.jobActive) return failure('busy')
    if (pending && (input.action !== 'stop' || pending.action === 'stop')) return failure('busy')
    if (['start', 'resume', 'setTarget'].includes(input.action) && (!current.sensorOk || current.temp === null
      || current.temp >= 65 || current.processState === 'error')) return failure('unavailable')
    if (input.action === 'start' && (current.jobActive || ['running', 'paused'].includes(current.processState))) {
      return failure('busy')
    }
    if (input.action === 'resume' && (!current.jobActive || current.processState !== 'paused')) {
      return failure('unavailable')
    }

    finish(failure('superseded'))
    const id = randomInt(1, 2 ** 31)
    const packet = { commandId: id, action: input.action }
    if (input.action === 'setMode') packet.mode = input.mode
    if (input.action === 'setTarget') packet.targetTemp = input.targetTemp
    if (input.action === 'start') {
      packet.targetTemp = input.targetTemp
      packet.seconds = Math.round((input.minutes ?? 0) * 60)
      packet.operatorUid = operator?.uid
      packet.operatorEmail = operator?.email
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(failure('unconfirmed')), 10_000)
      pending = { ...packet, id, acknowledged: false, timer, resolve }
      // No MQTT replay after a disconnect. Success requires the ESP32 ACK and fresh telemetry.
      client.publish(topic.command, JSON.stringify(packet), { qos: 0, retain: false }, (error) => {
        if (error && pending?.id === id) finish(failure('unconfirmed'))
      })
    })
  }

  return { snapshot, command, close: () => client.end(true) }
}
