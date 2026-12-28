/*
 * "My places": saved stations, kept in this browser only (localStorage).
 * Places are saved as "@<station uid>" when the uid is known, so a station is never saved twice.
 * Changes fire a "places:change" event on window, and other open tabs stay in sync.
 */
window.Places = (function () {
  'use strict';
  const KEY = 'aerocast.places.v1';
  const MAX = 12;

  function list() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(v) ? v.filter((p) => p && p.query && p.name) : [];
    } catch (e) {
      return [];
    }
  }

  function save(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) { /* storage unavailable */ }
    window.dispatchEvent(new CustomEvent('places:change', { detail: items }));
  }

  /* Build a place from a /api/live reading (preferred) or a plain search text. */
  function fromReading(reading, fallbackQuery) {
    const uid = reading && reading.uid != null ? reading.uid : null;
    const query = uid != null ? '@' + uid : String(fallbackQuery || '').trim();
    return { key: query.toLowerCase(), query, name: (reading && reading.city) || query };
  }

  const has = (key) => list().some((p) => p.key === String(key).toLowerCase());

  function add(place) {
    const items = list();
    if (items.some((p) => p.key === place.key)) return { ok: true, items };
    if (items.length >= MAX) return { ok: false, reason: `You can save up to ${MAX} places. Remove one first.` };
    items.push(place);
    save(items);
    return { ok: true, items };
  }

  function remove(key) {
    save(list().filter((p) => p.key !== String(key).toLowerCase()));
  }

  function move(key, dir) {
    const items = list();
    const i = items.findIndex((p) => p.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    save(items);
  }

  /*
   * Wire a toggle button: <button data-place-toggle> gets "Save" / "Saved" states.
   * getPlace() returns the place to save, or null if nothing is loaded yet.
   */
  function bindToggle(btn, getPlace) {
    const sync = () => {
      const p = getPlace();
      const saved = !!p && has(p.key);
      btn.disabled = !p;
      btn.classList.toggle('is-saved', saved);
      btn.setAttribute('aria-pressed', String(saved));
      btn.innerHTML = saved
        ? '<span class="star" aria-hidden="true">★</span> Saved'
        : '<span class="star" aria-hidden="true">☆</span> Save place';
      btn.title = saved ? 'Remove from My places' : 'Add to My places';
    };
    btn.addEventListener('click', () => {
      const p = getPlace();
      if (!p) return;
      if (has(p.key)) {
        remove(p.key);
      } else {
        const res = add(p);
        if (!res.ok) {
          sync();
          btn.innerHTML = 'List full (12 max)';
          btn.title = res.reason;
          setTimeout(sync, 2500);
          return;
        }
      }
      sync();
    });
    window.addEventListener('places:change', sync);
    sync();
    return sync;
  }

  // Keep other open tabs in sync.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) window.dispatchEvent(new CustomEvent('places:change', { detail: list() }));
  });

  return { list, has, add, remove, move, fromReading, bindToggle, MAX };
})();
