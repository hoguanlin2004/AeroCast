/*
 * Shared header and footer for every page, plus the header behaviour from the Prism Flux template
 * (mobile menu, darker header on scroll).
 */
(function () {
  const cfg = window.APP_CONFIG;
  const links = [
    { id: 'home', href: 'index.html', label: 'Home' },
    { id: 'live', href: 'live.html', label: 'Live AQI' },
    { id: 'map', href: 'map.html', label: 'Map' },
    { id: 'places', href: 'places.html', label: 'My places' },
    { id: 'predict', href: 'predict.html', label: 'Predict' },
    { id: 'dashboard', href: 'dashboard.html', label: 'Dashboard' },
    // Reached through the chat widget, so footer only.
    { id: 'assistant', href: 'assistant.html', label: 'AeroBot', footerOnly: true },
    { id: 'about', href: 'about.html', label: 'About' },
    { id: 'sources', href: 'sources.html', label: 'Sources' },
    { id: 'contact', href: 'contact.html', label: 'Contact' },
  ];
  const page = document.body.dataset.page;

  const logo = `
    <img class="logo-icon" src="assets/icon.svg" alt="" width="40" height="40">
    <span class="logo-text"><span class="prism">Aero</span><span class="flux">Cast</span></span>`;

  const header = document.getElementById('site-header');
  if (header) {
    header.className = 'header';
    header.innerHTML = `
      <nav class="nav-container" aria-label="Main">
        <a class="logo" href="index.html" aria-label="${cfg.APP_NAME} home">${logo}</a>
        <ul class="nav-menu" id="navMenu">
          ${links
            .filter((l) => !l.footerOnly || l.id === page)
            .map((l) => `<li><a href="${l.href}"${l.id === page ? ' aria-current="page"' : ''}>${l.label}</a></li>`)
            .join('')}
        </ul>
        <button class="menu-toggle" id="menuToggle" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="navMenu">
          <span></span><span></span><span></span>
        </button>
      </nav>`;

    const toggle = document.getElementById('menuToggle');
    const menu = document.getElementById('navMenu');
    const setOpen = (open) => {
      menu.classList.toggle('active', open);
      toggle.classList.toggle('active', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    toggle.addEventListener('click', () => setOpen(!menu.classList.contains('active')));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
    window.addEventListener('resize', () => { if (window.innerWidth >= 1200) setOpen(false); });

    const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // Quick contact form above the footer (not on the Contact page). Same checks as contact.html.
  const showQuickContact = page !== 'contact' && window.API && typeof window.API.contact === 'function';
  const quickContact = showQuickContact ? `
      <section class="footer-contact" aria-labelledby="fcTitle">
        <div class="fc-intro">
          <span class="eyebrow">Contact us</span>
          <h4 class="fc-title" id="fcTitle">Questions or feedback?</h4>
          <p>Send a quick message and you'll get a reply by email.</p>
          <a class="fc-more" href="contact.html">Need to report a bug or rate AeroCast? Open the full contact form &rarr;</a>
        </div>
        <form class="fc-form" id="fcForm" novalidate>
          <div class="fc-row">
            <label class="visually-hidden" for="fcName">Your name</label>
            <input class="form-control" id="fcName" type="text" maxlength="80" autocomplete="name" placeholder="Your name" required>
            <label class="visually-hidden" for="fcEmail">Your email</label>
            <input class="form-control" id="fcEmail" type="email" maxlength="254" autocomplete="email" placeholder="Your email" required>
          </div>
          <label class="visually-hidden" for="fcMessage">Message</label>
          <textarea class="form-control" id="fcMessage" rows="3" maxlength="2000" placeholder="Your message (at least 10 characters)" required></textarea>
          <div class="hp-field" aria-hidden="true"><label for="fcWebsite">Leave this empty</label><input id="fcWebsite" type="text" tabindex="-1" autocomplete="off"></div>
          <div class="fc-bottom">
            <label class="fc-consent"><input type="checkbox" id="fcConsent"> I agree my name and email may be used to reply.</label>
            <button class="btn btn-primary btn-sm" id="fcSend" type="submit">Send</button>
          </div>
          <p class="fc-status" id="fcStatus" role="status" aria-live="polite"></p>
        </form>
      </section>` : '';

  const footer = document.getElementById('site-footer');
  if (footer) {
    footer.className = 'footer';
    footer.innerHTML = `${quickContact}
      <div class="footer-content">
        <div class="footer-brand">
          <a class="logo" href="index.html" aria-label="${cfg.APP_NAME} home">${logo}</a>
          <p class="footer-description">${cfg.TAGLINE} Machine learning air quality monitoring and prediction for global communities, supporting UN Sustainable Development Goal 11, Target 11.6.</p>
        </div>
        <div class="footer-section">
          <h4>Explore</h4>
          <div class="footer-links">
            ${links.filter((l) => !['about', 'sources', 'contact'].includes(l.id)).map((l) => `<a href="${l.href}">${l.label}</a>`).join('')}
          </div>
        </div>
        <div class="footer-section">
          <h4>Highlights</h4>
          <div class="footer-links">
            <a href="dashboard.html#pulse">Planet Pulse</a>
            <a href="dashboard.html#policy">Policy Lab</a>
            <a href="index.html#league">Air League</a>
          </div>
        </div>
        <div class="footer-section">
          <h4>Data</h4>
          <div class="footer-links">
            <a href="https://aqicn.org" target="_blank" rel="noopener">WAQI</a>
            <a href="https://www.kaggle.com/datasets/ashyou09/world-air-pollution-and-aqi-dataset-20142025" target="_blank" rel="noopener">Kaggle dataset</a>
            <a href="sources.html">Sources &amp; attribution</a>
          </div>
        </div>
        <div class="footer-section">
          <h4>Project</h4>
          <div class="footer-links">
            <a href="about.html">About AeroCast</a>
            <a href="contact.html">Contact us &amp; feedback</a>
            <a href="about.html#author">Final Year Project, APU</a>
            <a href="about.html#sdg">SDG 11 &middot; Target 11.6</a>
          </div>
        </div>
      </div>
      <div class="footer-bottom">
        <div>Air quality information is for awareness only and is not medical advice.</div>
        <div>&copy; ${new Date().getFullYear()} ${cfg.AUTHOR} &middot; AeroCast, Final Year Project, APU</div>
      </div>`;
    if (showQuickContact) bindQuickContact();
  }

  function bindQuickContact() {
    const $ = (id) => document.getElementById(id);
    const form = $('fcForm');
    const status = $('fcStatus');
    const openedAt = Date.now();
    const say = (text, kind) => { status.textContent = text; status.className = `fc-status ${kind || ''}`; };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('fcName').value.trim();
      const email = $('fcEmail').value.trim();
      const message = $('fcMessage').value.trim();
      // Friendly checks before sending; the server checks everything again.
      if (!name) { say('Please enter your name.', 'is-error'); $('fcName').focus(); return; }
      if (!$('fcEmail').checkValidity() || !email) { say('Please enter a valid email so we can reply.', 'is-error'); $('fcEmail').focus(); return; }
      if (message.length < 10) { say('Please write at least 10 characters.', 'is-error'); $('fcMessage').focus(); return; }
      if (!$('fcConsent').checked) { say('Please tick this box so we can reply.', 'is-error'); $('fcConsent').focus(); return; }

      const btn = $('fcSend');
      btn.disabled = true;
      btn.textContent = 'Sending…';
      say('');
      try {
        await window.API.contact({
          name, email, message,
          topic: 'General feedback',
          rating: null,
          consent: true,
          website: $('fcWebsite').value,
          elapsed_ms: Date.now() - openedAt,
        });
        form.reset();
        say(`Thanks, ${name.split(/\s+/)[0]}! Your message has been received. We'll reply to ${email}.`, 'is-ok');
      } catch (err) {
        say(err.message || 'Your message could not be sent. Please try again.', 'is-error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send';
      }
    });
  }
})();
