import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createAudioDecisionClient} from '../../sdk/extras/audio-decision.js'

// Silence only. A 44-byte PCM RIFF header followed by zero samples.
function wav(frames = 32) {
  const bytes = new Uint8Array(44 + frames * 2), d = new DataView(bytes.buffer)
  for (const [offset, tag] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) {
    bytes.set(new TextEncoder().encode(tag), offset)
  }
  for (const [offset, value] of [[4, bytes.length - 8], [16, 16], [24, 16000], [28, 32000], [40, frames * 2]]) d.setUint32(offset, value, true)
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) d.setUint16(offset, value, true)
  return bytes
}
const request = overrides => ({question: 'Speech?', audio: [wav()], ...overrides})
const result = (id = 'q1', answer = {type: 'noul', noul: 0.8}) => ({model: 'test/model', answers: {[id]: answer}})
function setup(options = {}) {
  const batches = []
  const provider = {decide: vi.fn((items, {signal}) => new Promise((resolve, reject) => {
    batches.push({items, signal, resolve, reject})
  }))}
  return {client: createAudioDecisionClient({provider, batchWindowMs: 5, ...options}), batches, provider}
}
const outcome = p => p.catch(e => e.code)
describe('shared audio decisions', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('coalesces independent callers in order, snapshots input, and allows only one active batch', async () => {
    const {client, batches} = setup(), input = request({questionId: 'first', audioRoles: ['input']})
    const expectedBytes = Buffer.from(input.audio[0]).toString('base64')
    const p = client.verify(input), q = client.verify(request({questionId: 'second'})), r = client.verify(request())
    input.audio[0].fill(99); input.audioRoles[0] = 'reference'
    await vi.advanceTimersByTimeAsync(5)
    expect(batches).toHaveLength(1)
    expect(batches[0].items.map(x => x.request.question_id)).toEqual(['first', 'second'])
    expect(batches[0].items[0]).toEqual({request: {question: 'Speech?', question_id: 'first', task: 'noul', audio_roles: ['input']}, audio: [expectedBytes]})
    batches[0].resolve({results: [result('first'), result('second')], diagnostic: 'not returned'})
    expect(await Promise.all([p, q])).toEqual([result('first'), result('second')])
    await vi.advanceTimersByTimeAsync(5)
    batches[1].resolve({results: [result()]})
    expect(await r).toEqual(result())
  })
  it('one active cancellation does not affect its neighbor; bound includes in-flight calls', async () => {
    const {client, batches} = setup({maxPending: 2}), controller = new AbortController()
    const a = outcome(client.verify(request(), {signal: controller.signal})), b = client.verify(request({questionId: 'b'}))
    await vi.advanceTimersByTimeAsync(1)
    controller.abort()
    expect(await a).toBe('AUDIO_ABORTED')
    expect(batches[0].signal.aborted).toBe(false)
    expect(await outcome(client.verify(request()))).toBe('AUDIO_QUEUE_FULL')
    batches[0].resolve({results: [null, result('b')]})
    expect(await b).toEqual(result('b'))
  })
  it('drops queued cancellations, drains all-abandoned work, and never retries a hung provider', async () => {
    const {client, batches} = setup({maxPending: 4, timeoutMs: 30}), c = new AbortController()
    const a = outcome(client.verify(request())), b = outcome(client.verify(request()))
    await vi.advanceTimersByTimeAsync(1)
    const queued = outcome(client.verify(request(), {signal: c.signal})); c.abort()
    expect(await queued).toBe('AUDIO_ABORTED')
    await vi.advanceTimersByTimeAsync(30)
    expect(await Promise.all([a, b])).toEqual(['AUDIO_TIMEOUT', 'AUDIO_TIMEOUT'])
    expect(batches[0].signal.aborted).toBe(false)
    const next = outcome(client.verify(request()))
    await vi.advanceTimersByTimeAsync(31)
    expect(await next).toBe('AUDIO_TIMEOUT')
    expect(batches).toHaveLength(1)
    // The next live caller must wait until the backend actually releases its single slot.
    const fresh = client.verify(request({questionId: 'fresh'}))
    await vi.advanceTimersByTimeAsync(5)
    expect(batches).toHaveLength(1)
    batches[0].resolve({results: [null, null]})
    await vi.advanceTimersByTimeAsync(5)
    expect(batches).toHaveLength(2)
    batches[1].resolve({results: [result('fresh')]})
    expect(await fresh).toEqual(result('fresh'))
    client.close(); client.close()
    expect(await outcome(client.verify(request()))).toBe('AUDIO_CLOSED')
  })
  it('rejects truncated, non-PCM and over-budget clips before invoking the provider', async () => {
    const {client, provider} = setup()
    const stereo = wav(); stereo[22] = 2
    for (const audio of [[stereo], [wav().subarray(0, 45)], [wav(0)], [], [wav(480001), wav(480000)]]) {
      expect(await outcome(client.verify(request({audio})))).toBe('AUDIO_INVALID_REQUEST')
    }
    for (const invalid of [{audioRoles: []}, {question: '<decide>'}, {criteria: {true: 'yes'}}, {streaming: true}]) {
      expect(await outcome(client.verify(request(invalid)))).toBe('AUDIO_INVALID_REQUEST')
    }
    expect(provider.decide).not.toHaveBeenCalled()
  })
  it('retains ordered criteria, handles special label keys and verifies mapped score', async () => {
    const {client, batches} = setup()
    const criteria = [{name: '__proto__', description: null}, {name: 'b', description: 'bird'}]
    const a = client.classify(request({questionId: '__proto__', criteria}))
    const b = client.score(request({criteria: ['low','high'], scoreValues: [2, 8]}))
    criteria[0].name = 'wrong'
    await vi.advanceTimersByTimeAsync(5)
    const choice = result('__proto__', {type:'choice', choice:'__proto__', probabilities:{['__proto__']:0.75, b:0.25}})
    const score = result('q1', {type:'score', score:0.75, legend:{0:'low',1:'high'}, probabilities:{0:0.25,1:0.75},
      mapped_score:6.5, score_mapping:{values:{0:2,1:8}, formula:'mapped_score = sum(probabilities[i] * values[i])'}})
    batches[0].resolve({results: [choice, score]})
    expect(await Promise.all([a, b])).toEqual([choice, score])
  })
  it('isolates malformed outcomes and never surfaces provider payloads or errors', async () => {
    const {client,batches} = setup()
    const a = outcome(client.classify(request({criteria:['a','b']}))), b = client.verify(request({questionId:'b'}))
    await vi.advanceTimersByTimeAsync(5)
    batches[0].resolve({results:[result('q1',{type:'choice',choice:'b',probabilities:{a:0.8,b:0.2}}),result('b')]})
    expect(await a).toBe('AUDIO_INVALID_RESPONSE')
    expect(await b).toEqual(result('b'))
    const c = outcome(client.verify(request()))
    await vi.advanceTimersByTimeAsync(5)
    batches[1].reject(new Error('private WAV or credentials'))
    expect(await c).toBe('AUDIO_PROVIDER_FAILED')
  })
  it('closes active and queued work and refuses mismatched response cardinality', async () => {
    const {client,batches} = setup()
    const a = outcome(client.verify(request()))
    await vi.advanceTimersByTimeAsync(5)
    batches[0].resolve({results:[]})
    expect(await a).toBe('AUDIO_INVALID_RESPONSE')
    const p = outcome(client.verify(request())), q = outcome(client.verify(request())), r = outcome(client.verify(request()))
    await vi.advanceTimersByTimeAsync(5)
    client.close()
    expect(await Promise.all([p, q, r])).toEqual(Array(3).fill('AUDIO_CLOSED'))
    expect(batches[1].signal.aborted).toBe(true)
  })
  it('rejects swapped IDs, incorrect probability mass or score mapping independently', async () => {
    const {client, batches} = setup()
    for (const [index, response] of [
      result('wrong', {type:'noul', noul:0.8}),
      result('q1', {type:'choice', choice:'a', probabilities:{a:0.6,b:0.3}}),
      result('q1', {type:'score', score:0.5, probabilities:{0:0.5,1:0.5}, legend:{0:'low',1:'high'},
        mapped_score:0.5, score_mapping:{values:{0:1,1:5},formula:'mapped_score = sum(probabilities[i] * values[i])'}}),
    ].entries()) {
      const q = request()
      const pending = outcome(index === 0 ? client.verify(q) : index === 1 ? client.classify({...q,criteria:['a','b']}) :
        client.score({...q, criteria:['low','high'], scoreValues:[1,5]}))
      await vi.advanceTimersByTimeAsync(5)
      batches[index].resolve({results:[response]})
      expect(await pending).toBe('AUDIO_INVALID_RESPONSE')
    }
    client.close()
  })
})
