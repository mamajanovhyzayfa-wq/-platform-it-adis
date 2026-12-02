import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { verifyWebhook } from '../src/modules/video/livedigital.js'

const secret = 'test-webhook-secret-value'

function signedWebhook(body: Record<string, unknown>, key = secret) {
  const signature = crypto.createHmac('sha256', key).update(JSON.stringify(body), 'utf8').digest('hex')
  return { signature, body }
}

describe('вебхуки LiveDigital', () => {
  it('принимает событие с корректной подписью', () => {
    const payload = signedWebhook({ eventName: 'call_started', roomId: 'room-1', spaceId: 'space-1' })

    const event = verifyWebhook(payload, secret)
    expect(event.eventName).toBe('call_started')
    expect(event.roomId).toBe('room-1')
  })

  it('принимает событие записи', () => {
    const payload = signedWebhook({ eventName: 'record_finished', roomId: 'room-1', recordId: 'rec-1' })

    const event = verifyWebhook(payload, secret)
    expect(event.eventName).toBe('record_finished')
    expect(event.recordId).toBe('rec-1')
  })

  it('отклоняет подделанное тело', () => {
    const payload = signedWebhook({ eventName: 'call_finished', roomId: 'room-1' })
    payload.body.roomId = 'room-2'

    expect(() => verifyWebhook(payload, secret)).toThrow(/Подпись/)
  })

  it('отклоняет чужой секрет и отсутствие подписи', () => {
    const payload = signedWebhook({ eventName: 'call_started', roomId: 'room-1' }, 'another-secret-value')

    expect(() => verifyWebhook(payload, secret)).toThrow(/Подпись/)
    expect(() => verifyWebhook({ body: { eventName: 'call_started' } }, secret)).toThrow(/подписи/)
  })

  it('отклоняет событие без названия', () => {
    expect(() => verifyWebhook(signedWebhook({ roomId: 'room-1' }), secret)).toThrow(/названия события/)
  })
})
