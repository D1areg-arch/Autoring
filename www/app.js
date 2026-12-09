/* AutoRing app logic. Everything stays on this device. */
(function () {
  'use strict';

  var L = window.AutoRingLib;
  var STORE_KEY = 'autoring.v1';
  var DEFAULT_RADIUS = 300; // meters. Assumption: the proposal says "configurable" but names no default.
  var SIM_SPEED_MPS = 60;   // fast on purpose so a test ride takes about 25 seconds
  var SIM_START_M = 1500;

  /* ---------- storage (every access guarded) ---------- */
  var state = { stops: [], destinationId: null, radius: DEFAULT_RADIUS };
  var trip = null; // null when no trip is running or finished

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && Array.isArray(data.stops)) {
        state.stops = data.stops.filter(function (s) {
          return s && typeof s.id === 'string' && typeof s.name === 'string' &&
            typeof s.lat === 'number' && typeof s.lng === 'number';
        });
        state.destinationId = state.stops.some(function (s) { return s.id === data.destinationId; })
          ? data.destinationId : null;
        var r = Number(data.radius);
        state.radius = r >= 50 && r <= 1000 ? r : DEFAULT_RADIUS;
      }
    } catch (e) { /* storage unavailable or corrupt: start empty */ }
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  /* ---------- tiny DOM helper ---------- */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'text') el.textContent = attrs[k];
        else if (k === 'class') el.className = attrs[k];
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] === true) el.setAttribute(k, '');
        else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }
  function $(id) { return document.getElementById(id); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  function currentStop() {
    for (var i = 0; i < state.stops.length; i++) if (state.stops[i].id === state.destinationId) return state.stops[i];
    return null;
  }
  function tripActive() { return !!trip && (trip.status === 'locating' || trip.status === 'monitoring' || trip.status === 'alerting'); }
  function announce(text) { $('trip-status').textContent = text; }

  /* ---------- routing ---------- */
  var VIEWS = ['trip', 'stops', 'about'];
  var firstRoute = true;

  function route() {
    var name = (location.hash || '#trip').slice(1);
    if (VIEWS.indexOf(name) === -1) name = 'trip';
    VIEWS.forEach(function (v) {
      $('view-' + v).hidden = v !== name;
      var tab = document.querySelector('[data-tab="' + v + '"]');
      if (v === name) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    });
    if (name === 'trip') renderTrip();
    if (name === 'stops') { renderStops(); showMap(); }
    if (!firstRoute) $(name + '-title').focus();
    firstRoute = false;
    window.scrollTo(0, 0);
  }

  /* ---------- trip view ---------- */
  var RING_C = 2 * Math.PI * 86;

  function renderTrip() {
    var body = $('trip-body');
    clear(body);
    var dest = currentStop();

    if (!dest) {
      var empty = h('div', { class: 'card' },
        h('h3', { text: 'No destination yet' }),
        h('p', { text: state.stops.length
          ? 'Pick one of your saved stops to ring for.'
          : 'Save the stop where you get off, then AutoRing can watch the distance for you.' }),
        h('a', { class: 'btn btn-primary', href: '#stops', text: state.stops.length ? 'Choose a stop' : 'Add your first stop' })
      );
      body.appendChild(empty);
      return;
    }

    if (!trip) return renderTripReady(body, dest);

    switch (trip.status) {
      case 'locating': return renderLocating(body, dest);
      case 'monitoring':
      case 'alerting': return renderMonitoring(body, dest);
      case 'finished': return renderFinished(body, dest);
      case 'error': return renderTripError(body, dest);
    }
  }

  function destinationBlock(dest) {
    return h('div', { class: 'destination' },
      h('span', { class: 'label', text: 'Getting off at' }),
      h('span', { class: 'name', text: dest.name })
    );
  }

  function renderTripReady(body, dest) {
    var out = h('output', { id: 'radius-out', for: 'radius', text: state.radius + ' m' });
    var slider = h('input', {
      id: 'radius', type: 'range', min: '50', max: '1000', step: '50', value: String(state.radius),
      oninput: function (e) {
        state.radius = Number(e.target.value);
        out.textContent = state.radius + ' m';
        save();
      }
    });
    body.appendChild(h('div', { class: 'card' },
      destinationBlock(dest),
      h('div', { class: 'radius-line' }, h('label', { for: 'radius', text: 'Ring when I am within' }), out),
      slider,
      h('p', { class: 'hint', text: 'A bigger radius warns you earlier. A bus covers about 170 m in 10 seconds at 60 km/h, so very small radii leave little time.' })
    ));
    body.appendChild(h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', id: 'start', text: 'Start trip alert', onclick: function () { startTrip(false); } }),
      h('a', { class: 'btn btn-secondary', href: '#stops', text: 'Change stop' })
    ));
    body.appendChild(h('p', { class: 'hint', text: 'No bus handy? Run a simulated ride to hear the alarm.' }));
    body.appendChild(h('button', { type: 'button', class: 'btn btn-secondary', id: 'simulate', text: 'Run a simulated ride', onclick: function () { startTrip(true); } }));
  }

  function renderLocating(body, dest) {
    body.appendChild(h('div', { class: 'card' },
      destinationBlock(dest),
      h('div', { class: 'loading', role: 'status' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('span', { id: 'locating-text', text: 'Finding your location' })
      ),
      h('p', { id: 'trip-warning', class: 'hint', text: '' })
    ));
    body.appendChild(h('button', { type: 'button', class: 'btn btn-secondary', text: 'Cancel', onclick: cancelTrip }));
  }

  function renderMonitoring(body, dest) {
    if (trip.simulated) {
      body.appendChild(h('p', { class: 'notice', text: 'Simulated ride. This is not your real location.' }));
    }
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'ring');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Distance ring. The ring fills as you get closer to the alert radius.');
    function mk(tag, attrs) {
      var n = document.createElementNS(svgNS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      return n;
    }
    svg.appendChild(mk('circle', { class: 'track', cx: 100, cy: 100, r: 86 }));
    svg.appendChild(mk('circle', { id: 'ring-bar', class: 'bar', cx: 100, cy: 100, r: 86, 'stroke-dasharray': RING_C, 'stroke-dashoffset': RING_C }));
    var dist = mk('text', { id: 'ring-dist', class: 'dist', x: 100, y: 108 });
    dist.textContent = '';
    var sub = mk('text', { class: 'sub', x: 100, y: 130 });
    sub.textContent = 'to your stop';
    svg.appendChild(dist);
    svg.appendChild(sub);

    body.appendChild(destinationBlock(dest));
    body.appendChild(h('div', { class: 'ring-wrap' }, svg));
    body.appendChild(h('dl', { class: 'facts' },
      h('dt', { text: 'Ring within' }), h('dd', { text: state.radius + ' m' }),
      h('dt', { text: 'GPS accuracy' }), h('dd', { id: 'fact-acc', text: '' }),
      h('dt', { text: 'Last update' }), h('dd', { id: 'fact-time', text: '' })
    ));
    body.appendChild(h('p', { id: 'trip-warning', class: 'notice warn', hidden: true, text: '' }));
    body.appendChild(h('p', { class: 'hint', text: 'Keep this page open and the screen on. Browsers can pause location updates when the screen is off.' }));
    body.appendChild(h('button', { type: 'button', class: 'btn btn-secondary', id: 'stop', text: 'Stop trip alert', onclick: cancelTrip }));
    updateReadout();
  }

  function renderFinished(body, dest) {
    body.appendChild(h('div', { class: 'card' },
      h('h3', { text: 'Trip finished' }),
      h('p', { text: 'The alarm rang for ' + dest.name + '. Safe travels.' })
    ));
    body.appendChild(h('button', { type: 'button', class: 'btn btn-primary', text: 'Start another trip', onclick: function () { trip = null; renderTrip(); } }));
  }

  function renderTripError(body, dest) {
    body.appendChild(h('div', { class: 'card' },
      h('h3', { text: 'Location is not working' }),
      h('p', { class: 'msg error', role: 'alert', text: trip.message })
    ));
    body.appendChild(h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Try again', onclick: function () { trip = null; startTrip(false); } }),
      h('button', { type: 'button', class: 'btn btn-secondary', text: 'Back', onclick: function () { trip = null; renderTrip(); } })
    ));
  }

  function updateReadout() {
    if (!trip || trip.dist == null) return;
    var d = $('ring-dist');
    if (!d) return;
    d.textContent = L.formatDistance(trip.dist);
    var p = L.ringProgress(trip.dist, state.radius, trip.startDist);
    $('ring-bar').setAttribute('stroke-dashoffset', String(RING_C * (1 - p)));
    $('fact-acc').textContent = trip.accuracy != null ? '±' + Math.round(trip.accuracy) + ' m' : 'unknown';
    $('fact-time').textContent = new Date(trip.updatedAt).toLocaleTimeString();
  }

  function setWarning(text) {
    var w = $('trip-warning');
    if (!w) return;
    w.textContent = text || '';
    if (w.classList.contains('notice')) w.hidden = !text;
  }

  /* ---------- trip engine ---------- */
  function startTrip(simulated) {
    var dest = currentStop();
    if (!dest) return;
    primeAudio(); // must happen inside the tap so the browser allows sound later

    if (!simulated) {
      if (!('geolocation' in navigator)) return failTrip('This browser cannot read your location.');
      if (window.isSecureContext === false) return failTrip('Location only works on a secure (https) page. Open AutoRing from an https address.');
    }

    trip = { status: 'locating', simulated: simulated, dist: null, startDist: null, accuracy: null, updatedAt: 0, watchId: null, timer: null, alarmTimer: null };
    keepAwake(true);
    renderTrip();
    announce('Finding your location.');

    if (simulated) {
      var from = L.destinationPoint({ lat: dest.lat, lng: dest.lng }, 200, SIM_START_M);
      var pos = from;
      trip.timer = setInterval(function () {
        pos = L.stepToward(pos, dest, SIM_SPEED_MPS);
        onPosition({ coords: { latitude: pos.lat, longitude: pos.lng, accuracy: 5 } });
      }, 1000);
      onPosition({ coords: { latitude: pos.lat, longitude: pos.lng, accuracy: 5 } });
      return;
    }

    trip.watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 20000
    });
  }

  function onPosition(p) {
    if (!trip || (trip.status !== 'locating' && trip.status !== 'monitoring')) return;
    var dest = currentStop();
    if (!dest) return;
    var here = { lat: p.coords.latitude, lng: p.coords.longitude };
    trip.dist = L.haversine(here, dest);
    trip.accuracy = typeof p.coords.accuracy === 'number' ? p.coords.accuracy : null;
    trip.updatedAt = Date.now();

    if (trip.status === 'locating') {
      trip.status = 'monitoring';
      trip.startDist = Math.max(trip.dist, state.radius + 1);
      renderTrip();
      announce('Watching your distance to ' + dest.name + '.');
    } else {
      setWarning('');
      updateReadout();
    }

    if (trip.dist <= state.radius) triggerAlarm(dest);
  }

  function onGeoError(err) {
    if (!trip) return;
    if (err.code === 1) {
      return failTrip('Location permission is off. Allow location for this page in your browser settings, then try again.');
    }
    var msg = err.code === 3
      ? 'Still looking for a GPS signal. Try moving near a window or out in the open.'
      : 'Your position is not available right now. Waiting for a signal.';
    setWarning(msg);
  }

  function failTrip(message) {
    stopEngine();
    trip = { status: 'error', message: message };
    renderTrip();
    announce(message);
  }

  function stopEngine() {
    if (!trip) return;
    if (trip.watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(trip.watchId);
    if (trip.timer) clearInterval(trip.timer);
    stopAlarmSound();
    keepAwake(false);
  }

  function cancelTrip() {
    stopEngine();
    hideAlarm();
    trip = null;
    renderTrip();
    announce('Trip alert stopped.');
  }

  /* ---------- alarm ---------- */
  var audioCtx = null;
  var alarmTimer = null;
  var lastFocus = null;

  function primeAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { /* sound unavailable; vibration and screen still work */ }
  }

  function beep() {
    try {
      if (audioCtx) {
        var o = audioCtx.createOscillator();
        var g = audioCtx.createGain();
        o.type = 'square';
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.4);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(); o.stop(audioCtx.currentTime + 0.45);
      }
    } catch (e) { /* ignore */ }
    try { if (navigator.vibrate) navigator.vibrate([400, 150, 400]); } catch (e) { /* ignore */ }
  }

  function stopAlarmSound() {
    if (alarmTimer) { clearInterval(alarmTimer); alarmTimer = null; }
    try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) { /* ignore */ }
  }

  function triggerAlarm(dest) {
    if (trip.status === 'alerting') return;
    trip.status = 'alerting';
    $('alarm-desc').textContent = 'You are about ' + L.formatDistance(trip.dist) + ' from ' + dest.name + '. Get ready to get off.';
    lastFocus = document.activeElement;
    $('alarm').hidden = false;
    $('alarm-dismiss').focus();
    beep();
    alarmTimer = setInterval(beep, 1300);
  }

  function hideAlarm() {
    $('alarm').hidden = true;
    stopAlarmSound();
  }

  function dismissAlarm() {
    if (!trip || trip.status !== 'alerting') { hideAlarm(); return; }
    stopEngine();
    hideAlarm();
    trip = { status: 'finished' };
    renderTrip();
    announce('Alert dismissed. Trip finished.');
    if (lastFocus && document.contains(lastFocus)) { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
    $('trip-title').focus();
  }

  /* Wake lock keeps the screen on during a trip where the browser supports it. */
  var wakeLock = null;
  function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && navigator.wakeLock.request) {
        navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {});
      } else if (!on && wakeLock) {
        wakeLock.release().catch(function () {});
        wakeLock = null;
      }
    } catch (e) { /* ignore */ }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && trip && (trip.status === 'monitoring' || trip.status === 'locating')) keepAwake(true);
  });

  /* Keyboard: keep focus inside the alarm, Escape dismisses it (R-32) */
  document.addEventListener('keydown', function (e) {
    if ($('alarm').hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); dismissAlarm(); }
    else if (e.key === 'Tab') { e.preventDefault(); $('alarm-dismiss').focus(); }
  });

  /* ---------- stops view ---------- */
  function renderStops() {
    var wrap = $('stops-list-wrap');
    clear(wrap);
    if (!state.stops.length) {
      wrap.appendChild(h('div', { class: 'card' },
        h('h3', { text: 'No saved stops yet' }),
        h('p', { text: 'Pick the stop where you get off on the map below.' })
      ));
      return;
    }
    var locked = tripActive();
    if (locked) wrap.appendChild(h('p', { class: 'notice', text: 'A trip alert is running. Stop it on the Trip tab to change stops.' }));
    var ul = h('ul', { class: 'stops' });
    state.stops.forEach(function (s) {
      var isCurrent = s.id === state.destinationId;
      ul.appendChild(h('li', { class: 'stop' + (isCurrent ? ' current' : '') },
        h('div', { class: 'name', text: s.name }),
        h('div', { class: 'actions' },
          h('button', {
            type: 'button', class: 'btn btn-secondary',
            disabled: locked || isCurrent,
            'aria-label': (isCurrent ? 'Current destination: ' : 'Set as destination: ') + s.name,
            text: isCurrent ? 'Current destination' : 'Set as destination',
            onclick: function () { state.destinationId = s.id; save(); location.hash = '#trip'; }
          }),
          h('button', {
            type: 'button', class: 'btn btn-danger', disabled: locked,
            'aria-label': 'Delete ' + s.name, text: 'Delete',
            onclick: function () { removeStop(s); }
          })
        )
      ));
    });
    wrap.appendChild(ul);
  }

  function removeStop(s) {
    if (!window.confirm('Delete "' + s.name + '"?')) return;
    state.stops = state.stops.filter(function (x) { return x.id !== s.id; });
    if (state.destinationId === s.id) state.destinationId = null;
    save();
    renderStops();
  }

  function stopMsg(text, isError) {
    var m = $('stop-msg');
    m.textContent = text || '';
    m.className = 'msg' + (isError ? ' error' : '');
    m.setAttribute('role', isError ? 'alert' : 'status');
  }

  /* ---------- map (OpenStreetMap via Leaflet) ---------- */
  var DEFAULT_CENTER = [8.2133, 126.3224]; // Bislig City, only used until the map finds the passenger
  var LOCATE_LABEL = 'Use my current location';
  var map = null;
  var marker = null;
  var picked = null; // { lat, lng } of the pin, or null

  function pinStatus(text) { $('pin-status').textContent = text; }

  function ensureMap() {
    if (map) return true;
    var LF = window.L; // Leaflet (this file's own "L" is AutoRingLib)
    if (!LF || !LF.map) { stopMsg('The map could not load. Close and reopen the app.', true); return false; }
    var dest = currentStop();
    map = LF.map('map', { center: dest ? [dest.lat, dest.lng] : DEFAULT_CENTER, zoom: dest ? 16 : 13 });
    LF.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    map.on('click', function (e) { setPin(e.latlng.lat, e.latlng.lng, false); });
    if (!dest) locateUser(false); // quietly move the map to the passenger
    return true;
  }

  function showMap() {
    if (!ensureMap()) return;
    // The map lives in a view that was hidden, so Leaflet must re-measure it.
    setTimeout(function () { map.invalidateSize(); }, 0);
  }

  function setPin(lat, lng, recenter) {
    var LF = window.L;
    picked = { lat: lat, lng: lng };
    if (!marker) {
      var icon = LF.divIcon({ className: 'pin-wrap', html: '<span class="pin"></span>', iconSize: [30, 30], iconAnchor: [15, 30] });
      marker = LF.marker([lat, lng], { icon: icon, draggable: true, alt: 'Chosen stop' }).addTo(map);
      marker.on('dragend', function () {
        var ll = marker.getLatLng();
        picked = { lat: ll.lat, lng: ll.lng };
        pinStatus('Pin moved. Name the stop and save it.');
      });
    } else {
      marker.setLatLng([lat, lng]);
    }
    if (recenter) map.setView([lat, lng], Math.max(map.getZoom(), 17));
    pinStatus('Spot chosen. Name the stop and save it.');
    stopMsg('', false);
  }

  function clearPin() {
    picked = null;
    if (marker) { marker.remove(); marker = null; }
    pinStatus('No spot chosen yet.');
  }

  /* dropPin true: the button. dropPin false: quiet move of the map when it first opens. */
  function locateUser(dropPin) {
    var btn = $('use-location');
    if (!('geolocation' in navigator)) {
      if (dropPin) stopMsg('This device cannot read your location. Tap the map instead.', true);
      return;
    }
    if (dropPin) {
      btn.disabled = true;
      btn.textContent = 'Finding your location';
      stopMsg('', false);
    }
    navigator.geolocation.getCurrentPosition(function (p) {
      if (dropPin) { btn.disabled = false; btn.textContent = LOCATE_LABEL; }
      if (!map) return;
      if (dropPin) setPin(p.coords.latitude, p.coords.longitude, true);
      else if (!picked) map.setView([p.coords.latitude, p.coords.longitude], 16);
    }, function (err) {
      if (!dropPin) return;
      btn.disabled = false; btn.textContent = LOCATE_LABEL;
      stopMsg(err.code === 1
        ? 'Location permission is off. Allow it in your phone settings, or tap the map instead.'
        : 'Could not get your location. Move to an open area and try again, or tap the map instead.', true);
    }, dropPin
      ? { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      : { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
  }

  $('use-location').addEventListener('click', function () {
    if (!ensureMap()) return;
    locateUser(true);
  });

  $('stop-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('stop-name').value.trim();
    if (!name) { stopMsg('Give the stop a name.', true); $('stop-name').focus(); return; }
    if (!picked) { stopMsg('Tap the map to choose where you get off.', true); return; }
    var id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 's' + Date.now() + Math.random().toString(16).slice(2);
    state.stops.push({ id: id, name: name, lat: picked.lat, lng: picked.lng });
    if (!state.destinationId) state.destinationId = id;
    save();
    $('stop-form').reset();
    clearPin();
    stopMsg('Saved ' + name + '.', false);
    renderStops();
  });

  /* ---------- about view ---------- */
  $('wipe').addEventListener('click', function () {
    if (!window.confirm('Delete all saved stops and settings from this device?')) return;
    stopEngine(); hideAlarm(); trip = null;
    state = { stops: [], destinationId: null, radius: DEFAULT_RADIUS };
    try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
    $('wipe-msg').textContent = 'All saved data deleted.';
  });

  $('alarm-dismiss').addEventListener('click', dismissAlarm);

  /* ---------- boot ---------- */
  load();
  window.addEventListener('hashchange', route);
  route();
})();
