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
  return value?.action === 'start'
    && Number.isInteger(value.targetTemp) && value.targetTemp >= 1 && value.targetTemp <= 60
    && Number.isInteger(value.minutes) && value.minutes >= 1 && value.minutes <= 1440
}

export function connectFurnace(url, credentials) {
  const client = mqtt.connect(url, { ...credentials, clean: true, queueQoSZero: false })
  let subscribed = false
  let online = false
  let telemetry = null
  let receivedAt = null
  let alarm = null
  let pending = null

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
    return { connected, online, fresh, receivedAt, telemetry, alarm }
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
    if (!pending?.acknowledged || !online) return
    const stopped = telemetry.mode === 'web' && telemetry.processState === 'stopped'
      && !telemetry.jobActive && !telemetry.heaterOn
    const running = telemetry.mode === 'web' && telemetry.processState === 'running' && telemetry.jobActive
    if (pending.action === 'stop' ? stopped : running) finish({ code: 'confirmed' })
  })

  function command(input) {
    if (!isCommand(input)) return failure('invalid')
    const { fresh, telemetry: current } = snapshot()
    if (!fresh || current.mode !== 'web') return failure('unavailable')
    if (pending && (input.action !== 'stop' || pending.action === 'stop')) return failure('busy')
    if (input.action !== 'stop' && (!current.sensorOk || current.temp === null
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
    if (input.action === 'start') {
      packet.targetTemp = input.targetTemp
      packet.seconds = input.minutes * 60
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(failure('unconfirmed')), 10_000)
      pending = { id, action: input.action, acknowledged: false, timer, resolve }
      // No MQTT replay after a disconnect. Success requires the ESP32 ACK and fresh telemetry.
      client.publish(topic.command, JSON.stringify(packet), { qos: 0, retain: false }, (error) => {
        if (error && pending?.id === id) finish(failure('unconfirmed'))
      })
    })
  }

  return { snapshot, command, close: () => client.end(true) }
}
