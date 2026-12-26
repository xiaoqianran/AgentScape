// AgentScape injects the lazily loaded, pinned OSMD constructor.

// Let pointer, keyboard and paint work run between OSMD initialization,
// MusicXML layout and drawing, including in the single-file build.
const yieldTask = ()=>globalThis.scheduler?.yield?.() ?? new Promise(resolve=>setTimeout(resolve,0))

const ns = 'http://www.w3.org/2000/svg'
const red = '#a33132'
const key = (index,q)=>index+':'+Math.round(q*10000)
const nearest = (items,distance)=>items.reduce((a,b)=>!a || distance(b)<distance(a)?b:a,null)

// Each system has its own viewBox. This keeps the notation sharp at every
// display density, without making the spacing of the most complex bar
// dictate the size of the entire work.
function systems(osmd,svg,score) {
  const book = [], positions = new Map()
  let lastSystem
  for (const [index,measures] of osmd.GraphicSheet.MeasureList.entries()) {
    for (const measure of measures) {
      if (!measure) continue
      const system = measure.ParentMusicSystem
      if (!book.length || lastSystem !== system) {
        book.push({index:book.length,top:Infinity,bottom:-Infinity,staves:0,nodes:[],cues:[]})
        lastSystem = system
      }
      const page = book.at(-1)
      page.staves = Math.max(page.staves,measures.length)
      const y = measure.PositionAndShape.AbsolutePosition.y*10
      page.top = Math.min(page.top,y)
      page.bottom = Math.max(page.bottom,y+40)
      for (const entry of measure.staffEntries) {
        const q = entry.relInMeasureTimestamp.RealValue*4
        const id = key(index,q)
        const pos = positions.get(id) || {page,x:entry.PositionAndShape.AbsolutePosition.x*10,heads:new Set()}
        for (const voice of entry.graphicalVoiceEntries) {
          for (const note of voice.notes) {
            if (note.sourceNote.isRest() || note.sourceNote.IsGraceNote || note.sourceNote.ParentVoiceEntry.IsGrace) continue
            for (const head of note.getNoteheadSVGs() || []) pos.heads.add(head)
          }
        }
        positions.set(id,pos)
      }
    }
  }
  // A whole-bar rest sits at the center of the staff. The sounding voice
  // on the opposite staff gives a better anchor for the playback band.
  for (const pos of positions.values()) if (pos.heads.size) {
    // Independent voices can be horizontally displaced around clef changes.
    // Keep the cursor on the first sounded head, never between the two.
    const anchor = pos.heads.values().next().value.getBBox()
    pos.x = anchor.x + anchor.width / 2
  }
  const cues = []
  for (const cue of score.cues) {
    const pos = positions.get(key(cue.index,cue.q))
    if (pos) {
      const event = {...cue,...pos}
      cues.push(event)
      pos.page.cues.push(event)
    }
  }
  let i=0, staff=0
  for (const g of svg.children) {
    if (g.classList.contains('osmd-staffline')) {
      if (staff === book[i].staves) { i++; staff = 0 }
      staff++
    }
    book[i].nodes.push(g)
  }
  if (!cues.length || i+1 !== book.length) throw new Error('Incompatible engraving layout')
  const width = svg.viewBox.baseVal.width
  for (const page of book) {
    const bounds = page.nodes.map(n=>n.getBBox())
    const top = Math.min(...bounds.map(b=>b.y))-9
    const bottom = Math.max(...bounds.map(b=>b.y+b.height))+9
    const right = Math.max(width,...bounds.map(b=>b.x+b.width+8))
    page.view = document.createElementNS(ns,'svg')
    page.view.setAttribute('viewBox',[0,top,right,bottom-top].join(' '))
    page.view.style.cssText='display:block;width:100%;height:100%;flex:none;scroll-snap-align:start;cursor:pointer'
    page.view.append(...page.nodes)
  }
  return {book,cues}
}

