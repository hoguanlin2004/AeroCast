/*
 * Floating chat widget on every page except the Assistant page. The button can be dragged and
 * remembers its position. The conversation is shared with the Assistant page (sessionStorage),
 * and replies are rendered as plain text, never HTML.
 */
(function () {
  'use strict';
  if (!window.API || !window.AQI) return;
  if (document.body.dataset.page === 'assistant') return; // the full page is already open

  const CHAT_KEY = 'aerocast.chat.v1';
  const GREETED_KEY = 'aerocast.chat.greeted';
  const MAX_STORED = 20;
  const SUGGESTIONS = ['What does AQI 150 mean?', 'What is PM2.5?', 'Is it safe to exercise today?'];
  const WELCOME = "Hi, I'm AeroBot, the AeroCast assistant. I can explain AQI levels, pollutants like PM2.5, and the precautions usually suggested. I can't diagnose conditions or give medical advice.";

  const store = {
    get(key, fallback) {
      try { const v = JSON.parse(sessionStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
    },
    set(key, value) {
      try { sessionStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
    },
  };

  /* Robot icon. `id` keeps gradient ids unique when the icon appears twice. */
  function robot(id, cls) {
    return `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#00ffff"/><stop offset="0.5" stop-color="#9945ff"/><stop offset="1" stop-color="#00a8ff"/>
      </linearGradient></defs>
      <line x1="32" y1="6" x2="32" y2="14" stroke="url(#${id})" stroke-width="3" stroke-linecap="round"/>
      <circle class="cw-antenna" cx="32" cy="6" r="4" fill="#00ffff"/>
      <rect x="6" y="27" width="6" height="14" rx="3" fill="url(#${id})"/>
      <rect x="52" y="27" width="6" height="14" rx="3" fill="url(#${id})"/>
      <rect x="11" y="14" width="42" height="38" rx="13" fill="#121212" stroke="url(#${id})" stroke-width="3"/>
      <rect x="17" y="22" width="30" height="16" rx="8" fill="#0a0a0a"/>
      <g class="cw-eyes"><circle cx="25" cy="30" r="3.6" fill="#00ffff"/><circle cx="39" cy="30" r="3.6" fill="#00ffff"/></g>
      <path d="M25 44 Q32 48 39 44" stroke="url(#${id})" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    </svg>`;
  }

  const ICON = {
    expand: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    clear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor"/></svg>',
  };

  const root = document.createElement('div');
  root.className = 'cw';
  root.innerHTML = `
    <div class="cw-greet" id="cwGreet" hidden>
      <button class="cw-greet-close" id="cwGreetClose" type="button" aria-label="Dismiss message">${ICON.close}</button>
      <button class="cw-greet-body" id="cwGreetBody" type="button">
        <strong>Hi, I'm AeroBot!</strong>
        <span>Ask me what an AQI level means.</span>
      </button>
    </div>

    <section class="cw-panel" id="cwPanel" role="dialog" aria-labelledby="cwTitle" hidden>
      <header class="cw-head">
        <span class="cw-avatar">${robot('cwGradHead', 'cw-robot')}</span>
        <div class="cw-who">
          <h2 id="cwTitle">AeroBot</h2>
          <p class="cw-status"><span class="cw-online" aria-hidden="true"></span>Online &middot; education only</p>
        </div>
        <div class="cw-actions">
          <button class="cw-icon-btn" id="cwClear" type="button" title="Start a new chat" aria-label="Start a new chat">${ICON.clear}</button>
          <a class="cw-icon-btn" href="assistant.html" title="Open AeroBot full page" aria-label="Open AeroBot full page">${ICON.expand}</a>
          <button class="cw-icon-btn" id="cwClose" type="button" title="Close" aria-label="Close chat">${ICON.close}</button>
        </div>
      </header>
      <div class="cw-log" id="cwLog" role="log" aria-live="polite" aria-label="Conversation"></div>
      <div class="cw-suggest" id="cwSuggest" role="group" aria-label="Suggested questions"></div>
      <form class="cw-form" id="cwForm">
        <label class="visually-hidden" for="cwInput">Your question</label>
        <input class="cw-input" id="cwInput" type="text" maxlength="300" autocomplete="off" placeholder="Ask about air quality…">
        <button class="cw-send" id="cwSend" type="submit" aria-label="Send">${ICON.send}</button>
      </form>
      <p class="cw-foot">AI answers can contain mistakes. Not medical advice. Don't enter personal information.</p>
    </section>

    <button class="cw-fab" id="cwFab" type="button" aria-expanded="false" aria-controls="cwPanel" aria-label="Chat with AeroBot" title="Chat with AeroBot (drag to move)">
      ${robot('cwGradFab', 'cw-robot')}
      <span class="cw-fab-close" aria-hidden="true">${ICON.close}</span>
      <span class="cw-badge" id="cwBadge" hidden>1</span>
    </button>`;
  document.body.appendChild(root);

  const $ = (id) => document.getElementById(id);
  const panel = $('cwPanel');
  const fab = $('cwFab');
  const log = $('cwLog');
  const input = $('cwInput');
  const sendBtn = $('cwSend');
  let history = store.get(CHAT_KEY, []);
  let busy = false;

  /* Messages */

  function addMessage(role, text, isError) {
    const el = document.createElement('div');
    el.className = `cw-msg cw-${role === 'user' ? 'user' : 'bot'}${isError ? ' cw-error' : ''}`;
    String(text).split(/\n{2,}/).forEach((para) => {
      const p = document.createElement('p');
      p.textContent = para; // plain text only: model output can never inject HTML
      el.appendChild(p);
    });
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }

  function addTyping() {
    const el = document.createElement('div');
    el.className = 'cw-msg cw-bot';
    el.setAttribute('aria-label', 'AeroBot is typing');
    el.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function setSuggestions(list) {
    $('cwSuggest').innerHTML = list.slice(0, 3)
      .map((s) => `<button class="cw-chip" type="button">${AQI.esc(s)}</button>`).join('');
  }

  function renderAll() {
    log.innerHTML = '';
    addMessage('bot', WELCOME);
    history.forEach((m) => addMessage(m.role, m.content));
    setSuggestions(SUGGESTIONS);
  }

  async function send(text) {
    const message = String(text || '').trim();
    if (!message || busy) return;
    busy = true;
    sendBtn.disabled = true;
    input.value = '';
    addMessage('user', message);
    const typing = addTyping();
    try {
      const res = await API.chat(message, AQI.load('aerocast.context'), history.slice(-6));
      typing.remove();
      addMessage('bot', res.reply);
      history.push({ role: 'user', content: message }, { role: 'assistant', content: res.reply });
      if (history.length > MAX_STORED) history = history.slice(-MAX_STORED);
      store.set(CHAT_KEY, history);
      setSuggestions(res.suggestions && res.suggestions.length ? res.suggestions : SUGGESTIONS);
    } catch (e) {
      typing.remove();
      addMessage('bot', e.message || 'AeroBot could not answer just now. Try again in a moment.', true);
    } finally {
      busy = false;
      sendBtn.disabled = false;
      if (!panel.hidden) input.focus();
    }
  }

  /* Open / close */

  function hideGreeting() {
    $('cwGreet').hidden = true;
    $('cwBadge').hidden = true;
    store.set(GREETED_KEY, true);
  }

  function open() {
    hideGreeting();
    panel.hidden = false;
    placePanel();
    requestAnimationFrame(() => root.classList.add('is-open'));
    fab.setAttribute('aria-expanded', 'true');
    fab.setAttribute('aria-label', 'Close the AeroBot chat');
    log.scrollTop = log.scrollHeight;
    input.focus();
  }

  function close() {
    root.classList.remove('is-open');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-label', 'Chat with AeroBot');
    setTimeout(() => { if (!root.classList.contains('is-open')) panel.hidden = true; }, 250);
  }

  /* Dragging the button */

  // pos: { h: 'left' | 'right', v: 'top' | 'bottom', x, y } = the button's distance from the nearest
  // screen edges, so it keeps its corner when the window is resized. null = the default corner (CSS).
  const POS_KEY = 'aerocast.chat.pos';
  const DRAG_START = 6;   // px a press must move before it counts as a drag rather than a tap
  const SAFE = 8;         // the button always stays at least this far inside the window
  let pos = null;
  let drag = null;
  let suppressClick = false;

  try {
    const saved = JSON.parse(localStorage.getItem(POS_KEY));
    if (saved && ['left', 'right'].includes(saved.h) && ['top', 'bottom'].includes(saved.v)
        && Number.isFinite(saved.x) && Number.isFinite(saved.y)) pos = saved;
  } catch (e) { /* storage unavailable: use the default corner */ }

  // The button's own box. getBoundingClientRect() would include its hover zoom and bobbing animation.
  function fabBox() {
    const r = root.getBoundingClientRect();
    const left = r.left + fab.offsetLeft;
    const top = r.top + fab.offsetTop;
    return { left, top, right: left + fab.offsetWidth, bottom: top + fab.offsetHeight,
             width: fab.offsetWidth, height: fab.offsetHeight };
  }

  function applyPos() {
    root.classList.toggle('is-left', !!pos && pos.h === 'left');
    root.classList.toggle('is-top', !!pos && pos.v === 'top');
    if (!pos) {
      ['left', 'right', 'top', 'bottom'].forEach((k) => { root.style[k] = ''; });
      return;
    }
    const x = Math.round(Math.min(Math.max(pos.x, SAFE), window.innerWidth - fab.offsetWidth - SAFE));
    const y = Math.round(Math.min(Math.max(pos.y, SAFE), window.innerHeight - fab.offsetHeight - SAFE));
    root.style.left = pos.h === 'left' ? `${x}px` : 'auto';
    root.style.right = pos.h === 'right' ? `${x}px` : 'auto';
    root.style.top = pos.v === 'top' ? `${y}px` : 'auto';
    root.style.bottom = pos.v === 'bottom' ? `${y}px` : 'auto';
  }

  // The chat window is placed next to the button, on the side with room, and always kept on screen.
  function placePanel() {
    const r = fabBox();
    const narrow = window.innerWidth <= 575;
    const m = narrow ? 14 : 20;
    const gap = 14;
    const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 70;
    const w = Math.min(380, window.innerWidth - 2 * m);
    const below = r.top + r.height / 2 < window.innerHeight / 2;   // button in the top half: open below it
    const room = below ? window.innerHeight - r.bottom - gap - m : r.top - gap - header - m;
    const h = Math.round(Math.max(240, Math.min(narrow ? 2000 : 560, room)));
    const fromLeft = r.left + r.width / 2 < window.innerWidth / 2;
    const left = Math.min(Math.max(fromLeft ? r.left : r.right - w, m), window.innerWidth - w - m);
    const top = Math.max(below ? r.bottom + gap : r.top - gap - h, m);
    Object.assign(panel.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${w}px`, height: `${h}px`,
      transformOrigin: `${below ? 'top' : 'bottom'} ${fromLeft ? 'left' : 'right'}` });
    panel.classList.toggle('is-below', below);
  }

  function startDrag() {
    hideGreeting();
    if (root.classList.contains('is-open')) {   // a drag moves the button, so the chat closes at once
      root.classList.remove('is-open');
      panel.hidden = true;
      fab.setAttribute('aria-expanded', 'false');
      fab.setAttribute('aria-label', 'Chat with AeroBot');
    }
    root.classList.add('is-dragging');
    document.documentElement.classList.add('cw-dragging');
  }

  function finishDrag() {
    const r = fabBox();   // where the button was dropped (the drag's translate is included)
    root.style.transform = '';
    const h = r.left + r.width / 2 < window.innerWidth / 2 ? 'left' : 'right';
    const v = r.top + r.height / 2 < window.innerHeight / 2 ? 'top' : 'bottom';
    pos = { h, v, x: Math.round(h === 'left' ? r.left : window.innerWidth - r.right),
            y: Math.round(v === 'top' ? r.top : window.innerHeight - r.bottom) };
    applyPos();
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (e) { /* not remembered */ }
    root.classList.remove('is-dragging');
    document.documentElement.classList.remove('cw-dragging');
  }

  fab.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    suppressClick = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, rect: fabBox(), moved: false };
    fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    let dx = e.clientX - drag.x;
    let dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      drag.moved = true;
      startDrag();
    }
    const r = drag.rect;
    dx = Math.min(Math.max(dx, SAFE - r.left), window.innerWidth - SAFE - r.right);
    dy = Math.min(Math.max(dy, SAFE - r.top), window.innerHeight - SAFE - r.bottom);
    root.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    if (!moved) return;   // a tap: the click that follows opens or closes the chat as usual
    suppressClick = true; // the click that follows the end of a drag is not a tap
    finishDrag();
  };
  fab.addEventListener('pointerup', endDrag);
  fab.addEventListener('pointercancel', endDrag);
  window.addEventListener('resize', () => {
    applyPos();
    if (!panel.hidden) placePanel();
  });
  applyPos();

  fab.addEventListener('click', () => {
    if (suppressClick) { suppressClick = false; return; }
    if (root.classList.contains('is-open')) close(); else open();
  });
  $('cwClose').addEventListener('click', () => { close(); fab.focus(); });
  $('cwGreetBody').addEventListener('click', open);
  $('cwGreetClose').addEventListener('click', hideGreeting);
  $('cwClear').addEventListener('click', () => {
    history = [];
    store.set(CHAT_KEY, history);
    renderAll();
    input.focus();
  });
  $('cwForm').addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
  $('cwSuggest').addEventListener('click', (e) => {
    const chip = e.target.closest('.cw-chip');
    if (chip) send(chip.textContent);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('is-open')) { close(); fab.focus(); }
  });

  renderAll();

  // Lets other pages open the widget with a question, e.g. the map's "Ask AeroBot" button.
  window.AeroBot = { open, ask(text) { open(); send(text); } };

  // One greeting bubble per visit, shortly after the first page loads.
  // It hides itself after a while; the red badge stays as a reminder.
  if (!store.get(GREETED_KEY, false) && !history.length) {
    setTimeout(() => {
      if (root.classList.contains('is-open')) return;
      $('cwGreet').hidden = false;
      $('cwBadge').hidden = false;
      store.set(GREETED_KEY, true);
      setTimeout(() => { $('cwGreet').hidden = true; }, 12000);
    }, 4000);
  }
})();
