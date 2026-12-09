/* AutoRing core maths. No DOM access, so it runs in the browser and in Node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AutoRingLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EARTH_RADIUS_M = 6371008.8;

  function toRad(deg) { return (deg * Math.PI) / 180; }
  function toDeg(rad) { return (rad * 180) / Math.PI; }

  /** Great-circle distance in meters between {lat, lng} points (Haversine formula). */
  function haversine(a, b) {
    var dLat = toRad(b.lat - a.lat);
    var dLng = toRad(b.lng - a.lng);
    var s =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  /** Point reached by travelling `meters` from `origin` on a compass bearing (degrees). */
  function destinationPoint(origin, bearingDeg, meters) {
    var d = meters / EARTH_RADIUS_M;
    var br = toRad(bearingDeg);
    var lat1 = toRad(origin.lat);
    var lng1 = toRad(origin.lng);
    var lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
    var lng2 =
      lng1 +
      Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return { lat: toDeg(lat2), lng: ((toDeg(lng2) + 540) % 360) - 180 };
  }

  /** Moves `from` toward `to` by `meters`. Returns `to` when the step would reach or pass it. */
  function stepToward(from, to, meters) {
    var d = haversine(from, to);
    if (d <= meters) return { lat: to.lat, lng: to.lng };
    var f = meters / d;
    return { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
  }

  /** Parses "8.1234, 126.1234" style text. Returns {lat, lng} or null. */
  function parseCoords(text) {
    if (typeof text !== 'string') return null;
    var m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    var lat = parseFloat(m[1]);
    var lng = parseFloat(m[2]);
    if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) return null;
    return { lat: lat, lng: lng };
  }

  /** "340 m" under 1 km, "1.2 km" above. Rounds meters to the nearest 10 above 100 m. */
  function formatDistance(meters) {
    if (!isFinite(meters) || meters < 0) return '';
    if (meters < 1000) {
      var m = meters >= 100 ? Math.round(meters / 10) * 10 : Math.round(meters);
      return m + ' m';
    }
    return (meters / 1000).toFixed(meters < 10000 ? 1 : 0) + ' km';
  }

  /** 0 at the start of the trip, 1 once the alert radius is reached. */
  function ringProgress(dist, radius, startDist) {
    var span = startDist - radius;
    if (span <= 0) return 1;
    var p = 1 - (dist - radius) / span;
    return Math.max(0, Math.min(1, p));
  }

  return {
    haversine: haversine,
    destinationPoint: destinationPoint,
    stepToward: stepToward,
    parseCoords: parseCoords,
    formatDistance: formatDistance,
    ringProgress: ringProgress
  };
});
