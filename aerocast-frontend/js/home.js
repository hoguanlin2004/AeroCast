/*
 * Homepage: animations, plus the live widget (nearest station and 3-day forecast) and the model
 * R² bars. If the API is down the page still works, and animations respect reduced motion.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.APP_CONFIG;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* Scroll-triggered reveals */

  document.documentElement.classList.add('reveal-ready');
  const revealEls = document.querySelectorAll('[data-reveal]');
  if (reduce || !('IntersectionObserver' in window)) {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach((el) => io.observe(el));
  }

  /* Scroll progress bar */

  const bar = $('scrollProgress');
  const onScroll = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? window.scrollY / max : 0})`;
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* Rotating headline word */

  const words = ['today', 'tomorrow', 'in 3 days'];   // the forecast covers three days
  const rotator = $('rotator');
  if (!reduce) {
    let w = 0;
    setInterval(() => {
      rotator.classList.add('is-out');
      setTimeout(() => {
        w = (w + 1) % words.length;
        rotator.textContent = words[w];
        rotator.classList.remove('is-out');
      }, 350);
    }, 2600);
  }

  /* Floating particles in the hero */

  if (!reduce) {
    const box = $('particles');
    for (let i = 0; i < 18; i++) {
      const p = document.createElement('span');
      p.style.left = Math.random() * 100 + '%';
      p.style.top = Math.random() * 100 + '%';
      p.style.animationDelay = Math.random() * 18 + 's';
      p.style.animationDuration = 16 + Math.random() * 10 + 's';
      box.appendChild(p);
    }
  }

  /* 3D tilt and cursor spotlight on cards */

  if (finePointer && !reduce) {
    document.querySelectorAll('.tilt').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        card.style.setProperty('--mx', `${x * 100}%`);
        card.style.setProperty('--my', `${y * 100}%`);
        card.style.setProperty('--rx', `${(0.5 - y) * 7}deg`);
        card.style.setProperty('--ry', `${(x - 0.5) * 9}deg`);
      });
      card.addEventListener('pointerleave', () => {
        card.style.setProperty('--rx', '0deg');
        card.style.setProperty('--ry', '0deg');
      });
    });
  }

  /* Counters */

  function countUp(el) {
    const target = parseFloat(el.dataset.count);
    const decimals = Number(el.dataset.decimals || 0);
    const suffix = el.dataset.suffix || '';
    const fmt = (v) => v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
    if (reduce) { el.textContent = fmt(target); return; }
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / 1800);
      el.textContent = fmt(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  const counters = document.querySelectorAll('[data-count]');
  if ('IntersectionObserver' in window) {
    const co = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) { countUp(entry.target); co.unobserve(entry.target); }
      });
    }, { threshold: 0.6 });
    counters.forEach((c) => co.observe(c));
  }

  /* Pipeline line draws when the section scrolls in */

  const pipeline = $('pipeline');
  if ('IntersectionObserver' in window && !reduce) {
    const po = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) { pipeline.classList.add('is-drawn'); po.disconnect(); }
    }, { threshold: 0.4 });
    po.observe(pipeline);
  } else {
    pipeline.classList.add('is-drawn');
  }

  /* Live widget: the station nearest the visitor (position rounded to about 1 km, sent only to
     AeroCast's API). Without a position, it shows the last city searched on the Live page. */

  const lastCity = AQI.load('aerocast.lastCity');
  const fallbackCity = lastCity || cfg.DEFAULT_CITY;
  const fallbackName = lastCity ? 'your last searched city' : cfg.DEFAULT_CITY;
  const widget = $('liveWidget');
  const bodyHTML = $('lwBody').innerHTML;   // put back if an earlier load replaced it with an error
  let request = 0;                           // the newest load wins (the position can arrive mid-load)

  function animateNumber(el, to) {
    if (reduce) { el.textContent = Math.round(to); return; }
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / 1200);
      el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function setNote(text) {
    $('lwNote').textContent = text || '';
    $('lwNote').hidden = !text;
  }

  // here = the reading is for the visitor's own position
  async function loadLive(params, here) {
    const id = ++request;
    try {
      const d = await API.live(params);
      if (id !== request) return;
      if (!$('lwNumber')) $('lwBody').innerHTML = bodyHTML;
      const band = AQI.bandFor(d.aqi);
      widget.style.setProperty('--band', band.color);
      widget.style.setProperty('--tint', band.tint);
      $('lwCity').textContent = d.city;
      animateNumber($('lwNumber'), d.aqi);
      $('lwBand').innerHTML = `<span class="dot" style="background:${band.color}"></span><span>${AQI.esc(band.name)}</span>`;
      const updated = d.time ? 'Updated ' + AQI.fmtTime(d.time) : '';
      $('lwUpdated').textContent = here ? ['Nearest station to you', updated].filter(Boolean).join(' · ') : updated;
      AQI.setRibbon($('lwRibbon'), d.aqi);
      // "Open the full reading" opens this same station on the Live page.
      $('lwLink').href = 'live.html?city=' + encodeURIComponent(d.uid != null ? '@' + d.uid : params.city);
      widget.classList.add('is-loaded');
      loadForecast(params, id);
    } catch (e) {
      if (id !== request) return;
      if (here) {   // no reading for this position: show the usual city instead
        setNote(`There's no reading for your location right now, so this shows ${fallbackName}.`);
        loadLive({ city: fallbackCity }, false);
        return;
      }
      $('lwCity').textContent = params.city;
      $('lwBody').innerHTML = `<p class="lw-error">${AQI.esc(e.message || 'Live data is not available right now.')}</p>`;
    }
  }

  async function loadForecast(params, id) {
    const box = $('lwForecast');
    try {
      const f = await API.forecast(params);
      if (id !== request) return;
      box.innerHTML = f.days.map((d) => {
        const b = AQI.bandFor(d.aqi);
        const label = AQI.dayLabel(d.date);
        return `<div class="lw-day" style="--day-color:${b.color}">
          <span class="lw-day-label">${AQI.esc(label)}</span>
          <span class="lw-day-value">${Math.round(d.aqi)}</span>
          <span class="lw-day-band">${AQI.esc(b.short)}</span>
        </div>`;
      }).join('');
    } catch (e) {
      if (id === request) box.innerHTML = '';
    }
  }

  // 'granted', 'prompt' or 'denied'. Browsers without the Permissions API count as 'prompt'.
  async function locationPermission() {
    try {
      return (await navigator.permissions.query({ name: 'geolocation' })).state;
    } catch (e) {
      return 'prompt';
    }
  }

  async function startLiveWidget() {
    const state = navigator.geolocation ? await locationPermission() : 'unsupported';
    if (state === 'denied' || state === 'unsupported') {
      loadLive({ city: fallbackCity }, false);
      setNote(state === 'denied'
        ? `Location access is blocked, so this shows ${fallbackName}. Allow it in your browser's site settings to see the air where you are.`
        : `This browser can't share your location, so this shows ${fallbackName}.`);
      return;
    }
    if (state === 'granted') $('lwCity').textContent = 'Finding your nearest station…';
    else loadLive({ city: fallbackCity }, false);   // something to read while the browser asks
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNote('');
        // Two decimals (about 1 km) is enough to find the nearest station.
        loadLive({ lat: pos.coords.latitude.toFixed(2), lng: pos.coords.longitude.toFixed(2) }, true);
      },
      (err) => {
        if (state === 'granted') loadLive({ city: fallbackCity }, false);
        setNote(err.code === 1
          ? `Location access is blocked, so this shows ${fallbackName}. Allow it in your browser's site settings to see the air where you are.`
          : `Your location isn't available right now, so this shows ${fallbackName}.`);
      },
      // a position up to 10 minutes old is fine, and city-level accuracy is all that's needed
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 }
    );
  }

  startLiveWidget();

  /* My places strip (up to 4 saved places, live AQI) */

  async function renderPlaces() {
    const box = $('homePlaces');
    if (!box || !window.Places) return;
    const items = Places.list().slice(0, 4);
    if (!items.length) {
      box.innerHTML = `<div class="hp-empty">
        <span class="hp-empty-icon" aria-hidden="true">⭐</span>
        <div>
          <strong>Keep an eye on the places you care about.</strong>
          <p class="mb-0">Save home, work or family on the Live page or the map, and their air quality appears here every time you visit.</p>
        </div>
        <a class="btn btn-primary btn-sm" href="places.html">Add a place</a>
      </div>`;
      return;
    }
    box.innerHTML = items.map((p, i) => `<a class="hp-card is-loading" id="hp-${i}" href="live.html?city=${encodeURIComponent(p.query)}">
        <span class="hp-name">${AQI.esc(p.name)}</span>
        <span class="hp-number">··</span>
        <span class="hp-band">Loading</span>
      </a>`).join('');
    items.forEach(async (p, i) => {
      const card = $('hp-' + i);
      try {
        const d = await API.live({ city: p.query });
        const b = AQI.bandFor(d.aqi);
        card.classList.remove('is-loading');
        card.style.setProperty('--band', b.color);
        card.querySelector('.hp-name').textContent = d.city;
        card.querySelector('.hp-band').textContent = b.name;
        animateNumber(card.querySelector('.hp-number'), d.aqi);
      } catch (e) {
        card.classList.remove('is-loading');
        card.querySelector('.hp-number').textContent = '–';
        card.querySelector('.hp-band').textContent = 'Unavailable';
      }
    });
  }
  renderPlaces();
  window.addEventListener('places:change', renderPlaces);

  /* Interactive AQI guide */

  const scale = $('guideScale');
  const panel = $('guidePanel');
  scale.innerHTML = AQI.BANDS.map((b, i) => `
    <button class="guide-seg" type="button" role="tab" id="guide-${b.key}" aria-controls="guidePanel"
            aria-selected="false" style="--seg:${b.color}" data-i="${i}">
      <span class="guide-range">${b.lo === 0 ? 0 : b.lo + 1}&ndash;${b.hi}</span>
      <span class="guide-name">${b.short}</span>
    </button>`).join('');

  function pick(i) {
    const b = AQI.BANDS[i];
    scale.querySelectorAll('.guide-seg').forEach((s, j) => {
      s.classList.toggle('active', j === i);
      s.setAttribute('aria-selected', String(j === i));
      s.tabIndex = j === i ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', `guide-${b.key}`);
    panel.style.setProperty('--seg', b.color);
    panel.style.setProperty('--tint', b.tint);
    panel.innerHTML = `
      <div class="guide-head">
        <span class="guide-big">${b.lo === 0 ? 0 : b.lo + 1}&ndash;${b.hi}</span>
        <span class="guide-title">${b.name}</span>
      </div>
      <dl class="guidance">${AQI.guidanceHTML(b)}</dl>`;
    panel.classList.remove('flash');
    void panel.offsetWidth;
    panel.classList.add('flash');
  }
  scale.addEventListener('click', (e) => {
    const seg = e.target.closest('.guide-seg');
    if (seg) pick(Number(seg.dataset.i));
  });
  scale.addEventListener('keydown', (e) => {
    const cur = [...scale.children].findIndex((s) => s.classList.contains('active'));
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (cur + 1) % AQI.BANDS.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur - 1 + AQI.BANDS.length) % AQI.BANDS.length;
    if (next !== null) { e.preventDefault(); pick(next); scale.children[next].focus(); }
  });
  pick(1);

  /* Model R² bars (real results, fallback to the published ones) */

  const FALLBACK_MODELS = [
    { model: 'Linear Regression', mae: 9.47, r2: 0.8933 },
    { model: 'Decision Tree', mae: 6.531, r2: 0.9232 },
    { model: 'Random Forest', mae: 5.956, r2: 0.936 },
    { model: 'Gradient Boosting', mae: 5.897, r2: 0.9402 },
  ];

  function drawModels(rows) {
    const best = rows.reduce((a, b) => (b.r2 > a.r2 ? b : a));
    $('modelBarsBody').innerHTML = rows.map((r) => `
      <div class="mb-row${r === best ? ' is-best' : ''}">
        <div class="mb-label">
          <span>${AQI.esc(r.model)}${r === best ? '<span class="best-tag">Best</span>' : ''}</span>
          <span class="mb-value">${r.r2.toFixed(3)}</span>
        </div>
        <div class="mb-track"><span class="mb-fill" style="--w:${(r.r2 * 100).toFixed(1)}%"></span></div>
        <div class="mb-sub">Average error ${r.mae.toFixed(2)} AQI points</div>
      </div>`).join('');
    const box = $('modelBars');
    if (reduce || !('IntersectionObserver' in window)) { box.classList.add('is-filled'); return; }
    const mo = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) { box.classList.add('is-filled'); mo.disconnect(); }
    }, { threshold: 0.4 });
    mo.observe(box);
  }

  API.dashModels().then(drawModels).catch(() => drawModels(FALLBACK_MODELS));
})();
