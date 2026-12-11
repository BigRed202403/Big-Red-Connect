// Big Red Connect — homepage hero only, 2026-12-11.
(() => {
  "use strict";
  const LAT = 35.4676, LON = -97.5164;
  const RAD = Math.PI / 180;
  const ROOT = "/assets/hero/";
  const VALID = new Set(["clear", "cloudy", "rain", "snow", "fog"]);
  const MAX_OBS_AGE = 2 * 60 * 60 * 1000;
  const WEATHER_INTERVAL = 10 * 60 * 1000;
  const STORE = "brc-hero-weather-v1";
  // Approximate solar elevation at OKC; UTC input handles DST and remote visitors.
  function phaseFor(date) {
    const year = date.getUTCFullYear();
    const day = Math.floor((Date.UTC(year, date.getUTCMonth(), date.getUTCDate()) - Date.UTC(year, 0, 1)) / 86400000) + 1;
    const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
    const g = 2 * Math.PI / days * (day - 1 + (hours - 12) / 24);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2*g) - 0.040849 * Math.sin(2*g));
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2*g) + 0.000907 * Math.sin(2*g) - 0.002697 * Math.cos(3*g) + 0.00148 * Math.sin(3*g);
    const solar = ((hours * 60 + eq + 4 * LON) % 1440 + 1440) % 1440;
    const ha = (solar / 4 - 180) * RAD;
    const sinElev = Math.sin(LAT * RAD) * Math.sin(decl) + Math.cos(LAT * RAD) * Math.cos(decl) * Math.cos(ha);
    const elev = Math.asin(Math.max(-1, Math.min(1, sinElev))) / RAD;
    if (elev < -6) return "night";
    if (elev < 7) return ha < 0 ? "dawn" : "sunset";
    return "day";
  }
  function validWeather(data, now = Date.now()) {
    if (!data || !VALID.has(data.condition)) return false;
    const age = now - Date.parse(data.observedAt);
    return Number.isFinite(age) && age >= -300000 && age <= MAX_OBS_AGE;
  }
  function sceneFor(phase, condition) {
    if (condition === "rain" || condition === "snow" || condition === "fog") {
      return {name:condition, shade:phase === "night" ? (condition === "rain" ? 0.10 : 0.40) : 0};
    }
    if (condition === "cloudy" && phase === "day") return {name:"cloudy", shade:0};
    return {name:phase, shade:0};
  }
  // Browser-only setup
  const root = document.documentElement;
  let weather = null, lastCheck = 0, pending = false, active = "", serial = 0;
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) || "null");
    if (saved && Date.now() - saved.checkedAt < WEATHER_INTERVAL && validWeather(saved.data)) {
      weather = saved.data;
      lastCheck = saved.checkedAt;
    }
  } catch (_) {}
  function render(initial = false) {
    const phase = phaseFor(new Date());
    const condition = validWeather(weather) ? weather.condition : null;
    const scene = sceneFor(phase, condition);
    const key = scene.name + ":" + scene.shade;
    if (key === active) return;
    const token = ++serial;
    function apply() {
      if (token !== serial) return;
      root.style.setProperty("--brc-hero-image", 'url("' + ROOT + scene.name + '.webp")');
      root.style.setProperty("--brc-hero-shade", String(scene.shade));
      root.dataset.heroScene = scene.name;
      root.dataset.heroPhase = phase;
      active = key;
    }
    if (initial || !active) { apply(); return; }
    // Swap only after the replacement has loaded; never blank the hero.
    const image = new Image();
    image.onload = apply;
    image.src = ROOT + scene.name + ".webp";
  }
  async function refreshWeather() {
    if (pending || Date.now() - lastCheck < WEATHER_INTERVAL) return;
    pending = true;
    lastCheck = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch("/api/hero-weather", {cache:"no-store", signal:controller.signal});
      if (!response.ok) throw new Error("weather unavailable");
      const data = await response.json();
      weather = validWeather(data) ? data : null;
      if (weather) {
        try { sessionStorage.setItem(STORE, JSON.stringify({checkedAt:lastCheck,data:weather})); } catch (_) {}
      }
    } catch (_) {
      weather = null;
      try { sessionStorage.removeItem(STORE); } catch (_) {}
    } finally {
      clearTimeout(timeout);
      pending = false;
      render();
    }
  }
  render(true);
  function tick() {
    if (document.hidden) return;
    render();
    refreshWeather();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tick, {once:true});
  else tick();
  document.addEventListener("visibilitychange", tick);
  setInterval(tick, 60000);
})();
