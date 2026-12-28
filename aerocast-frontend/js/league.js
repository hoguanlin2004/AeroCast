/*
 * Air League (Home page): every city plays its own expected AQI each day (rules in
 * build_air_league.py). The followed city ("your team") is kept in localStorage only.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const root = $('league');
  if (!root) return;

  const TEAM_KEY = 'aerocast.leagueTeam';
  const TOP = 10;
  const TODAY_REFRESH_MS = 5 * 60000;
  const TODAY_WARMING_MS = 20000;
  const RESULT = {
    W: { word: 'win', cls: 'is-w' },
    D: { word: 'draw', cls: 'is-d' },
    L: { word: 'loss', cls: 'is-l' },
  };
  const S = {
    seasons: [], season: '', region: 'all', regions: {}, rules: null, table: null,
    showAll: false, team: AQI.load(TEAM_KEY), today: null, todayTimer: null,
  };
  const esc = AQI.esc;

  const countryName = AQI.countryName;   // the same country names as the Dashboard

  function stateMsg(el, text) {
    el.innerHTML = `<div class="state-msg" role="status">${esc(text)}</div>`;
  }

  function formHTML(form) {
    const words = [...form].map((r) => RESULT[r].word);
    return `<span class="league-form" role="img" aria-label="Last ${form.length} results: ${words.join(', ')}">` +
      [...form].map((r) => `<span class="lf ${RESULT[r].cls}" aria-hidden="true">${r}</span>`).join('') + '</span>';
  }

  const ppm = (r) => (r.p ? r.pts / r.p : 0);

  /* Today's matchday */

  async function loadToday() {
    clearTimeout(S.todayTimer);
    try {
      S.today = await API.leagueToday();
      renderToday();
      const warming = S.today.status === 'warming' || !S.today.matches.length;
      S.todayTimer = setTimeout(loadToday, warming ? TODAY_WARMING_MS : TODAY_REFRESH_MS);
    } catch (e) {
      S.today = null;
      $('leagueScore').textContent = e.message || "Today's matches are not available right now.";
      $('leagueWins').innerHTML = '';
      $('leagueLosses').innerHTML = '';
      root.querySelector('.league-live').hidden = true;
    }
    renderTeam();
  }

  function matchItem(m) {
    const b = AQI.bandFor(m.aqi);
    // Ranked by margin relative to the expected AQI, so that is what's shown.
    const pct = m.exp > 0 ? `${Math.round((Math.abs(m.diff) / m.exp) * 100)}%` : Math.abs(m.diff);
    const verb = m.res === 'W' ? `${pct} cleaner` : m.res === 'L' ? `${pct} dirtier` : 'level';
    return `<li><button type="button" class="league-match ${RESULT[m.res].cls}" data-follow="${esc(m.k)}" title="Follow ${esc(m.n)}">
      <span class="lm-city">${esc(m.n)}<small>${esc(countryName(m.c))}</small></span>
      <span class="lm-score"><span class="dot" style="background:${b.color}"></span>${m.aqi}<small> vs ${m.exp}</small></span>
      <span class="lm-verb">${esc(verb)}</span></button></li>`;
  }

  function renderToday() {
    const d = S.today;
    const live = root.querySelector('.league-live');
    live.hidden = false;
    if (!d.matches.length) {
      $('leagueScore').textContent = 'Collecting live readings from WAQI… the first matches appear in a few minutes.';
      $('leagueWins').innerHTML = '';
      $('leagueLosses').innerHTML = '';
      return;
    }
    const n = d.matches.length;
    const updated = d.updated ? ` Updated ${ago(d.updated)}.` : '';
    $('leagueScore').innerHTML = `<strong>${AQI.fmtInt(n)}</strong> cities playing: ` +
      `<span class="ls-w">${AQI.fmtInt(d.counts.W)} winning</span> · <span class="ls-d">${AQI.fmtInt(d.counts.D)} drawing</span> · ` +
      `<span class="ls-l">${AQI.fmtInt(d.counts.L)} losing</span>.${updated}`;
    // Margins relative to expectation, so a city 30 below an expected 40 outranks one 30 below 300.
    const fair = d.matches.filter((m) => m.exp >= 20);
    const rel = (m) => m.diff / m.exp;
    $('leagueWins').innerHTML = fair.filter((m) => m.res === 'W').sort((a, b) => rel(b) - rel(a)).slice(0, 5).map(matchItem).join('') ||
      '<li class="state-empty">No wins yet today.</li>';
    $('leagueLosses').innerHTML = fair.filter((m) => m.res === 'L').sort((a, b) => rel(a) - rel(b)).slice(0, 5).map(matchItem).join('') ||
      '<li class="state-empty">No defeats yet today.</li>';
  }

  function ago(iso) {
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`;
    const h = Math.round(mins / 60);
    return h === 1 ? '1 hour ago' : `${h} hours ago`;
  }

  /* Your team */

  function renderTeam() {
    const box = $('leagueTeam');
    if (!S.team) {
      box.innerHTML = `<h4 class="league-sub">Your team</h4>
        <p class="league-team-empty">Pick a city to follow: tap the ☆ next to it in the table, or any city in today's matches.</p>`;
      return;
    }
    const match = S.today && S.today.matches.find((m) => m.k === S.team);
    const row = S.table && S.table.rows.find((r) => r.k === S.team);
    const name = (match && match.n) || (row && row.n) || S.team.split('|')[1];
    const code = (match && match.c) || (row && row.c) || S.team.split('|')[0];
    let today = '<p class="league-team-line">No live reading near this city right now.</p>';
    if (match) {
      const word = match.res === 'W' ? `winning by ${Math.abs(match.diff)}` : match.res === 'L' ? `losing by ${Math.abs(match.diff)}` : 'drawing';
      today = `<p class="league-team-line"><span class="league-chip ${RESULT[match.res].cls}">${esc(word)}</span>
        AQI ${match.aqi} against an expected ${match.exp}.</p>`;
    }
    const season = S.table ? S.table.season.label : '';
    const standing = row
      ? `<p class="league-team-line">${esc(season)}: <strong>${ordinal(row.pos)}</strong> of ${S.table.rows.length}, ` +
        `${row.w}W ${row.d}D ${row.l}L, ${row.pts} pts. ${formHTML(row.form)}</p>`
      : `<p class="league-team-line">Not ranked in this table${S.region !== 'all' ? ' (try World)' : ''}.</p>`;
    box.innerHTML = `<h4 class="league-sub">Your team</h4>
      <div class="league-team-name">${esc(name)} <small>${esc(countryName(code))}</small>
        <button type="button" class="league-unfollow" data-team="${esc(S.team)}" aria-label="Stop following ${esc(name)}">×</button></div>
      ${today}${standing}`;
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  // toggle: the table's star (and the × in the team card) follows or unfollows; a click on one of
  // today's matches always follows that city.
  function follow(key, toggle) {
    S.team = toggle && S.team === key ? null : key;
    AQI.store(TEAM_KEY, S.team);
    renderTable();
    renderTeam();
  }

  /* Seasons and table */

  async function loadSeasons() {
    try {
      const d = await API.leagueSeasons();
      S.seasons = d.seasons;
      S.regions = d.regions;
      S.rules = d.rules;
      S.season = d.default;
      buildControls();
      await loadTable();
    } catch (e) {
      stateMsg(root.querySelector('.league-board'), e.message || 'The league table could not be loaded.');
    }
  }

  function buildControls() {
    const groups = [['live', 'Live season'], ['month', 'Months'], ['year', 'Whole years']];
    $('leagueSeason').innerHTML = groups.map(([kind, label]) => {
      const opts = S.seasons.filter((s) => s.kind === kind)
        .map((s) => `<option value="${esc(s.id)}"${s.id === S.season ? ' selected' : ''}>${esc(s.label)}</option>`).join('');
      return opts ? `<optgroup label="${esc(label)}">${opts}</optgroup>` : '';
    }).join('');
    const regions = [['all', 'World']].concat(Object.entries(S.regions));
    $('leagueRegions').innerHTML = regions.map(([id, label]) =>
      `<button type="button" class="league-region" data-region="${esc(id)}" aria-pressed="${id === S.region}">${esc(label)}</button>`).join('');
  }

  async function loadTable() {
    const body = $('leagueBody');
    body.innerHTML = '<tr><td colspan="10" class="league-loading">Loading the table…</td></tr>';
    try {
      S.table = await API.leagueTable({ season: S.season, region: S.region });
      renderAwards();
      renderTable();
      renderNote();
    } catch (e) {
      S.table = null;
      body.innerHTML = `<tr><td colspan="10"><div class="state-msg" role="status">${esc(e.message || 'The table could not be loaded.')}</div></td></tr>`;
    }
    renderTeam();
  }

  function renderTable() {
    if (!S.table) return;
    const rows = S.table.rows;
    const n = rows.length;
    const teamRow = rows.find((r) => r.k === S.team);
    let shown = S.showAll ? rows : rows.slice(0, TOP);
    if (!S.showAll && teamRow && teamRow.pos > TOP) shown = shown.concat([teamRow]);   // always show your team
    $('leagueBody').innerHTML = shown.map((r, i) => {
      const gap = !S.showAll && i === TOP ? ' lt-gap' : '';
      const zone = r.pos === 1 ? ' lt-champion' : S.showAll && r.pos > n - 3 ? ' lt-bottom' : '';
      const mine = r.k === S.team ? ' lt-mine' : '';
      const following = r.k === S.team;
      return `<tr class="${(zone + mine + gap).trim()}">
        <td class="lt-pos">${r.pos}</td>
        <td class="lt-city"><span class="lt-name">${esc(r.n)}</span><small>${esc(countryName(r.c))}</small></td>
        <td class="lt-played">${r.p}</td>
        <td class="lt-wide">${r.w}</td><td class="lt-wide">${r.d}</td><td class="lt-wide">${r.l}</td>
        <td class="lt-wide lt-gd">${r.gd > 0 ? '+' : ''}${AQI.minus(AQI.fmtInt(r.gd))}</td>
        <td class="lt-pts">${r.pts}</td>
        <td class="lt-form">${formHTML(r.form)}</td>
        <td><button type="button" class="lt-star" data-team="${esc(r.k)}" aria-pressed="${following}"
          aria-label="${following ? 'Stop following' : 'Follow'} ${esc(r.n)}">${following ? '★' : '☆'}</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="10" class="league-loading">No city played enough of this season to be ranked.</td></tr>';
    $('leagueCaption').textContent = `Air League table, ${S.table.season.label}, ${regionLabel()}: ${n} cities`;
    const more = $('leagueMore');
    more.hidden = n <= TOP;
    more.textContent = S.showAll ? 'Show the top 10' : `Show all ${AQI.fmtInt(n)} cities`;
    more.setAttribute('aria-expanded', String(S.showAll));

    // "Show all": the table scrolls inside its own box (.is-scroll in app.css), so the page stays
    // short and the button stays just under the table.
    const wrap = root.querySelector('.league-table-wrap');
    wrap.classList.toggle('is-scroll', S.showAll);
    if (S.showAll) {
      wrap.tabIndex = 0;   // keyboard users can scroll it with the arrow keys
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', `Air League table, all ${n} cities (scrolls)`);
    } else {
      ['tabindex', 'role', 'aria-label'].forEach((a) => wrap.removeAttribute(a));
    }
  }

  function regionLabel() {
    return S.region === 'all' ? 'World' : S.regions[S.region] || S.region;
  }

  function renderAwards() {
    const a = S.table.awards;
    const card = (icon, title, who, detail) => `<div class="league-award">
      <span class="league-award-icon" aria-hidden="true">${icon}</span>
      <div><div class="league-award-title">${esc(title)}</div>
      <div class="league-award-who">${esc(who.n)} <small>${esc(countryName(who.c))}</small></div>
      <div class="league-award-detail">${detail}</div></div></div>`;
    const cards = [];
    if (a.champion) {
      const c = a.champion;
      cards.push(card('🏆', 'Top of the table', c, `${c.pts} pts · ${c.w}W ${c.d}D ${c.l}L · AQI ${c.avg} against ${c.exp} expected`));
    }
    if (a.most_improved) {
      const m = a.most_improved;
      cards.push(card('📈', 'Most improved', m, `${ppm(m).toFixed(2)} points a match, up from ${m.before.toFixed(2)} in ${esc(m.before_label)}`));
    }
    if (a.best_run) {
      const r = a.best_run;
      cards.push(card('🛡️', 'Longest unbeaten run', r, `${r.run} matches without a loss`));
    }
    $('leagueAwards').innerHTML = cards.join('');
  }

  function renderNote() {
    const r = S.rules;
    const unq = S.table.unqualified;
    const live = S.table.season.kind === 'live';
    $('leagueNote').innerHTML =
      `<strong>How it works:</strong> a city's expected AQI is its median AQI for that calendar month over the previous ` +
      `${r.baseline_years} years, adjusted for the day of the week (weekends are usually cleaner). A day more than ` +
      `${Math.round(r.draw_share * 100)}% (and at least ${r.draw_points} AQI) cleaner than expected is a win, as much dirtier ` +
      `is a loss, anything closer is a draw: 3 points for a win, 1 for a draw. Ranked: cities that played at least ` +
      `${Math.round(r.qualify_share * 100)}% of the season's ${S.table.season.days} days` +
      (unq ? ` (${AQI.fmtInt(unq)} more didn't).` : '.') +
      (live ? ' The live season adds a day once it is over, from the hourly live readings.' : '') +
      ' Data: WAQI and the originating agencies (daily city values; WAQI states they are not fully verified).';
  }

  /* Events */

  $('leagueSeason').addEventListener('change', (e) => { S.season = e.target.value; S.showAll = false; loadTable(); });
  $('leagueRegions').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-region]');
    if (!btn || btn.dataset.region === S.region) return;
    S.region = btn.dataset.region;
    S.showAll = false;
    $('leagueRegions').querySelectorAll('[data-region]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    loadTable();
  });
  $('leagueMore').addEventListener('click', () => {
    S.showAll = !S.showAll;
    root.querySelector('.league-table-wrap').scrollTop = 0;   // always open at the top of the table
    renderTable();
  });
  root.addEventListener('click', (e) => {
    const pick = e.target.closest('[data-follow]');
    if (pick) { follow(pick.dataset.follow, false); return; }
    const btn = e.target.closest('[data-team]');
    if (btn) follow(btn.dataset.team, true);
  });

  renderTeam();
  loadSeasons();
  loadToday();
})();
