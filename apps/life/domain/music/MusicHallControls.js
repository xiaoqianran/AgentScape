const stamp = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds) % 60).padStart(2, '0');

// Only presentation is owned here. The world's one music lease owns the
// transport, score clock, physical action and both sound and key movement.
export function mountMusicHallControls({music,run,status,canInteract}) {
  const $ = name => document.getElementById('music-' + name);
  const tools = $('tools'), panel = $('score-panel'), summary = $('score-toggle');
  const scoreRoot = $('score'), source = $('source'), audio = $('audio');
  const file = $('file'), ace = $('ace'), fileState = $('file-state');
  const play = $('play'), pause = $('pause'), seek = $('seek'), time = $('time');
  const rate = $('speed'), volume = $('volume'), exportButton = $('export');
  const feedback = $('feedback');
  const keys = [...tools.querySelectorAll('[data-midi]')];
  let active = false, engraving = false, scrubbing = false, disposed = false;
  let notation, loadedScore, current;

  function tell(message) {
    if (disposed) return;
    if (feedback) feedback.textContent = message;
    status(message);
  }
  const invoke = operation => run(async () => {
    try { await operation(); }
    catch (error) {
      if (feedback && !disposed) feedback.textContent = '未完成：' + (error.code || error.message);
      throw error;
    }
  });

  function buttons() {
    const playing = Boolean(current?.playing);
    const hasFocus = document.activeElement === (playing ? play : pause);
    const blocked = !active || !loadedScore || !canInteract();
    play.disabled = blocked || playing;
    pause.disabled = blocked || !playing;
    play.hidden = playing;
    pause.hidden = !playing;
    if (hasFocus && !blocked) (playing ? pause : play).focus({preventScroll:true});
  }
  function position(value, duration) {
    const label = stamp(value) + ' / ' + stamp(duration);
    if (time.textContent !== label) time.textContent = label;
    if (seek.getAttribute('aria-valuetext') !== label) seek.setAttribute('aria-valuetext',label);
  }
  function display(performance) {
    if (!performance || disposed) return;
    const wasPlaying = current?.playing;
    current = performance;
    if (panel.open && active && !engraving) notation?.update(current.time);
    if (wasPlaying !== current.playing) {
      buttons();
      if (active && wasPlaying && !current.playing && current.time >= current.duration)
        tell('演奏结束。');
    }
    if (!scrubbing) {
      if (Number(seek.value) !== current.time) seek.value = String(current.time);
      position(current.time,current.duration);
    }
    const playing = String(current.playing);
    const signal = current.peak > 0 ? 'detected' : 'pending';
    if (time.dataset.playing !== playing) time.dataset.playing = playing;
    if (time.dataset.signal !== signal) time.dataset.signal = signal;
  }
  function disable() {
    for (const control of [audio,file,ace,play,pause,seek,rate,volume,exportButton,...keys])
      control.disabled = true;
  }
  function refresh(inMusic) {
    active = inMusic;
    tools.hidden = !active;
    const state = music.read();
    const audioReady = state.audioMode !== 'unavailable';
    const blocked = !active || !canInteract();
    source.textContent = audioReady ? state.audioLabel : '未启用';
    audio.disabled = blocked || audioReady;
    audio.hidden = audioReady;
    ace.disabled = file.disabled = blocked || !audioReady;
    for (const control of [seek,rate,volume,exportButton]) control.disabled = blocked || !loadedScore;
    for (const key of keys) key.disabled = blocked || !audioReady;
    buttons();
    display(state.performance);
  }

  async function importPianoFile(selected) {
    const {loadPianoScore} = await import('./ScoreImport.js');
    const score = await loadPianoScore(selected);
    const {mountPianoScore} = await import('./ScoreView.js');
    if (disposed) return;
    // OSMD measures real width. Expand before staging the engraving, but
    // retain the old score on failures, including its original open state.
    const wasOpen = panel.open;
    engraving = true;
    panel.open = true;
    const next = document.createElement('div');
    next.className = 'score-page';
    scoreRoot.append(next);
    let view;
    try {
      view = await mountPianoScore(next,score,t=>{
        if (active && canInteract() && !engraving) display(music.control('seek',t));
      });
      if (disposed) { view.dispose();next.remove();return; }
      music.loadScore(score,display);
    } catch (error) {
      view?.dispose(); next.remove(); panel.open = wasOpen; throw error;
    } finally { engraving = false; }
    notation?.dispose();
    scoreRoot.replaceChildren(next);
    notation = view;
    loadedScore = score;
    const state = music.read();
    scoreRoot.dataset.revision = String(state.scoreRevision);
    seek.max = String(score.duration);
    display(state.performance);
    fileState.textContent = (score.title || selected.name) + ' · ' + score.notes.length + ' 个音符';
    tell('乐谱已就绪；播放时自动走近钢琴。');
  }

  audio.onclick = () => transport(audio,file,async () => {
    const state = await music.enableAudio();
    tell('声音已启用：' + state.audioLabel);
  });
  file.onchange = event => {
    const selected = event.target.files[0];
    event.target.value = '';
    if (selected) void invoke(() => importPianoFile(selected));
  };
  ace.onclick = () => invoke(async () => {
    const response = await fetch('/ace-piano/latest.json',{cache:'no-store'});
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new Error('尚无 009 作品，请先导出至本机音乐厅');
    const {title,midi} = await response.json();
    if (typeof midi !== 'string' || midi.length > 2800000) throw new Error('009 乐谱数据无效');
    const bytes = Uint8Array.from(atob(midi),c=>c.charCodeAt(0));
    await importPianoFile(new File([bytes],title+'.mid',{type:'audio/midi'}));
  });
  exportButton.onclick = () => invoke(async () => {
    if (!loadedScore) return;
    const {exportPianoMidi} = await import('./ScoreExport.js');
    const url = URL.createObjectURL(new Blob([exportPianoMidi(loadedScore)],{type:'audio/midi'}));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'agentscape-piano.mid';
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });

  async function transport(from,to,operation) {
    const restoreFocus = document.activeElement === from;
    await invoke(operation);
    if (restoreFocus && active && !to.disabled && [document.body,from].includes(document.activeElement))
      to.focus({preventScroll:true});
  }
  play.onclick = () => transport(play,pause,async () => {
    await music.playScore();
    tell('自动演奏已开始');
  });
  pause.onclick = () => transport(pause,play,() => {
    display(music.control('pause'));
    tell('演奏已暂停。');
  });
  seek.oninput = () => {
    scrubbing = true;
    if (current) position(Number(seek.value),current.duration);
  };
  seek.onchange = () => {
    const value = Number(seek.value);
    scrubbing = false;
    return invoke(() => display(music.control('seek',value)));
  };
  seek.onblur = seek.onpointercancel = () => {
    scrubbing = false;
    display(current);
  };
  for (const [control,action] of [[rate,'rate'],[volume,'volume']])
    control.onchange = () => invoke(()=>display(music.control(action,Number(control.value))));

  summary.onclick = event => { if (engraving) event.preventDefault(); };
  panel.ontoggle = () => { if (panel.open) display(current); };
  panel.onkeydown = event => {
    if (event.key === 'Escape' && panel.open && !engraving) {
      event.preventDefault(); event.stopPropagation();
      panel.open = false;
      summary.focus({preventScroll:true});
    }
  };
  for (const key of keys) key.onclick = () => invoke(async () => {
    const job = await music.pressKey(Number(key.dataset.midi),.7);
    if (job.result?.verification?.status !== 'verified') throw Error('琴键尚未验证');
    const note = music.read().lastPress;
    if (!note) throw Error('缺少琴键回执');
    tell('琴键已演奏：'+key.textContent+'，'+(note.timbre==='sample-pack'?'实录音色':'Open Grand'));
  });
  return {refresh,disable,pageHide(persisted) {
    if (persisted) {
      if (music.read().performance?.playing) display(music.control('pause'));
    } else {
      disposed = true;
      notation?.dispose();
    }
  }};
}
