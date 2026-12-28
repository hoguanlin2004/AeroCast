/*
 * Dashboard tabs (Planet Pulse, Policy Lab, Data & models) using the ARIA tabs pattern.
 * The open tab is kept in the address (#pulse, #policy, #data). Charts drawn in a hidden tab have
 * no width, so opening a tab sends a resize event.
 */
(function () {
  'use strict';
  const tabs = [...document.querySelectorAll('.dash-tabs [role="tab"]')];
  if (!tabs.length) return;
  const panelOf = (t) => document.getElementById(t.getAttribute('aria-controls'));

  function select(tab, focus, hash) {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      panelOf(t).hidden = !on;
    });
    if (focus) tab.focus();
    if (history.replaceState) history.replaceState(null, '', '#' + (hash || tab.dataset.tab));
    window.dispatchEvent(new Event('resize'));
    document.dispatchEvent(new CustomEvent('dashtab:change', { detail: tab.dataset.tab }));
  }

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t, false));
    t.addEventListener('keydown', (e) => {
      const keys = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 };
      if (e.key in keys) {
        e.preventDefault();
        select(tabs[keys[e.key]], true);
      }
    });
  });

  // The address can name a tab or a section inside one (e.g. #weatherSection). A hidden section
  // can't be scrolled to, so its tab is opened first.
  function openFromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    const tab = tabs.find((t) => t.dataset.tab === id);
    if (tab) { select(tab, false); return; }
    const el = document.getElementById(id);
    const panel = el && el.closest('[role="tabpanel"]');
    const owner = panel && tabs.find((t) => t.getAttribute('aria-controls') === panel.id);
    if (!owner || owner.getAttribute('aria-selected') === 'true') return;   // already visible: the browser scrolls
    select(owner, false, id);
    requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
    setTimeout(() => el.scrollIntoView({ block: 'start' }), 900);
  }
  openFromHash();
  window.addEventListener('hashchange', openFromHash);
})();
