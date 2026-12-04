/* Open-Meteo provides forecasts under CC BY 4.0. Geocoding data is from GeoNames. */
(() => {
  "use strict";

  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
  const CACHE_KEY = "arc-relay.weather.v1";
  const POLL_MS = 15 * 60 * 1000;
  const RETRY_MS = 5 * 60 * 1000;
  const MAX_STALE_MS = 24 * 60 * 60 * 1000;
  const DEFAULT_LOCATION = "Tehran, IR";
  const DEFAULT_STATION = { city: "Tehran", country: "IR", latitude: 35.69439, longitude: 51.42151 };
  const conditions = {
    0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
    56: "Light freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain",
    65: "Heavy rain", 66: "Light freezing rain", 67: "Freezing rain", 71: "Light snow",
    73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Light rain showers",
    81: "Rain showers", 82: "Heavy rain showers", 85: "Light snow showers",
    86: "Heavy snow showers", 95: "Thunderstorm", 96: "Thunderstorm with hail",
    99: "Thunderstorm with heavy hail"
  };

  let settings = { enabled: true, location: DEFAULT_LOCATION, unit: "C" };
  let started = false;
  let generation = 0;
  let timer;
  let controller;
  let record;
  let status = "loading";
  let error = "";

  const numeric = value => typeof value === "number" && Number.isFinite(value) ? value : null;
  const normalize = value => value.trim().toLowerCase().replace(/\s+/g, " ");
  const clock = iso => typeof iso === "string" && iso.length >= 16 ? iso.slice(11, 16) : null;
  const describe = code => conditions[code] || "Conditions unavailable";

  function cacheAge() {
    return record ? Math.max(0, Date.now() - Date.parse(record.data.updatedAt)) : Infinity;
  }

  function restore() {
    try {
      const entry = JSON.parse(localStorage.getItem(CACHE_KEY));
      if (entry && entry.key === normalize(settings.location) && entry.station && entry.data &&
          numeric(entry.data.temperature) !== null && Array.isArray(entry.data.forecast) &&
          Number.isFinite(Date.parse(entry.data.updatedAt))) return entry;
    } catch (_) { /* Wallpaper settings may disable local storage. */ }
    return null;
  }

  function publish() {
    const available = (status === "live" || status === "cached") && record;
    const convert = value => numeric(value) === null ? null :
      Math.round((settings.unit === "F" ? value * 9 / 5 + 32 : value) * 10) / 10;
    const station = record && record.station;
    const base = {
      status, error, unit: settings.unit, windUnit: "km/h", city: station ? station.city : settings.location,
      country: station ? station.country : "", latitude: station ? station.latitude : null,
      longitude: station ? station.longitude : null, timezone: null, temperature: null, feelsLike: null,
      high: null, low: null, humidity: null, pressure: null, wind: null, windDirection: null,
      code: null, description: "", isDay: null, observedAt: null, updatedAt: null,
      sunrise: null, sunset: null, forecast: []
    };
    if (available) {
      const data = record.data;
      Object.assign(base, data, {
        temperature: convert(data.temperature), feelsLike: convert(data.feelsLike),
        high: convert(data.high), low: convert(data.low),
        forecast: data.forecast.map(day => Object.assign({}, day, { high: convert(day.high), low: convert(day.low) }))
      });
    }
    window.dispatchEvent(new CustomEvent("arc-weather", { detail: base }));
    return base;
  }

  async function json(url, params, signal) {
    const query = new URL(url);
    for (const key of Object.keys(params)) query.searchParams.set(key, params[key]);
    const response = await fetch(query.toString(), {
      signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer"
    });
    if (!response.ok) throw new Error("Weather service returned HTTP " + response.status);
    return response.json();
  }

  async function stationFor(location, signal) {
    if (record && record.station) return record.station;
    if (normalize(location) === normalize(DEFAULT_LOCATION)) return DEFAULT_STATION;
    const parts = location.split(",").map(s => s.trim());
    const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
    if (parts.length === 2 && parts.every(p => decimal.test(p))) {
      const [latitude, longitude] = parts.map(Number);
      if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error("Coordinates outside range");
      return { city: latitude.toFixed(2) + "°, " + longitude.toFixed(2) + "°", country: "", latitude, longitude };
    }
    if (!parts[0] || parts[0].length < 2) throw new Error("Enter a city or coordinates");
    const params = { name: parts.shift(), count: 20, language: "en", format: "json" };
    if (parts.length && /^[a-z]{2}$/i.test(parts[parts.length - 1])) params.countryCode = parts.pop().toUpperCase();
    const place = await json(GEOCODING_URL, params, signal);
    const options = Array.isArray(place.results) ? place.results : [];
    const match = options.find(result => parts.filter(Boolean).every(part =>
      [result.admin1, result.admin2, result.admin3, result.country].some(text => text && normalize(text) === normalize(part))
    ));
    if (!match) throw new Error("Station not found");
    return {
      city: match.name, country: match.country_code || "", latitude: match.latitude, longitude: match.longitude
    };
  }

  function parseForecast(weather) {
    const current = weather.current || {};
    if (numeric(current.temperature_2m) === null) throw new Error("Temperature unavailable");
    const daily = weather.daily || {};
    const dates = Array.isArray(daily.time) ? daily.time.slice(0, 4) : [];
    const forecast = dates.map((date, i) => {
      const value = key => (daily[key] || [])[i];
      const code = numeric(value("weather_code"));
      return {
        date, high: numeric(value("temperature_2m_max")), low: numeric(value("temperature_2m_min")),
        code, description: describe(code), sunrise: clock(value("sunrise")), sunset: clock(value("sunset"))
      };
    });
    const today = forecast[0] || {};
    const time = current.time ? Date.parse(current.time + "Z") - (weather.utc_offset_seconds || 0) * 1000 : NaN;
    const todayCode = numeric(current.weather_code);
    return {
      temperature: current.temperature_2m, feelsLike: numeric(current.apparent_temperature),
      humidity: numeric(current.relative_humidity_2m), pressure: numeric(current.surface_pressure),
      wind: numeric(current.wind_speed_10m), windDirection: numeric(current.wind_direction_10m),
      code: todayCode, description: describe(todayCode),
      isDay: numeric(current.is_day) === null ? null : current.is_day === 1,
      sunrise: today.sunrise || null, sunset: today.sunset || null, high: numeric(today.high), low: numeric(today.low),
      timezone: weather.timezone || null, observedAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
      updatedAt: new Date().toISOString(), forecast
    };
  }

  async function refresh(expected) {
    if (expected !== generation || !settings.enabled || controller) return;
    const active = controller = new AbortController();
    const timeout = setTimeout(() => active.abort(), 14000);
    let next = RETRY_MS;
    try {
      const station = await stationFor(settings.location, active.signal);
      const weather = await json(FORECAST_URL, {
        latitude: station.latitude, longitude: station.longitude, timezone: "auto", forecast_days: 4,
        current: "temperature_2m,apparent_temperature,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m,weather_code,is_day",
        daily: "temperature_2m_max,temperature_2m_min,weather_code,sunrise,sunset"
      }, active.signal);
      if (expected !== generation) return;
      const data = parseForecast(weather);
      record = { key: normalize(settings.location), station, data };
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(record)); } catch (_) { /* Use this session's record. */ }
      error = "";
      status = "live";
      next = POLL_MS;
    } catch (failure) {
      if (expected !== generation) return;
      status = cacheAge() <= MAX_STALE_MS ? "cached" : "unavailable";
      error = failure.name === "AbortError" ? "Weather request timed out" : String(failure.message || "Weather unavailable");
    } finally {
      clearTimeout(timeout);
      if (controller === active) controller = null;
    }
    if (expected === generation) {
      publish();
      timer = setTimeout(() => refresh(expected), next);
    }
  }

  function configure(options = {}) {
    const previous = settings;
    settings = {
      enabled: typeof options.enabled === "boolean" ? options.enabled : previous.enabled,
      location: typeof options.location === "string" ? options.location.trim().slice(0, 160) : previous.location,
      unit: options.unit === undefined ? previous.unit : options.unit === "F" ? "F" : "C"
    };
    if (started && settings.enabled === previous.enabled && normalize(settings.location) === normalize(previous.location)) {
      if (settings.unit !== previous.unit) publish();
      return;
    }
    started = true;
    const expected = ++generation;
    clearTimeout(timer);
    if (controller) controller.abort();
    controller = null;
    error = "";
    record = restore();
    status = !settings.enabled ? "disabled" : cacheAge() <= MAX_STALE_MS ? "cached" : "loading";
    publish();
    if (settings.enabled) {
      const delay = cacheAge() < POLL_MS ? POLL_MS - cacheAge() : 500;
      timer = setTimeout(() => refresh(expected), delay);
    }
  }

  // Changing units only reformats the last report. City edits are coalesced before querying.
  window.ArcWeather = Object.freeze({ configure });
  window.addEventListener("online", () => {
    if (settings.enabled && (status === "cached" || status === "unavailable")) {
      clearTimeout(timer);
      refresh(generation);
    }
  });
})();
