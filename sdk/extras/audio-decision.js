// On-demand audio decisions only. This module does not capture, persist or play audio.
const object = x => x != null && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null)
const named = (x, limit = 32768) => typeof x === 'string' && x.length <= limit && !!x.trim()
const array = (x, min, max) => Array.isArray(x) && x.length >= min && x.length <= max && Array.from(x).every(v => v !== undefined)
const keysMatch = (o, keys) => object(o) && Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k))
const failure = code => Object.assign(new Error(code), {code})
const check = (ok, code = 'AUDIO_INVALID_REQUEST') => { if (!ok) throw failure(code) }
const choiceNames = criteria => Array.isArray(criteria) ? criteria.map(x => typeof x === 'string' ? x : x.name) : Object.keys(criteria)

function checkedCriteria(task, value) {
  if (task === 'noul') {
    check(value === undefined || (array(value, 2, 2) && value[0] === 0 && value[1] === 1) ||
      (keysMatch(value, ['true', 'false']) && named(value.true) && named(value.false)))
  } else if (task === 'choice') {
    if (Array.isArray(value)) {
      check(array(value, 2, 64) && (value.every(x => named(x)) ||
        value.every(x => keysMatch(x, ['name', 'description']) && named(x.name) && (x.description === null || named(x.description)))))
    } else {
      check(object(value) && array(Object.keys(value), 2, 64) &&
        Object.entries(value).every(([k, v]) => named(k) && (v === null || named(v))))
    }
    check(new Set(choiceNames(value)).size === choiceNames(value).length)
  } else check(array(value, 2, 10) && value.every(x => named(x)) && new Set(value).size === value.length)
}

function pcmBytes(wav) {
  check(wav instanceof Uint8Array && wav.length >= 44 && wav.length <= 1920000 + 65536)
  const d = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const tag = i => d.getUint32(i)
  const u32 = i => d.getUint32(i, true)
  const u16 = i => d.getUint16(i, true)
  check(tag(0) === 0x52494646 && tag(8) === 0x57415645 && u32(4) === wav.length - 8)
  let fmt = false, bytes = 0
  for (let i = 12; i < wav.length;) {
    check(i + 8 <= wav.length)
    const id = tag(i), n = u32(i + 4), p = i + 8
    i = p + n + (n % 2)
    check(i <= wav.length)
    if (id === 0x666d7420) {
      check(!fmt && n >= 16 && u16(p) === 1 && u16(p + 2) === 1 && u32(p + 4) === 16000 &&
        u32(p + 8) === 32000 && u16(p + 12) === 2 && u16(p + 14) === 16)
      fmt = true
    } else if (id === 0x64617461) {
      check(fmt && !bytes && n > 0 && n % 2 === 0)
      bytes = n
    }
  }
  check(bytes > 0)
  return bytes
}

function base64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64()
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}

function pack(task, input) {
  check(object(input) && Object.keys(input).every(k =>
    ['questionId', 'question', 'criteria', 'audio', 'audioRoles', 'scoreValues'].includes(k)))
  const {questionId = 'q1', question, criteria, audio, audioRoles, scoreValues} = input
  check(named(question, 4096) && named(questionId, 128) && array(audio, 1, 2))
  checkedCriteria(task, criteria)
  const request = {task, question_id: questionId, question}
  if (criteria !== undefined) request.criteria = criteria
  if (audioRoles !== undefined) {
    check(array(audioRoles, audio.length, audio.length) && audioRoles.every(x => ['input', 'reference', 'comparison'].includes(x)))
    request.audio_roles = audioRoles
  }
  if (scoreValues !== undefined) {
    check(task === 'score' && array(scoreValues, criteria.length, criteria.length) &&
      scoreValues.every((v, i) => Number.isFinite(v) && (!i || v > scoreValues[i - 1])))
    request.score_values = scoreValues
  }
  const json = JSON.stringify(request)
  check(new TextEncoder().encode(json).length <= 32768 && !/<decide(?:_streaming)?>/.test(json))
  check(Array.from(audio, pcmBytes).reduce((a, b) => a + b, 0) <= 1920000)
  return {request: JSON.parse(json), audio: audio.map(base64)}
}

