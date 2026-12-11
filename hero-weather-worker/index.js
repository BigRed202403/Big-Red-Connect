// Dedicated public homepage weather endpoint. No bindings, secrets or rider data.
const OBSERVATION = "https://api.weather.gov/stations/KOKC/observations/latest";
const MAX_AGE = 2 * 60 * 60 * 1000;
function classify(properties) {
  const description = String(properties?.textDescription || "").toLowerCase().trim();
  if (/snow|sleet|ice pellets|freezing rain|freezing drizzle|wintry|ice crystals/.test(description)) return "snow";
  if (/rain|drizzle|thunderstorm|shower/.test(description)) return "rain";
  const visibility = properties?.visibility?.value;
  if (/fog|mist/.test(description) || (typeof visibility === "number" && visibility < 1000)) return "fog";
  if (/overcast|mostly cloudy|^cloudy$/.test(description)) return "cloudy";
  if (/clear|fair|sunny|partly cloudy|mostly sunny|few clouds|scattered clouds/.test(description)) return "clear";
  return null;
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/hero-weather") return new Response("Not found", {status:404});
    if (request.method !== "GET") return new Response("Method not allowed", {status:405,headers:{Allow:"GET"}});
    const key = new Request(new URL("/api/hero-weather",url.origin).toString());
    const cache = caches.default;
    try {
      const cached = await cache.match(key);
      if (cached) return cached;
    } catch (_) {}
    let result = {condition:null, observedAt:null, source:"NWS KOKC"};
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const upstream = await fetch(OBSERVATION,{
        headers:{"User-Agent":"BigRedConnectHero/1.0 (https://bigredconnectokc.com/)","Accept":"application/geo+json"},
        signal:controller.signal
      });
      if (upstream.ok) {
        const properties = (await upstream.json()).properties;
        const age = Date.now() - Date.parse(properties?.timestamp);
        if (Number.isFinite(age) && age >= -300000 && age <= MAX_AGE) {
          result = {condition:classify(properties),observedAt:properties.timestamp,source:"NWS KOKC"};
        }
      }
    } catch (_) {} finally { clearTimeout(timeout); }
    const response = Response.json(result,{
      headers:{"Cache-Control":result.condition ? "public, max-age=60, s-maxage=600" : "public, max-age=30, s-maxage=60"}
    });
    ctx.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
    return response;
  }
};
