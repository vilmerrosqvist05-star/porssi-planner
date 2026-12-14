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
