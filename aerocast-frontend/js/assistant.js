/*
 * Assistant page. Sends POST /api/chat { message, context, history } and shows the reply.
 * `context` is the last reading looked up on the Live page; `history` is the last few turns, kept
 * only in this tab. Replies are inserted with textContent, so model output can't inject HTML.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  const log = $('chatLog');
  const input = $('chatInput');
  const sendBtn = $('sendBtn');
  const DEFAULT_SUGGESTIONS = ['What does AQI 180 mean?', 'Is it safe to exercise today?', 'What causes poor air quality?', 'What is PM2.5?'];
  let busy = false;
  // Shared with the chat widget, so a conversation started there continues here (sessionStorage).
  const CHAT_KEY = 'aerocast.chat.v1';
  const loadHistory = () => {
    try { const v = JSON.parse(sessionStorage.getItem(CHAT_KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  };
  const saveHistory = () => {
    try { sessionStorage.setItem(CHAT_KEY, JSON.stringify(history.slice(-20))); } catch (e) { /* storage unavailable */ }
  };
  const history = loadHistory(); // [{ role, content }], newest last; the server only uses the last few

  function context() {
    return AQI.load('aerocast.context');
  }

  function scrollDown() {
    log.scrollTop = log.scrollHeight;
  }

  function addMessage(role, text, isError) {
    const el = document.createElement('div');
    el.className = `msg msg-${role === 'user' ? 'user' : 'bot'}${isError ? ' msg-error' : ''}`;
    text.split(/\n{2,}/).forEach((para) => {
      const p = document.createElement('p');
      p.textContent = para;
      el.appendChild(p);
    });
    log.appendChild(el);
    scrollDown();
    return el;
  }

  function addTyping() {
    const el = document.createElement('div');
    el.className = 'msg msg-bot';
    el.setAttribute('aria-label', 'AeroBot is typing');
    el.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    log.appendChild(el);
    scrollDown();
    return el;
  }

  function setSuggestions(list) {
    $('suggest').innerHTML = list
      .map((s) => `<button class="chip" type="button">${AQI.esc(s)}</button>`)
      .join('');
  }

  function updateContextNote() {
    const c = context();
    $('contextNote').textContent = c
      ? `Questions about today use the latest reading you looked up: ${c.city}, AQI ${Math.round(c.aqi)}. Look up another city on Live air quality to change it.`
      : 'To ask about today, look up a city on Live air quality first, or include an AQI number in your question.';
  }

  async function send(text) {
    const message = text.trim();
    if (!message || busy) return;
    busy = true;
    sendBtn.disabled = true;
    input.value = '';
    addMessage('user', message);
    const typing = addTyping();
    try {
      const res = await API.chat(message, context(), history.slice(-6));
      typing.remove();
      addMessage('bot', res.reply);
      history.push({ role: 'user', content: message }, { role: 'assistant', content: res.reply });
      if (history.length > 20) history.splice(0, history.length - 20);
      saveHistory();
      setSuggestions(res.suggestions && res.suggestions.length ? res.suggestions : DEFAULT_SUGGESTIONS);
    } catch (e) {
      typing.remove();
      addMessage('bot', e.message || 'AeroBot could not answer just now. Check your connection and send your question again.', true);
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    send(input.value);
  });
  $('suggest').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) send(chip.textContent);
  });

  addMessage('bot', 'Hi, I\'m AeroBot. I can explain AQI levels, what pollutants like PM2.5 are, and what precautions are usually suggested for different levels. I can\'t diagnose conditions or give medical advice.');
  history.forEach((m) => addMessage(m.role === 'user' ? 'user' : 'bot', m.content)); // continue a widget chat
  setSuggestions(DEFAULT_SUGGESTIONS);
  updateContextNote();

  // Arrive from the Predict page with a question already asked.
  const ask = new URLSearchParams(location.search).get('ask');
  if (ask) send(ask.slice(0, 300));
})();
