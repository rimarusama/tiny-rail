// Live running status for one train, from RailRadar (railradar.in/developers).
// Set RAILRADAR_KEY in the Vercel project's environment variables; without it this answers 501
// and the page quietly stays on the timetable.
export const config = { runtime: 'edge' };

const json = (body, status, cache = 'no-store') => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': cache, 'access-control-allow-origin': '*' },
});

export default async function handler(req) {
  const key = process.env.RAILRADAR_KEY;
  if (!key) return json({ error: 'RAILRADAR_KEY is not set' }, 501);
  const q = new URL(req.url).searchParams, n = q.get('n') || '', d = q.get('d') || '';
  if (!/^\d{5}$/.test(n) || (d && !/^\d{4}-\d{2}-\d{2}$/.test(d))) return json({ error: 'bad train number or date' }, 400);
  try {
    const r = await fetch(`https://api.railradar.in/v1/trains/${n}/live?haltsOnly=true${d ? `&date=${d}` : ''}`, {
      headers: { authorization: `Bearer ${key}`, 'user-agent': 'tiny-rail' },
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.success) return json({ error: `railradar ${r.status}` }, r.status === 422 || r.status === 404 ? 404 : 502, 'public, s-maxage=60');
    const t = j.data || {}, c = t.currentLocation || {};
    return json({
      n, date: t.startDate || d, delay: t.delayMinutes ?? c.delayMinutes ?? null, at: c.stationCode || null,
      status: c.status || t.status || null, speed: c.speedKmh ?? null, live: !!t.isLive, updated: t.lastUpdatedAt || null,
    }, 200, 'public, s-maxage=120, stale-while-revalidate=60'); // one upstream call per train every 2 min, whoever is watching
  } catch {
    return json({ error: 'railradar unreachable' }, 502);
  }
}
