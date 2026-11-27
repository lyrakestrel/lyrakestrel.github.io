(() => {
  'use strict';

  const d = document;
  const root = d.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (x) => x * x * (3 - 2 * x);

  // Low-end tier: few cores or little memory start in "lite"; a measured frame rate under 45 drops into it later.
  let lite = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  const liteHooks = [];
  const goLite = () => {
    if (lite && root.classList.contains('lite')) return;
    lite = true;
    root.classList.add('lite');
    liteHooks.forEach((f) => f());
  };
  if (lite) root.classList.add('lite');

  let vw = innerWidth;
  let vh = innerHeight;
  let lenis = null;

  // ---------- one rAF loop ----------
  // Runs only while something needs it (smooth scroll in flight, petals on screen, trailer playing),
  // then sleeps until the next scroll, wheel, touch or resize.
  const tasks = [];
  let rafId = 0;
  let last = 0;
  let awakeUntil = 0;
  const frame = (t) => {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    let alive = t < awakeUntil;
    if (lenis) {
      lenis.raf(t);
      if (lenis.isScrolling) alive = true;
    }
    const y = scrollY;
    for (const task of tasks) if (task(t, dt, y)) alive = true;
    if (alive && !d.hidden) rafId = requestAnimationFrame(frame);
    else { rafId = 0; last = 0; }
  };
  const wake = (ms = 250) => {
    awakeUntil = Math.max(awakeUntil, performance.now() + ms);
    if (!rafId && !d.hidden) rafId = requestAnimationFrame(frame);
  };
  addEventListener('scroll', () => wake(), { passive: true });
  addEventListener('wheel', () => wake(500), { passive: true });
  addEventListener('touchmove', () => wake(500), { passive: true });
  d.addEventListener('visibilitychange', () => { if (!d.hidden) wake(); });

  // ---------- opening: pixel petals ----------
  const open = d.querySelector('.open');
  const canvas = open.querySelector('.petals');
  const ctx = canvas.getContext('2d');
  const COLORS = ['#f4a6c6', '#e98ab2', '#fbd3e3'];
  let petals = [];
  let cw = 0, ch = 0;
  let openVisible = true;
  let speed = 1;       // time multiplier; the trailer's playback rate drives it while the trailer plays
  let gust = 0;        // extra speed from scrolling down
  let covered = false; // the trailer card fills the screen, so petals are hidden behind it
  const pointer = { x: -999, y: -999 };

  // Petals come off the blossom (the avatar, drawn large in the opening) and drift down-left.
  const bloomEl = open.querySelector('.bloom');
  const bloom = { x: 0, y: 0, r: 100 };
  const unit = () => (vw < 760 ? 1 : 1.25);
  const spawn = (anywhere) => {
    const z = Math.random();
    const a = Math.random() * 6.283, rr = Math.sqrt(Math.random()) * bloom.r * 0.55;
    const s = Math.round((z > 0.75 ? 5 : z > 0.35 ? 4 : 3) * unit());
    return {
      x: anywhere ? Math.random() * cw : bloom.x + Math.cos(a) * rr,
      y: anywhere ? Math.random() * ch : bloom.y + Math.sin(a) * rr * 0.8,
      s,
      a: 0.3 + z * 0.65,
      life: anywhere ? 1 : 0,
      vy: 10 + z * 22,
      vx: -(5 + z * 12),
      ph: Math.random() * 6.283,
      f: 0.6 + Math.random() * 0.9,
      c: COLORS[(Math.random() * COLORS.length) | 0],
      px: 0, py: 0,
    };
  };
  const count = () => (lite || reduce ? 26 : vw < 760 ? 34 : 64);
  const sizeCanvas = () => {
    const r = open.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, lite ? 1 : 1.5);
    cw = r.width; ch = r.height;
    const b = bloomEl.getBoundingClientRect();
    bloom.x = b.left - r.left + b.width / 2; bloom.y = b.top - r.top + b.height / 2; bloom.r = b.width / 2;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    const n = count();
    while (petals.length < n) petals.push(spawn(true));
    petals.length = n;
  };
  // A petal is four "pixels" on a grid; it flutters by swapping between two shapes, like a sprite.
  const drawPetal = (p, t) => {
    const s = p.s;
    const x = Math.round(p.x / s) * s;
    const y = Math.round(p.y / s) * s;
    const flip = Math.sin(t * 0.004 * p.f + p.ph) > 0;
    const alpha = p.a * p.life;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.c;
    if (flip) {
      ctx.fillRect(x, y, s * 2, s);
      ctx.fillRect(x, y + s, s, s);
    } else {
      ctx.fillRect(x + s, y, s, s * 2);
      ctx.fillRect(x, y + s, s, s);
    }
    ctx.globalAlpha = alpha * 0.55;
    ctx.fillStyle = '#fff1f6';
    ctx.fillRect(flip ? x : x + s, y, s, s);
  };
  const drawAll = (t) => {
    ctx.clearRect(0, 0, cw, ch);
    for (const p of petals) drawPetal(p, t);
    ctx.globalAlpha = 1;
  };
  let fpsFrames = 0, fpsTime = 0, fpsStart = 0;
  const petalTask = (t, dt) => {
    if (!openVisible || covered || reduce || lite) return false;
    // measure frame rate between 1 s and 3 s after the petals start; under 45 fps goes lite
    if (!fpsStart) fpsStart = t;
    const age = t - fpsStart;
    if (age > 1000 && age < 3000 && dt > 0) { fpsFrames++; fpsTime += dt; }
    else if (age >= 3000 && fpsFrames > 20) {
      if (fpsFrames / fpsTime < 45) { goLite(); return false; }
      fpsFrames = -1e9;
    }
    gust *= Math.pow(0.08, dt);
    const k = (speed + gust) * dt;
    for (const p of petals) {
      if (p.life < 1) p.life = Math.min(1, p.life + dt * 0.9);
      p.y += p.vy * k;
      p.x += (p.vx + Math.sin(t * 0.0006 * p.f + p.ph) * 9) * k;
      if (!coarse) {
        const dx = p.x - pointer.x, dy = p.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 12000) {
          const push = (1 - d2 / 12000) * 90 * dt;
          const inv = 1 / Math.sqrt(d2 + 1);
          p.px += dx * inv * push; p.py += dy * inv * push;
        }
        p.px *= Math.pow(0.04, dt); p.py *= Math.pow(0.04, dt);
        p.x += p.px; p.y += p.py;
      }
      if (p.y > ch + 12 || p.x < -14) Object.assign(p, spawn(false));
    }
    drawAll(t);
    return true;
  };
  tasks.push(petalTask);

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { openVisible = e.isIntersecting; if (openVisible) wake(); }).observe(open);
  }
  if (!coarse) {
    open.addEventListener('pointermove', (e) => {
      const r = open.getBoundingClientRect();
      pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
    }, { passive: true });
    open.addEventListener('pointerleave', () => { pointer.x = pointer.y = -999; });
  }
  liteHooks.push(() => { sizeCanvas(); drawAll(performance.now()); });

  // Opening copy drifts up and fades as the page scrolls away (transform and opacity only).
  const copy = open.querySelector('.open-copy');
  let lastY = -1;
  tasks.push((t, dt, y) => {
    if (y === lastY) return false;
    if (lastY >= 0 && y > lastY && openVisible) gust = Math.min(6, gust + (y - lastY) * 0.02);
    lastY = y;
    if (y > vh * 1.2 || reduce) return false;
    copy.style.transform = `translate3d(0, ${(y * -0.18).toFixed(1)}px, 0)`;
    copy.style.opacity = String(clamp(1 - y / (vh * 0.7)));
    return false;
  });

  // ---------- opening: trailer ----------
  // media/trailer.mp4 is probed; when it exists the card fades in small and grows to fill the screen
  // as the trailer plays. Scrolling down while it plays fast-forwards it (up to 4x) instead of moving
  // the page; once it has ended, been skipped or paused, the page scrolls normally.
  const card = open.querySelector('.card');
  const video = card.querySelector('video');
  const scrim = card.querySelector('.card-scrim');
  const playBtn = open.querySelector('.c-play');
  const soundBtn = open.querySelector('.c-sound');
  const skipBtn = open.querySelector('.c-skip');
  const timeEl = open.querySelector('.c-time');
  const rateEl = open.querySelector('.c-rate');
  const fill = open.querySelector('.c-fill');
  const MAX_RATE = 4;
  const restLabel = coarse ? 'swipe up to fast-forward' : 'scroll to fast-forward';
  rateEl.textContent = restLabel;
  let hasTrailer = false, done = false, rate = 1, s0 = 0.5, coverFull = false, shownSec = -1, wasHolding = false;

  const layoutCard = () => {
    const mobile = vw < 760;
    const gut = parseFloat(getComputedStyle(root).getPropertyValue('--gut')) || 16;
    let w, h;
    if (mobile) { w = vw; h = vw * 9 / 16; coverFull = false; }
    else if (vw / vh > 16 / 9) { w = vw; h = vw * 9 / 16; coverFull = true; }
    else { h = vh; w = vh * 16 / 9; coverFull = true; }
    card.style.width = `${Math.ceil(w)}px`;
    card.style.height = `${Math.ceil(h)}px`;
    const startW = mobile ? vw - gut * 2 : Math.min(vw * 0.44, 820);
    s0 = startW / w;
  };
  const isPlaying = () => hasTrailer && !video.paused && !video.ended;
  const setProgress = (p) => {
    const e = reduce ? 1 : smooth(clamp(p));
    const s = s0 + (1 - s0) * e;
    // at the start the card sits a little above centre; it settles to centre as it grows
    const lift = (1 - e) * -6;
    card.style.transform = `translate(-50%, calc(-50% + ${lift}vh)) scale(${s.toFixed(4)})`;
    scrim.style.opacity = String(clamp((e - 0.45) / 0.45));
    fill.style.transform = `scaleX(${clamp(p).toFixed(4)})`;
    covered = coverFull && e > 0.995;
  };
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const syncPlay = () => {
    const playing = isPlaying();
    playBtn.classList.toggle('paused', !playing);
    playBtn.setAttribute('aria-label', playing ? 'Pause trailer' : 'Play trailer');
  };
  const setRate = (r) => {
    rate = clamp(r, 1, MAX_RATE);
    if (hasTrailer) video.playbackRate = rate;
    const fast = rate > 1.05;
    rateEl.classList.toggle('fast', fast);
    rateEl.textContent = fast ? `${rate.toFixed(1)}x` : restLabel;
  };
  const finish = () => { done = true; open.classList.add('done'); setRate(1); syncPlay(); };
  const play = () => {
    if (video.ended) video.currentTime = 0;
    done = false; open.classList.remove('done');
    video.play().then(syncPlay, syncPlay);
    wake();
  };
  const pause = () => { video.pause(); setRate(1); syncPlay(); };
  const holding = () => hasTrailer && !reduce && !done && isPlaying() && scrollY < 4;

  tasks.push((t, dt) => {
    if (!hasTrailer) return false;
    if (rate > 1) setRate(rate + (1 - rate) * Math.min(1, dt * 1.5));
    speed = rate;
    if (video.duration) {
      setProgress(video.currentTime / video.duration);
      const sec = Math.floor(video.currentTime);
      if (sec !== shownSec) { shownSec = sec; timeEl.textContent = `${fmt(video.currentTime)} / ${fmt(video.duration)}`; }
    }
    const h = holding();
    if (h !== wasHolding) {
      wasHolding = h;
      if (lenis) (h ? lenis.stop() : lenis.start());
    }
    if (isPlaying() && open.getBoundingClientRect().bottom < vh * 0.5) pause();
    return isPlaying();
  });

  const fastForward = (amount) => { setRate(rate + amount); wake(); };
  addEventListener('wheel', (e) => {
    if (e.deltaY > 0 && holding()) { e.preventDefault(); fastForward(Math.min(1, e.deltaY / 100) * 0.45); }
  }, { passive: false });
  let touchY = null;
  addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (touchY === null) return;
    const y = e.touches[0].clientY;
    const dy = touchY - y;
    touchY = y;
    if (dy > 0 && holding()) { e.preventDefault(); fastForward(Math.min(1, dy / 40) * 0.45); }
  }, { passive: false });
  addEventListener('keydown', (e) => {
    if (['ArrowDown', 'PageDown', ' ', 'End'].includes(e.key) && holding() && !e.target.closest('button, a, input, textarea')) {
      e.preventDefault(); fastForward(0.8);
    }
  });

  playBtn.addEventListener('click', () => (isPlaying() ? pause() : play()));
  soundBtn.addEventListener('click', () => {
    const on = soundBtn.getAttribute('aria-pressed') !== 'true';
    soundBtn.setAttribute('aria-pressed', String(on));
    soundBtn.setAttribute('aria-label', on ? 'Sound off' : 'Sound on');
    video.muted = !on;
  });
  skipBtn.addEventListener('click', () => {
    pause(); finish();
    goTo(d.getElementById('about'));
  });
  video.addEventListener('ended', finish);
  ['play', 'pause', 'seeked'].forEach((ev) => video.addEventListener(ev, () => { syncPlay(); wake(); }));

  const exists = (url) => fetch(url, { method: 'HEAD', cache: 'no-cache' })
    .then((r) => r.ok && !/text\/html/.test(r.headers.get('content-type') || ''))
    .catch(() => false);

  layoutCard();
  setProgress(0);
  exists('media/trailer.mp4').then((ok) => {
    if (!ok) return;
    video.preload = 'auto';
    video.src = 'media/trailer.mp4';
    video.addEventListener('loadedmetadata', () => {
      hasTrailer = true;
      open.classList.add('has-trailer');
      timeEl.textContent = `0:00 / ${fmt(video.duration)}`;
      setProgress(0);
      if (reduce) { syncPlay(); return; }
      play();
    }, { once: true });
    video.addEventListener('error', () => { hasTrailer = false; open.classList.remove('has-trailer'); }, { once: true });
  });

  // ---------- about: words light up as they pass the lower third of the screen ----------
  const words = [];
  d.querySelectorAll('[data-words]').forEach((el) => {
    const parts = el.textContent.split(/(\s+)/);
    el.textContent = '';
    parts.forEach((part) => {
      if (!part) return;
      if (!part.trim()) { el.appendChild(d.createTextNode(part)); return; }
      const s = d.createElement('span');
      s.className = 'w';
      s.textContent = part;
      el.appendChild(s);
      words.push({ el: s, top: 0, on: false });
    });
  });
  const measureWords = () => {
    for (const w of words) w.top = w.el.getBoundingClientRect().top + scrollY;
  };
  let wordsY = -1;
  tasks.push((t, dt, y) => {
    if (y === wordsY) return false;
    wordsY = y;
    const line = y + vh * 0.72;
    for (const w of words) {
      const on = reduce || w.top < line;
      if (on !== w.on) { w.on = on; w.el.classList.toggle('on', on); }
    }
    return false;
  });

  // ---------- work: each slot appears only when its file exists ----------
  const work = d.getElementById('work');
  const pieces = [...work.querySelectorAll('.piece')];
  const playIO = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const v = e.target.querySelector('video');
      if (e.isIntersecting) {
        if (!v.src) { v.src = v.dataset.src; v.load(); }
        if (!reduce) v.play().catch(() => {});
      } else if (v.src) v.pause();
    });
  }, { rootMargin: '200px 0px', threshold: 0 }) : null;

  // Probe each kind in order (cinematic-1, -2, ...) and stop at the first missing number, so an empty
  // folder costs one request per kind.
  const kinds = [...new Set(pieces.map((li) => li.dataset.kind))];
  const probeKind = async (kind) => {
    const out = [];
    for (const li of pieces.filter((p) => p.dataset.kind === kind)) {
      const ok = await exists(li.dataset.src);
      out.push([li, ok]);
      if (!ok) break;
    }
    return out;
  };
  Promise.all(kinds.map(probeKind)).then((lists) => {
    const seen = new Map(lists.flat());
    const found = pieces.map((li) => [li, !!seen.get(li)]);
    const live = found.filter(([, ok]) => ok).map(([li]) => li);
    found.forEach(([li, ok]) => { if (!ok) li.remove(); });
    if (!live.length) return;
    work.classList.add('has-work');
    live.forEach((li, i) => {
      if (i % 3 !== 0) li.classList.add('alt');
      if (i % 3 === 2) li.classList.add('right');
      const fig = d.createElement('figure');
      fig.className = 'piece-fig';
      fig.style.margin = '0';
      const frameEl = d.createElement('div');
      frameEl.className = 'frame';
      const v = d.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'none';
      v.dataset.src = li.dataset.src;
      const title = (li.dataset.title || '').trim();
      v.setAttribute('aria-label', title ? `${li.dataset.kind}: ${title}` : li.dataset.kind);
      const snd = d.createElement('button');
      snd.type = 'button';
      snd.className = 'c-btn';
      snd.textContent = 'Sound on';
      snd.setAttribute('aria-pressed', 'false');
      snd.addEventListener('click', () => {
        const on = v.muted;
        // only one piece plays sound at a time
        work.querySelectorAll('video').forEach((o) => { o.muted = true; });
        work.querySelectorAll('.frame .c-btn').forEach((b) => { b.textContent = 'Sound on'; b.setAttribute('aria-pressed', 'false'); });
        v.muted = !on;
        if (on) { v.play().catch(() => {}); snd.textContent = 'Sound off'; snd.setAttribute('aria-pressed', 'true'); }
      });
      frameEl.append(v, snd);
      const cap = d.createElement('figcaption');
      const kind = d.createElement('span');
      kind.textContent = li.dataset.kind;
      cap.append(kind);
      if (title) { const st = d.createElement('strong'); st.textContent = title; cap.prepend(st); }
      fig.append(frameEl, cap);
      li.append(fig);
      li.hidden = false;
      if (playIO) playIO.observe(li);
      else { v.src = v.dataset.src; v.controls = true; }
    });
    measureWords();
  });

  // ---------- contact: copy the Discord username ----------
  const said = d.querySelector('.copied-msg');
  d.querySelectorAll('[data-copy]').forEach((btn) => {
    const label = btn.querySelector('span');
    let timer = 0;
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
        const ta = d.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        d.body.append(ta); ta.select();
        try { ok = d.execCommand('copy'); } catch (__) { ok = false; }
        ta.remove();
      }
      label.textContent = ok ? 'Copied' : 'Press Ctrl+C';
      btn.classList.toggle('ok', ok);
      said.textContent = ok ? `Copied ${text}` : '';
      clearTimeout(timer);
      timer = setTimeout(() => { label.textContent = 'Copy'; btn.classList.remove('ok'); }, 1800);
    });
  });

  d.querySelectorAll('.year').forEach((el) => { el.textContent = String(new Date().getFullYear()); });

  // ---------- in-page links ----------
  function goTo(target) {
    if (!target) return;
    if (lenis) lenis.scrollTo(target, { duration: 1.2 });
    else target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
    target.focus?.({ preventScroll: true });
    wake(1500);
  }
  d.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href').slice(1);
    const target = id ? d.getElementById(id) : null;
    if (!target) return;
    e.preventDefault();
    if (holding()) { pause(); finish(); }
    goTo(target);
    history.replaceState(null, '', id === 'top' ? location.pathname : `#${id}`);
  });

  // ---------- size ----------
  const onResize = () => {
    vw = innerWidth; vh = innerHeight;
    sizeCanvas();
    layoutCard();
    if (hasTrailer && video.duration) setProgress(video.currentTime / video.duration);
    else setProgress(0);
    measureWords();
    wordsY = -1;
    if (reduce || lite) drawAll(performance.now());
    wake();
  };
  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(onResize, 120); });
  onResize();
  if (d.fonts && d.fonts.ready) d.fonts.ready.then(() => { measureWords(); wordsY = -1; wake(); });

  // ---------- smooth scroll, loaded after first paint, skipped on lite / reduced motion ----------
  const loadLenis = () => {
    if (lite || reduce || coarse) return;
    const s = d.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/lenis@1.1.20/dist/lenis.min.js';
    s.async = true;
    s.onload = () => {
      if (lite || !window.Lenis) return;
      lenis = new window.Lenis({ autoRaf: false, lerp: 0.11, wheelMultiplier: 0.95 });
      if (holding()) { lenis.stop(); wasHolding = true; }
      wake();
    };
    d.head.append(s);
  };
  liteHooks.push(() => { if (lenis) { lenis.destroy(); lenis = null; } });
  addEventListener('load', () => {
    ('requestIdleCallback' in window ? requestIdleCallback : setTimeout)(loadLenis, { timeout: 1500 });
  });
})();
