/*!
 * Gesture Navigator
 * Kontrol website dengan tangan lewat kamera:
 *   - Telapak terbuka + gerak naik/turun  -> gulir halaman (dengan momentum)
 *   - Telunjuk                            -> memindahkan penunjuk di halaman
 *   - Cubit (jempol + telunjuk)           -> klik elemen di bawah penunjuk
 *
 * Pasang:
 *   <link rel="stylesheet" href="gesture-nav.css">
 *   <script src="gesture-nav.js" defer></script>
 *
 * Tombol dibuat otomatis oleh script ini. Hapus tombol #fh-open lama,
 * script face-hand-widget.js lama, dan CSS #fh-open lama.
 * Model baru dimuat saat tombol pertama kali diklik.
 * Video diproses di perangkat pengunjung, tidak dikirim ke server mana pun.
 */
(() => {
  'use strict';
  if (window.__gestureNav) return;
  window.__gestureNav = true;

  // Bersihkan sisa tombol lama jika masih ada di HTML
  document.getElementById('fh-open')?.remove();

  const TASKS = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

  // ===== Pengaturan =====
  const CFG = {
    scrollGain: 2.4,     // makin besar, makin jauh halaman bergulir per gerakan tangan
    deadzone: 0.0015,    // abaikan getaran kecil saat tangan diam
    pinchOn: 0.30,       // rasio jarak jempol-telunjuk untuk mulai "cubit"
    pinchOff: 0.42,      // rasio untuk melepas cubit (histeresis, mencegah klik ganda)
    reach: 0.7,          // bagian tengah frame kamera yang dipetakan ke seluruh layar
    clickCooldown: 600,  // jeda minimal antar klik (ms)
    anchorLag: 140       // klik memakai posisi penunjuk sekian ms sebelum cubit (ms)
  };

  // Warna garis tangan (komponen canvas tidak bisa membaca var(--...))
  const COLORS = { none: '#818576', idle: '#818576', point: '#B6B49F', scroll: '#ECEADF', pinch: '#ECEADF' };

  const INTERACTIVE = 'a[href],button,[role="button"],input,textarea,select,summary,label,.project-card';

  const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
                 [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  const TIPS = [4, 8, 12, 16, 20];

  const LABEL = {
    loading: 'Memuat model…',
    none: 'Arahkan tangan ke kamera',
    idle: 'Siaga',
    point: 'Menunjuk',
    scroll: 'Menggulir',
    pinch: 'Mengklik'
  };
  const ROW = { scroll: 'scroll', point: 'point', pinch: 'click' };

  // ===== DOM =====
  const ICON = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/>
      <g transform="translate(6 6) scale(.5)" stroke-width="3">
        <path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/>
        <path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"/>
        <path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/>
        <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>
      </g>
    </svg>`;

  const mount = document.createElement('div');
  mount.innerHTML = `
    <button class="gx-fab" type="button" aria-expanded="false" aria-controls="gx-panel" aria-label="Kontrol gestur tangan">
      ${ICON}
      <span class="gx-fab__label" aria-hidden="true">Kontrol gestur</span>
    </button>

    <section class="gx-panel" id="gx-panel" role="dialog" aria-modal="false" aria-label="Kontrol gestur tangan">
      <header class="gx-panel__head">
        <div>
          <h2 class="gx-panel__title">Kontrol gestur</h2>
          <p class="gx-panel__sub">Video diproses di perangkat Anda dan tidak diunggah.</p>
        </div>
        <button class="gx-close" type="button" aria-label="Tutup">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>

      <div class="gx-view">
        <video playsinline muted></video>
        <canvas></canvas>
        <p class="gx-msg" role="status"></p>
        <span class="gx-chip"><i></i><b>Memuat model…</b></span>
      </div>

      <ul class="gx-guide">
        <li data-g="scroll"><strong>Telapak terbuka</strong><span>Gerakkan naik atau turun untuk menggulir</span></li>
        <li data-g="point"><strong>Telunjuk</strong><span>Gerakkan untuk memindahkan penunjuk</span></li>
        <li data-g="click"><strong>Cubit</strong><span>Temukan jempol dan telunjuk untuk mengklik</span></li>
      </ul>
    </section>

    <div class="gx-pointer" aria-hidden="true"><i class="gx-pointer__ring"></i><i class="gx-pointer__dot"></i></div>`;

  const q = s => mount.querySelector(s);
  const fab = q('.gx-fab'), fabLabel = q('.gx-fab__label');
  const panel = q('.gx-panel'), closeBtn = q('.gx-close');
  const view = q('.gx-view'), video = q('video'), canvas = q('canvas'), ctx = canvas.getContext('2d');
  const msgEl = q('.gx-msg'), chip = q('.gx-chip'), chipText = q('.gx-chip b');
  const rows = [...mount.querySelectorAll('.gx-guide li')];
  const pointerEl = q('.gx-pointer');
  panel.inert = true;

  const attach = () => document.body.append(...mount.children);
  if (document.body) attach(); else addEventListener('DOMContentLoaded', attach);

  // ===== Util & state =====
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const DPR = Math.min(window.devicePixelRatio || 1, 1.5);

  let landmarker = null, stream = null, rafId = 0;
  let isOpen = false, tracking = false, session = 0, lastVideoTime = -1, hud = '';

  const S = {
    pinching: false, ptr: null, hist: [],
    lastPointT: 0, lastClickT: 0,
    prevPalmY: null, vel: 0, target: null
  };

  function setMsg(t) { msgEl.textContent = t || ''; }

  function setState(s) {
    if (s === hud) return;
    hud = s;
    chipText.textContent = LABEL[s];
    chip.classList.toggle('is-on', s !== 'loading' && s !== 'none');
    rows.forEach(li => li.classList.toggle('is-on', ROW[s] === li.dataset.g));
  }

  function sizeCanvas() {
    canvas.width = canvas.clientWidth * DPR;
    canvas.height = canvas.clientHeight * DPR;
  }

  // ===== Penunjuk =====
  function movePointer(nx, ny, now) {
    const m = (1 - CFG.reach) / 2;
    const tx = clamp((nx - m) / CFG.reach, 0, 1) * innerWidth;
    const ty = clamp((ny - m) / CFG.reach, 0, 1) * innerHeight;
    if (!S.ptr) S.ptr = { x: tx, y: ty };
    else {
      // Gerak pelan = diperhalus kuat (stabil), gerak cepat = responsif
      const speed = Math.hypot(tx - S.ptr.x, ty - S.ptr.y) / Math.max(innerWidth, innerHeight);
      const a = clamp(0.12 + speed * 8, 0.12, 0.65);
      S.ptr.x += (tx - S.ptr.x) * a;
      S.ptr.y += (ty - S.ptr.y) * a;
    }
    S.hist.push({ x: S.ptr.x, y: S.ptr.y, t: now });
    while (S.hist.length && now - S.hist[0].t > 600) S.hist.shift();
  }

  // Posisi penunjuk sesaat sebelum jari mulai menyatu, supaya klik tidak meleset
  function anchorAt(now) {
    let a = null;
    for (const p of S.hist) { if (now - p.t >= CFG.anchorLag) a = p; else break; }
    return a || S.hist[0] || S.ptr;
  }

  function clearTarget() {
    if (S.target) { S.target.removeAttribute('data-gx-target'); S.target = null; }
    pointerEl.classList.remove('is-over');
  }

  function updateTarget(x, y) {
    const t = document.elementFromPoint(x, y)?.closest(INTERACTIVE) || null;
    if (t === S.target) return;
    S.target?.removeAttribute('data-gx-target');
    t?.setAttribute('data-gx-target', '');
    S.target = t;
    pointerEl.classList.toggle('is-over', !!t);
  }

  function renderPointer(now) {
    const visible = !!S.ptr && now - S.lastPointT < 350;
    pointerEl.classList.toggle('is-on', visible);
    if (visible) {
      pointerEl.style.transform = `translate3d(${S.ptr.x}px,${S.ptr.y}px,0)`;
      updateTarget(S.ptr.x, S.ptr.y);
    } else clearTarget();
  }

  function clickAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return;
    const t = el.closest(INTERACTIVE) || el;
    if (t.matches('input,textarea,select')) t.focus();
    const P = window.PointerEvent || MouseEvent;
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
      const Ctor = type.startsWith('pointer') ? P : MouseEvent;
      t.dispatchEvent(new Ctor(type, {
        bubbles: true, cancelable: true, composed: true, view: window,
        clientX: x, clientY: y, button: 0, pointerType: 'mouse', isPrimary: true
      }));
    });
  }

  function flashPress() {
    pointerEl.classList.add('is-press');
    setTimeout(() => pointerEl.classList.remove('is-press'), 200);
  }

  // ===== Gulir =====
  function applyScroll() {
    if (Math.abs(S.vel) > 0.4) window.scrollBy({ top: S.vel, left: 0, behavior: 'instant' });
  }

  // ===== Analisis gestur =====
  function analyse(h, now) {
    const size = dist(h[0], h[9]) || 1;
    // Jari dianggap lurus jika ujungnya lebih jauh dari pergelangan dibanding sendi tengahnya
    const ext = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([t, p]) => dist(h[t], h[0]) > dist(h[p], h[0]) * 1.08);
    const n = ext.filter(Boolean).length;

    const wasPinch = S.pinching;
    const r = dist(h[4], h[8]) / size;
    S.pinching = wasPinch ? r < CFG.pinchOff : r < CFG.pinchOn;
    const hadPointer = now - S.lastPointT < 700;

    if (S.pinching && !wasPinch) {
      const a = anchorAt(now);
      if (a && hadPointer && now - S.lastClickT > CFG.clickCooldown) {
        S.ptr = { x: a.x, y: a.y };
        S.lastClickT = now;
        clickAt(a.x, a.y);
        flashPress();
      }
    }

    let mode = 'idle';
    if (S.pinching) mode = 'pinch';
    else if (n === 4) mode = 'scroll';
    else if (ext[0] && n <= 2) mode = 'point';

    if (mode === 'point') {
      movePointer(1 - h[8].x, h[8].y, now);   // 1 - x karena tampilan dicerminkan
      S.lastPointT = now;
    } else if (mode === 'pinch' && hadPointer) {
      S.lastPointT = now;                      // penunjuk tetap terlihat selama cubit
    }

    if (mode === 'scroll') {
      const y = (h[0].y + h[5].y + h[9].y + h[13].y + h[17].y) / 5;
      if (S.prevPalmY !== null) {
        let dy = y - S.prevPalmY;
        if (Math.abs(dy) < CFG.deadzone) dy = 0;
        // Seperti menyeret konten: tangan naik -> halaman turun
        S.vel += (-dy * innerHeight * CFG.scrollGain - S.vel) * 0.6;
      }
      S.prevPalmY = y;
    } else {
      S.prevPalmY = null;
      S.vel *= 0.88;                           // momentum meredam perlahan
    }
    return mode;
  }

  function draw(h, mode) {
    const w = canvas.width, hh = canvas.height;
    const px = p => [(1 - p.x) * w, p.y * hh];
    const col = COLORS[mode];
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineCap = 'round';
    ctx.lineWidth = 1.5 * DPR; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    BONES.forEach(([i, j]) => { ctx.moveTo(...px(h[i])); ctx.lineTo(...px(h[j])); });
    ctx.stroke();
    ctx.globalAlpha = 1;
    h.forEach((p, i) => {
      const [x, y] = px(p);
      ctx.beginPath();
      ctx.arc(x, y, (TIPS.includes(i) ? 3.6 : 2.2) * DPR, 0, 6.283);
      ctx.fill();
    });
    if (mode === 'pinch') {
      [4, 8].forEach(i => {
        const [x, y] = px(h[i]);
        ctx.beginPath(); ctx.arc(x, y, 8 * DPR, 0, 6.283); ctx.stroke();
      });
    }
  }

  function handle(h, now) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!h) {
      S.pinching = false; S.prevPalmY = null; S.vel *= 0.88;
      setState('none');
      return;
    }
    const mode = analyse(h, now);
    draw(h, mode);
    setState(mode);
  }

  function loop() {
    if (!tracking) return;
    rafId = requestAnimationFrame(loop);
    const now = performance.now();
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const res = landmarker.detectForVideo(video, now);
      handle(res.landmarks?.[0] || null, now);
    }
    applyScroll();
    renderPointer(now);
  }

  // ===== Model, buka, tutup =====
  async function loadModel() {
    const { FilesetResolver, HandLandmarker } = await import(TASKS + '+esm');
    const fileset = await FilesetResolver.forVisionTasks(TASKS + 'wasm');
    const make = delegate => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numHands: 1
    });
    try { landmarker = await make('GPU'); }
    catch { landmarker = await make('CPU'); }
  }

  async function open() {
    if (isOpen) return;
    isOpen = true;
    const my = ++session;
    panel.inert = false;
    panel.classList.add('is-open');
    fab.setAttribute('aria-expanded', 'true');
    fabLabel.textContent = 'Tutup';
    sizeCanvas();
    setState('loading');
    setMsg('Memuat model pelacak tangan…');
    try {
      if (!landmarker) await loadModel();
      if (my !== session) return;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
      if (my !== session) { stream.getTracks().forEach(t => t.stop()); stream = null; return; }
      video.srcObject = stream;
      await video.play();
      if (my !== session) return;
      view.classList.add('is-live');
      setMsg('');
      setState('none');
      lastVideoTime = -1;
      tracking = true;
      loop();
    } catch (e) {
      if (my !== session) return;
      console.error(e);
      setMsg(e && e.name === 'NotAllowedError'
        ? 'Izin kamera ditolak. Izinkan akses kamera di pengaturan browser, lalu coba lagi.'
        : 'Kamera atau model gagal dimuat. Periksa koneksi internet dan pastikan situs memakai HTTPS.');
    }
  }

  function close() {
    if (!isOpen) return;
    isOpen = false; tracking = false; session++;
    cancelAnimationFrame(rafId);
    if (stream) stream.getTracks().forEach(t => t.stop());   // lampu kamera mati
    stream = null; video.srcObject = null;
    view.classList.remove('is-live');
    panel.classList.remove('is-open');
    if (panel.contains(document.activeElement)) fab.focus();
    panel.inert = true;
    fab.setAttribute('aria-expanded', 'false');
    fabLabel.textContent = 'Kontrol gestur';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    S.ptr = null; S.hist = []; S.vel = 0; S.prevPalmY = null; S.pinching = false;
    pointerEl.classList.remove('is-on');
    clearTarget();
    setMsg('');
  }

  fab.addEventListener('click', () => (isOpen ? close() : open()));
  closeBtn.addEventListener('click', close);
  addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen) close(); });
  addEventListener('resize', () => { if (isOpen) sizeCanvas(); });
  // Tab disembunyikan: matikan kamera, jangan merekam di latar belakang
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); });
})();