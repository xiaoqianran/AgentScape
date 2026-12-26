// Musical positions are quarter notes, always relative to the written bar.
// The same bar objects can be visited multiple times during performance.
const pitchClass = {C:0,D:2,E:4,F:5,G:7,A:9,B:11}
const length = {long:16,breve:8,whole:4,half:2,quarter:1,eighth:.5,'16th':.25,'32nd':.125,'64th':.0625,'128th':.03125}
const levels = {pppp:26,ppp:34,pp:43,p:52,mp:61,mf:72,f:84,ff:99,fff:110,ffff:120}
const value = (e, name) => e?.querySelector(name)?.textContent.trim()
const num = (e,name) => Number(value(e,name)) || 0
const attr = (e,name) => e?.getAttribute(name)
const rounded = x => Math.round(x*1e6)/1e6

function readDirection(e, bar, q, part) {
  const sound = e.tagName === 'sound' ? e : e.querySelector('sound')
  const metro = e.querySelector('metronome')
  const unit = (length[value(metro,'beat-unit')] || 1) * (metro?.querySelector('beat-unit-dot') ? 1.5 : 1)
  const bpm = +attr(sound,'tempo') || parseFloat(value(metro,'per-minute'))*unit
  const dynamic = e.querySelector('dynamics')?.firstElementChild?.tagName
  const level = +attr(sound,'dynamics')*.9 || levels[dynamic]
  const pedal = attr(sound,'damper-pedal') || attr(e.querySelector('pedal'),'type')
  const wedge = e.querySelector('wedge')
  if (bpm > 0) bar.marks.push({q,bpm})
  if (level) bar.marks.push({q,part,level})
  if (pedal) bar.marks.push({q,pedal})
  if (wedge) bar.marks.push({q,part,wedge:attr(wedge,'type'),number:attr(wedge,'number') || '1'})
}

function readPart(partNode,part,bars) {
  let div = 1, beats = 4, shift = 0, fifths = 0, index = 0
  for (const m of partNode.children) {
    if (m.tagName !== 'measure') continue
    const bar = bars[index] ??= {index,number:parseInt(attr(m,'number')) || 0,notes:[],marks:[],span:0}
    index++
    let q = 0, last = 0, span = 0, grace = 0
    for (const e of m.children) {
      const tag = e.tagName
      if (tag === 'attributes') {
        div = num(e,'divisions') || div
        if (div <= 0) throw new Error('Invalid MusicXML divisions.')
        if (e.querySelector('time beats')) beats = value(e,'beats').split('+').reduce((a,b)=>a+Number(b),0)*4/num(e,'beat-type') || beats
        if (e.querySelector('transpose')) shift = num(e,'transpose chromatic') + 12*num(e,'transpose octave-change')
        if (e.querySelector('key fifths')) fifths = num(e,'fifths')
      } else if (tag === 'direction' || tag === 'sound') {
        readDirection(e,bar,rounded(q+num(e,'offset')/div),part)
      } else if (tag === 'barline') {
        const repeat = e.querySelector('repeat'), ending = e.querySelector('ending')
        if (attr(repeat,'direction') === 'forward') bar.start = true
        if (attr(repeat,'direction') === 'backward') bar.times = Math.min(12,+attr(repeat,'times') || 2)
        if (attr(ending,'type') === 'start') bar.ending = (attr(ending,'number')?.match(/\d+/g) || []).map(Number)
        else if (ending) bar.endEnding = true
      } else if (tag === 'backup' || tag === 'forward') {
        q = Math.max(0,q + (tag === 'backup' ? -1 : 1)*num(e,'duration')/div)
      } else if (tag === 'note') {
        const chord = e.querySelector('chord')
        const isGrace = !!e.querySelector('grace')
        const duration = isGrace ? 0 : num(e,'duration')/div ||
          (length[value(e,'type')] || beats)*(2-2**(-e.querySelectorAll('dot').length))
        if (!chord) {
          last = q
          q += duration
          grace = isGrace ? grace+1 : 0
        }
        if (e.querySelector('fermata')) bar.fermata = true
        const step = value(e,'pitch step')
        const midi = Math.round(pitchClass[step]+num(e,'pitch alter')+12*(num(e,'pitch octave')+1)+shift)
        span = Math.max(span,last+duration)
        if (!(midi >= 21 && midi <= 108) || e.querySelector('cue') || attr(e,'dynamics') === '0') continue
        const has = selector => !!e.querySelector(selector)
        bar.notes.push({
          q:rounded(last), duration, midi, grace, part, step, fifths,
          voice:value(e,'voice') || '1', staff:num(e,'staff') || 1,
          tieIn:has('tie[type="stop"],tied[type="stop"],tied[type="continue"]'),
          tieOut:has('tie[type="start"],tied[type="start"],tied[type="continue"]'),
          gate:has('staccatissimo') ? .27 : has('staccato') ? .46 : has('tenuto') ? 1 : .97,
          accent:has('strong-accent')?18:has('accent')?11:0,
          arp:has('arpeggiate') ? (attr(e.querySelector('arpeggiate'),'direction') === 'down' ? -1 : 1) : 0,
          level:+attr(e,'dynamics')*.9, turn:has('turn'), trill:has('trill-mark'),
        })
      }
      span = Math.max(span,q)
    }
    bar.span = Math.max(bar.span,rounded(span || beats))
    if (!(bar.span > 0 && bar.span < 1000)) throw new Error('Invalid MusicXML measure length.')
  }
}

