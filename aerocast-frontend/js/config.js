/*
 * Front-end settings. API_BASE is the local Flask server when the site is opened from localhost,
 * otherwise PRODUCTION_API_BASE (set it to the deployed backend's URL, no trailing slash).
 */
(function () {
  var LOCAL_API_BASE = 'http://127.0.0.1:5000';
  var PRODUCTION_API_BASE = 'https://YOUR-BACKEND.onrender.com';

  var host = window.location.hostname;
  var isLocal = host === 'localhost' || host === '127.0.0.1' || host === '';

  window.APP_CONFIG = {
    APP_NAME: 'AeroCast',
    TAGLINE: 'Predict. Visualise. Breathe easier.',
    AUTHOR: 'Ho Guan Lin (TP070102)',   // shown in the footer's copyright line
    API_BASE: isLocal ? LOCAL_API_BASE : PRODUCTION_API_BASE,
    DEFAULT_CITY: 'Kuala Lumpur',
  };
})();
