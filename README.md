# Rail Darshan

A tiny 3D India with every timetabled train moving on it. Search for a train, follow it, or ride along behind the engine. A sibling of [Tiny DEL](https://github.com/rimarusama/tiny-del).

- **Trains:** `data/trains.json` holds about 9,700 trains with their halts, times and running days, from the unofficial [Indian Railways GTFS feed](https://github.com/Neo2308/indianrailways-gtfs) by P. Radha Krishna. Each leg between two halts is routed along the track. The page works out where every train should be right now from its timetable, including trains on the second or third day of a long journey.
- **Stations:** all 8,495 are on the map and searchable by code or name (HWH, Sealdah, NDLS…). Tap one for its board: every train arriving or leaving in the next four hours, with live delays where known.
- **Live delays:** when you tap a train, `api/live.js` (a Vercel edge function) asks [RailRadar](https://railradar.in/developers) for its real running status and the train moves to where it really is. Set `RAILRADAR_KEY` in the Vercel project's environment variables. The free plan has 500 calls a month, and each train's answer is cached for 2 minutes. Without a key everything runs on the timetable and the sheet says so.
- **Map:** `data/india.json` comes from [Natural Earth](https://www.naturalearthdata.com) (public domain, with India's official boundary): states, rivers, lakes, towns, hills and about 60,000 km of track. Where Natural Earth has no track, for example most of the Konkan line, a train runs straight between its halts and a lighter line marks the way.
- **Close up:** below about 9 km the page loads real OpenStreetMap detail around you from [OpenFreeMap](https://openfreemap.org) (free, no key): 3D buildings, roads, parks, fields, water and the actual rail lines, which nearby trains move onto. After dark, street lamps and windows light up.
- **Sky:** the sun follows Indian time, and towns and stations light up after dark.

A GitHub Action (`.github/workflows/data.yml`) rebuilds both data files every Monday, so trains that stop running drop off and new ones appear once the GTFS feed has them.

## Run it

Import this repo on [Vercel](https://vercel.com/new) with no settings to change, then add `RAILRADAR_KEY` if you want live delays. Every push to `main` redeploys.

Locally: serve the folder with any static server and open `index.html`. To rebuild the data: `pip install numpy scipy shapely` then `python3 tools/build_data.py` (add `--fresh` to download the latest timetable).

Handy URL options: `?t=2026-12-14T08:00:00%2B05:30` shows another moment, and `?live=` turns live delays off.

## Credits

Map data from Natural Earth. Timetable from the Indian Railways GTFS feed by P. Radha Krishna. Live running status from RailRadar. Inspired by [Tiny BLR](https://tiny-blr.notacp.workers.dev).
