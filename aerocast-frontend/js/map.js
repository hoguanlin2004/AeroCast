/*
 * Live air quality map (Leaflet). Markers are reused between refreshes (keyed by station uid), so
 * panning doesn't flicker. map.html?lat=..&lng=..&uid=.. opens centred on a station.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.APP_CONFIG;
  const params = new URLSearchParams(location.search);
  const POLLUTANTS = [['pm25', 'PM2.5'], ['pm10', 'PM10'], ['o3', 'O₃'], ['no2', 'NO₂'], ['so2', 'SO₂'], ['co', 'CO']];

  if (!window.L) {
    $('mapStatus').textContent = 'The map library could not load. Check your internet connection.';
    return;
  }

  const map = L.map('map', { zoomControl: false, worldCopyJump: true, minZoom: 2 }).setView([15, 100], 4);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  // Standard OpenStreetMap tiles (no API key), darkened with a CSS filter (.dark-tiles in app.css)
  // so they match the site. Low-traffic use with attribution follows the OSM tile usage policy.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'dark-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors | Air quality: <a href="https://aqicn.org" target="_blank" rel="noopener">WAQI</a>',
  }).addTo(map);

  // Cluster nearby stations into bubbles (average AQI and station count) when zoomed out.
  const layer = L.markerClusterGroup
    ? L.markerClusterGroup({
      maxClusterRadius: 55,
      disableClusteringAtZoom: 11,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      chunkedLoading: true,
      iconCreateFunction(cluster) {
        const children = cluster.getAllChildMarkers();
        const avg = Math.round(children.reduce((s, m) => s + m.options.aqi, 0) / children.length);
        const size = children.length < 10 ? 40 : children.length < 100 ? 48 : 56;
        return L.divIcon({
          className: 'aq-icon',
          html: `<span class="aq-cluster" style="--c:${AQI.bandFor(avg).color};--s:${size}px">
              <b>${avg}</b><small>${children.length}</small></span>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
      },
    })
    : L.layerGroup(); // if the cluster plugin didn't load, plain markers still work
  layer.addTo(map);

  /* Legend */

  $('mapLegend').innerHTML = AQI.BANDS.map((b) =>
    `<span class="legend-item"><span class="legend-swatch" style="background:${b.color}"></span>${b.short}</span>`
  ).join('') + '<span class="legend-hint">Bubbles group nearby stations: average AQI and how many. Zoom in to split them.</span>';

  /* Stations */

  const markers = new Map(); // uid -> L.marker
  let selectedUid = null;
  let requestId = 0;
  let timer = null;

  function icon(aqi, selected) {
    const b = AQI.bandFor(aqi);
    return L.divIcon({
      className: 'aq-icon',
      html: `<span class="aq-m${selected ? ' is-selected' : ''}" style="--c:${b.color}">${aqi}</span>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });
  }

  async function loadStations() {
    const id = ++requestId;
    const b = map.getBounds();
    const bounds = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((v) => v.toFixed(3)).join(',');
    $('mapStatus').textContent = 'Updating…';
    try {
      const d = await API.map({ bounds });
      if (id !== requestId) return; // a newer request has started
      const seen = new Set();
      d.stations.forEach((s) => {
        const key = String(s.uid);
        seen.add(key);
        let m = markers.get(key);
        if (m) {
          if (m.options.aqi !== s.aqi) {
            m.options.aqi = s.aqi;
            m.setIcon(icon(s.aqi, key === selectedUid));
            if (layer.refreshClusters) layer.refreshClusters(m);
          }
          return;
        }
        m = L.marker([s.lat, s.lng], { icon: icon(s.aqi, key === selectedUid), title: `${s.name}: AQI ${s.aqi}`, keyboard: true, aqi: s.aqi, riseOnHover: true });
        m.bindTooltip(`<strong>${AQI.esc(s.name)}</strong><br>AQI ${s.aqi} &middot; ${AQI.bandFor(s.aqi).name}`, { direction: 'top', offset: [0, -14], className: 'aq-tip' });
        m.on('click', () => select(key, [s.lat, s.lng]));
        layer.addLayer(m);
        markers.set(key, m);
      });
      markers.forEach((m, key) => {
        if (!seen.has(key) && key !== selectedUid) { layer.removeLayer(m); markers.delete(key); }
      });
      $('mapStatus').textContent = d.stations.length
        ? `${d.stations.length} station${d.stations.length === 1 ? '' : 's'} in view`
        : 'No stations in this area. Zoom out or move the map.';
    } catch (e) {
      if (id === requestId) $('mapStatus').textContent = e.message || 'Stations could not be loaded.';
    }
  }

  map.on('moveend', () => {
    clearTimeout(timer);
    timer = setTimeout(loadStations, 350);
  });

  /* Station details panel */

  const panel = $('mapPanel');
  const body = $('mapPanelBody');
  let panelRequest = 0;
  let currentReading = null;
  let syncSave = null;

  function highlight(uid) {
    if (selectedUid && markers.get(selectedUid)) {
      const prev = markers.get(selectedUid);
      prev.setIcon(icon(prev.options.aqi, false));
    }
    selectedUid = uid;
    const m = markers.get(uid);
    if (m) { m.setIcon(icon(m.options.aqi, true)); m.setZIndexOffset(1000); }
  }

  function closePanel() {
    panel.hidden = true;
    highlight(null);
    currentReading = null;
  }

  async function select(uid, latlng) {
    highlight(uid);
    panel.hidden = false;
    currentReading = null;
    const id = ++panelRequest;
    body.innerHTML = '<div class="mp-loading"><span class="typing"><i></i><i></i><i></i></span> Loading station…</div>';
    if (latlng && window.innerWidth < 768) map.panTo(latlng);
    try {
      const d = await API.live({ city: '@' + uid });
      if (id !== panelRequest) return;
      currentReading = d;
      renderPanel(d, uid);
      loadPanelForecast(uid, id);
    } catch (e) {
      if (id !== panelRequest) return;
      body.innerHTML = `<div class="state-msg mt-4" role="alert">${AQI.esc(e.message || 'This station could not be loaded.')}</div>`;
    }
  }

  function renderPanel(d, uid) {
    const b = AQI.bandFor(d.aqi);
    const i = d.iaqi || {};
    const chips = POLLUTANTS.filter(([k]) => i[k] != null)
      .map(([k, name]) => `<span class="mp-chip" style="--c:${AQI.bandFor(i[k]).color}"><b>${name}</b> ${Math.round(i[k])}</span>`)
      .join('');
    const ask = `What does an AQI of ${Math.round(d.aqi)} mean for outdoor activities?`;
    panel.style.setProperty('--band', b.color);
    panel.style.setProperty('--tint', b.tint);
    body.innerHTML = `
      <span class="eyebrow">Monitoring station</span>
      <h2 class="mp-name" id="mpName">${AQI.esc(d.city)}</h2>
      <p class="mp-updated">${d.time ? 'Updated ' + AQI.fmtTime(d.time) : ''}</p>
      <div class="mp-reading">
        <span class="mp-number">${Math.round(d.aqi)}</span>
        <span class="mp-band"><span class="dot" style="background:${b.color}"></span>${b.name}</span>
      </div>
      <p class="mp-advice">${AQI.esc(b.outdoor)}</p>
      ${chips ? `<div class="mp-chips">${chips}</div>` : ''}
      <h3 class="mp-sub">Next 3 days</h3>
      <div class="mp-forecast" id="mpForecast"><span class="text-secondary">Working out the forecast…</span></div>
      <div class="mp-actions">
        <a class="btn btn-primary btn-sm" href="live.html?city=${encodeURIComponent('@' + uid)}">Full reading</a>
        <button class="save-place" id="mpSave" type="button"></button>
        ${window.AeroBot ? '<button class="btn btn-quiet btn-sm" id="mpAsk" type="button">Ask AeroBot</button>' : ''}
      </div>`;
    syncSave = Places.bindToggle($('mpSave'), () => (currentReading ? Places.fromReading(currentReading) : null));
    if ($('mpAsk')) $('mpAsk').addEventListener('click', () => window.AeroBot.ask(ask));
    AQI.store('aerocast.context', { city: d.city, aqi: d.aqi }); // so AeroBot can answer "is it safe today?"
  }

  async function loadPanelForecast(uid, id) {
    try {
      const f = await API.forecast({ city: '@' + uid });
      if (id !== panelRequest || !$('mpForecast')) return;
      $('mpForecast').innerHTML = f.days.map((day) => {
        const b = AQI.bandFor(day.aqi);
        const label = AQI.dayLabel(day.date);
        return `<div class="lw-day" style="--day-color:${b.color}">
          <span class="lw-day-label">${AQI.esc(label)}</span>
          <span class="lw-day-value">${Math.round(day.aqi)}</span>
          <span class="lw-day-band">${AQI.esc(b.short)}</span>
        </div>`;
      }).join('');
    } catch (e) {
      if (id === panelRequest && $('mpForecast')) $('mpForecast').innerHTML = '<span class="text-secondary">Forecast not available for this station.</span>';
    }
  }

  $('mapPanelClose').addEventListener('click', closePanel);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) closePanel(); });

  /* Search and locate */

  $('mapSearch').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('mapCity').value.trim();
    if (!q) return;
    $('mapStatus').textContent = `Finding ${q}…`;
    try {
      const d = await API.live({ city: q });
      if (!d.geo) throw new Error('That place has no map position.');
      map.flyTo(d.geo, 12, { duration: 1.2 }); // past the clustering zoom, so the station shows
      select(String(d.uid), d.geo);
    } catch (err) {
      $('mapStatus').textContent = err.message || `No station found for "${q}".`;
    }
  });

  $('mapLocate').addEventListener('click', () => {
    if (!navigator.geolocation) { $('mapStatus').textContent = 'Your browser does not support location.'; return; }
    $('mapStatus').textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(
      (pos) => map.flyTo([pos.coords.latitude, pos.coords.longitude], 11, { duration: 1.2 }),
      () => { $('mapStatus').textContent = "Location access is blocked. Allow it in your browser's site settings, or search for a city instead."; },
      { timeout: 10000 }
    );
  });

  /* Starting view */

  (async function start() {
    const lat = parseFloat(params.get('lat'));
    const lng = parseFloat(params.get('lng'));
    const uid = params.get('uid');
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
      map.setView([lat, lng], 12);
      if (uid) select(uid, [lat, lng]);
      return;
    }
    try {
      const d = await API.live({ city: AQI.load('aerocast.lastCity') || cfg.DEFAULT_CITY });
      if (d.geo) map.setView(d.geo, 8);
      else loadStations();
    } catch (e) {
      loadStations();
    }
  })();
})();