function readResult(req, result) {
  const {task, criteria, question_id: id, score_values: scale} = req
  const valid = ok => check(ok, 'AUDIO_INVALID_RESPONSE')
  valid(named(result?.model, 256) && /^[\w./:-]+$/.test(result.model) && keysMatch(result.answers, [id]))
  const a = result.answers[id]
  valid(a?.type === task)
  const prob = x => Number.isFinite(x) && x >= 0 && x <= 1
  let answer
  if (task === 'noul') {
    valid(prob(a.noul))
    answer = {type: task, noul: a.noul}
  } else {
    const keys = task === 'choice' ? choiceNames(criteria) : criteria.map((_, i) => String(i))
    valid(keysMatch(a.probabilities, keys))
    const p = keys.map(k => a.probabilities[k])
    valid(p.every(prob) && Math.abs(p.reduce((s, n) => s + n, 0) - 1) <= 1e-5)
    const probabilities = Object.fromEntries(keys.map((k, i) => [k, p[i]]))
    if (task === 'choice') {
      valid(a.choice === keys[p.indexOf(Math.max(...p))])
      answer = {type: task, choice: a.choice, probabilities}
    } else {
      const dot = values => p.reduce((s, n, i) => s + n * values[i], 0)
      const near = (v, expected) => Number.isFinite(v) && Number.isFinite(expected) &&
        Math.abs(v - expected) <= 1e-9 * Math.max(1, Math.abs(expected))
      valid(near(a.score, dot(keys.map(Number))) && keysMatch(a.legend, keys) && keys.every(k => a.legend[k] === criteria[k]))
      answer = {type: task, score: a.score, legend: {...a.legend}, probabilities}
      if (scale) {
        valid(near(a.mapped_score, dot(scale)) && keysMatch(a.score_mapping?.values, keys) &&
          keys.every(k => a.score_mapping.values[k] === scale[k]) &&
          a.score_mapping.formula === 'mapped_score = sum(probabilities[i] * values[i])')
        answer.mapped_score = a.mapped_score
        answer.score_mapping = {values: {...a.score_mapping.values}, formula: a.score_mapping.formula}
      }
    }
  }
  return {model: result.model, answers: {[id]: answer}}
}

/** Share one client per provider session. At most one decide() is in flight. */
export function createAudioDecisionClient({provider, maxPending = 16, batchWindowMs = 8, timeoutMs = 30000} = {}) {
  const integer = (x, min, max) => Number.isInteger(x) && x >= min && x <= max
  check(typeof provider?.decide === 'function' && integer(maxPending, 1, 64) &&
    integer(batchWindowMs, 0, 1000) && integer(timeoutMs, 1, 3600000), 'AUDIO_INVALID_CONFIG')
  const queue = []
  let active, timer, closed = false

  function finish(entry, error, value) {
    if (entry.done) return
    entry.done = true
    clearTimeout(entry.timer)
    entry.signal?.removeEventListener('abort', entry.cancel)
    const index = queue.indexOf(entry)
    if (index !== -1) queue.splice(index, 1)
    entry.item = undefined
    if (error) entry.reject(error)
    else entry.resolve(value)
  }
  function cancel(entry, code) {
    finish(entry, failure(code))
    // A cloud job can outlive its aborted transport. Drain it before sending the next batch.
  }
  async function flush() {
    timer = undefined
    if (closed || active || !queue.length) return
    const entries = queue.splice(0, 2), controller = new AbortController()
    active = {entries, controller}
    try {
      const response = await provider.decide(entries.map(e => e.item), {signal: controller.signal})
      const results = response?.results
      check(Array.isArray(results) && results.length === entries.length, 'AUDIO_INVALID_RESPONSE')
      entries.forEach((e, i) => {
        if (!e.done) {
          try { finish(e, null, readResult(e.item.request, results[i])) }
          catch { finish(e, failure('AUDIO_INVALID_RESPONSE')) }
        }
      })
    } catch (error) {
      const code = error?.code === 'AUDIO_INVALID_RESPONSE' ? error.code : 'AUDIO_PROVIDER_FAILED'
      entries.forEach(e => finish(e, failure(code)))
    } finally {
      active = undefined
      schedule()
    }
  }
  function schedule() {
    if (active || closed || !queue.length) return
    if (queue.length === 1 && timer !== undefined) return
    clearTimeout(timer)
    timer = setTimeout(flush, queue.length >= 2 ? 0 : batchWindowMs)
  }
  async function submit(task, request, {signal} = {}) {
    check(!closed, 'AUDIO_CLOSED')
    check(!signal || (typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function'))
    check(!signal?.aborted, 'AUDIO_ABORTED')
    check(queue.length + (active?.entries.length ?? 0) < maxPending, 'AUDIO_QUEUE_FULL')
    const item = pack(task, request)
    return new Promise((resolve, reject) => {
      const entry = {item, signal, resolve, reject}
      entry.cancel = () => cancel(entry, 'AUDIO_ABORTED')
      entry.timer = setTimeout(() => cancel(entry, 'AUDIO_TIMEOUT'), timeoutMs)
      signal?.addEventListener('abort', entry.cancel, {once: true})
      queue.push(entry)
      schedule()
    })
  }
  return {
    classify: (r, o) => submit('choice', r, o),
    verify: (r, o) => submit('noul', r, o),
    score: (r, o) => submit('score', r, o),
    close() {
      closed = true
      clearTimeout(timer)
      for (const e of [...queue, ...(active?.entries ?? [])]) finish(e, failure('AUDIO_CLOSED'))
      active?.controller.abort()
    },
  }
}
