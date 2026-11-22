# Capitals

Local study tool for the world's countries and US states, and their capitals.

Open `index.html` in a browser. There is no build step, no server and no network access: the map
libraries and data are all in this folder.

## Modes

Pick **World** or **United States** at the top left, then a mode at the top right.

- **Flash cards**: filter by continent (or US region), choose which side shows first
  (country, capital, or random per card), shuffled or A–Z. Click the card or press `Space` to flip,
  `←` / `→` to move.
- **Map quiz**: the map zooms to a random country with its shape highlighted, its capital pinned,
  or both. Say the answer, then press `Space` to reveal. `←` / `→` to move.
- **Explore map**: scroll to zoom, drag to pan. Click a country to outline it, then choose whether
  to display the country, the capital, or both (`1` / `2` / `3`, `0` to hide).

Countries too small to see at world scale get a small ring at their capital, which is also clickable.

## Data

- `data/countries.js`: 197 countries (193 UN members plus Vatican City, Palestine, Kosovo and
  Taiwan). Edit this file to change a name, capital or continent.
- `data/us-states.js`: 50 states, grouped by Census region.
- `data/world-topo.js`, `data/us-topo.js`: map shapes from world-atlas (Natural Earth 1:50m) and
  us-atlas.
- `vendor/`: d3 v7 and topojson-client.