export async function mountNotation(el,score,onSeek,OpenSheetMusicDisplay) {
  const pane = document.createElement('div')
  pane.style.cssText='width:100%;height:100%;background:#f3ebdb;color:#28231d;overflow:auto;scrollbar-width:none;overscroll-behavior:contain;scroll-snap-type:y mandatory;position:relative;user-select:none'
  pane.tabIndex = 0
  pane.setAttribute('role','region')
  pane.setAttribute('aria-label','Piano score. Scroll to browse, click a note to seek.')
  const surface = document.createElement('div')
  const ratio = el.clientWidth / Math.max(1,el.clientHeight)
  surface.style.cssText='position:absolute;visibility:hidden;left:0;top:0;width:'+Math.max(660,Math.min(1600,Math.round(288*ratio)))+'px'
  pane.append(surface)
  el.replaceChildren(pane)
  await yieldTask()
  if (pane.parentNode !== el) return {update(){},dispose(){}}
  const osmd = new OpenSheetMusicDisplay(surface,{
    drawingParameters:'compact',backend:'svg',autoResize:false,disableCursor:true,
    drawCredits:false,drawTitle:false,drawComposer:false,drawPartNames:false,
    drawMetronomeMarks:false,drawLyrics:false,drawFingerings:false,
    defaultColorMusic:'#27221c',defaultColorNotehead:'#27221c',
  })
  await osmd.load(score.xml)
  await yieldTask()
  if (pane.parentNode !== el) return {update(){},dispose(){}}
  osmd.render()
  await yieldTask()
  if (pane.parentNode !== el) return {update(){},dispose(){}}
  const {book,cues} = systems(osmd,surface.querySelector('svg'),score)
  const style = document.createElement('style')
  style.textContent='.open-grand-playing path,.open-grand-playing{fill:'+red+'!important}'
  pane.replaceChildren(style,...book.map(p=>p.view))
  const marker = document.createElementNS(ns,'rect')
  marker.setAttribute('width',21)
  marker.setAttribute('rx',5)
  marker.setAttribute('fill',red)
  marker.setAttribute('opacity','.105')
  let current, lastTime=0
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  pane.onkeydown = e=>{
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const i = cues.indexOf(current)+(e.key === 'ArrowLeft' ? -1 : 1)
    if (cues[i]) onSeek(cues[i].time)
  }
  for (const page of book) page.view.onclick = e=>{
    const x = new DOMPoint(e.clientX,e.clientY).matrixTransform(page.view.getScreenCTM().inverse()).x
    const event = nearest(page.cues,c=>Math.abs(c.x-x)+Math.min(.1,Math.abs(c.time-lastTime)*.0001))
    if (event) onSeek(event.time)
  }
  function update(time) {
    let lo = 0, hi = cues.length
    while (lo < hi) {
      const mid = (lo+hi)>>>1
      if (cues[mid].time <= time+.001) lo=mid+1
      else hi=mid
    }
    const cue = cues[Math.max(0,lo-1)]
    const jump = Math.abs(time-lastTime)>.4
    lastTime = time
    if (cue === current) return
    const {page} = cue
    if (page !== current?.page || Math.abs(pane.scrollTop-page.index*pane.clientHeight)>pane.clientHeight*.5) {
      pane.scrollTo({top:page.index*pane.clientHeight,behavior:!current || reduced || jump?'instant':'smooth'})
    }
    for (const head of current?.heads || []) head.classList.remove('open-grand-playing')
    for (const head of cue.heads) head.classList.add('open-grand-playing')
    marker.setAttribute('x',cue.x-10.5)
    marker.setAttribute('y',page.top-17)
    marker.setAttribute('height',page.bottom-page.top+34)
    page.view.prepend(marker)
    current = cue
  }
  const observer = new ResizeObserver(()=>{if (current) pane.scrollTop=current.page.index*pane.clientHeight})
  observer.observe(pane)
  update(0)
  return {engraved:true,update,dispose(){ observer.disconnect(); pane.remove() }}
}
