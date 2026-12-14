# Pörssi Planner

A free web app for Finnish spot-price electricity. It shows today's and tomorrow's 15-minute prices
with your own fees added, and finds the cheapest continuous time slot for each appliance
(washing machine, dishwasher, sauna, EV charging and so on).

- Installable on phone and desktop ("Add to Home Screen" / "Install app"), and works offline.
- No account, no server, no costs. Settings stay on the device.
- Prices come from [spot-hinta.fi](https://spot-hinta.fi). A GitHub Action fetches them several times a day
  into `prices.json` and redeploys the site to GitHub Pages; the page also tries spot-hinta.fi directly.

## Hosting
1. Make the repository public (free GitHub Pages needs that on a free account).
2. Settings → Pages → Source: **GitHub Actions**.
3. Run the "Fetch prices and deploy" workflow once (Actions tab), or push to `main`.

## Floor heating (optional, Mitsubishi MELCloud)
`scripts/heating.mjs` and the "Floor heating" workflow nudge an air-to-water heat pump's room setpoint
by spot price: up in the cheapest hours, down in the dearest, normal otherwise. It uses the unofficial
MELCloud API (the classic app.melcloud.com), so Mitsubishi could change it at any time.

1. Settings → Secrets and variables → Actions → **Secrets**: add `MELCLOUD_EMAIL` and `MELCLOUD_PASSWORD`.
2. Actions → "Floor heating" → Run workflow → `check`. It logs the heat pump's type, zone mode and
   temperatures (no names or addresses, since logs of a public repo are public) and changes nothing.
3. Hourly runs are dry runs until the repository **variable** `HEAT_CONTROL` is `on`.
   Tune with variables `HEAT_BASE` (21), `HEAT_BOOST` (1.5), `HEAT_DROP` (1), `HEAT_MIN` (19), `HEAT_MAX` (23),
   `CHEAP_HOURS` (6), `DEAR_HOURS` (4), `MIN_SPREAD` (3 c/kWh). See the top of the script.
4. Changing the setpoint by hand in the MELCloud app pauses it: it only touches a setpoint it could have set itself.
   To stop for good, set `HEAT_CONTROL` to `off` and run `reset`, or disable the workflow.

GitHub disables scheduled workflows in a public repository after 60 days without commits.
