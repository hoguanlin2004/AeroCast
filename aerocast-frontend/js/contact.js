/*
 * Contact page. Sends POST /api/contact { name, email, topic, rating?, message, consent,
 * website (spam trap), elapsed_ms } and shows a thank-you state. The backend saves the message
 * and emails it to the site owner (aerocast-backend/mailer.py).
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TOPICS = [
    { id: 'General feedback', icon: '💬' },
    { id: 'Report a bug', icon: '🐞' },
    { id: 'Question about the data', icon: '📊' },
    { id: 'Feature idea', icon: '💡' },
    { id: 'Other', icon: '✉️' },
  ];
  const RATINGS = ['Not useful', 'Slightly useful', 'Useful', 'Very useful', 'Extremely useful'];
  const form = $('contactForm');
  let topic = TOPICS[0].id;
  let rating = 0;
  let openedAt = Date.now();

  // ?topic=Report%20a%20bug preselects a topic (e.g. from another page's "report a problem" link).
  const fromLink = new URLSearchParams(location.search).get('topic');
  if (TOPICS.some((t) => t.id === fromLink)) topic = fromLink;

  /* Topic chips */

  $('cTopics').innerHTML = TOPICS.map((t) =>
    `<button class="plan-act" type="button" role="radio" data-topic="${t.id}" aria-checked="${t.id === topic}">
      <span aria-hidden="true">${t.icon}</span>${t.id}</button>`).join('');
  $('cTopics').addEventListener('click', (e) => {
    const b = e.target.closest('[data-topic]');
    if (!b) return;
    topic = b.dataset.topic;
    $('cTopics').querySelectorAll('[data-topic]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  });

  /* Star rating */

  $('cRating').innerHTML = RATINGS.map((label, i) =>
    `<button class="star-btn" type="button" role="radio" data-rate="${i + 1}" aria-checked="false" aria-label="${i + 1} of 5: ${label}" title="${label}">★</button>`
  ).join('') + '<span class="rating-label" id="rateLabel">Choose a star</span>';
  function paintStars(n) {
    $('cRating').querySelectorAll('[data-rate]').forEach((s) => s.classList.toggle('on', Number(s.dataset.rate) <= n));
  }
  $('cRating').addEventListener('click', (e) => {
    const s = e.target.closest('[data-rate]');
    if (!s) return;
    const n = Number(s.dataset.rate);
    rating = rating === n ? 0 : n; // tap the same star again to clear
    $('cRating').querySelectorAll('[data-rate]').forEach((x) => x.setAttribute('aria-checked', String(Number(x.dataset.rate) === rating)));
    paintStars(rating);
    $('rateLabel').textContent = rating ? RATINGS[rating - 1] : 'Choose a star';
  });
  $('cRating').addEventListener('mouseover', (e) => {
    const s = e.target.closest('[data-rate]');
    if (s) paintStars(Number(s.dataset.rate));
  });
  $('cRating').addEventListener('mouseleave', () => paintStars(rating));

  /* Message counter */

  const msg = $('cMessage');
  msg.addEventListener('input', () => {
    $('cCount').textContent = `${msg.value.length} / 2000`;
    $('cCount').classList.toggle('near', msg.value.length > 1800);
    if (msg.value.trim().length >= 10) $('msgHint').textContent = '';
  });

  /* Submit */

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('cError').hidden = true;
    form.classList.add('was-validated');
    const short = msg.value.trim().length < 10;
    $('msgHint').textContent = short ? 'Please write at least 10 characters.' : '';
    if (!form.checkValidity() || short) {
      const bad = form.querySelector(':invalid') || msg;
      bad.focus();
      return;
    }
    const btn = $('cSend');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const res = await API.contact({
        name: $('cName').value.trim(),
        email: $('cEmail').value.trim(),
        topic,
        rating: rating || null,
        message: msg.value.trim(),
        consent: $('cConsent').checked,
        website: $('cWebsite').value,
        elapsed_ms: Date.now() - openedAt,
      });
      const first = $('cName').value.trim().split(/\s+/)[0];
      $('doneText').textContent =
        `Thanks, ${first}. Your message${res.reference ? ` (#${res.reference})` : ''} has been received, and we'll reply to ${$('cEmail').value.trim()}.`;
      form.hidden = true;
      $('contactDone').hidden = false;
      $('contactDone').focus();
    } catch (err) {
      $('cError').textContent = err.message || 'Your message could not be sent. Please try again in a moment.';
      $('cError').hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send message';
    }
  });

  $('cAnother').addEventListener('click', () => {
    form.reset();
    form.classList.remove('was-validated');
    rating = 0;
    paintStars(0);
    $('rateLabel').textContent = 'Choose a star';
    $('cCount').textContent = '0 / 2000';
    openedAt = Date.now();
    $('contactDone').hidden = true;
    form.hidden = false;
    $('cName').focus();
  });
})();
