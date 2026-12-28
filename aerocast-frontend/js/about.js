/*
 * About page: jump-to-section chips, the 3D feature carousel, stat counters and the tools grid
 * (interactive parts adapted from the Prism Flux template).
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Jump-to-section chips */

  document.querySelectorAll('.chips a.chip[href^="#"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const target = document.querySelector(link.getAttribute('href'));
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      history.replaceState(null, '', link.getAttribute('href'));
    });
  });

  /* 3D feature carousel */

  // Card text stays short: the 3D cards have a fixed height.
  const FEATURES = [
    { icon: '🌍', title: 'Planet Pulse', href: 'dashboard.html#pulse', cta: 'Spin the globe',
      text: 'A 3D globe of about 600 cities: the air right now, a weekly time-lapse since 2015, and tomorrow\'s forecast with its accuracy.',
      tech: ['globe.gl', 'WAQI daily'] },
    { icon: '🔮', title: 'Risk forecast', href: 'live.html', cta: 'See the forecast',
      text: 'Three days ahead, each with an 80% likely range, the chance of passing your own limit, and a trust badge for that city.',
      tech: ['Random Forest', 'Calibrated'] },
    { icon: '🧪', title: 'Policy Lab', href: 'dashboard.html#policy', cta: 'Test a measure',
      text: 'Did a measure really clean a city\'s air? The weather is accounted for, and the result is checked against 20 placebo periods.',
      tech: ['Weather-normalised', 'Placebo tests'] },
    { icon: '🏆', title: 'Air League', href: 'index.html#league', cta: 'See the table',
      text: 'Every city plays its own expected air each day: wins, draws and losses, season tables, awards and a team to follow.',
      tech: ['Live matches', 'Since 2023'] },
    { icon: '📡', title: 'Live air quality', href: 'live.html', cta: 'Open live AQI',
      text: 'Search any city, use your location or browse the station map: current AQI, main pollutant, weather and health guidance.',
      tech: ['WAQI API', 'Real time'] },
    { icon: '🎛️', title: 'Predict AQI', href: 'predict.html', cta: 'Try a prediction',
      text: 'Enter pollutant and weather readings and compare what Linear Regression, Decision Tree, Random Forest and Gradient Boosting predict.',
      tech: ['scikit-learn', '4 models'] },
    { icon: '📊', title: 'Data & models', href: 'dashboard.html#data', cta: 'Explore the data',
      text: 'Twelve years of daily data from 95 countries: trends, comparisons, health categories, a report card, CSV export and model results.',
      tech: ['Plotly', 'Chart.js'] },
    { icon: '🌦️', title: 'Weather and air', href: 'dashboard.html#weatherSection', cta: 'View the analysis',
      text: 'How wind, temperature and humidity change pollution levels, measured across more than 740,000 city-days of real data.',
      tech: ['WAQI daily', 'Analysis'] },
    { icon: '💬', title: 'AeroBot', href: 'assistant.html', cta: 'Ask AeroBot',
      text: 'Ask what an AQI level means or what PM2.5 is. Educational only: it never diagnoses or gives medical advice.',
      tech: ['Groq LLM', 'Rule-based fallback'] },
  ];

  const carousel = $('carousel');
  const indicators = $('indicators');
  let current = 0;
  let timer = null;

  if (carousel) {
    FEATURES.forEach((f, i) => {
      const item = document.createElement('div');
      item.className = 'fx-item';
      item.setAttribute('role', 'group');
      item.setAttribute('aria-roledescription', 'slide');
      item.setAttribute('aria-label', `${i + 1} of ${FEATURES.length}: ${f.title}`);
      item.innerHTML = `
        <div class="card-3d">
          <div class="card-number" aria-hidden="true">0${i + 1}</div>
          <div class="card-visual" aria-hidden="true">${f.icon}</div>
          <h3 class="card-title">${f.title}</h3>
          <p class="card-description">${f.text}</p>
          <div class="card-tech">${f.tech.map((t) => `<span class="tech-badge">${t}</span>`).join('')}</div>
          <a class="btn btn-primary btn-sm card-cta" href="${f.href}">${f.cta}</a>
        </div>`;
      // Clicking a side card brings it to the front instead of following its link.
      item.addEventListener('click', (e) => {
        if (i !== current) { e.preventDefault(); go(i); }
      });
      carousel.appendChild(item);

      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'indicator';
      dot.setAttribute('aria-label', `Show ${f.title}`);
      dot.addEventListener('click', () => go(i));
      indicators.appendChild(dot);
    });

    const section = $('features');
    section.addEventListener('mouseenter', stop);
    section.addEventListener('mouseleave', start);
    section.addEventListener('focusin', stop);
    section.addEventListener('focusout', start);
    section.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1); }
    });
    $('prevBtn').addEventListener('click', () => go(current - 1));
    $('nextBtn').addEventListener('click', () => go(current + 1));
    let resizeTimer;
    window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 200); });
    layout();
    start();
  }

  function go(i) {
    current = (i + FEATURES.length) % FEATURES.length;
    layout();
  }

  function start() {
    if (reduce || timer) return;
    timer = setInterval(() => go(current + 1), 5000);
  }

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  function layout() {
    const items = carousel.querySelectorAll('.fx-item');
    const dots = indicators.querySelectorAll('.indicator');
    const w = window.innerWidth;
    const spacing = w <= 768 ? [230, 360, 460] : w <= 1024 ? [320, 500, 620] : [390, 590, 740];
    items.forEach((item, i) => {
      let offset = i - current;
      if (offset > items.length / 2) offset -= items.length;
      if (offset < -items.length / 2) offset += items.length;
      const abs = Math.abs(offset);
      const sign = offset < 0 ? -1 : 1;
      const front = abs === 0;
      let t = 'translate(-50%, -50%) translateZ(-500px) scale(0.5)';
      let opacity = 0;
      let z = 1;
      if (front) { t = 'translate(-50%, -50%) translateZ(0) scale(1)'; opacity = 1; z = 10; }
      else if (abs === 1) { t = `translate(-50%, -50%) translateX(${sign * spacing[0]}px) translateZ(-200px) rotateY(${-sign * 30}deg) scale(0.85)`; opacity = 0.75; z = 5; }
      else if (abs === 2) { t = `translate(-50%, -50%) translateX(${sign * spacing[1]}px) translateZ(-350px) rotateY(${-sign * 40}deg) scale(0.7)`; opacity = 0.45; z = 3; }
      else if (abs === 3) { t = `translate(-50%, -50%) translateX(${sign * spacing[2]}px) translateZ(-450px) rotateY(${-sign * 45}deg) scale(0.6)`; opacity = 0.25; z = 2; }
      item.style.transform = t;
      item.style.opacity = opacity;
      item.style.zIndex = z;
      item.setAttribute('aria-hidden', String(!front));
      // Only the front card's button can be tabbed to.
      item.querySelectorAll('a').forEach((a) => { a.tabIndex = front ? 0 : -1; });
    });
    dots.forEach((d, i) => {
      d.classList.toggle('active', i === current);
      d.setAttribute('aria-current', i === current ? 'true' : 'false');
    });
  }

  /* Counters */

  function countUp(el) {
    const target = parseFloat(el.dataset.target);
    const decimals = Number(el.dataset.decimals || 0);
    const suffix = el.dataset.suffix || '';
    const fmt = (v) => v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
    if (reduce) { el.textContent = fmt(target); return; }
    const duration = 1800;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(target * eased);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  const stats = document.querySelectorAll('.stat-number[data-target]');
  if (stats.length && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          countUp(entry.target);
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.6 });
    stats.forEach((s) => observer.observe(s));
  }

  /* Hexagon tool grid */

  const TOOLS = [
    { name: 'Python', icon: '🐍', role: 'Core language', cat: 'backend' },
    { name: 'Flask', icon: '🧪', role: 'REST API', cat: 'backend' },
    { name: 'SQLite / MySQL', icon: '🗄️', role: 'Logs and live records', cat: 'backend' },
    { name: 'scikit-learn', icon: '🌲', role: 'LR, DT, RF and GB models', cat: 'ml' },
    { name: 'Optuna', icon: '🎯', role: 'Bayesian tuning', cat: 'ml' },
    { name: 'pandas', icon: '🐼', role: 'Data preparation', cat: 'ml' },
    { name: 'NumPy', icon: '🔢', role: 'Numerical work', cat: 'ml' },
    { name: 'Jupyter', icon: '📓', role: 'Experiments', cat: 'ml' },
    { name: 'Joblib', icon: '💾', role: 'Model serving', cat: 'ml' },
    { name: 'Bootstrap', icon: '🧱', role: 'Responsive layout', cat: 'frontend' },
    { name: 'Plotly', icon: '📈', role: 'Interactive charts', cat: 'frontend' },
    { name: 'Chart.js', icon: '📊', role: 'Bar and line charts', cat: 'frontend' },
    { name: 'globe.gl', icon: '🌍', role: 'Planet Pulse globe', cat: 'frontend' },
    { name: 'Leaflet', icon: '🗺️', role: 'Station map', cat: 'frontend' },
    { name: 'WAQI API', icon: '🌐', role: 'Live and daily data', cat: 'data' },
    { name: 'Kaggle', icon: '🗂️', role: 'Training dataset', cat: 'data' },
    { name: 'Open<wbr>Street<wbr>Map', icon: '🧭', role: 'Map tiles', cat: 'data' },
    { name: 'Groq / Claude API', icon: '🤖', role: 'AeroBot answers', cat: 'data' },
    { name: 'Brevo', icon: '✉️', role: 'Contact email', cat: 'data' },
  ];
  const grid = $('skillsGrid');
  const tabs = document.querySelectorAll('.category-tab');

  function showTools(cat) {
    grid.innerHTML = TOOLS.filter((t) => cat === 'all' || t.cat === cat)
      .map((t, i) => `<div class="skill-hexagon" style="animation-delay:${i * 0.06}s">
          <div class="hexagon-inner"><div class="hexagon-content">
            <div class="skill-icon-hex" aria-hidden="true">${t.icon}</div>
            <div class="skill-name-hex">${t.name}</div>
            <div class="skill-role-hex">${t.role}</div>
          </div></div>
        </div>`)
      .join('');
  }

  if (grid) {
    tabs.forEach((tab) => tab.addEventListener('click', () => {
      tabs.forEach((t) => { t.classList.toggle('active', t === tab); t.setAttribute('aria-pressed', String(t === tab)); });
      showTools(tab.dataset.category);
    }));
    showTools('all');
  }
})();