function itinerary(bars) {
  let ending = null, pass = 1, visits = 0
  const stack = [], sequence = []
  for (let i=0;i<bars.length;i++) {
    const bar = bars[i]
    if (++visits > 12000) throw new Error('Too many repeated measures.')
    if (bar.start && stack.at(-1)?.start !== i) {
      stack.push({start:i,pass:1})
      pass = 1
    }
    if (bar.ending) ending = bar.ending
    if (!ending?.length || ending.includes(pass)) sequence.push(bar)
    if (bar.endEnding) ending = null
    if (bar.times) {
      const loop = stack.at(-1) || {start:0,pass:1}
      if (!stack.length) stack.push(loop)
      if (loop.pass < bar.times) {
        pass = ++loop.pass
        i = loop.start-1
        ending = null
      } else {
        stack.pop()
        pass = stack.at(-1)?.pass || loop.pass
      }
    }
  }
  return sequence
}

// MusicXML also has a measure-first interchange format. Reorder the
// existing nodes in memory so the parser and engraver see the same bars.
function transposeTimewise(xml) {
  const root = xml.documentElement
  const out = xml.createElement('score-partwise')
  out.setAttribute('version',attr(root,'version') || '4.0')
  const parts = new Map()
  for (const node of [...root.children]) {
    if (node.tagName !== 'measure') { out.append(node); continue }
    for (const inner of node.children) {
      if (inner.tagName !== 'part') continue
      const id = attr(inner,'id')
      if (!parts.has(id)) {
        const part = xml.createElement('part')
        part.setAttribute('id',id)
        parts.set(id,part)
      }
      const m = node.cloneNode(false)
      m.append(...inner.children)
      parts.get(id).append(m)
    }
  }
  out.append(...parts.values())
  root.replaceWith(out)
}

export function readXml(xml) {
  if (xml.documentElement.tagName === 'score-timewise') transposeTimewise(xml)
  if (xml.documentElement.tagName !== 'score-partwise') throw new Error('Choose a MusicXML score or a MIDI file.')
  // Only pass musical data to the renderer. No external assets or embedded markup.
  for (const el of xml.querySelectorAll('link, image, credit-image, script, style, iframe, object, foreignObject')) el.remove()
  for (const el of xml.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      if (/^(on|href|src|style|xlink:)/i.test(a.name) || /url\s*\(/i.test(a.value)) el.removeAttribute(a.name)
    }
  }
  const bars = []
  const parts = [...xml.documentElement.children].filter(e=>e.tagName === 'part')
  parts.forEach((part,i)=>readPart(part,i,bars))
  return {title:value(xml,'work-title') || value(xml,'movement-title'), composer:value(xml,'creator[type="composer"]'), sequence:itinerary(bars)}
}
