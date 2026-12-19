# Road route line on the live tracking maps

The customer's tracking map and the admin's live-deliveries map draw the **road route** from the delivery partner to the
delivery address, and the arrival time uses that road distance. The app finds the way on its own road map.
Without one, **no line is drawn** (a straight line looked like a random route), and the time falls back to an estimate
(straight distance × 1.3).

## Our own road map (used, owner's choice 19 Dec 2026)

Nothing to set up. The roads of the delivery area are packed in `backend/src/roads/area.bin.gz` (about 750 KB) and
`backend/src/services/roads.js` finds the way inside the app: no outside service, no key, no daily limit, about 17 MB of memory, about 1 ms per
route. `ROAD_MAP=off` switches it off. It is used for the line, the road distance and the arrival time on tracking only, **never for delivery charges**.

- Area: about 17.23-17.45 N, 78.17-78.46 E (Moinabad, Chilkur, Aziznagar and about 9 km around). Outside it, no line is drawn.
- Motorbike rules: one-way roads and turn bans respected, no motorways (Outer Ring Road), private roads only when needed, farm tracks last.
- Roads that are missing in OpenStreetMap are missing here too. When the rider uses one, the app sees they left the line and finds a new way.

### Update it (when roads change, or a new area is added)

On a computer with `osmium` (the same extract as in DISTANCE-PRICING.md):

```bash
osmium extract -s complete_ways -b 78.17,17.23,78.46,17.45 southern-zone-latest.osm.pbf -o a.pbf
osmium tags-filter a.pbf w/highway -o h.pbf && osmium cat h.pbf -o roads.opl -f opl
osmium tags-filter -R a.pbf r/restriction -o restrictions.opl -f opl
node backend/scripts/build-road-map.mjs roads.opl restrictions.opl 2026-11-12   # the date of the map data
```

Road data © OpenStreetMap contributors, available under the Open Database License (ODbL). The maps show this credit.

## Other choice: OpenRouteService (not used)

Only when `ROAD_MAP=off`. Check their personal data rule first (Privacy below).

1. Create a free account at <https://account.heigit.org> and confirm the email. Read their terms first (see Privacy below).
2. In the account dashboard, copy the API key with its copy button (the shown text with stars is not the key).
   Free limits (19 Dec 2026): 2,000 directions a day, 40 a minute.
3. In hPanel → pakkalocal.online → Deployments → Settings and redeploy → Environment variables, add
   `ORS_API_KEY` = your key. Do not paste it in chat or in GitHub.
4. Save and redeploy. Open a delivery that is on its way: the orange line follows the streets and the box says “away by road”.

The service moved: `api.openrouteservice.org` was switched off in November 2026. The app uses `https://api.heigit.org/openrouteservice/v2`
(`ORS_URL` changes it if it ever moves again). The map shows the credit “© openrouteservice by HeiGIT”, which their terms require.

Optional: `ORS_PROFILE` (default `driving-car`), `ORS_DAILY_LIMIT` (default 1800, kept below the free 2,000).

Alternative: a self-hosted OSRM engine (`OSRM_URL`) is used if no ORS key is set; it also powers distance-based pricing.

## How lookups are kept low

- One lookup per order, reused for every viewer (customer and admin).
- A new lookup only when the rider leaves the line or rides the other way (two readings in a row); at most every 6 seconds per order
  (20 seconds with OpenRouteService).
- Between lookups the app works out the rider's place on the stored line, so the distance is always what is left to ride.
- OpenRouteService only: daily cap (`ORS_DAILY_LIMIT`); above it, or when the service refuses, the map shows no line and the time uses the estimate.

## Privacy

With our own road map nothing is sent anywhere. With OpenRouteService two points are sent, from our server: the rider's current position and the delivery point rounded to about 11 m. No names, phone
numbers or order details. HeiGIT (Germany) runs the service; its terms do not allow sending personal data and it gives no advice on whether
map points count as personal data. If that is a concern, use our own engine (`OSRM_URL`) instead.
