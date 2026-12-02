(function(){
  const drop = document.getElementById('drop');
  const input = document.getElementById('fileInput');
  const nameEl = document.querySelector('[data-name]');
  const chooseBtn = document.getElementById('chooseBtn');
  const overlay = document.getElementById('overlay');
  const sheet = document.getElementById('sheet');
  const queueEl = document.getElementById('queue');
  const localLink = document.getElementById('localLink');
  const updatesBtn = document.getElementById('updatesBtn');
  const updatesHint = document.getElementById('updatesHint');
  const updatesPanel = document.getElementById('updatesPanel');
  const updatesClose = document.getElementById('updatesClose');
  const panelOverlay = document.getElementById('panelOverlay');
  const themeToggle = document.getElementById('themeToggle');
  const pendingBanner = document.getElementById('pendingBanner');
  const confirmOverlay = document.getElementById('confirmOverlay');
  const confirmBox = document.getElementById('confirmBox');
  const confirmMessage = document.getElementById('confirmMessage');
  const confirmCancel = document.getElementById('confirmCancel');
  const confirmOk = document.getElementById('confirmOk');

  // Keeps sheet.dataset.view accurate for every step so desktop-only
  // per-view CSS never lingers on an unrelated screen.
  // A removed <audio>/<video> keeps playing, so stop any preview before the sheet is redrawn or closed.
  function stopPreviewMedia(){
    sheet.querySelectorAll('audio, video').forEach(media => { try{ media.pause(); }catch(e){} });
  }
  function setSheetView(view){ stopPreviewMedia(); sheet.dataset.view = view || ''; }

  // Device/input hints are used only for presentation. They do not gate functionality.
  function updateDeviceClass(){
    const root = document.documentElement;
    const touchLike = window.matchMedia && (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(hover: none)').matches || navigator.maxTouchPoints > 0);
    const mobileHint = !!(navigator.userAgentData && navigator.userAgentData.mobile);
    root.dataset.inputMode = touchLike ? 'touch' : 'fine';
    root.dataset.deviceHint = mobileHint ? 'mobile' : (touchLike ? 'touch' : 'desktop');
  }
  updateDeviceClass();
  try{
    ['(pointer: coarse)','(hover: none)'].forEach(query => {
      const mq = window.matchMedia(query);
      if(mq.addEventListener) mq.addEventListener('change', updateDeviceClass);
      else if(mq.addListener) mq.addListener(updateDeviceClass);
    });
    window.addEventListener('resize', updateDeviceClass, {passive:true});
  }catch(e){}

  const GB = 1024*1024*1024, MB = 1024*1024;
  // CORE PROCESSING BOUNDARY: keep compression/conversion logic isolated.
  // UI changes must not change media behaviour unless the task explicitly
  // concerns media processing. See assets/media/README.md and file-policy.js.
  // Optional local media engine. FFmpeg.wasm is loaded only when broader
  // codec/container support is needed. User files are processed in the browser.
  let mediaAdapterPromise = null;
  function loadMediaAdapter(){
    if(!mediaAdapterPromise){
      mediaAdapterPromise = import('./media/ffmpeg-adapter.js?v=1.0.21').catch(() => null);
    }
    return mediaAdapterPromise;
  }
  const BIG_FILE = 1 * GB;
  let currentFile = null;
  let queue = [];
  let pendingFile = null;
  let activeJob = null;
  let jobCounter = 0;

  // Browser-tab notifications only happen while the tab is hidden. The title
  // shows how many files are running or finished, plus a changing line with
  // moving dots. Coming back to the tab puts the title back to "Tidy".
  const BASE_TITLE = 'Tidy';
  const CURRENT_UPDATE_ID = '2026-11-15-conversion-reliability';
  document.title = BASE_TITLE;
  const away = {done:0, failed:0, line:'', lineAt:0, dots:0, timer:null, finishedLine:''};
  const isWorking = q => q.status === 'Working' && !q.cancelled;
  function jobKind(job){
    try{ return (window.TidySmartware && job && job.file && window.TidySmartware.kindOf(job.file)) || 'other'; }
    catch(e){ return 'other'; }
  }
  function jobIsNearly(job){
    if(!job) return false;
    if(typeof job.progress === 'number' && job.progress >= 0.8 && job.progress < 1) return true;
    if(typeof job.eta === 'function'){
      const e = job.eta();
      if(typeof e === 'number' && isFinite(e) && e > 0 && e <= 8) return true;
      if(e && isFinite(e.elapsed) && isFinite(e.total) && e.total > 0){
        const left = e.total - e.elapsed;
        if(left >= 0 && left <= 8) return true;
      }
    }
    return false;
  }
  function voiceFor(job, last){
    const voice = window.TidyVoice;
    return voice ? voice.line(jobKind(job), {nearly: jobIsNearly(job), last}) : 'Working';
  }
  function stopTabTimer(){
    if(away.timer){ clearInterval(away.timer); away.timer = null; }
  }
  function updateDocumentTitle(){
    if(!document.hidden){ document.title = BASE_TITLE; return; }
    const working = queue.filter(isWorking);
    const count = working.length + away.done + away.failed;
    if(!count){ stopTabTimer(); document.title = BASE_TITLE; return; }
    if(working.length){
      const now = Date.now();
      if(!away.line || now - away.lineAt > 4000){ away.line = voiceFor(working[0], away.line); away.lineAt = now; }
      away.dots = (away.dots % 3) + 1;
      document.title = `(${count}) ${away.line}${'.'.repeat(away.dots)}`;
    }else{
      stopTabTimer();
      if(!away.finishedLine) away.finishedLine = window.TidyVoice ? window.TidyVoice.finished(away.failed > 0 && away.done === 0) : 'Done';
      document.title = `(${count}) ${away.finishedLine}`;
    }
  }
  function startTabTimer(){
    if(!away.timer) away.timer = setInterval(updateDocumentTitle, 1000);
  }
  function noteStatusInHiddenTab(status){
    if(!document.hidden) return;
    if(status === 'Working'){ away.finishedLine = ''; startTabTimer(); }
    else if(status === 'Done'){ away.done++; away.finishedLine = ''; }
    else if(status === 'Failed'){ away.failed++; away.finishedLine = ''; }
    updateDocumentTitle();
  }
  document.addEventListener('visibilitychange', () => {
    away.done = 0; away.failed = 0; away.line = ''; away.finishedLine = '';
    if(document.hidden){
      if(queue.some(isWorking)) startTabTimer();
      updateDocumentTitle();
    }else{
      stopTabTimer();
      document.title = BASE_TITLE;
    }
  });
  function notifyInHiddenTab(){}
  updateDocumentTitle();

  // ---- Compression presets ----
  // These are intentionally simple starting presets; more refined options
  // are planned for a later update. Kept in plain, non-technical language.
  // `short` is what's shown on the button itself (kept brief so three of
  // these don't turn into a wall of text); `blurb` is the fuller explanation,
  // available as a tooltip on hover/focus.
  const COMPRESS_PRESETS = [
    {
      id: 'quick', label: 'Quick', short: 'Fastest - lighter processing, slightly less compression',
      blurb: "Finishes sooner using lighter processing, while still trying to make the file as small as reasonably possible. The result may end up a little larger, or lower quality, than a slower preset."
    },
    {
      id: 'balanced', label: 'Balanced', short: 'A steady mix of speed, size, and quality',
      blurb: "A middle ground between processing time, quality, and file size."
    },
    {
      id: 'smaller', label: 'Smaller', short: 'Smallest file - more processing time',
      blurb: "Prioritises the smallest file size, even if it takes longer to process or quality drops somewhat."
    }
  ];

  function presetMarkup(activeId){
    return `<div class="preset-row" role="group" aria-label="Compression preset">
      ${COMPRESS_PRESETS.map(p => `
        <button type="button" class="preset-btn${p.id === activeId ? ' active' : ''}" data-preset="${p.id}" title="${p.blurb}">
          <span class="preset-name">${p.label}</span>
          <span class="preset-blurb">${p.short}</span>
        </button>`).join('')}
    </div>`;
  }

  function estimateMarkup(){
    return `<div class="estimate-block">
      <div class="estimate-pair">
        <div class="estimate-item"><span class="label">Target size</span><span class="value" id="presetSizeEstimate">-</span></div>
        <div class="estimate-item"><span class="label">Estimated time</span><span class="value" id="presetTimeEstimate">Calculated during processing</span></div>
      </div>
      <p class="estimate-caveat">Tidy will verify the real result after processing.</p>
    </div>`;
  }

  // Crisp, perfectly-centred close/remove icon - replaces the plain "×"
  // character, whose glyph metrics sit slightly off-centre in most system
  // fonts and can make small circular buttons look lopsided on hover.
  function xIconMarkup(strokeWidth){
    return `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M5 5L15 15M15 5L5 15" stroke="currentColor" stroke-width="${strokeWidth || 1.8}" stroke-linecap="round"/>
    </svg>`;
  }

  // Formats a duration for an up-front estimate (prefixed with ~, distinct
  // from the "About X left" wording used by the live progress ticker).
  function formatDuration(seconds){
    if(!isFinite(seconds) || seconds < 0) return '-';
    const s = Math.max(0, Math.round(seconds));
    if(s < 45) return `~${s || 1} second${s === 1 ? '' : 's'}`;
    const mins = Math.floor((s + 30) / 60) || 1;
    if(mins < 60) return `~${mins} minute${mins === 1 ? '' : 's'}`;
    const hrs = Math.floor(mins / 60), remMins = mins % 60;
    return remMins > 0 ? `~${hrs} hr ${remMins} min` : `~${hrs} hour${hrs === 1 ? '' : 's'}`;
  }
  const PROCESSING_TIME_NOTE = "Time depends on your file, settings, and device. Larger files may take longer.";
  function formatDurationRange(lowSeconds, highSeconds){
    if(!isFinite(lowSeconds) || !isFinite(highSeconds)) return '-';
    if(highSeconds - lowSeconds < Math.max(5, lowSeconds * 0.15)) return formatDuration(highSeconds);
    return `${formatDuration(lowSeconds)} to ${formatDuration(highSeconds).replace('~','')}`;
  }

  function fmtSize(bytes){
    if(bytes >= GB*0.95) return (bytes/GB).toFixed(bytes/GB<10?1:0) + ' GB';
    if(bytes >= MB*0.95) return (bytes/MB).toFixed(bytes/MB<10?1:0) + ' MB';
    return Math.max(1, Math.round(bytes/1024)) + ' KB';
  }
  function ext(name){ const m = /\.([a-z0-9]+)$/i.exec(name); return m ? m[1].toLowerCase() : ''; }
  function actualExt(file){ return window.TidySmartware ? window.TidySmartware.formatOf(file) : ext(file.name); }
  function baseName(name){ return name.replace(/\.[a-z0-9]+$/i,''); }
  const FILE_POLICY = window.TIDY_FILE_POLICY || {};
  const IMAGE_EXTS = FILE_POLICY.imageExtensions || new Set();
  const AUDIO_EXTS = FILE_POLICY.audioExtensions || new Set();
  const VIDEO_EXTS = FILE_POLICY.videoExtensions || new Set();
  const DOCUMENT_EXTS = FILE_POLICY.documentExtensions || new Set();
  function isImage(file){ if(window.TidySmartware) return window.TidySmartware.kindOf(file)==='image'; const type=(file.type||'').toLowerCase(); return type.startsWith('image/') || IMAGE_EXTS.has(ext(file.name)); }
  function isGif(file){ return actualExt(file)==='gif'; }
  function isVideo(file){ if(window.TidySmartware) return window.TidySmartware.kindOf(file)==='video'; const type=(file.type||'').toLowerCase(); return type.startsWith('video/') || VIDEO_EXTS.has(ext(file.name)); }
  function isAudio(file){ if(window.TidySmartware) return window.TidySmartware.kindOf(file)==='audio'; const type=(file.type||'').toLowerCase(); return type.startsWith('audio/') || AUDIO_EXTS.has(ext(file.name)); }
  function isDocument(file){ if(window.TidySmartware) return window.TidySmartware.kindOf(file)==='document'; const type=(file.type||'').toLowerCase(); return type==='application/pdf' || type.startsWith('text/') || DOCUMENT_EXTS.has(ext(file.name)); }
  function fileKind(file){
    if(window.TidySmartware) return window.TidySmartware.kindOf(file);
    const type=(file.type||'').toLowerCase();
    if(type.startsWith('audio/') || AUDIO_EXTS.has(ext(file.name))) return 'audio';
    if(type.startsWith('video/') || VIDEO_EXTS.has(ext(file.name))) return 'video';
    if(type.startsWith('image/') || IMAGE_EXTS.has(ext(file.name))) return isGif(file) ? 'gif' : 'image';
    if(type==='application/pdf' || type.startsWith('text/') || DOCUMENT_EXTS.has(ext(file.name))) return 'document';
    return 'other';
  }

  function canCompressFile(file){
    const kind=fileKind(file);
    if(kind==='gif') return false;
    return !!(window.TidySmartware ? window.TidySmartware.isCompressible(file) : (FILE_POLICY.compressibleKinds && FILE_POLICY.compressibleKinds.has(kind)));
  }
  const TEXT_OUTPUTS = ['txt','md','html','csv','json','xml'];
  function conversionOutputsFor(file){
    if(window.TidySmartware) return window.TidySmartware.conversionOutputs(file);
    const kind=fileKind(file);
    const source=actualExt(file);
    if(kind==='document' && TEXT_OUTPUTS.includes(source)) return TEXT_OUTPUTS.filter(fmt => fmt !== source);
    const list=(FILE_POLICY.outputFormats && FILE_POLICY.outputFormats[kind]) || [];
    return list.filter(fmt=>fmt !== source);
  }
  const TIDY_MEDIA_OUTPUTS = {
    image: (FILE_POLICY.outputFormats && FILE_POLICY.outputFormats.image || []).map(f=>[f, `image/${f==='jpg'?'jpeg':f}`]),
    audio: (FILE_POLICY.outputFormats && FILE_POLICY.outputFormats.audio || []).map(f=>[f, f==='mp3'?'audio/mpeg':f==='m4a'?'audio/mp4':f==='opus'?'audio/opus':`audio/${f}`]),
    video: (FILE_POLICY.outputFormats && FILE_POLICY.outputFormats.video || []).map(f=>[f, f==='mp4'?'video/mp4':f==='mov'?'video/quicktime':f==='mkv'?'video/x-matroska':f==='avi'?'video/x-msvideo':'video/webm'])
  };
  function smartMediaKind(file){
    const kind=fileKind(file);
    return (kind==='gif') ? 'image' : ((kind==='image'||kind==='audio'||kind==='video') ? kind : null);
  }

  function resolveAmbiguousMediaKind(file){
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file);
      const video=document.createElement('video');
      const audio=document.createElement('audio');
      video.preload='metadata'; video.muted=true; video.playsInline=true;
      audio.preload='metadata';
      let settled=false;
      let timer=null;
      const cleanup=()=>{
        if(timer) clearTimeout(timer);
        try{video.pause();audio.pause();}catch(e){}
        video.remove();audio.remove();URL.revokeObjectURL(url);
      };
      const finish=(kind)=>{ if(settled)return; settled=true; cleanup(); resolve(kind); };
      video.onloadedmetadata=()=>{ if(video.videoWidth>0 && video.videoHeight>0) finish('video'); };
      audio.onloadedmetadata=()=>{ if(video.videoWidth===0 && isFinite(audio.duration) && audio.duration>0) finish('audio'); };
      video.onerror=()=>{};
      audio.onerror=()=>{};
      video.src=url;
      audio.src=url;
      timer=setTimeout(()=>{ if(!settled){ cleanup(); reject(new Error('ambiguous-media')); } },2500);
    });
  }

  function videoCaptureSupported(){
    return typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      !!HTMLCanvasElement.prototype.captureStream &&
      !!pickVideoMime();
  }
  function escapeHtml(s){ return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }


  function applyTheme(theme){
    document.documentElement.dataset.theme = theme;
    if(themeToggle){
      themeToggle.innerHTML = mascotMarkup();
      themeToggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      themeToggle.title = theme === 'dark' ? 'Switch to light mode · Broom' : 'Switch to dark mode · Moppy';
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if(meta) meta.content = theme === 'dark' ? '#171615' : '#f7f4ee';
  }
  let savedTheme = null;
  try{ savedTheme = localStorage.getItem('tidy-theme'); }catch(e){}
  applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
  if(themeToggle){
    // Debounce rapid toggling: the switch itself is instant and synchronous
    // (no risk of desync), but a short cooldown stops very fast repeat
    // clicks/keypresses from spamming localStorage writes and log entries.
    const THEME_COOLDOWN_MS = 260;
    let themeCooling = false;
    themeToggle.addEventListener('click', () => {
      if(themeCooling) return;
      themeCooling = true;
      themeToggle.disabled = true;

      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try{ localStorage.setItem('tidy-theme', next); }catch(e){}
      updateHeroMascot();

      setTimeout(() => {
        themeCooling = false;
        themeToggle.disabled = false;
      }, THEME_COOLDOWN_MS);
    });
  }

  function broomMascot(){
    return `<svg class="mascot" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M64 8 L54 62" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>
      <path d="M54 62 C50 58 34 58 30 66 C41 64 47 68 49 74 C52 68 58 66 66 68 C72 70 76 66 84 68 C78 60 68 58 62 62 C58 65 57 60 54 62Z" fill="currentColor"/>
      <g transform="translate(0,4)">
        <path d="M22 74 C18 96 26 108 40 112 C60 118 78 110 84 96 C88 86 82 78 70 78 C50 74 32 66 22 74Z" fill="currentColor" opacity=".12" stroke="currentColor" stroke-width="6"/>
        <path d="M30 92 L28 108 M42 96 L41 112 M55 97 L56 113 M68 94 L71 109" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>
      </g>
      <circle cx="52" cy="80" r="3.6" fill="currentColor"/>
      <circle cx="66" cy="79" r="3.6" fill="currentColor"/>
      <path d="M55 89 Q60 93 65 89" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    </svg>`;
  }
  function mopMascot(){
    return `<svg class="mascot" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M62 8 L57 65" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>
      <path d="M44 61 C39 55 28 57 25 65 C35 63 42 69 43 76 C47 69 53 67 61 69 C68 71 75 68 84 70 C78 61 66 58 58 63 C52 66 49 64 44 61Z" fill="currentColor"/>
      <path d="M26 73 C20 81 22 98 35 107 C48 117 70 116 83 105 C92 97 91 85 80 79 C64 70 42 68 26 73Z" fill="currentColor" opacity=".12" stroke="currentColor" stroke-width="6"/>
      <path d="M31 91 Q54 84 80 92 M31 99 Q56 91 80 99 M38 106 Q57 99 75 105" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <circle cx="49" cy="82" r="3.6" fill="currentColor"/>
      <circle cx="65" cy="82" r="3.6" fill="currentColor"/>
      <path d="M53 92 Q58 96 63 92" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    </svg>`;
  }
  function mascotMarkup(){ return document.documentElement.dataset.theme === 'dark' ? mopMascot() : broomMascot(); }
  function updateHeroMascot(){
    const hero = document.getElementById('heroMascot');
    if(hero) hero.innerHTML = mascotMarkup();
  }
  updateHeroMascot();

  // ---- Per-job processing log ----
  // Only real events from the file currently being processed are logged here.
  // Nothing about theme, Updates, Build, or panel open/close ever goes through this.
  function jlog(job, message){
  }
  function renderJobLog(job){
  }

  // ---- Custom themed confirm modal (replaces native confirm()) ----
  let confirmResolver = null;
  function showConfirm(message){
    return new Promise(resolve => {
      confirmResolver = resolve;
      confirmMessage.textContent = message;
      confirmOverlay.classList.add('show');
      confirmOk.focus();
    });
  }
  function resolveConfirm(value){
    confirmOverlay.classList.remove('show');
    const r = confirmResolver;
    confirmResolver = null;
    if(r) r(value);
  }
  if(confirmOk) confirmOk.addEventListener('click', () => resolveConfirm(true));
  if(confirmCancel) confirmCancel.addEventListener('click', () => resolveConfirm(false));
  if(confirmOverlay) confirmOverlay.addEventListener('click', e => { if(e.target === confirmOverlay) resolveConfirm(false); });

  function formatRemaining(totalSeconds){
    const s = Math.max(0, Math.round(totalSeconds));
    if(s < 60) return `About ${s} second${s === 1 ? '' : 's'} left`;
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    if(mins < 60){
      return secs > 0
        ? `About ${mins} min ${secs} sec left`
        : `About ${mins} minute${mins === 1 ? '' : 's'} left`;
    }
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins > 0
      ? `About ${hours} hr ${remMins} min left`
      : `About ${hours} hour${hours === 1 ? '' : 's'} left`;
  }

  // ---- Working-state ticker: animated dots + real remaining-time estimate ----
  function startWorkingTicker(job){
    if(!job) return;
    stopWorkingTicker(job);
    let n = 0;
    const update = () => {
      n = (n % 3) + 1;
      const voiceEl = document.getElementById('workingVoice');
      if(voiceEl){
        const now = Date.now();
        if(!job._voice || now - (job._voiceAt || 0) > 3600){ job._voice = voiceFor(job, job._voice); job._voiceAt = now; }
        if(voiceEl.textContent !== job._voice) voiceEl.textContent = job._voice;
      }
      const dotsEl = document.getElementById('workingDots');
      if(dotsEl) dotsEl.textContent = '.'.repeat(n);
      const etaEl = document.getElementById('workingEta');
      if(etaEl){
        // Until a real estimate exists, say what Tidy is actually doing instead of just "calculating".
        let text = job.stage || 'Finding the best resources for this file…';
        let showStage = false;
        if(typeof job.eta === 'function'){
          const e = job.eta();
          if(typeof e === 'number' && isFinite(e) && e > 0){
            text = `Estimated · ${formatRemaining(e).replace(/^About /, '')}`; showStage = true;
          }else if(e && isFinite(e.elapsed) && isFinite(e.total) && e.total > 0){
            const remain = Math.max(0, Math.round(e.total - e.elapsed));
            showStage = true;
            if(remain > 0) text = `Estimated · ${formatRemaining(remain).replace(/^About /, '')}`;
            else text = 'Estimated · finishing up';
          }
        }
        etaEl.textContent = text;
        const stageEl = document.getElementById('workingStage');
        if(stageEl) stageEl.textContent = showStage && job.stage ? job.stage : '';
      }
    };
    update();
    job._tickTimer = setInterval(update, 400);
  }
  function stopWorkingTicker(job){
    if(job && job._tickTimer){ clearInterval(job._tickTimer); job._tickTimer = null; }
  }
  function updateMeasuredProgress(job,completed,total){
    if(!job || !total) return;
    if(!job.startedAt) job.startedAt=performance.now();
    const progress=Math.max(0,Math.min(1,completed/total));
    job.progress=progress;
    job.eta=()=>{
      if(progress<0.03||progress>=1)return null;
      const elapsed=(performance.now()-job.startedAt)/1000;
      return elapsed>0?(elapsed*(1-progress))/progress:null;
    };
  }

  const buildBtn = document.getElementById('buildBtn');
  const buildToast = document.getElementById('buildToast');
  let buildToastTimer = null;
  function showBuildInfo(){
    if(!buildToast) return;
    buildToast.classList.add('show');
    buildToast.setAttribute('aria-hidden','false');
    clearTimeout(buildToastTimer);
    buildToastTimer = setTimeout(() => {
      buildToast.classList.remove('show');
      buildToast.setAttribute('aria-hidden','true');
    }, 1800);
  }
  if(buildBtn) buildBtn.addEventListener('click', showBuildInfo);

  // ---- drop zone wiring ----
  function openPicker(){ input.click(); }
  chooseBtn.addEventListener('click', e => { e.stopPropagation(); openPicker(); });
  drop.addEventListener('click', openPicker);
  drop.addEventListener('keydown', e => { if(e.key==='Enter'||e.key===' '){ e.preventDefault(); openPicker(); } });
  ['dragenter','dragover'].forEach(evt => drop.addEventListener(evt, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave','drop'].forEach(evt => drop.addEventListener(evt, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => handleFiles(e.dataTransfer.files));
  input.addEventListener('change', () => {
    const files = input.files;
    handleFiles(files);
    input.value = '';
  });
  renderPendingBanner();

  if(localLink){
    localLink.addEventListener('click', e => { e.preventDefault(); renderLocalInfo(); openSheet(); });
  }

  function openUpdates(){
    if(!updatesPanel || !panelOverlay) return;
    updatesPanel.classList.add('show');
    updatesPanel.setAttribute('aria-hidden','false');
    panelOverlay.classList.add('show');
    if(updatesClose) updatesClose.focus();
  }
  function closeUpdates(){
    if(!updatesPanel || !panelOverlay) return;
    updatesPanel.classList.remove('show');
    updatesPanel.setAttribute('aria-hidden','true');
    panelOverlay.classList.remove('show');
    if(updatesBtn) updatesBtn.focus();
  }
  // Debounce rapid clicking: ignore repeat clicks for a short cooldown after
  // each open, and let the user know why nothing happened if they keep clicking.
  const UPDATES_COOLDOWN_MS = 450;
  let updatesCooling = false;
  let updatesHintTimer = null;
  function flashUpdatesHint(){
    if(!updatesHint) return;
    updatesHint.textContent = "Whoa, you're clicking too fast. Give me a moment.";
    updatesHint.classList.add('show');
    clearTimeout(updatesHintTimer);
    updatesHintTimer = setTimeout(() => updatesHint.classList.remove('show'), 1600);
  }
  if(updatesBtn) updatesBtn.addEventListener('click', () => {
    if(updatesCooling){ flashUpdatesHint(); return; }
    updatesCooling = true;
    updatesBtn.classList.add('is-cooling');
    openUpdates();
    setTimeout(() => { updatesCooling = false; updatesBtn.classList.remove('is-cooling'); }, UPDATES_COOLDOWN_MS);
  });
  if(updatesClose) updatesClose.addEventListener('click', closeUpdates);
  if(panelOverlay) panelOverlay.addEventListener('click', closeUpdates);
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && updatesPanel && updatesPanel.classList.contains('show')) closeUpdates();
  });

  // Settings popover and the saved Reduce animations preference.
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsPop = document.getElementById('settingsPop');
  const reduceMotionToggle = document.getElementById('reduceMotionToggle');
  function setSettingsOpen(open){
    if(!settingsBtn || !settingsPop) return;
    settingsPop.classList.toggle('show', open);
    settingsPop.setAttribute('aria-hidden', open ? 'false' : 'true');
    settingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if(settingsBtn && settingsPop){
    settingsBtn.addEventListener('click', e => {
      e.stopPropagation();
      setSettingsOpen(!settingsPop.classList.contains('show'));
    });
    document.addEventListener('click', e => {
      if(!settingsPop.contains(e.target)) setSettingsOpen(false);
    });
    document.addEventListener('keydown', e => {
      if(e.key === 'Escape' && settingsPop.classList.contains('show')){
        setSettingsOpen(false);
        settingsBtn.focus();
      }
    });
  }
  if(reduceMotionToggle){
    reduceMotionToggle.checked = document.documentElement.dataset.reduceMotion === 'true';
    reduceMotionToggle.addEventListener('change', () => {
      const on = reduceMotionToggle.checked;
      if(on) document.documentElement.dataset.reduceMotion = 'true';
      else delete document.documentElement.dataset.reduceMotion;
      try{ localStorage.setItem('tidy-reduce-motion', on ? 'true' : 'false'); }catch(e){}
    });
  }

  async function handleFiles(files){
    if(!files || !files.length) return;
    const file = files[0];
    currentFile = file;
    pendingFile = file;
    renderPendingBanner();
    openSheet();
    if(window.TidySmartware && window.TidySmartware.inspect){
      setSheetView('');
      sheet.innerHTML = topBar(file) + `<h2>Checking the file</h2><div class="status">${mascotMarkup()}<div class="status-copy"><strong>Tidy is checking your file<span class="working-dots" aria-hidden="true"><i></i><i></i><i></i></span></strong><span>${escapeHtml(file.name)} · ${fmtSize(file.size)} · Nothing is being uploaded</span></div><div class="spin"></div></div>`;
      wireClose();
      await window.TidySmartware.inspect(file);
      if(currentFile !== file) return;
    }
    if(file.size > BIG_FILE) renderBigFileWarning(file);
    else renderChoiceStep(file);
  }

  function renderPendingBanner(){
    if(!pendingBanner) return;
    const has = pendingFile && !(activeJob && activeJob.file === pendingFile);
    pendingBanner.style.display = has ? 'flex' : 'none';
    if(has){
      const nameEl = pendingBanner.querySelector('[data-pending-name]');
      if(nameEl) nameEl.textContent = pendingFile.name;
    }
  }
  const resumePendingBtn = document.getElementById('resumePending');
  const discardPendingBtn = document.getElementById('discardPending');
  if(resumePendingBtn) resumePendingBtn.addEventListener('click', () => {
    if(!pendingFile) return;
    openSheet();
    if(pendingFile.size > BIG_FILE) renderBigFileWarning(pendingFile);
    else renderChoiceStep(pendingFile);
  });
  if(discardPendingBtn) discardPendingBtn.addEventListener('click', () => {
    pendingFile = null;
    currentFile = null;
    renderPendingBanner();
  });

  function addToQueue(file, mode){
    const item = { id: ++jobCounter, name:file.name, status:'Waiting', mode, file, cancelled:false };
    queue.push(item);
    activeJob = item;
    renderQueue();
    renderPendingBanner();
    return item;
  }
  function updateJobStatus(job, status){
    if(!job || job.cancelled) return;
    job.status = status;
    noteStatusInHiddenTab(status);
    renderQueue();
  }
  async function removeQueueItem(id){
    const index = queue.findIndex(q => q.id === id);
    if(index < 0) return;
    const item = queue[index];
    const message = item.status === 'Working'
      ? `Remove ${item.name}? This will cancel the current operation.`
      : `Remove ${item.name}?`;
    const ok = await showConfirm(message);
    if(!ok) return;
    item.cancelled = true;
    queue.splice(index, 1);
    if(activeJob && activeJob.id === id){
      stopWorkingTicker(activeJob);
      activeJob = null;
      if(item.cancel) item.cancel();
    }
    // Once removed, nothing can reopen this item's result, so its object URL
    // (if any) can be freed now rather than leaking for the rest of the session.
    if(item.result && item.result.url){ try{ URL.revokeObjectURL(item.result.url); }catch(e){} }
    renderQueue();
  }
  async function closeAllQueue(){
    if(!queue.length) return;
    const hasWorking = queue.some(q => q.status === 'Working');
    const message = hasWorking
      ? `Close all ${queue.length} items? This will cancel any operation in progress.`
      : `Close all ${queue.length} items?`;
    const ok = await showConfirm(message);
    if(!ok) return;
    queue.forEach(item => {
      item.cancelled = true;
      if(activeJob && activeJob.id === item.id){
        stopWorkingTicker(activeJob);
        if(item.cancel) item.cancel();
      }
      if(item.result && item.result.url){ try{ URL.revokeObjectURL(item.result.url); }catch(e){} }
    });
    queue = [];
    activeJob = null;
    renderQueue();
  }
  function renderQueue(){
    if(!queue.length){
      queueEl.innerHTML = '';
      queueEl.style.display = 'none';
      return;
    }
    queueEl.innerHTML = `
      <div class="queue-heading"><strong>Queue</strong><span>${queue.length}</span><button type="button" class="queue-close-all" id="queueCloseAll">Close all</button></div>
      ${queue.map(q =>
        `<div class="qrow qrow-clickable" data-id="${q.id}" tabindex="0" role="button" aria-label="Reopen ${escapeHtml(q.name)}">
          <b>${escapeHtml(q.name)}</b>
          <span class="qright"><span class="st ${q.status==='Done'?'done':''}">${q.status}</span>${q.status==='Done'&&q.result&&q.result.url?`<button type="button" class="queue-download" data-download="${q.id}" aria-label="Download ${escapeHtml(q.name)}">Download</button>`:''}<button class="queue-remove" data-remove="${q.id}" aria-label="Remove ${escapeHtml(q.name)}">${xIconMarkup(1.8)}</button></span>
        </div>`).join('')}
    `;
    queueEl.style.display = 'block';
    queueEl.querySelectorAll('[data-remove]').forEach(btn => btn.addEventListener('click', (event) => {
      event.stopPropagation();
      removeQueueItem(Number(btn.dataset.remove));
    }));
    queueEl.querySelectorAll('[data-download]').forEach(btn => {
      btn.addEventListener('click', event => {
        event.stopPropagation();
        const item = queue.find(q => q.id === Number(btn.dataset.download));
        if(item) downloadResult(item.file, item.result);
      });
      btn.addEventListener('keydown', event => { if(event.key === 'Enter' || event.key === ' ') event.stopPropagation(); });
    });
    const closeAllBtn = queueEl.querySelector('#queueCloseAll');
    if(closeAllBtn) closeAllBtn.addEventListener('click', closeAllQueue);
    queueEl.querySelectorAll('.qrow-clickable').forEach(row => {
      const open = () => reopenQueueItem(Number(row.dataset.id));
      row.addEventListener('click', open);
      row.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); open(); } });
    });
  }

  function reopenQueueItem(id){
    const item = queue.find(q => q.id === id);
    if(!item || !item.file) return;
    openSheet();
    if(item.status === 'Done' && item.result){
      renderPreview(item.file, item.result, item.mode, true);
    } else if(item.status === 'Working'){
      activeJob = item;
      renderWorking(item.file, item.sub || 'Working', item);
    } else if(item.status === 'Waiting'){
      activeJob = item;
      if(item.mode === 'compress') renderCompressStep(item.file);
      else renderConvertStep(item.file);
    } else {
      // Failed or otherwise unresolved: let the user look at it again from the top.
      renderChoiceStep(item.file);
    }
  }

  function openSheet(){ overlay.classList.add('show'); }
  function closeSheet(){
    stopPreviewMedia();
    overlay.classList.remove('show');
    // Pending (not-yet-queued) files are kept so the user can come back to them
    // via the pending banner instead of losing their selection.
    renderPendingBanner();
  }
  // Browsers cannot play every video container (AVI, for one). The file can still be
  // fine, so say that instead of showing a player that fails.
  function canPreviewVideo(result){
    const type = (result.blob && result.blob.type) || '';
    const ext = String(result.newExt || '').toLowerCase();
    const probe = document.createElement('video');
    if(type) return probe.canPlayType(type) !== '';
    const byExt = {mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', mov:'video/quicktime', ogv:'video/ogg', mkv:'video/x-matroska'};
    return !!byExt[ext] && probe.canPlayType(byExt[ext]) !== '';
  }
  function noPreviewMarkup(result){
    return `<div class="document-result"><strong>.${escapeHtml(result.newExt || 'video')}</strong><span>Your browser cannot preview this video, but the file is ready to download.</span></div>`;
  }
  function beginOperation(file, mode){
    pendingFile = null;
    currentFile = file;
    // Re-picking Compress/Convert on a file that already has a not-yet-started
    // job (e.g. after going back and choosing again, or switching from
    // Compress to Convert without finishing either) reuses that job instead
    // of stacking up duplicate "Waiting" rows for the same file in the queue.
    const existing = queue.find(q => q.file === file && q.status === 'Waiting' && !q.cancelled);
    if(existing){
      existing.mode = mode;
      activeJob = existing;
      renderQueue();
      renderPendingBanner();
      return existing;
    }
    return addToQueue(file, mode);
  }

  // Drops a not-yet-started "Waiting" job for `file`, if the current
  // activeJob is one. Used when a screen discovers the chosen operation
  // can't actually be done here (unsupported format, GIF compression, no
  // capable video encoder, etc.) so that dead-end job doesn't linger in the
  // queue forever as a ghost row nothing will ever resolve.
  function retractWaitingJob(file){
    if(activeJob && activeJob.file === file && activeJob.status === 'Waiting'){
      activeJob.cancelled = true;
      queue = queue.filter(q => q.id !== activeJob.id);
      activeJob = null;
      renderQueue();
    }
  }

  // ---- sheet plumbing ----
  overlay.addEventListener('click', e => { if(e.target === overlay) closeSheet(); });

  // `allowChange` gates the "Change file" control: only shown on the
  // configuration screens (choice/compress/convert), never mid-processing,
  // on the result screen, or on error/unsupported screens where there's no
  // in-progress configuration to swap the source file under.
  function topBar(file, allowChange){
    return `<div class="sheet-top">
      <div class="filepill">
        <div class="name">${escapeHtml(file.name)}</div>
      </div>
      ${allowChange ? `<button type="button" class="change-file-btn" id="changeFileBtn">Change file</button>` : ''}
      <button class="close" aria-label="Close">×</button>
    </div>`;
  }
  function plainTopBar(){
    return `<div class="sheet-top"><div></div><button class="close" aria-label="Close">×</button></div>`;
  }
  function wireClose(file){
    const btn = sheet.querySelector('.close');
    if(btn) btn.addEventListener('click', closeSheet);
    if(file){
      const changeBtn = sheet.querySelector('#changeFileBtn');
      if(changeBtn) changeBtn.addEventListener('click', () => promptChangeFile(file));
    }
  }

  // Lets the user swap the source file without leaving the current
  // processing screen. Any not-yet-started job or pending selection for the
  // old file is cleared first so it can't linger as a ghost queue row, then
  // the normal file-selection path re-analyses the new file from scratch -
  // no settings from the old file carry over.
  async function promptChangeFile(oldFile){
    const ok = await showConfirm(`Change ${oldFile.name}? Your current file settings will be cleared.`);
    if(!ok) return;
    retractWaitingJob(oldFile);
    if(pendingFile === oldFile) pendingFile = null;
    openPicker();
  }

  // ---- "What does local mean?" ----
  function renderLocalInfo(){
    setSheetView('');
    sheet.innerHTML = plainTopBar() + `
      <h2>Local means your file stays here.</h2>
      <div class="notice">
        <p>Tidy processes supported files in your browser instead of sending them to a remote server, helping keep your files under your control and better protecting your privacy.</p>
      </div>
      <div class="actions"><button id="gotIt">Got it</button></div>
    `;
    wireClose();
    sheet.querySelector('#gotIt').addEventListener('click', closeSheet);
  }

  // ---- Step 1: big file warning ----
  function renderBigFileWarning(file){
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>That's a big one.</h2>
      <div class="notice warn">
        <p>This file is ${fmtSize(file.size)}. Tidy can try to process it, but large files may use a lot of memory and can make your browser slow.</p>
      </div>
      <div class="actions">
        <button class="ghost" id="pickSmaller">Choose a smaller file</button>
        <button id="continueAnyway">Continue anyway</button>
      </div>
    `;
    wireClose();
    sheet.querySelector('#pickSmaller').addEventListener('click', () => { closeSheet(); openPicker(); });
    sheet.querySelector('#continueAnyway').addEventListener('click', () => renderBigFileFinalWarning(file));
  }

  function renderBigFileFinalWarning(file){
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>Are you really sure?</h2>
      <div class="notice warn big-file-final">
        <div class="warning-mark" aria-hidden="true">!</div>
        <p>A ${fmtSize(file.size)} file may use a lot of memory, slow down this tab, or cause the browser to stop the operation. Your file still stays on your device.</p>
      </div>
      <div class="actions">
        <button class="ghost" id="pickSmaller">Choose a smaller file</button>
        <button class="red" id="confirmBigFile" disabled aria-live="polite">Continue (5)</button>
      </div>
    `;
    wireClose();
    const continueButton=sheet.querySelector('#confirmBigFile');
    let seconds=5;
    const timer=setInterval(()=>{
      if(!document.body.contains(continueButton)){clearInterval(timer);return;}
      seconds--;
      if(seconds>0)continueButton.textContent=`Continue (${seconds})`;
      else{clearInterval(timer);continueButton.disabled=false;continueButton.textContent='Continue';}
    },1000);
    sheet.querySelector('#pickSmaller').addEventListener('click',()=>{clearInterval(timer);closeSheet();openPicker();});
    continueButton.addEventListener('click',()=>{if(continueButton.disabled)return;clearInterval(timer);renderChoiceStep(file);});
  }

  // ---- Step 2: what do you want to do ----
  function renderChoiceStep(file){
    setSheetView('');
    const compressAllowed = canCompressFile(file);
    const convertAllowed = conversionOutputsFor(file).length > 0;
    const compressDisabledClass = compressAllowed ? '' : ' is-disabled';
    const convertDisabledClass = convertAllowed ? '' : ' is-disabled';
    const compressHint = compressAllowed ? 'Make the file smaller.' : 'This file type cannot be compressed.';
    const convertHint = convertAllowed ? 'Change it to another file type.' : 'No genuine local conversion is available for this file.';
    sheet.innerHTML = topBar(file, true) + `
      <h2>What do you want to do?</h2>
      <div class="choices">
        <div class="choice${compressDisabledClass}" id="pickCompress" role="button" tabindex="0" aria-disabled="${compressAllowed ? 'false' : 'true'}">
          <div class="icon">↓</div>
          <div class="txt"><strong>Compress</strong><span>${compressHint}</span></div>
        </div>
        <div class="choice${convertDisabledClass}" id="pickConvert" role="button" tabindex="0" aria-disabled="${convertAllowed ? 'false' : 'true'}">
          <div class="icon">⇄</div>
          <div class="txt"><strong>Convert</strong><span>${convertHint}</span></div>
        </div>
      </div>
    `;
    wireClose(file);
    const compressAction = () => {
      if(compressAllowed){ beginOperation(file, 'compress'); renderCompressStep(file); }
      else { renderUnsupported(file, 'compress'); }
    };
    sheet.querySelector('#pickCompress').addEventListener('click', compressAction);
    sheet.querySelector('#pickCompress').addEventListener('keydown', e => { if(e.key==='Enter'||e.key===' '){e.preventDefault();compressAction();} });
    const convertAction = () => {
      if(convertAllowed){ beginOperation(file, 'convert'); renderConvertStep(file); }
      else renderUnsupported(file, 'convert');
    };
    sheet.querySelector('#pickConvert').addEventListener('click', convertAction);
    sheet.querySelector('#pickConvert').addEventListener('keydown', e => { if(e.key==='Enter'||e.key===' '){e.preventDefault();convertAction();} });
  }

  // ---- Compress step ----
  function suggestedTargets(size){
    const kb = 1024;
    const mb = 1024*1024;
    const floorBytes = Math.max(8*kb, Math.round(size * 0.1));
    const values = [
      Math.round(size * 0.75),
      Math.round(size * 0.50),
      Math.max(floorBytes, Math.round(size * 0.25))
    ].map(v => Math.min(v, Math.max(floorBytes, size - 1)));
    const unique = [...new Set(values)].sort((x,y)=>y-x);
    const labels = unique.length === 3 ? ['Smaller', 'Half', 'Quarter'] : ['Smaller', 'Much smaller', 'Small'];
    return unique.map((bytes,i) => ({
      label: fmtSize(bytes), bytes,
      hint: labels[i] || 'Smaller'
    }));
  }

  function renderUnsupported(file, mode){
    retractWaitingJob(file);
    setSheetView('');
    const compression=mode==='compress';
    const suffix=escapeHtml(ext(file.name)||'this');
    const blocked=compression && !canCompressFile(file);
    const blockedText = isDocument(file)
      ? 'This file type is not allowed to be compressed by Tidy. You can try converting it instead.'
      : 'Tidy only compresses supported media files. This file type is not allowed to be compressed.';
    sheet.innerHTML=topBar(file)+`<h2>${blocked?'This file cannot be compressed.':"Tidy can't do that here yet."}</h2><div class="notice ${blocked?'error':''}"><p>${blocked?blockedText:`Tidy doesn't currently have a reliable local way to ${compression?'compress':'convert'} .${suffix} files in this browser.`}</p></div><div class="actions"><button class="ghost" id="back">Go back</button>${blocked?'<button id="convertInstead">Convert instead</button>':''}</div>`;
    wireClose();
    sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
    const c=sheet.querySelector('#convertInstead'); if(c) c.addEventListener('click',()=>renderConvertStep(file));
  }

  function renderCompressStep(file){
    const kind=fileKind(file);
    if(!canCompressFile(file)){ renderUnsupported(file,'compress'); return; }
    if(kind==='ambiguous-media'){
      setSheetView('');
      sheet.innerHTML=topBar(file)+`<h2>Checking the file</h2><div class="status">${mascotMarkup()}<div class="status-copy"><strong>Reading the media<span class="working-dots" aria-hidden="true"><i></i><i></i><i></i></span></strong><span>Preparing the right controls</span></div><div class="spin"></div></div>`;
      wireClose();
      resolveAmbiguousMediaKind(file).then(resolved=>{
        if(resolved==='audio') renderAudioCompressStep(file);
        else if(resolved==='video') renderVideoCompressStep(file);
        else renderUnsupported(file,'compress');
      }).catch(()=>renderUnsupported(file,'compress'));
      return;
    }
    if(isGif(file)){ renderUnsupported(file,'compress'); return; }
    if(kind==='video'){
      renderVideoCompressStep(file);
      return;
    }
    if(kind === 'audio'){
      renderAudioCompressStep(file);
      return;
    }
    if(!isImage(file)){
      renderUnsupported(file, 'compress');
      return;
    }
    if(file.size < 300*1024){
      setSheetView('');
      sheet.innerHTML = topBar(file) + `
        <h2>This one's already tidy.</h2>
        <div class="notice"><p>${escapeHtml(file.name)} is already small (${fmtSize(file.size)}). There isn't much left to squeeze out.</p></div>
        <div class="actions">
          <button class="ghost" id="back">Go back</button>
          <button id="convertInstead">Convert instead</button>
        </div>
      `;
      wireClose();
      sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
      sheet.querySelector('#convertInstead').addEventListener('click', () => renderConvertStep(file));
      return;
    }

    const targets = suggestedTargets(file.size);
    let chosenBytes = targets[0].bytes;
    let selectedPreset = 'balanced';
    const presetRatio = { quick: 0.6, balanced: 0.45, smaller: 0.28 };
    // How many times Tidy re-tries encoding at a lower quality to approach the
    // target size. Quick genuinely does less work (fewer attempts, coarser
    // steps) so it finishes sooner, at the cost of a less exact result.
    const presetEncodeEffort = { quick: 1, balanced: 4, smaller: 7 };
    let effortPasses = presetEncodeEffort[selectedPreset];
    // PNG is lossless and canvas.toBlob ignores the quality argument for it,
    // so there's no local way to shrink a PNG while actually keeping it a
    // PNG - there's no genuine "Keep original" option for a PNG source, so
    // it isn't offered; the encoder defaults to JPEG instead (still
    // overridable via the format picker below, e.g. to WebP).
    const isPng = actualExt(file) === 'png';
    const currentImgFmt = actualExt(file);
    const canKeepImageFormat = !isPng && FORMATS.includes(currentImgFmt);
    const imgOutputOptions = canKeepImageFormat
      ? [{ fmt: currentImgFmt, isOriginal: true }, ...FORMATS.filter(f => f !== currentImgFmt).map(f => ({ fmt: f, isOriginal: false }))]
      : FORMATS.filter(f => !(isPng && f === 'png')).map(f => ({ fmt: f, isOriginal: false }));
    let outputFmt = canKeepImageFormat ? null : (FORMATS.includes('jpg') ? 'jpg' : FORMATS[0]); // null = keep original

    sheet.dataset.view = 'image-compress';
    sheet.innerHTML = topBar(file, true) + `
      <h2>Make it smaller</h2>
      <div class="proc-layout">
        <div class="proc-main">
          <div class="proc-section proc-fileinfo">
            <div class="field-row">
              <span></span>
              <span class="cur">Original <b>${fmtSize(file.size)}</b></span>
            </div>
            ${isPng ? `<div class="notice warn"><p>PNG has no adjustable compression level in this browser, so Tidy can't genuinely "keep" it as a PNG while compressing. Pick a format below - JPEG usually shrinks a photo the most; WebP often keeps more detail at a similar size.</p></div>` : !canKeepImageFormat ? `<div class="notice warn"><p>Tidy can read this .${escapeHtml(currentImgFmt || 'image')} file, but it cannot genuinely keep that format while compressing. Choose the real output format below.</p></div>` : ''}
          </div>
          <div class="proc-section proc-outputfmt">
            <p class="control-label">Output format</p>
            <div class="fmt-grid" id="imgOutFmt">
              ${imgOutputOptions.map(o => `<button type="button" class="fmt-btn ${(o.isOriginal ? outputFmt===null : outputFmt===o.fmt) ? 'active' : ''}" data-outfmt="${o.fmt}">${o.isOriginal ? `Keep .${o.fmt}` : `.${o.fmt}`}</button>`).join('')}
            </div>
          </div>
          <div class="proc-section proc-presets">
            <p class="control-label">Preset</p>
            ${presetMarkup(selectedPreset)}
          </div>
        </div>
        <div class="proc-side">
          <div class="proc-section proc-advanced">
            <div class="manual-head"><p class="control-label">Manual settings</p><button type="button" class="manual-toggle" id="manualToggle">Use custom</button></div>
            <div id="manualControls" class="manual-controls is-disabled" aria-disabled="true">
              <div class="size-grid">
                ${targets.map((t,i) => `<button type="button" class="size-btn" data-bytes="${t.bytes}">${t.label}<small>${t.hint}</small></button>`).join('')}
              </div>
              <div class="custom-size">
                <input type="number" min="0.001" max="${Math.max(0.001,file.size/MB-0.001)}" step="0.01" id="customMb" placeholder="Custom" disabled>
                <span>MB</span>
              </div>
              <small class="custom-size-limit" id="customSizeLimit">Must be less than ${fmtSize(file.size)}.</small>
            </div>
          </div>
        </div>
        <div class="proc-footer">
          ${estimateMarkup()}
          <div class="actions">
            <button class="ghost" id="back">Go back</button>
            <button id="go">Make it ${fmtSize(chosenBytes)}</button>
          </div>
        </div>
      </div>
    `;
    wireClose(file);
    const outFmtBtns = [...sheet.querySelectorAll('[data-outfmt]')];
    const presetBtns = [...sheet.querySelectorAll('.preset-btn')];
    const sizeBtns = [...sheet.querySelectorAll('.size-btn[data-bytes]')];
    const goBtn = sheet.querySelector('#go');
    const customInput = sheet.querySelector('#customMb');
    const manualToggle = sheet.querySelector('#manualToggle');
    const manualControls = sheet.querySelector('#manualControls');
    const sizeEstimateEl = sheet.querySelector('#presetSizeEstimate');
    const timeEstimateEl = sheet.querySelector('#presetTimeEstimate');
    const customSizeLimit = sheet.querySelector('#customSizeLimit');
    let manualMode = false;

    function setManualMode(enabled){
      manualMode = !!enabled;
      manualControls.classList.toggle('is-disabled', !manualMode);
      manualControls.setAttribute('aria-disabled', manualMode ? 'false' : 'true');
      customInput.disabled = !manualMode;
      sizeBtns.forEach(b => b.disabled = !manualMode);
      presetBtns.forEach(b => b.disabled = manualMode);
      manualToggle.textContent = manualMode ? 'Use preset' : 'Use custom';
      if(manualMode){
        presetBtns.forEach(x=>x.classList.remove('active'));
        effortPasses = presetEncodeEffort.balanced;
      }
    }
    function refreshEstimates(){
      sizeEstimateEl.textContent = fmtSize(Math.min(file.size, chosenBytes));
      timeEstimateEl.textContent = 'Calculated during processing';
    }
    function applyPreset(id){
      selectedPreset = id;
      manualMode = false;
      manualControls.classList.add('is-disabled');
      manualControls.setAttribute('aria-disabled','true');
      manualToggle.textContent = 'Use custom';
      customInput.disabled = true;
      customInput.setCustomValidity('');
      goBtn.disabled = false;
      presetBtns.forEach(b => b.disabled = false);
      presetBtns.forEach(b => b.classList.toggle('active', b.dataset.preset === id));
      sizeBtns.forEach(x => { x.classList.remove('active'); x.disabled = true; });
      customInput.value = '';
      chosenBytes = Math.min(file.size - 1, Math.max(50*1024, file.size * presetRatio[id]));
      effortPasses = presetEncodeEffort[id];
      goBtn.textContent = `Make it ${fmtSize(chosenBytes)}`;
      refreshEstimates();
    }
    manualToggle.addEventListener('click', () => {
      if(manualMode) applyPreset('balanced');
      else setManualMode(true);
      refreshEstimates();
    });
    presetBtns.forEach(b => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
    sizeBtns.forEach(b => b.addEventListener('click', () => {
      if(b.disabled) return;
      setManualMode(true);
      sizeBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      customInput.value = '';
      chosenBytes = Math.min(file.size - 1, parseFloat(b.dataset.bytes));
      effortPasses = presetEncodeEffort.balanced;
      goBtn.textContent = `Make it ${fmtSize(chosenBytes)}`;
      refreshEstimates();
    }));
    customInput.addEventListener('input', () => {
      if(customInput.disabled) return;
      presetBtns.forEach(x=>x.classList.remove('active'));
      sizeBtns.forEach(x=>{x.classList.remove('active');x.disabled=!!customInput.value;});
      const mb = parseFloat(customInput.value);
      const requested = mb * MB;
      const valid = mb > 0 && requested < file.size;
      customInput.setCustomValidity(valid || !customInput.value ? '' : 'Choose a target smaller than the original file.');
      customSizeLimit.classList.toggle('error',!!customInput.value&&!valid);
      customSizeLimit.textContent=customInput.value&&!valid?`Enter a size below ${fmtSize(file.size)}.`:`Must be less than ${fmtSize(file.size)}.`;
      goBtn.disabled = !valid;
      if(valid){
        chosenBytes = requested;
        effortPasses = presetEncodeEffort.balanced;
        goBtn.textContent = `Make it ${fmtSize(chosenBytes)}`;
        refreshEstimates();
      }else{
        sizeEstimateEl.textContent = '-';
        goBtn.textContent = 'Choose a smaller target';
      }
    });
    outFmtBtns.forEach(b => b.addEventListener('click', () => {
      outFmtBtns.forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      const opt = imgOutputOptions.find(o => o.fmt === b.dataset.outfmt);
      outputFmt = (opt && opt.isOriginal) ? null : b.dataset.outfmt;
      refreshEstimates();
    }));
    applyPreset(selectedPreset);

    sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
    goBtn.addEventListener('click', () => {
      if(chosenBytes >= file.size * 0.97){
        renderTooAggressive(file, true);
        return;
      }
      runCompress(file, chosenBytes, effortPasses, outputFmt);
    });
  }

  function renderTooAggressive(file, tooBig){
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>That's a little too far.</h2>
      <div class="notice"><p>${tooBig ? "That target isn't actually smaller than the original." : "Tidy can't get it that small without losing too much quality."}</p></div>
      <div class="actions">
        <button class="ghost" id="back">Go back</button>
      </div>
    `;
    wireClose();
    sheet.querySelector('#back').addEventListener('click', () => renderCompressStep(file));
  }

  // Shown when every real compression attempt still comes back the same
  // size as the original file, or bigger. This can genuinely happen -
  // e.g. re-encoding an already well-compressed source into a less
  // efficient format at a "safe" quality level - and Tidy would rather say
  // so plainly than hand back a "compressed" result that isn't actually
  // smaller than what the user started with. Mirrors the job/queue cleanup
  // in renderConvertFailed so a rejected result doesn't leave a ghost
  // "Working" row behind.
  function renderCompressNotSmaller(file, job){
    const failedJob = job || (activeJob && activeJob.file === file ? activeJob : null);
    if(failedJob && failedJob.status !== 'Done'){ updateJobStatus(failedJob, 'Failed'); }
    if(activeJob && activeJob.file === file) activeJob = null;
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>That's already about as small as it gets.</h2>
      <div class="notice"><p>Every attempt came back the same size as the original file, or bigger, so Tidy won't hand you back a "compressed" file that isn't actually smaller. Try a different output format, or a lower quality/smaller-size setting.</p></div>
      <div class="actions"><button class="ghost" id="back">Go back</button></div>
    `;
    wireClose();
    sheet.querySelector('#back').addEventListener('click', () => renderCompressStep(file));
  }

  function renderWorking(file, sub, job){
    if(job) job.sub = sub;
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2><span id="workingVoice">${job && job._voice ? job._voice : 'Working'}</span><span id="workingDots" class="working-dots-text">.</span></h2>
      <div class="status">
        ${mascotMarkup()}
        <div class="status-copy">
          <strong>${sub || 'Working'}</strong>
          <span id="workingEta">Finding the best resources for this file…</span>
          <span id="workingStage" class="working-stage"></span>
        </div>
        <div class="spin"></div>
      </div>
      <p class="processing-note">${PROCESSING_TIME_NOTE}</p>
    `;
    wireClose();
    updateJobStatus(job, 'Working');
    if(job){
      startWorkingTicker(job);
    }
  }

  // Real, local browser-based compression for supported images. No simulated results.
  function runCompress(file,targetBytes,maxDepth,forcedFmt){
    const job=beginOperationIfMissing(file,'compress');
    renderWorking(file,'Compressing image',job);
    compressImageToTarget(file,targetBytes,maxDepth,forcedFmt,job).catch(()=>null).then(async result=>{
      if(job&&job.cancelled)return;
      if(!result||!result.blob){
        const adapter=await loadMediaAdapter();
        if(adapter){
          const out=forcedFmt||actualExt(file);
          try{const fallback=await adapter.processMedia(file,out,{mode:'compress',preset:'balanced',targetBytes,job});if(job.cancelled)return;stopWorkingTicker(job);if(fallback.size<file.size){renderPreview(file,fallback,'compress');return;}}catch(e){}
        }
        stopWorkingTicker(job); renderConvertFailed(file,job); return;
      }
      if(result.size>=file.size){
        try{URL.revokeObjectURL(result.url);}catch(e){}
        // If the native path could not make it smaller, try the local FFmpeg engine once.
        const adapter=await loadMediaAdapter();
        if(adapter){
          try{const out=forcedFmt||actualExt(file);const fallback=await adapter.processMedia(file,out,{mode:'compress',preset:'balanced',targetBytes,job});if(job.cancelled)return;if(fallback.size<file.size){stopWorkingTicker(job);renderPreview(file,fallback,'compress');return;}}catch(e){}
        }
        stopWorkingTicker(job);renderCompressNotSmaller(file,job); return;
      }
      stopWorkingTicker(job); renderPreview(file,result,'compress');
    }).catch(()=>{if(job&&job.cancelled)return;stopWorkingTicker(job);renderConvertFailed(file,job);});
  }

  // `forcedFmt` (e.g. 'jpg'/'png'/'webp') comes from the output-format picker
  // on the compress screen. When omitted, the previous default behaviour
  // applies unchanged: keep the source format, except PNG (see comment
  // below).
  async function compressImageToTarget(file, targetBytes, maxDepth, forcedFmt, job){
    const depthLimit = Number.isFinite(maxDepth) ? Math.max(1, maxDepth) : 6;
    if(job) job.stage = 'Found your browser\u2019s built-in image engine. Compressing the image\u2026';
    const sourceUrl = URL.createObjectURL(file);
    const img = new Image();
    try{
      await new Promise((resolve,reject) => {
        img.onload=resolve;
        img.onerror=()=>reject(new Error('image-decode'));
        img.src=sourceUrl;
      });
    }catch(error){
      URL.revokeObjectURL(sourceUrl);
      return null;
    }
    URL.revokeObjectURL(sourceUrl);
    // Beyond the browser's canvas limits the result can be blank or missing, so let the
    // caller hand the job to the local media engine instead.
    if(!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > CANVAS_PIXEL_LIMIT) return null;

    let outType;
    if(forcedFmt) outType = forcedFmt === 'jpg' ? 'image/jpeg' : `image/${forcedFmt}`;
    else{
      const sourceType = String(file.type || '').toLowerCase();
      if(['image/jpeg','image/webp','image/avif'].includes(sourceType)) outType=sourceType;
      else if(['jpg','jpeg'].includes(actualExt(file))) outType='image/jpeg';
      else if(actualExt(file)==='webp') outType='image/webp';
      else if(actualExt(file)==='avif') outType='image/avif';
      else return null;
    }

    const encode = (canvas, quality) => new Promise(resolve => canvas.toBlob(resolve,outType,quality));
    const lossy = outType !== 'image/png';
    let width=img.naturalWidth;
    let height=img.naturalHeight;
    let smallest=null;
    const totalAttempts=4*(lossy?depthLimit:1);
    let completedAttempts=0;

    for(let resizePass=0;resizePass<4;resizePass++){
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(width));
      canvas.height=Math.max(1,Math.round(height));
      const ctx=canvas.getContext('2d');
      if(!ctx)return null;
      if(outType==='image/jpeg'){ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);}
      ctx.drawImage(img,0,0,canvas.width,canvas.height);

      const passes=lossy?depthLimit:1;
      for(let pass=0;pass<passes;pass++){
        const quality=lossy?Math.max(0.06,0.92-(0.86*(pass/Math.max(1,passes-1)))):undefined;
        const blob=await encode(canvas,quality);
        completedAttempts++;
        updateMeasuredProgress(job,completedAttempts,totalAttempts);
        if(!blob)return null;
        if(!smallest||blob.size<smallest.size)smallest=blob;
        if(blob.size<=targetBytes){
          const actualExt=extFromMime(blob.type);
          return {blob,size:blob.size,url:URL.createObjectURL(blob),newExt:actualExt,requestedExt:extFromMime(outType),formatMismatch:!!actualExt&&blob.type!==outType,requestedTarget:targetBytes,targetReached:true,isImage:true};
        }
      }

      if(!smallest||canvas.width<=1||canvas.height<=1)break;
      const ratio=Math.max(0.35,Math.min(0.88,Math.sqrt(targetBytes/smallest.size)*0.92));
      width=Math.max(1,canvas.width*ratio);
      height=Math.max(1,canvas.height*ratio);
    }

    if(!smallest)return null;
    const actualExt=extFromMime(smallest.type);
    return {blob:smallest,size:smallest.size,url:URL.createObjectURL(smallest),newExt:actualExt,requestedExt:extFromMime(outType),formatMismatch:!!actualExt&&smallest.type!==outType,requestedTarget:targetBytes,targetReached:smallest.size<=targetBytes,isImage:true};
  }

  // ---- Audio compression / conversion ----
  const AUDIO_QUALITY_BPS = { high: 160000, medium: 96000, low: 64000 };

  function pickAudioMime(){
    if(typeof MediaRecorder === 'undefined') return null;
    const candidates = [
      'audio/webm;codecs=opus', 'audio/webm',
      'audio/ogg;codecs=opus', 'audio/ogg'
    ];
    return candidates.find(m => MediaRecorder.isTypeSupported(m)) || null;
  }

  function audioRecordSupported(){
    return !!pickAudioMime() && typeof AudioContext !== 'undefined' &&
      typeof MediaStreamAudioDestinationNode !== 'undefined';
  }

  function probeAudio(file){
    return new Promise((resolve,reject) => {
      const AC = window.AudioContext || window.webkitAudioContext;
      if(!AC) return reject(new Error('audio-api'));
      const ctx = new AC();
      file.arrayBuffer().then(buf => ctx.decodeAudioData(buf)).then(audio => {
        const info = {duration: audio.duration, sampleRate: audio.sampleRate, channels: audio.numberOfChannels};
        try{ ctx.close(); }catch(e){}
        resolve(info);
      }).catch(err => { try{ ctx.close(); }catch(e){} reject(err); });
    });
  }

  function wavBlobFromAudioBuffer(audio){
    const channels = audio.numberOfChannels;
    const sampleRate = audio.sampleRate;
    const frames = audio.length;
    const bytesPerSample = 2;
    const blockAlign = channels * bytesPerSample;
    const dataSize = frames * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const write = (offset, str) => { for(let i=0;i<str.length;i++) view.setUint8(offset+i, str.charCodeAt(i)); };
    write(0,'RIFF'); view.setUint32(4,36+dataSize,true); write(8,'WAVE'); write(12,'fmt ');
    view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,channels,true);
    view.setUint32(24,sampleRate,true); view.setUint32(28,sampleRate*blockAlign,true);
    view.setUint16(32,blockAlign,true); view.setUint16(34,16,true); write(36,'data'); view.setUint32(40,dataSize,true);
    const channelData = [];
    for(let c=0;c<channels;c++) channelData.push(audio.getChannelData(c));
    let p=44;
    for(let i=0;i<frames;i++){
      for(let c=0;c<channels;c++){
        const s=Math.max(-1,Math.min(1,channelData[c][i]));
        view.setInt16(p, s < 0 ? s*0x8000 : s*0x7fff, true); p+=2;
      }
    }
    return new Blob([buffer],{type:'audio/wav'});
  }

  // Which audio containers Tidy can genuinely produce when compressing this
  // file, regardless of the source container - recordAudio works from a
  // decoded audio buffer, so it doesn't care what the source container was,
  // only whether the browser has a usable encoder for the target. "Keep
  // original" is flagged separately, and only true when the source already
  // is that exact container.
  function audioCompressOutputOptions(file){
    const source=actualExt(file);
    return [
      {fmt:'mp3',mime:'audio/mpeg',isOriginal:source==='mp3'},
      {fmt:'m4a',mime:'audio/mp4',isOriginal:source==='m4a'},
      {fmt:'ogg',mime:'audio/ogg',isOriginal:source==='ogg'||source==='oga'},
      {fmt:'opus',mime:'audio/ogg',isOriginal:source==='opus'},
      {fmt:'flac',mime:'audio/flac',isOriginal:source==='flac'},
      {fmt:'wav',mime:'audio/wav',isOriginal:source==='wav'}
    ];
  }

  function renderAudioCompressStep(file){
    const audioOutOpts = audioCompressOutputOptions(file);
    if(!audioOutOpts.length){
      renderUnsupported(file,'compress');
      return;
    }
    let selectedPreset='balanced';
    const presetQuality={ quick:'medium', balanced:'medium', smaller:'low' };
    const presetRatio={ quick:0.55, balanced:0.4, smaller:0.25 };
    const presetPasses={ quick:1, balanced:2, smaller:3 };
    const defaultAudioOut = audioOutOpts.find(o => o.isOriginal) || audioOutOpts[0];
    let outputFmt = defaultAudioOut.fmt;
    let outputMime = defaultAudioOut.mime;
    const canKeepOriginalAudio = audioOutOpts.some(o => o.isOriginal);
    sheet.dataset.view = 'audio-compress';
    sheet.innerHTML = topBar(file, true) + `
      <h2>Make it smaller</h2>
      <div class="proc-layout">
        <div class="proc-main">
          <div class="proc-section proc-fileinfo">
            <div class="field-row"><span></span><span class="cur">Original <b>${fmtSize(file.size)}</b></span></div>
            <div class="video-meta"><span>Audio</span><span>·</span><span>${escapeHtml(file.type || ext(file.name))}</span></div>
            ${!canKeepOriginalAudio ? `<div class="notice warn"><p>Tidy can't keep the original .${escapeHtml(actualExt(file) || 'audio')} format here, so compressing will produce a .${escapeHtml(defaultAudioOut.fmt)} file instead.</p></div>` : ''}
          </div>
          <div class="proc-section proc-outputfmt">
            <div class="control-label">Output format</div>
            <div class="fmt-grid" id="audioOutFmt">
              ${audioOutOpts.map(o => `<button type="button" class="fmt-btn ${o.fmt===outputFmt?'active':''}" data-outfmt="${o.fmt}">${o.isOriginal ? `Keep .${o.fmt}` : `.${o.fmt}`}</button>`).join('')}
            </div>
          </div>
          <div class="proc-section proc-presets">
            <div class="control-label">Preset</div>
            ${presetMarkup(selectedPreset)}
          </div>
        </div>
        <div class="proc-side">
          <div class="proc-section proc-advanced">
            <div class="manual-head"><div class="control-label">Manual settings</div><button type="button" class="manual-toggle" id="manualToggle">Use custom</button></div>
            <div id="manualControls" class="manual-controls is-disabled" aria-disabled="true">
              <div class="control-label">Target size</div>
              <div class="pill-row" id="audioTargets"></div>
              <div class="custom-size">
                <input type="number" min="0.001" max="${Math.max(0.001,file.size/MB-0.001)}" step="0.01" id="audioCustomMb" placeholder="Custom" disabled>
                <span>MB</span>
              </div>
              <small class="custom-size-limit" id="audioCustomSizeLimit">Must be less than ${fmtSize(file.size)}.</small>
              <div class="control-label">Quality</div>
              <div class="pill-row" id="audioQuality">
                <button type="button" class="size-btn" data-quality="high">High</button>
                <button type="button" class="size-btn" data-quality="medium">Medium</button>
                <button type="button" class="size-btn" data-quality="low">Low</button>
              </div>
            </div>
          </div>
        </div>
        <div class="proc-footer">
          ${estimateMarkup()}
          <div class="actions"><button class="ghost" id="back">Go back</button><button id="go">Compress audio</button></div>
        </div>
      </div>
    `;
    wireClose(file);
    const outFmtBtns=[...sheet.querySelectorAll('[data-outfmt]')];
    const presetBtns=[...sheet.querySelectorAll('.preset-btn')];
    const targetWrap=sheet.querySelector('#audioTargets');
    const qualityBtns=[...sheet.querySelectorAll('[data-quality]')];
    const manualToggle=sheet.querySelector('#manualToggle');
    const manualControls=sheet.querySelector('#manualControls');
    const customInput=sheet.querySelector('#audioCustomMb');
    const sizeEstimateEl=sheet.querySelector('#presetSizeEstimate');
    const timeEstimateEl=sheet.querySelector('#presetTimeEstimate');
    const customSizeLimit=sheet.querySelector('#audioCustomSizeLimit');
    const go=sheet.querySelector('#go');
    const targets=suggestedTargets(file.size);
    let targetBytes=Math.max(1024, Math.min(file.size-1, file.size * presetRatio[selectedPreset]));
    let quality=presetQuality[selectedPreset];
    let maxPasses=presetPasses[selectedPreset];
    let manualMode=false;
    let durationSeconds=null;
    targetWrap.innerHTML=targets.map(t=>`<button type="button" class="size-btn" data-bytes="${t.bytes}">${t.label}<small>${t.hint}</small></button>`).join('');
    const targetBtns=[...targetWrap.querySelectorAll('[data-bytes]')];
    function setManualMode(enabled){
      manualMode=!!enabled;
      manualControls.classList.toggle('is-disabled',!manualMode);
      manualToggle.textContent=manualMode?'Use preset':'Use custom';
      targetBtns.forEach(b=>b.disabled=!manualMode);
      qualityBtns.forEach(b=>b.disabled=!manualMode);
      customInput.disabled=!manualMode;
      presetBtns.forEach(b=>b.disabled=manualMode);
      if(!manualMode) qualityBtns.forEach(b=>b.classList.remove('active'));
    }
    function refresh(){
      sizeEstimateEl.textContent=fmtSize(targetBytes);
      timeEstimateEl.textContent='Calculated during processing';
    }
    function applyPreset(id){
      selectedPreset=id;
      setManualMode(false);
      presetBtns.forEach(b=>b.classList.toggle('active',b.dataset.preset===id));
      targetBtns.forEach(b=>b.classList.remove('active'));
      qualityBtns.forEach(b=>b.classList.remove('active'));
      customInput.value='';
      customInput.setCustomValidity('');
      go.disabled=false;
      targetBytes=Math.max(1024,Math.min(file.size-1,file.size*presetRatio[id]));
      quality=presetQuality[id];
      maxPasses=presetPasses[id];
      refresh();
    }
    presetBtns.forEach(b=>b.addEventListener('click',()=>applyPreset(b.dataset.preset)));
    manualToggle.addEventListener('click',()=>{ if(manualMode) applyPreset('balanced'); else setManualMode(true); refresh(); });
    targetBtns.forEach(b=>b.addEventListener('click',()=>{if(b.disabled)return;setManualMode(true);presetBtns.forEach(x=>x.classList.remove('active'));targetBtns.forEach(x=>x.classList.remove('active'));b.classList.add('active');targetBytes=Math.min(file.size-1,parseFloat(b.dataset.bytes));maxPasses=3;refresh();}));
    customInput.addEventListener('input',()=>{
      if(customInput.disabled)return;
      targetBtns.forEach(x=>{x.classList.remove('active');x.disabled=!!customInput.value;});
      qualityBtns.forEach(x=>{x.classList.remove('active');x.disabled=!!customInput.value;});
      const requested=parseFloat(customInput.value)*MB;
      const valid=Number.isFinite(requested)&&requested>0&&requested<file.size;
      customInput.setCustomValidity(valid||!customInput.value?'':'Choose a target smaller than the original file.');
      customSizeLimit.classList.toggle('error',!!customInput.value&&!valid);
      customSizeLimit.textContent=customInput.value&&!valid?`Enter a size below ${fmtSize(file.size)}.`:`Must be less than ${fmtSize(file.size)}.`;
      go.disabled=!valid;
      if(valid){targetBytes=requested;maxPasses=4;sizeEstimateEl.textContent=fmtSize(targetBytes);}
      else sizeEstimateEl.textContent='-';
    });
    qualityBtns.forEach(b=>b.addEventListener('click',()=>{if(b.disabled)return;setManualMode(true);presetBtns.forEach(x=>x.classList.remove('active'));qualityBtns.forEach(x=>x.classList.remove('active'));b.classList.add('active');quality=b.dataset.quality;maxPasses=3;refresh();}));
    sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
    outFmtBtns.forEach(b=>b.addEventListener('click',()=>{
      outFmtBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      const opt=audioOutOpts.find(o=>o.fmt===b.dataset.outfmt);
      if(opt){ outputFmt=opt.fmt; outputMime=opt.mime; }
      refresh();
    }));
    applyPreset(selectedPreset);
    probeAudio(file).then(info=>{durationSeconds=info.duration;refresh();}).catch(async()=>{
      try{const adapter=await loadMediaAdapter();const info=adapter&&await adapter.probeMedia(file);durationSeconds=info&&info.duration;refresh();}
      catch(error){timeEstimateEl.textContent='Calculated during processing';}
    });
    go.addEventListener('click',()=>runAudioCompress(file,{targetBytes,quality,maxPasses,outputFmt,outputMime,duration:durationSeconds}));
  }

  async function decodeAudio(file){
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC) throw new Error('audio-api');
    const ctx=new AC();
    try{return await ctx.decodeAudioData(await file.arrayBuffer());}finally{try{ctx.close()}catch(e){}}
  }

  async function runAudioCompress(file,settings){
    const job=beginOperationIfMissing(file,'compress');
    renderWorking(file,'Compressing audio',job);
    try{
      const adapter=await loadMediaAdapter();
      if(!adapter) throw new Error('local media engine unavailable');
      const output=settings.outputFmt||actualExt(file);
      const preset=settings.quality==='low'?'smaller':settings.quality==='high'?'quick':'balanced';
      let duration=settings.duration;
      if(!duration&&settings.targetBytes&&adapter.probeMedia){
        const info=await adapter.probeMedia(file);
        duration=info&&info.duration;
      }
      const result=await adapter.processMedia(file,output,{mode:'compress',preset,targetBytes:settings.targetBytes,duration,maxPasses:settings.maxPasses,job});
      if(job&&job.cancelled)return;
      stopWorkingTicker(job);
      if(result.size>=file.size){renderCompressNotSmaller(file,job);return;}
      renderPreview(file,result,'compress');
    }catch(e){
      if(job&&job.cancelled)return;
      stopWorkingTicker(job);
      renderAudioProcessFailed(file);
    }
  }

  function recordAudio(audio, bitrate, job, requestedMime){
    return new Promise((resolve,reject)=>{
      const AC=window.AudioContext||window.webkitAudioContext;
      const ctx=new AC();
      const source=ctx.createBufferSource();
      const dest=ctx.createMediaStreamDestination();
      source.buffer=audio; source.connect(dest);
      const mime=requestedMime || pickAudioMime();
      if(!mime){try{ctx.close()}catch(e){};return reject(new Error('no-audio-mime'));}
      let rec;
      try{rec=new MediaRecorder(dest.stream,{mimeType:mime,audioBitsPerSecond:bitrate});}
      catch(e){try{ctx.close()}catch(_){};return reject(e);}
      const chunks=[];
      let done=false;
      const finish=(value,error)=>{if(done)return;done=true;try{ctx.close()}catch(e){};if(error)reject(error);else resolve(value);};
      if(job) job.cancel=()=>{job.cancelled=true;try{if(rec.state!=='inactive')rec.stop()}catch(e){};finish(null);};
      rec.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data)};
      rec.onerror=()=>finish(null,new Error('audio encode'));
      rec.onstop=()=>{if(job&&job.cancelled)return finish(null);const blob=new Blob(chunks,{type:mime});if(!blob.size)return finish(null,new Error('empty'));const url=URL.createObjectURL(blob);finish({blob,size:blob.size,url,newExt:mime.includes('ogg')?'ogg':'webm',isAudio:true});};
      source.onended=()=>{if(rec.state!=='inactive')rec.stop();};
      try{
        const startedAt=ctx.currentTime;
        if(job) job.eta=()=>({elapsed:ctx.currentTime-startedAt, total:audio.duration});
        rec.start(200);source.start(0);
        jlog(job,'Encoding');
      }catch(e){finish(null,e);}
    });
  }

  function renderAudioProcessFailed(file){
    if(activeJob&&activeJob.file===file&&activeJob.status!=='Done'){ updateJobStatus(activeJob,'Failed'); activeJob=null; }
    setSheetView('');
    sheet.innerHTML=topBar(file)+`<h2>That didn't work.</h2><div class="notice"><p>Tidy couldn't process this audio file in your browser. Nothing was uploaded or changed.</p></div><div class="actions"><button class="ghost" id="back">Go back</button></div>`;
    wireClose(); sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
  }

  function audioOutputOptions(){
    const native = audioRecordSupported();
    const nativeMime = native ? pickAudioMime() : null;
    return [
      {fmt:'mp3', available:false, hint:'Needs an audio encoder'},
      {fmt:'wav', available:true},
      {fmt:'flac', available:false, hint:'Needs an audio encoder'},
      {fmt:'m4a', available:false, hint:'Browser support varies'},
      {fmt:'aac', available:false, hint:'Browser support varies'},
      {fmt:'ogg', available:native && !!nativeMime && nativeMime.includes('ogg')},
      {fmt:'opus', available:native && !!nativeMime && nativeMime.includes('ogg'), hint:'Uses Ogg/Opus when available'},
      {fmt:'webm', available:native && !!nativeMime && nativeMime.includes('webm')},
      {fmt:'aiff', available:false, hint:'Needs an audio encoder'}
    ];
  }
  function renderTextConvertStep(file){
    const current=actualExt(file);
    const outputs=conversionOutputsFor(file);
    if(!outputs.length){renderAlreadyFormat(file,current);return;}
    setSheetView('convert');
    sheet.innerHTML=topBar(file,true)+`<h2>Convert to</h2><div class="field-row"><span></span><span class="cur">Currently <b>.${escapeHtml(current)}</b></span></div><div class="fmt-grid">${outputs.map(f=>`<button type="button" class="fmt-btn" data-txtfmt="${f}">.${f}</button>`).join('')}</div><div class="actions"><button class="ghost" id="back">Go back</button><button id="go" disabled>Choose a format</button></div>`;
    wireClose(file);
    const btns=[...sheet.querySelectorAll('[data-txtfmt]')]; const go=sheet.querySelector('#go'); let chosen=null;
    btns.forEach(b=>b.addEventListener('click',()=>{btns.forEach(x=>x.classList.remove('active'));b.classList.add('active');chosen=b.dataset.txtfmt;go.disabled=false;go.textContent=`Convert to .${chosen}`;}));
    sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
    go.addEventListener('click', async()=>{
      const job=beginOperationIfMissing(file,'convert'); renderWorking(file,`Converting .${current} to .${chosen}`,job);
      try{
        if(job) job.stage = 'Finding the right converter for .'+current+' files\u2026';
        const converter=await import('./media/document-converter.js?v=1.0.21');
        if(job) job.stage = 'Found Tidy\u2019s local document converter. Converting to .'+chosen+'\u2026';
        const converted=await converter.convertDocument(file,current,chosen,{title:baseName(file.name),job});
        if(job.cancelled)return;
        const blob=converted.blob;
        const result={blob,size:blob.size,url:URL.createObjectURL(blob),newExt:converted.extension,notice:converted.notice||'',isImage:false,isAudio:false,isVideo:false};
        stopWorkingTicker(job);
        renderPreview(file,result,'convert');
      }catch(e){
        if(job.cancelled)return;
        stopWorkingTicker(job);
        renderConvertFailed(file,job);
      }
    });
  }

  function renderAudioConvertStep(file){
    const current=ext(file.name)||'';
    const outputs=conversionOutputsFor(file);
    if(!outputs.length){renderAlreadyFormat(file,current);return;}
    setSheetView('audio-convert');
    sheet.innerHTML=topBar(file,true)+`<h2>Convert to</h2><div class="field-row"><span></span><span class="cur">Currently <b>.${escapeHtml(current||'audio')}</b></span></div><div class="fmt-grid">${outputs.map(f=>`<button type="button" class="fmt-btn" data-afmt="${f}">.${f}</button>`).join('')}</div><div class="actions"><button class="ghost" id="back">Go back</button><button id="go" disabled>Choose a format</button></div>`;
    wireClose(file);
    const btns=[...sheet.querySelectorAll('[data-afmt]')],go=sheet.querySelector('#go');let chosen=null;
    btns.forEach(b=>b.addEventListener('click',()=>{btns.forEach(x=>x.classList.remove('active'));b.classList.add('active');chosen=b.dataset.afmt;go.disabled=false;go.textContent=`Convert to .${chosen}`;}));
    sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
    go.addEventListener('click',()=>{const job=beginOperationIfMissing(file,'convert');runAudioConvert(file,chosen,job);});
  }

  async function runAudioConvert(file,targetFmt,job){
    renderWorking(file,'Converting audio',job);
    try{
      const adapter=await loadMediaAdapter(); if(!adapter) throw new Error('engine unavailable');
      const result=await adapter.processMedia(file,targetFmt,{mode:'convert',job});
      if(job&&job.cancelled)return;
      stopWorkingTicker(job); renderPreview(file,result,'convert');
    }catch(e){if(job&&job.cancelled)return;stopWorkingTicker(job);renderAudioProcessFailed(file);}
  }


  function renderSmartMediaConvert(file){
    const kind=smartMediaKind(file); const outputs=TIDY_MEDIA_OUTPUTS[kind]; if(!kind||!outputs){renderUnsupported(file,'convert');return;} const source=actualExt(file); const options=outputs.filter(o=>o[0]!==source); if(!options.length){renderAlreadyFormat(file,source);return;}
    setSheetView(kind==='audio'?'audio-convert':kind==='video'?'video-convert':'convert');
    sheet.innerHTML=topBar(file,true)+`<h2>Convert to</h2><div class="field-row"><span></span><span class="cur">Currently <b>.${escapeHtml(source||kind)}</b></span></div><div class="fmt-grid">${options.map(o=>`<button type="button" class="fmt-btn" data-smart-fmt="${o[0]}">.${o[0]}</button>`).join('')}</div><div class="actions"><button class="ghost" id="back">Go back</button><button id="go" disabled>Choose a format</button></div>`;
    wireClose(file); const btns=[...sheet.querySelectorAll('[data-smart-fmt]')],go=sheet.querySelector('#go'); let chosen=null;
    btns.forEach(b=>b.addEventListener('click',()=>{btns.forEach(x=>x.classList.remove('active'));b.classList.add('active');chosen=b.dataset.smartFmt;go.disabled=false;go.textContent=`Convert to .${chosen}`;}));
    sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
    go.addEventListener('click',async()=>{const job=beginOperationIfMissing(file,'convert');renderWorking(file,`Converting ${kind}`,job);try{const adapter=await loadMediaAdapter();if(!adapter)throw new Error('local engine unavailable');const result=await adapter.processMedia(file,chosen,{mode:'convert',job});if(job.cancelled)return;stopWorkingTicker(job);renderPreview(file,result,'convert');}catch(e){if(job.cancelled)return;stopWorkingTicker(job); if(kind==='video')renderVideoProcessFailed(file); else renderAudioProcessFailed(file);}});
  }
  renderAudioConvertStep=function(file){renderSmartMediaConvert(file);};
  renderVideoConvertStep=async function(file){renderSmartMediaConvert(file);};
  runAudioConvert=async function(file,targetFmt,job){const adapter=await loadMediaAdapter();if(!adapter)throw new Error('local engine unavailable');renderWorking(file,'Converting audio',job);try{const result=await adapter.processMedia(file,targetFmt,{mode:'convert',job});if(job.cancelled)return;stopWorkingTicker(job);renderPreview(file,result,'convert');}catch(e){if(job.cancelled)return;stopWorkingTicker(job);renderAudioProcessFailed(file);}};
  runVideoConvert=async function(file,targetFmt,job){const adapter=await loadMediaAdapter();if(!adapter)throw new Error('local engine unavailable');renderWorking(file,'Converting video',job);try{const result=await adapter.processMedia(file,targetFmt,{mode:'convert',job});if(job.cancelled)return;stopWorkingTicker(job);renderPreview(file,result,'convert');}catch(e){if(job.cancelled)return;stopWorkingTicker(job);renderVideoProcessFailed(file);}};

  // ---- Video compression ----
  const VIDEO_QUALITY = { high: 0.09, medium: 0.05, low: 0.025 };
  const VIDEO_MIN_BPP = 0.012;
  const VIDEO_AUDIO_BPS = 96000;
  const VIDEO_OVERHEAD_BYTES = 4000;

  function pickVideoMime(preferred){
    const candidates = preferred === 'mp4' ? [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4'
    ] : preferred === 'webm' ? [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ] : [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4'
    ];
    return candidates.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || null;
  }

  function fpsOptions(originalFps){
    const opts = [{ value: originalFps || null, label: originalFps ? `Original · ${originalFps} fps` : 'Original' }];
    const round = originalFps ? Math.round(originalFps) : null;
    if(round){
      if(round > 30) opts.push({ value: 30, label: '30 fps' });
      if(round > 24) opts.push({ value: 24, label: '24 fps' });
    } else {
      // Unknown source fps: still offer sensible caps
      opts.push({ value: 30, label: '30 fps' });
      opts.push({ value: 24, label: '24 fps' });
    }
    return opts;
  }

  function detectFps(video){
    return new Promise(resolve => {
      if(!('requestVideoFrameCallback' in video)){ resolve(null); return; }
      const samples = [];
      let handle;
      const finish = (val) => {
        try{ video.pause(); video.currentTime = 0; }catch(e){}
        resolve(val);
      };
      const onFrame = (now, meta) => {
        samples.push(meta.mediaTime);
        if(samples.length >= 12){
          const span = samples[samples.length-1] - samples[0];
          const fps = span > 0 ? Math.round((samples.length-1) / span) : null;
          finish(fps && fps > 0 && fps < 240 ? fps : null);
          return;
        }
        handle = video.requestVideoFrameCallback(onFrame);
      };
      video.muted = true;
      video.play().then(() => {
        handle = video.requestVideoFrameCallback(onFrame);
      }).catch(() => finish(null));
      setTimeout(() => { if(samples.length < 2) finish(null); }, 1500);
    });
  }

  function probeVideo(file){
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.defaultMuted = true;
      video.volume = 0;
      video.playsInline = true;
      video.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px';
      video.src = url;
      document.body.appendChild(video);

      video.addEventListener('error', () => {
        video.remove();
        URL.revokeObjectURL(url);
        reject(new Error('unreadable'));
      });

      video.addEventListener('loadedmetadata', async () => {
        const width = video.videoWidth, height = video.videoHeight, duration = video.duration;
        if(!width || !height || !isFinite(duration) || duration <= 0){
          video.remove();
          URL.revokeObjectURL(url);
          reject(new Error('unreadable'));
          return;
        }
        let hasAudio = false;
        try{
          const s = video.captureStream ? video.captureStream() : (video.mozCaptureStream ? video.mozCaptureStream() : null);
          if(s) hasAudio = s.getAudioTracks().length > 0;
        }catch(e){}
        const fps = await detectFps(video);
        video.remove();
        URL.revokeObjectURL(url);
        resolve({ width, height, duration, fps, hasAudio });
      });
    });
  }

  function estimateVideoBytes({ width, height, fps, duration, bpp, hasAudio }){
    const effectiveFps = fps || 30;
    const videoBits = bpp * width * height * effectiveFps * duration;
    const audioBits = hasAudio ? VIDEO_AUDIO_BPS * duration : 0;
    return Math.round((videoBits + audioBits) / 8) + VIDEO_OVERHEAD_BYTES;
  }

  function renderVideoProbeFailed(file){
    if(activeJob && activeJob.file === file && !activeJob.cancelled){ updateJobStatus(activeJob, 'Failed'); activeJob = null; }
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>Tidy can't read this video.</h2>
      <div class="notice"><p>Tidy couldn't read this .${escapeHtml(actualExt(file) || 'video')} file for local processing, so it won't pretend to compress it.</p></div>
      <div class="actions"><button class="ghost" id="back">Go back</button></div>
    `;
    wireClose();
    sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
  }

  // Which containers Tidy can genuinely produce when compressing this video,
  // regardless of the source container - re-encoding via <video>+canvas+
  // captureStream doesn't care what the source container was, only whether
  // the browser has an encoder for the target. "Keep original" is flagged
  // separately, and only true when the source already is that container.
  async function videoCompressOutputOptions(file, info = {}){
    const current=actualExt(file);
    const opts=(FILE_POLICY.outputFormats?.video || ['mp4','webm','mov','mkv','avi']).map(fmt=>({fmt,mime:`video/${fmt==='mp4'?'mp4':fmt==='mov'?'quicktime':fmt==='mkv'?'x-matroska':fmt==='avi'?'x-msvideo':'webm'}`,isOriginal:fmt===current,engine:'ffmpeg'}));
    return opts;
  }
  async function renderVideoCompressStep(file){
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>Reading the video</h2>
      <div class="status">
        ${mascotMarkup()}
        <div class="status-copy">
          <strong>Checking resolution, length, and frame rate<span class="working-dots" aria-hidden="true"><i></i><i></i><i></i></span></strong>
          <span>Measuring this file for an estimate</span>
        </div>
        <div class="spin"></div>
      </div>
    `;
    wireClose();
    try{
      const info = await probeVideo(file);
      const outputOptions = await videoCompressOutputOptions(file, info);
      if(!outputOptions.length){ renderUnsupported(file,'compress'); return; }
      renderVideoControls(file, info, outputOptions);
    }catch(e){
      try{
        const adapter=await loadMediaAdapter();
        const info=adapter&&await adapter.probeMedia(file);
        if(!info||info.kind!=='video'||!info.width||!info.height||!info.duration)throw new Error('unreadable');
        const outputOptions=await videoCompressOutputOptions(file,info);
        if(!outputOptions.length){renderUnsupported(file,'compress');return;}
        renderVideoControls(file,info,outputOptions);
      }catch(error){renderVideoProbeFailed(file);}
    }
  }


  function renderVideoControls(file, info, outputOptions){
    const { width, height, duration, fps, hasAudio } = info;
    const targets = suggestedTargets(file.size);
    const fpsOpts = fpsOptions(fps);

    const state = {
      targetBytes: null,          // set when user picks/types a target size
      fps: fpsOpts[0].value,      // default: keep original
      quality: 'high',            // default: preserve quality
      maxPasses: 3                // how many times Tidy may re-encode to try to hit a target size
    };
    let selectedPreset = 'balanced';
    // Output container: default to "Keep original" when that's genuinely
    // possible, otherwise the first format this browser can actually encode.
    const defaultOutput = outputOptions.find(o => o.isOriginal) || outputOptions[0];
    state.fmt = defaultOutput.fmt;
    state.mime = defaultOutput.mime;
    const canKeepOriginal = outputOptions.some(o => o.isOriginal);

    // A quality preset should never intentionally exceed the source's own bit density,
    // so "Compress" doesn't produce a file bigger than what you started with.
    const sourceBpp = (file.size * 8) / (width * height * (fps || 30) * duration);

    function currentBpp(){
      if(state.targetBytes){
        const effectiveFps = state.fps || fps || 30;
        const bits = Math.max(0, (state.targetBytes - VIDEO_OVERHEAD_BYTES) * 8 - (hasAudio ? VIDEO_AUDIO_BPS * duration : 0));
        const bpp = bits / (width * height * effectiveFps * duration);
        return Math.max(0.004, bpp);
      }
      return Math.min(VIDEO_QUALITY[state.quality], sourceBpp > 0 ? sourceBpp : VIDEO_QUALITY[state.quality]);
    }

    function currentEstimate(){
      return estimateVideoBytes({ width, height, fps: state.fps, duration, bpp: currentBpp(), hasAudio });
    }

    function durationLabel(s){
      const m = Math.floor(s/60), sec = Math.round(s%60);
      return `${m}:${String(sec).padStart(2,'0')}`;
    }

    sheet.dataset.view = 'video-compress';
    sheet.innerHTML = topBar(file, true) + `
      <h2>Make it smaller</h2>
      <div class="proc-layout">
        <div class="proc-main">
          <div class="proc-section proc-fileinfo">
            <div class="video-meta">
              <span><b>${width}×${height}</b></span>
              <span>·</span>
              <span><b>${fps ? fps + ' fps' : 'fps unknown'}</b></span>
              <span>·</span>
              <span><b>${durationLabel(duration)}</b></span>
              <span>·</span>
              <span>Original <b>${fmtSize(file.size)}</b></span>
            </div>
            ${!canKeepOriginal ? `<div class="notice warn"><p>Tidy can't keep the original .${escapeHtml(actualExt(file) || 'video')} container here, so compressing will produce a .${escapeHtml(defaultOutput.fmt)} file instead.</p></div>` : ''}
          </div>
          <div class="proc-section proc-outputfmt">
            <p class="control-label">Output format</p>
            <div class="fmt-grid" id="videoOutFmt">
              ${outputOptions.map(o => `<button type="button" class="fmt-btn ${o.fmt===state.fmt?'active':''}" data-outfmt="${o.fmt}">${o.isOriginal ? `Keep .${o.fmt}` : `.${o.fmt}`}</button>`).join('')}
            </div>
          </div>
          <div class="proc-section proc-presets">
            <p class="control-label">Preset</p>
            ${presetMarkup(selectedPreset)}
          </div>
        </div>
        <div class="proc-side">
          <div class="proc-section proc-advanced">
            <div class="manual-head"><p class="control-label">Manual settings</p><button type="button" class="manual-toggle" id="manualToggle">Use custom</button></div>
            <div id="manualControls" class="manual-controls is-disabled" aria-disabled="true">
              <p class="control-label">Target size</p>
              <div class="size-grid">
                ${targets.map((t,i) => `<button type="button" class="size-btn" data-bytes="${t.bytes}">${t.label}<small>${t.hint}</small></button>`).join('')}
              </div>
              <div class="custom-size">
                <input type="number" min="0.001" max="${Math.max(0.001,file.size/MB-0.001)}" step="0.01" id="customMb" placeholder="Custom" disabled>
                <span>MB</span>
              </div>
              <small class="custom-size-limit" id="videoCustomSizeLimit">Must be less than ${fmtSize(file.size)}.</small>

              <p class="control-label">Frame rate</p>
              <p class="control-hint">Lower frame rates can reduce file size by storing fewer frames.</p>
              <div class="pill-row" id="fpsRow">
                ${fpsOpts.map((o,i) => `<button type="button" class="size-btn ${i===0?'active':''}" data-fps="${o.value ?? ''}">${o.label}</button>`).join('')}
              </div>

              <p class="control-label">Quality</p>
              <div class="pill-row" id="qualityRow">
                <button type="button" class="size-btn active" data-quality="high">High</button>
                <button type="button" class="size-btn" data-quality="medium">Medium</button>
                <button type="button" class="size-btn" data-quality="low">Low</button>
              </div>
              <div id="qualityWarning"></div>
            </div>
          </div>
        </div>
        <div class="proc-footer">
          ${estimateMarkup()}
          <div class="actions">
            <button class="ghost" id="back">Go back</button>
            <button id="go">Compress video</button>
          </div>
        </div>
      </div>
    `;
    wireClose(file);

    const presetBtns = [...sheet.querySelectorAll('.preset-btn')];
    const sizeBtns = [...sheet.querySelectorAll('.size-btn[data-bytes]')];
    const fpsBtns = [...sheet.querySelectorAll('.size-btn[data-fps]')];
    const qualityBtns = [...sheet.querySelectorAll('.size-btn[data-quality]')];
    const outFmtBtns = [...sheet.querySelectorAll('[data-outfmt]')];
    const customInput = sheet.querySelector('#customMb');
    const estimateEl = sheet.querySelector('#presetSizeEstimate');
    const timeEstimateEl = sheet.querySelector('#presetTimeEstimate');
    const customSizeLimit = sheet.querySelector('#videoCustomSizeLimit');
    const warningEl = sheet.querySelector('#qualityWarning');
    const goBtn = sheet.querySelector('#go');
    const manualToggle = sheet.querySelector('#manualToggle');
    const manualControls = sheet.querySelector('#manualControls');
    let manualMode = false;

    function refresh(){
      const bpp = currentBpp();
      const estimate = Math.min(file.size, currentEstimate());
      estimateEl.textContent = fmtSize(estimate);
      // Video re-encoding plays through in real time, and Tidy may re-encode
      // more than once to try to hit a target size - each attempt takes
      // roughly as long as the clip itself.
      timeEstimateEl.textContent = 'Calculated during processing';
      warningEl.innerHTML = (state.targetBytes && bpp <= VIDEO_MIN_BPP)
        ? `<div class="quality-note">Getting this small will visibly reduce quality.</div>`
        : '';
      const disabled = !manualMode;
      const exactTarget = manualMode && !!customInput.value;
      manualControls.classList.toggle('is-disabled', disabled);
      manualControls.setAttribute('aria-disabled', disabled ? 'true' : 'false');
      customInput.disabled = disabled;
      sizeBtns.forEach(b => b.disabled = disabled || exactTarget);
      fpsBtns.forEach(b => b.disabled = disabled || exactTarget);
      qualityBtns.forEach(b => b.disabled = disabled || exactTarget);
      presetBtns.forEach(b => b.disabled = manualMode);
    }
    function clearManualSelection(){
      sizeBtns.forEach(x=>x.classList.remove('active'));
      qualityBtns.forEach(x=>x.classList.remove('active'));
    }
    function applyPreset(id){
      selectedPreset = id;
      manualMode = false;
      presetBtns.forEach(b => b.classList.toggle('active', b.dataset.preset === id));
      clearManualSelection();
      customInput.value = '';
      manualToggle.textContent = 'Use custom';
      customInput.setCustomValidity('');
      goBtn.disabled=false;
      if(id === 'quick'){ state.targetBytes = Math.max(1024, Math.min(file.size-1, file.size*0.65)); state.quality = 'medium'; state.maxPasses = 1; }
      else if(id === 'smaller'){ state.targetBytes = Math.max(1024, Math.min(file.size-1, file.size*0.30)); state.quality = 'low'; state.maxPasses = 4; }
      else { state.targetBytes = Math.max(1024, Math.min(file.size-1, file.size*0.45)); state.quality = 'medium'; state.maxPasses = 3; }
      refresh();
    }
    function setManualMode(enabled){
      manualMode=!!enabled;
      if(manualMode) presetBtns.forEach(x=>x.classList.remove('active'));
      manualToggle.textContent=manualMode?'Use preset':'Use custom';
      refresh();
    }
    manualToggle.addEventListener('click',()=>{ if(manualMode) applyPreset('balanced'); else setManualMode(true); });
    presetBtns.forEach(b => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
    sizeBtns.forEach(b => b.addEventListener('click', () => {
      if(b.disabled) return;
      setManualMode(true);
      presetBtns.forEach(x=>x.classList.remove('active'));
      sizeBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      customInput.value = '';
      state.targetBytes = parseFloat(b.dataset.bytes);
      state.maxPasses = 3;
      refresh();
    }));
    customInput.addEventListener('input', () => {
      if(customInput.disabled) return;
      setManualMode(true);
      presetBtns.forEach(x=>x.classList.remove('active'));
      sizeBtns.forEach(x=>x.classList.remove('active'));
      const mb = parseFloat(customInput.value);
      const requested = mb * MB;
      const valid = Number.isFinite(requested) && requested > 0 && requested < file.size;
      customInput.setCustomValidity(valid || !customInput.value ? '' : 'Choose a target smaller than the original file.');
      customSizeLimit.classList.toggle('error',!!customInput.value&&!valid);
      customSizeLimit.textContent=customInput.value&&!valid?`Enter a size below ${fmtSize(file.size)}.`:`Must be less than ${fmtSize(file.size)}.`;
      state.targetBytes = valid ? requested : null;
      state.maxPasses = 5;
      goBtn.disabled = !valid;
      refresh();
    });
    fpsBtns.forEach(b => b.addEventListener('click', () => {
      if(b.disabled) return;
      setManualMode(true);
      fpsBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      state.fps = b.dataset.fps ? parseInt(b.dataset.fps, 10) : null;
      refresh();
    }));
    qualityBtns.forEach(b => b.addEventListener('click', () => {
      if(b.disabled) return;
      setManualMode(true);
      presetBtns.forEach(x=>x.classList.remove('active'));
      qualityBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      state.quality = b.dataset.quality;
      refresh();
    }));
    outFmtBtns.forEach(b => b.addEventListener('click', () => {
      outFmtBtns.forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      const chosen = outputOptions.find(o => o.fmt === b.dataset.outfmt);
      if(chosen){ state.fmt = chosen.fmt; state.mime = chosen.mime; }
      refresh();
    }));
    applyPreset(selectedPreset);

    sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
    goBtn.addEventListener('click', () => {
      runVideoCompress(file, { width, height, duration, hasAudio, fps: state.fps, bpp: currentBpp(), targetBytes: state.targetBytes, maxPasses: state.maxPasses, outputMime: state.mime, outputFmt: state.fmt, quality: state.quality });
    });
  }

  function runVideoCompress(file, settings){
    const job=beginOperationIfMissing(file,'compress');
    renderWorking(file,'Compressing video',job);
    (async()=>{
      try{
        const adapter=await loadMediaAdapter();
        if(!adapter) throw new Error('local media engine unavailable');
        const output=settings.outputFmt || actualExt(file);
        const preset=settings.quality==='low'?'smaller':settings.quality==='high'?'quick':'balanced';
        const result=await adapter.processMedia(file,output,{mode:'compress',preset,fps:settings.fps,targetBytes:settings.targetBytes,duration:settings.duration,maxPasses:settings.maxPasses,job});
        if(job&&job.cancelled)return;
        stopWorkingTicker(job);
        if(result.size>=file.size){renderCompressNotSmaller(file,job);return;}
        renderPreview(file,result,'compress');
      }catch(e){
        if(job&&job.cancelled)return;
        stopWorkingTicker(job);
        renderVideoProcessFailed(file);
      }
    })();
  }

  function renderVideoProcessFailed(file){
    const failedJob = activeJob && activeJob.file === file ? activeJob : null;
    if(failedJob){ updateJobStatus(failedJob,'Failed'); activeJob=null; }
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>That didn't work.</h2>
      <div class="notice"><p>Tidy couldn't process this video in your browser. Nothing was uploaded or changed.</p></div>
      <div class="actions"><button class="ghost" id="back">Go back</button></div>
    `;
    wireClose();
    sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
  }

  function compressVideo(file, { width, height, duration, hasAudio, fps, bpp, job, outputMime }){
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'auto';
      video.playsInline = true;
      video.muted = true;
      video.volume = 0;
      video.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px';
      video.src = url;
      document.body.appendChild(video);

      let recorder = null;
      let sourceStream = null;
      let raf = 0;
      let settled = false;
      const cleanup = () => {
        if(raf) cancelAnimationFrame(raf);
        try{ video.pause(); }catch(e){}
        try{ if(sourceStream) sourceStream.getTracks().forEach(t => t.stop()); }catch(e){}
        video.remove();
        URL.revokeObjectURL(url);
      };
      const finish = (value, error) => {
        if(settled) return;
        settled = true;
        cleanup();
        if(error) reject(error); else resolve(value);
      };

      if(job){
        job.cancel = () => {
          job.cancelled = true;
          try{ if(recorder && recorder.state !== 'inactive') recorder.stop(); }catch(e){}
          finish(null);
        };
      }

      video.addEventListener('error', () => finish(null, new Error('playback failed')), { once:true });
      video.addEventListener('loadedmetadata', () => {
        if(job && job.cancelled){ finish(null); return; }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if(!ctx || !canvas.captureStream){ finish(null); return; }
        const outFps = Math.max(1, fps || 30);
        const stream = canvas.captureStream(outFps);
        sourceStream = stream;

        if(hasAudio){
          try{
            const src = video.captureStream ? video.captureStream() : (video.mozCaptureStream ? video.mozCaptureStream() : null);
            const at = src && src.getAudioTracks()[0];
            if(at) stream.addTrack(at);
          }catch(e){}
        }

        const mime = outputMime || pickVideoMime();
        if(!mime){ finish(null); return; }
        const videoBitsPerSecond = Math.max(80000, Math.round(bpp * width * height * outFps));
        try{
          recorder = new MediaRecorder(stream, {
            mimeType: mime,
            videoBitsPerSecond,
            audioBitsPerSecond: hasAudio ? VIDEO_AUDIO_BPS : undefined
          });
        }catch(e){ finish(null); return; }

        const chunks = [];
        recorder.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
        recorder.onerror = () => finish(null, new Error('encoding failed'));
        recorder.onstop = () => {
          if(job && job.cancelled){ finish(null); return; }
          const blob = new Blob(chunks, {type:mime});
          if(!blob.size){ finish(null); return; }
          const outExt = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
          const resultUrl = URL.createObjectURL(blob);
          // finish() revokes only the source URL, so preserve the result URL here.
          if(raf) cancelAnimationFrame(raf);
          try{ video.pause(); }catch(e){}
          try{ if(sourceStream) sourceStream.getTracks().forEach(t => t.stop()); }catch(e){}
          video.remove();
          URL.revokeObjectURL(url);
          settled = true;
          resolve({blob, size:blob.size, url:resultUrl, newExt:outExt, isVideo:true});
        };

        function draw(){
          if(settled || (job && job.cancelled) || video.ended || video.paused) return;
          try{ ctx.drawImage(video,0,0,width,height); }catch(e){ finish(null, e); return; }
          raf=requestAnimationFrame(draw);
        }
        video.addEventListener('ended', () => {
          if(job && job.cancelled){ finish(null); return; }
          if(recorder && recorder.state !== 'inactive') recorder.stop();
        }, {once:true});
        video.addEventListener('play', () => {
          if(job && job.cancelled){ finish(null); return; }
          try{
            recorder.start(200); draw();
            if(job) job.eta = () => ({ elapsed: video.currentTime, total: duration });
            jlog(job, 'Encoding');
          }catch(e){ finish(null,e); }
        }, {once:true});
        video.currentTime=0;
        video.play().catch(() => finish(null,new Error('playback failed')));
      }, {once:true});
    });
  }

  // ---- Convert step ----
  const FORMATS = [...(FILE_POLICY.outputFormats?.image || ['jpg','png','webp'])];
  function formatFromType(type){
    if(type === 'image/jpeg') return 'jpg';
    if(type === 'image/png') return 'png';
    if(type === 'image/webp') return 'webp';
    return '';
  }
  // Per spec, canvas.toBlob() silently falls back to PNG when the requested
  // encode type isn't supported by the browser - it never throws or returns
  // null just because the format wasn't available. So the blob's *actual*
  // MIME type, not the type we asked for, is the only reliable source for
  // what format was really produced.
  function extFromMime(mime){
    if(mime === 'image/jpeg') return 'jpg';
    if(mime === 'image/png') return 'png';
    if(mime === 'image/webp') return 'webp';
    if(mime === 'image/avif') return 'avif';
    if(mime === 'image/gif') return 'gif';
    return null;
  }

  function renderConvertStep(file){
    const kind=fileKind(file);
    if(kind==='ambiguous-media'){
      setSheetView('');
      sheet.innerHTML=topBar(file)+`<h2>Checking the file</h2><div class="status">${mascotMarkup()}<div class="status-copy"><strong>Reading the media<span class="working-dots" aria-hidden="true"><i></i><i></i><i></i></span></strong><span>Preparing the right conversion options</span></div><div class="spin"></div></div>`;
      wireClose();
      resolveAmbiguousMediaKind(file).then(resolved=>{
        if(resolved==='audio') renderAudioConvertStep(file);
        else if(resolved==='video') renderVideoConvertStep(file);
        else renderUnsupported(file,'convert');
      }).catch(()=>renderUnsupported(file,'convert'));
      return;
    }
    if(kind==='video'){
      renderVideoConvertStep(file);
      return;
    }
    if(kind === 'audio'){
      renderAudioConvertStep(file);
      return;
    }
    if(kind === 'document'){
      renderTextConvertStep(file);
      return;
    }
    if(isGif(file)){
      renderUnsupported(file, 'convert');
      return;
    }
    if(!isImage(file)){
      renderUnsupported(file, 'convert');
      return;
    }
    const currentFmt = actualExt(file);

    setSheetView('convert');
    sheet.innerHTML = topBar(file, true) + `
      <h2>Convert to</h2>
      <div class="field-row"><span></span><span class="cur">Currently <b>.${currentFmt}</b></span></div>
      <div class="fmt-grid">
        ${FORMATS.filter(f => f !== currentFmt).map(f => `<button type="button" class="fmt-btn" data-fmt="${f}">.${f}</button>`).join('')}
      </div>
      <div class="actions">
        <button class="ghost" id="back">Go back</button>
        <button id="go" disabled>Choose a format</button>
      </div>
    `;
    wireClose(file);
    const btns = [...sheet.querySelectorAll('.fmt-btn')];
    const goBtn = sheet.querySelector('#go');
    let chosen = null;
    btns.forEach(b => b.addEventListener('click', () => {
      const f = b.dataset.fmt;
      if(f === currentFmt){
        renderAlreadyFormat(file, f);
        return;
      }
      btns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      chosen = f;
      goBtn.disabled = false;
      goBtn.textContent = `Convert to .${f}`;
    }));
    sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
    goBtn.addEventListener('click', () => { if(chosen) runConvert(file, chosen); });
  }


  async function renderVideoConvertStep(file){
    const current=ext(file.name)||'';
    const outputs=conversionOutputsFor(file);
    if(!outputs.length){renderAlreadyFormat(file,current);return;}
    setSheetView('video-convert');
    sheet.innerHTML=topBar(file,true)+`<h2>Convert to</h2><div class="field-row"><span></span><span class="cur">Currently <b>.${escapeHtml(current||'video')}</b></span></div><div class="fmt-grid">${outputs.map(f=>`<button type="button" class="fmt-btn" data-vfmt="${f}">.${f}</button>`).join('')}</div><div class="actions"><button class="ghost" id="back">Go back</button><button id="go" disabled>Choose a format</button></div>`;
    wireClose(file);
    const btns=[...sheet.querySelectorAll('[data-vfmt]')],go=sheet.querySelector('#go');let chosen=null;
    btns.forEach(b=>b.addEventListener('click',()=>{btns.forEach(x=>x.classList.remove('active'));b.classList.add('active');chosen=b.dataset.vfmt;go.disabled=false;go.textContent=`Convert to .${chosen}`;}));
    sheet.querySelector('#back').addEventListener('click',()=>renderChoiceStep(file));
    go.addEventListener('click',()=>{const job=beginOperationIfMissing(file,'convert');runVideoConvert(file,chosen,job);});
  }

  function beginOperationIfMissing(file, mode){
    if(!(activeJob && activeJob.file===file)) beginOperation(file, mode);
    return activeJob && activeJob.file === file ? activeJob : null;
  }

  async function runVideoConvert(file,targetFmt,job){
    renderWorking(file,'Converting video',job);
    try{
      const adapter=await loadMediaAdapter(); if(!adapter) throw new Error('engine unavailable');
      const result=await adapter.processMedia(file,targetFmt,{mode:'convert',job});
      if(job&&job.cancelled)return;
      stopWorkingTicker(job); renderPreview(file,result,'convert');
    }catch(e){if(job&&job.cancelled)return;stopWorkingTicker(job);renderVideoProcessFailed(file);}
  }

  function renderAlreadyFormat(file, fmt){
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>This is already a ${fmt.toUpperCase()}.</h2>
      <div class="notice"><p>You're already there. Converting it to the same format would not change it.</p></div>
      <div class="actions">
        <button class="ghost" id="chooseAnother">Choose another format</button>
        <button id="makeSmaller">Make smaller</button>
      </div>
    `;
    wireClose();
    sheet.querySelector('#chooseAnother').addEventListener('click', () => renderConvertStep(file));
    sheet.querySelector('#makeSmaller').addEventListener('click', () => renderCompressStep(file));
  }

  // ---- Native (canvas) image conversion with a local-FFmpeg fallback ----
  // Canvas is the fastest path and handles whatever the browser can decode
  // (including SVG, AVIF, BMP, ICO and, on Safari, HEIC). It has hard limits
  // though: very large images, memory pressure and unsupported encoders can make
  // it fail or return nothing, so every failure falls back to the bundled
  // FFmpeg engine instead of leaving the user with an error or a blank file.
  const IS_IOS_WEBKIT = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const CANVAS_PIXEL_LIMIT = IS_IOS_WEBKIT ? 16777216 : 120000000;
  const NATIVE_IMAGE_TARGETS = ['jpg','png','webp'];

  async function decodeImageNatively(file){
    // Prefer createImageBitmap (off the main thread, honours EXIF orientation).
    if(typeof createImageBitmap === 'function' && !/svg/i.test(file.type || '') && actualExt(file) !== 'svg'){
      try{
        const bitmap = await createImageBitmap(file);
        if(bitmap.width && bitmap.height) return {source: bitmap, width: bitmap.width, height: bitmap.height, close: () => { try{ bitmap.close(); }catch(e){} }};
        try{ bitmap.close(); }catch(e){}
      }catch(e){}
    }
    // Browsers only render an SVG blob in <img> when it carries the right MIME type.
    const isSvg = /svg/i.test(file.type || '') || actualExt(file) === 'svg';
    const url = URL.createObjectURL(isSvg ? new Blob([file], {type: 'image/svg+xml'}) : file);
    try{
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('image-decode'));
        img.src = url;
      });
      // SVGs without intrinsic size report 0; give them a sensible raster size.
      const width = img.naturalWidth || 1024;
      const height = img.naturalHeight || 1024;
      return {source: img, width, height, close: () => {}};
    }finally{
      URL.revokeObjectURL(url);
    }
  }

  // Resolves to {blob, mime} or throws; the caller decides on a fallback.
  async function nativeImageConvert(file, targetFmt, job){
    const decoded = await decodeImageNatively(file);
    try{
      if(job && job.cancelled) return null;
      if(!decoded.width || !decoded.height || decoded.width * decoded.height > CANVAS_PIXEL_LIMIT) throw new Error('canvas-too-large');
      jlog(job, 'Reading source');
      const canvas = document.createElement('canvas');
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext('2d');
      if(!ctx) throw new Error('canvas-unavailable');
      if(targetFmt === 'jpg'){ ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
      const mime = targetFmt === 'jpg' ? 'image/jpeg' : `image/${targetFmt}`;
      jlog(job, 'Encoding');
      const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.92));
      canvas.width = canvas.height = 0; // release the pixel buffer promptly
      if(!blob || !blob.size) throw new Error('canvas-encode-failed');
      return blob;
    }finally{
      decoded.close();
    }
  }

  async function convertImageWithFallback(file, targetFmt, job){
    let mismatched = null;
    if(NATIVE_IMAGE_TARGETS.includes(targetFmt)){
      try{
        if(job) job.stage = 'Found your browser\u2019s built-in image engine. Converting the image\u2026';
        const blob = await nativeImageConvert(file, targetFmt, job);
        if(job && job.cancelled) return null;
        if(blob){
          const produced = extFromMime(blob.type) || targetFmt;
          const result = {blob, size: blob.size, url: URL.createObjectURL(blob), newExt: produced, requestedExt: targetFmt, formatMismatch: produced !== targetFmt};
          // A browser without an encoder for the format silently returns PNG. If the local
          // engine can make the real thing, prefer that; otherwise keep this result.
          if(!result.formatMismatch) return result;
          mismatched = result;
        }
      }catch(e){
        if(job && job.cancelled) return null;
        try{ console.debug('Tidy: the browser could not do this conversion, using the local engine instead:', e && e.message || e); }catch(err){}
      }
    }
    jlog(job, 'Using the local media engine');
    if(job) job.stage = 'Your browser could not do this one. Found Tidy\u2019s local media engine, switching to it\u2026';
    try{
      const adapter = await loadMediaAdapter();
      if(!adapter) throw new Error('local engine unavailable');
      const result = await adapter.processMedia(file, targetFmt, {mode:'convert', job});
      if(mismatched){ try{ URL.revokeObjectURL(mismatched.url); }catch(e){} }
      return result;
    }catch(e){
      if(job && job.cancelled) return null;
      if(mismatched) return mismatched;
      throw e;
    }
  }

  function tidyRunImageConvertNative(file, targetFmt){
    const job = beginOperationIfMissing(file, 'convert');
    renderWorking(file, 'Converting image', job);
    jlog(job, 'Preparing image...');
    convertImageWithFallback(file, targetFmt, job).then(result => {
      if(job && job.cancelled) return;
      if(!result){ jlog(job, 'Failed'); stopWorkingTicker(job); renderConvertFailed(file, job); return; }
      jlog(job, 'Finalizing file');
      jlog(job, 'Complete');
      stopWorkingTicker(job);
      renderPreview(file, result, 'convert');
    }).catch(error => {
      if(job && job.cancelled) return;
      try{ console.warn('Tidy could not convert this image:', error && error.message || error); }catch(e){}
      jlog(job, 'Failed'); stopWorkingTicker(job);
      renderConvertFailed(file, job);
    });
  }

  function runConvert(file,targetFmt){
    // Every image goes through the same path: the browser's own decoder first,
    // then the local FFmpeg engine for anything the browser cannot read or write.
    return tidyRunImageConvertNative(file,targetFmt);
  }

  // `job` is the specific job this failure belongs to (captured by the
  // caller at the time the operation started) - falling back to whatever
  // `activeJob` happens to be right now would risk marking the wrong file's
  // job as failed if the user has since started or reopened a different one.
  function renderConvertFailed(file, job){
    const failedJob = job || (activeJob && activeJob.file === file ? activeJob : null);
    if(failedJob && failedJob.status !== 'Done'){ updateJobStatus(failedJob, 'Failed'); }
    if(activeJob && activeJob.file === file) activeJob = null;
    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>That didn't work.</h2>
      <div class="notice"><p>Tidy couldn't convert this file in your browser. Nothing was uploaded or changed.</p></div>
      <div class="actions"><button class="ghost" id="back">Go back</button></div>
    `;
    wireClose();
    sheet.querySelector('#back').addEventListener('click', () => renderChoiceStep(file));
  }

  // ---- Preview + export ----
  function outputName(file, result){
    const base = baseName(file.name);
    const outExt = result.newExt || ext(file.name);
    return `${base} (Tidy).${outExt}`;
  }

  // ---- Small corner "Done" notification after a successful operation ----
  let completionToastTimer = null;
  function showCompletionToast(file, mode){
    const toast = document.getElementById('completionToast');
    if(toast){
      const verb = mode === 'convert' ? 'converted' : 'compressed';
      toast.innerHTML = `<button type="button" class="toast-close" aria-label="Dismiss notification" title="Dismiss">×</button><strong>Done</strong><span>${escapeHtml(file.name)} was successfully ${verb}.</span>`;
      toast.classList.add('show');
      const closeBtn = toast.querySelector('.toast-close');
      if(closeBtn) closeBtn.addEventListener('click', () => { toast.classList.remove('show'); if(completionToastTimer){ clearTimeout(completionToastTimer); completionToastTimer=null; } }, {once:true});
      if(completionToastTimer) clearTimeout(completionToastTimer);
      completionToastTimer = setTimeout(() => toast.classList.remove('show'), 5000);
    }
    notifyInHiddenTab();
  }

  // Saves a finished result. Used by the result screen and by the queue's Download button.
  function downloadResult(file, result){
    if(!file || !result || !result.url) return;
    const a = document.createElement('a');
    a.href = result.url;
    a.download = outputName(file, result);
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function renderPreview(file, result, mode, fromQueue){
    if(activeJob && activeJob.file === file && activeJob.cancelled) return;
    const doneItem = (activeJob && activeJob.file === file) ? activeJob : queue.find(q => q.file === file && !q.cancelled);
    // Store the result first so the queue can show its Download button as soon as the row says Done.
    if(doneItem){ doneItem.result = result; doneItem.mode = mode; }
    if(doneItem){ updateJobStatus(doneItem, 'Done'); }
    if(activeJob && activeJob.file === file){
      activeJob = null;
      showCompletionToast(file, mode);
    }
    // A job that finishes in the background must not take over the sheet. If the
    // sheet was closed, or the person has since picked another file (even the
    // same one again), leave the result in the queue to open from there.
    if(!fromQueue && (!overlay.classList.contains('show') || (currentFile && currentFile !== file))) return;
    const smaller = result.size < file.size;
    const pct = Math.round((1 - result.size/file.size) * 100);
    // Every processing path sets result.url, but fall back to minting one
    // from the blob so a preview is never silently blank.
    if(!result.url && result.blob) result.url = URL.createObjectURL(result.blob);
    const previewUrl = result.url;
    const isVideoResult = result.isVideo || (result.blob && result.blob.type && result.blob.type.startsWith('video/'));
    const isAudioResult = result.isAudio || (result.blob && result.blob.type && result.blob.type.startsWith('audio/'));
    const isImageResult = result.isImage || (result.blob && result.blob.type && result.blob.type.startsWith('image/'));

    setSheetView('');
    sheet.innerHTML = topBar(file) + `
      <h2>${mode === 'compress' ? 'Here\u2019s the result' : 'Converted'}</h2>
      ${result.formatMismatch ? `<div class="notice warn"><p>This browser couldn't encode to .${escapeHtml(result.requestedExt || '?')} here, so Tidy kept the real output format instead of mislabelling it: the file below is actually .${escapeHtml(result.newExt)}.</p></div>` : ''}
      ${result.notice ? `<div class="notice"><p>${escapeHtml(result.notice)}</p></div>` : ''}
      ${mode === 'compress' && result.targetReached === false ? `<div class="notice warn"><p>Tidy made the file smaller, but this file and format could not reach the requested ${fmtSize(result.requestedTarget)} target. This is the smallest valid result from the attempts made.</p></div>` : ''}
      <div class="preview-box">${isVideoResult
          ? (canPreviewVideo(result) ? `<video src="${previewUrl}" controls playsinline></video>` : noPreviewMarkup(result))
          : isAudioResult ? `<audio src="${previewUrl}" controls></audio>`
          : isImageResult ? `<img src="${previewUrl}" alt="Preview of result">`
          : `<div class="document-result"><strong>.${escapeHtml(result.newExt || 'file')}</strong><span>Ready to download</span></div>`}
        <div class="preview-meta">
          <span class="before">Before ${fmtSize(file.size)}</span>
          <span class="after ${smaller?'good':''}">${fmtSize(result.size)}${mode==='compress' && smaller ? ` · ${pct}% smaller` : ''}</span>
        </div>
      </div>
      <p style="color:var(--muted);font-size:13.5px;margin:0 0 18px">Take a look before you download it. If it's not right, go back and try a different setting.</p>
      <div class="actions">
        <button class="ghost" id="back">Try again</button>
        <button class="red" id="download">Download tidy file</button>
      </div>
    `;
    wireClose();
    // If the browser still cannot play the file, swap the broken player for a plain note.
    const resultVideo = sheet.querySelector('.preview-box video');
    if(resultVideo){
      resultVideo.addEventListener('error', () => {
        resultVideo.outerHTML = noPreviewMarkup(result);
      }, {once: true});
    }
    sheet.querySelector('#back').addEventListener('click', () => mode === 'compress' ? renderCompressStep(file) : renderConvertStep(file));
    sheet.querySelector('#download').addEventListener('click', () => {
      downloadResult(file, result);
      // Don't revoke the object URL here: the queue keeps this result so the
      // user can reopen and re-download it later, and revoking now would
      // leave that reopened preview broken. It's freed when the queue item
      // itself is removed instead (see removeQueueItem / closeAllQueue).
      pendingFile = null;
      currentFile = null;
      closeSheet();
    });
  }
})();

