/*
 * Outdoor activity planner: turns an AQI (live or forecast) into a verdict for one activity and,
 * optionally, one sensitive group. The rules follow the US EPA's AQI activity guidance (AirNow).
 * Group tips: US EPA "Air Quality Guide for Particle Pollution" (EPA-452/F-23-002, 2023).
 * This is general published guidance, not medical advice.
 * The profile stays in this browser (localStorage) and is never sent to the server or AeroBot.
 */
window.Planner = (function () {
  'use strict';
  const KEY = 'aerocast.profile.v1';

  // effort: light = short and easy; heavy = vigorous; prolonged = many hours outside.
  const ACTIVITIES = [
    { id: 'walk', label: 'Walking', icon: '🚶', effort: 'light' },
    { id: 'cycle', label: 'Cycling', icon: '🚴', effort: 'heavy' },
    { id: 'run', label: 'Running or sports', icon: '🏃', effort: 'heavy' },
    { id: 'play', label: "Children's outdoor play", icon: '🧒', effort: 'heavy', sensitive: true },
    { id: 'work', label: 'Outdoor work', icon: '👷', effort: 'prolonged' },
  ];
  // name: how the advice refers to the group. tip: what the US EPA / AirNow publish for that group.
  const GROUPS = [
    { id: 'lung', label: 'Asthma or lung condition', name: 'people with asthma or a lung condition',
      tip: 'If you have asthma, follow your asthma action plan and keep quick-relief medicine handy.' },
    { id: 'heart', label: 'Heart condition', name: 'people with a heart condition',
      tip: 'Palpitations, shortness of breath or unusual fatigue may indicate a serious problem. If you have any of these, contact your health care provider.' },
    { id: 'older', label: 'Older adult (65+)', name: 'older adults',
      tip: 'Older adults are at greater risk, possibly because of undiagnosed heart or lung disease. Watch for symptoms such as coughing or shortness of breath.' },
    { id: 'child', label: 'Child or teenager', name: 'children and teenagers',
      tip: 'Children and teenagers are at greater risk because their lungs are still developing and they breathe more air per pound of body weight than adults. Make outdoor activities shorter and less intense.' },
    { id: 'pregnant', label: 'Pregnant', name: 'pregnant people',
      tip: 'Pregnant people are among those at greater risk from particle pollution. Follow the sensitive-group advice and exercise away from busy roads.' },
  ];
  const TIP_SOURCE = 'US EPA, Air Quality Guide for Particle Pollution (February 2023), and AirNow';

  const LEVELS = {
    go: { rank: 0, icon: '✅', label: 'Good to go' },
    easy: { rank: 1, icon: '⚠️', label: 'Take it easier' },
    reduce: { rank: 2, icon: '🔶', label: 'Reduce or shorten' },
    avoid: { rank: 3, icon: '⛔', label: 'Avoid, move indoors' },
  };

  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      if (v && ACTIVITIES.some((a) => a.id === v.activity)) {
        return {
          activity: v.activity,
          // older profiles may hold several groups; keep only the first
          groups: Array.isArray(v.groups) ? v.groups.filter((g) => GROUPS.some((x) => x.id === g)).slice(0, 1) : [],
          limit: Number.isFinite(v.limit) ? v.limit : null,
        };
      }
    } catch (e) { /* ignore */ }
    return { activity: 'run', groups: [], limit: null };
  }

  function save(profile) {
    try { localStorage.setItem(KEY, JSON.stringify(profile)); } catch (e) { /* storage unavailable */ }
    window.dispatchEvent(new CustomEvent('profile:change', { detail: profile }));
  }

  const activityOf = (profile) => ACTIVITIES.find((a) => a.id === profile.activity) || ACTIVITIES[2];

  /* The visitor's AQI limit. Until one is chosen on the Live page, it follows the EPA guidance:
     100 for sensitive groups (or children's play), 150 for everyone else. */
  function limitFor(profile) {
    if (profile && Number.isFinite(profile.limit)) return profile.limit;
    const p = profile || { activity: 'run', groups: [] };
    return p.groups.length || activityOf(p).sensitive ? 100 : 150;
  }

  /* The EPA rule table. Returns { level, why, tip }: `why` names the chosen group, and `tip` is
     that group's published tip on days above AQI 100 (where the EPA guide gives them), else null. */
  function recommend(aqi, profile) {
    const act = activityOf(profile);
    const group = GROUPS.find((g) => g.id === profile.groups[0]);   // one group at a time
    const sensitive = !!group || !!act.sensitive;
    const exerting = act.effort !== 'light'; // heavy or prolonged exertion
    const v = Math.max(0, Number(aqi) || 0);
    // children's play counts as sensitive even with no group chosen
    const who = !sensitive ? 'most people' : group ? group.name : 'children at play';
    let level;
    let why;
    if (v <= 50) {
      level = 'go'; why = 'Air quality is good. No limits for anyone.';
    } else if (v <= 100) {
      if (sensitive && exerting) { level = 'easy'; why = 'Moderate air: unusually sensitive people should ease off long or hard exertion.'; }
      else { level = 'go'; why = 'Moderate air is acceptable for normal activity.'; }
    } else if (v <= 150) {
      if (sensitive) { level = exerting ? 'reduce' : 'easy'; why = `Unhealthy for sensitive groups, which include ${who}: reduce long or heavy exertion and take more breaks.`; }
      else { level = exerting ? 'easy' : 'go'; why = 'Fine for most people, but watch for coughing or shortness of breath during hard effort.'; }
    } else if (v <= 200) {
      if (sensitive) { level = exerting ? 'avoid' : 'reduce'; why = `Unhealthy: ${who} should avoid long or heavy exertion and consider moving indoors.`; }
      else { level = exerting ? 'reduce' : 'easy'; why = 'Unhealthy: everyone should cut back on long or heavy exertion.'; }
    } else if (v <= 300) {
      if (sensitive) { level = 'avoid'; why = `Very unhealthy: ${who} should avoid all outdoor physical activity.`; }
      else { level = exerting ? 'avoid' : 'reduce'; why = 'Very unhealthy: avoid long or heavy exertion outdoors; keep anything outside short.'; }
    } else {
      level = 'avoid'; why = 'Hazardous: everyone should avoid all physical activity outdoors.';
    }
    const tip = v > 100 && group ? { label: group.label, text: group.tip } : null;
    return { level, why, tip, ...LEVELS[level] };
  }

  /* One-line summary for cards, e.g. "🏃 Now ✅ · Tomorrow ⚠️ · Thu ⛔". */
  function summary(todayAqi, days, profile) {
    const parts = [['Now', todayAqi]].concat((days || []).map((d) => [AQI.dayLabel(d.date), d.aqi]));
    return `${activityOf(profile).icon} ` + parts.map(([l, a]) => `${l} ${recommend(a, profile).icon}`).join(' · ');
  }

  return { ACTIVITIES, GROUPS, LEVELS, TIP_SOURCE, load, save, recommend, summary, activityOf, limitFor };
})();
