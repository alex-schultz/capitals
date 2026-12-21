# Capitals

Local study tool for the world's countries and US states, and their capitals.

Open `index.html` in a browser. There is no build step, no server and no network access: the map
libraries and data are all in this folder.

## Modes

Pick **World** or **United States** in the header, then choose a study mode.

- **Flash cards** — Filter by continent or US region, choose which side shows first, and
  study in shuffled or alphabetical order. Tap the card or press `Space` to flip. Use
  `←` / `→` to move. **Auto-advance** waits 1–60 seconds after you reveal an answer,
  then shows the next question. Flip back to cancel. The timer stops on the last card.
  The browser remembers the toggle and delay when local storage is available.
- **Map quiz** — The map zooms to a country or state with its shape highlighted,
  its capital pinned, or both. Tap **Reveal** or press `Space` to see the answer.
  Use **Prev** and **Next** or `←` / `→` to move.
- **Explore map** — Pinch or scroll to zoom and drag to pan. Select a shape or ring,
  then show its name, capital, or both (`1` / `2` / `3`, `0` to hide). On the world map,
  **Find a territory or area** jumps to a place and shows its details. Orange marks
  the selection and teal marks linked places. Reset the zoom to see distant links
  together. Select a linked country or expand **Linked areas** to explore further.

Countries too small to see at world scale get a small ring at their capital, which is also clickable.

## Known cards

In Flash cards or Map quiz, tap **Mark known** or press `K`. Tap **✓ Known · Undo**
or press `K` again to mark the same card unknown. A country or state has one mark
across both modes, both card directions and all region filters.

- Choose **Unknown** to skip known cards, **Known** to review them, or **All** for the
  whole selection. The counts reflect the selected continent or US region.
- Marks update the counts immediately. The current round stays in place so you can
  undo a mark. Tap **Reshuffle** (**Restart** in A–Z order) or press `R` to rebuild
  the round. Changing the card filter or region also starts a new round.
- Open **Progress** for overall and regional counts. **Reset all marks** asks for
  confirmation and clears every region in the current dataset. World and United
  States have separate progress.

The browser saves marks and the All/Unknown/Known filter in local storage on this
device. Refreshing starts a new round. If storage is blocked, the app keeps marks
until you refresh or close the page.

## Data

- `data/countries.js`: 197 countries (193 UN members plus Vatican City, Palestine, Kosovo and
  Taiwan). Edit this file to change a name, capital or continent.
- `data/us-states.js`: 50 states, grouped by Census region.
- `data/territories.js` covers 57 Explore-only areas. Notes distinguish administration,
  free association and disputed status. Some places have an administrative centre or
  no separate capital. When updating the world atlas, check the polygon indices in
  `worldFeatures()` in `js/app.js` for areas grouped with larger countries.
- `data/world-topo.js`, `data/us-topo.js`: map shapes from world-atlas (Natural Earth 1:50m) and
  us-atlas.
- `vendor/`: d3 v7 and topojson-client.

The linked areas include several types of relationships. For example, the
[Dutch government](https://www.government.nl/themes/justice-security-and-defence/security-strategy-for-the-kingdom-of-the-netherlands/question-and-answer/what-are-the-different-parts-of-the-kingdom-of-the-netherlands)
distinguishes the Caribbean countries in the kingdom from the islands that form
part of the Netherlands. New Zealand describes [Tokelau](https://www.mfat.govt.nz/en/countries-and-regions/australia-and-pacific/tokelau)
as a territory with its own political institutions. Australia lists
[Ashmore and Cartier Islands](https://www.infrastructure.gov.au/territories-regions/territories/ashmore-and-cartier-islands)
as a separate territory.
