(() => {
'use strict';

/* ------------------------------------------------------------------ helpers */

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

/** replaceChildren that skips null/false, so `cond && node` works. */
function put(node, ...kids) {
  node.replaceChildren(...kids.flat().filter(c => c != null && c !== false));
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Segmented control. options: [[value, label], ...] */
function seg(label, options, value, onChange) {
  const wrap = el('div', { class: 'seg', role: 'group', 'aria-label': label });
  const set = v => {
    for (const b of wrap.children) {
      const on = b.dataset.v === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    }
  };
  for (const [v, text] of options) {
    wrap.append(el('button', { type: 'button', 'data-v': v, onclick: () => { set(v); onChange(v); } }, text));
  }
  set(value);
  return wrap;
}

function control(label, node) {
  return el('label', { class: 'control' }, el('span', {}, label), node);
}

/* ----------------------------------------------------------------- datasets */

function memo(fn) { let v; return () => (v ??= fn()); }

const DATASETS = {
  world: {
    label: 'World',
    item: 'country', Item: 'Country', regionLabel: 'Continent',
    items: window.COUNTRIES.map(c => ({ ...c, region: c.continent })),
    extras: window.TERRITORIES,
    regions: ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'],
    size: [960, 500], maxZoom: 80, quizZoom: 10, sphere: true,
    key: f => f.id ?? f.properties.name,
    features: memo(() => topojson.feature(window.WORLD_TOPO, window.WORLD_TOPO.objects.countries).features),
    projection: () => d3.geoNaturalEarth1().fitExtent([[6, 6], [954, 494]], { type: 'Sphere' }),
  },
  us: {
    label: 'United States',
    item: 'state', Item: 'State', regionLabel: 'Region',
    items: window.US_STATES,
    regions: ['Northeast', 'Midwest', 'South', 'West'],
    size: [960, 600], maxZoom: 20, quizZoom: 4, sphere: false,
    key: f => f.properties.name,
    features: memo(() => {
      const names = new Set(window.US_STATES.map(s => s.name));
      return topojson.feature(window.US_TOPO, window.US_TOPO.objects.states).features
        .filter(f => names.has(f.properties.name));
    }),
    projection() {
      return d3.geoAlbersUsa().fitExtent([[12, 12], [948, 588]],
        { type: 'FeatureCollection', features: this.features() });
    },
  },
};
for (const ds of Object.values(DATASETS)) {
  ds.byId = new Map(ds.items.map(i => [i.id, i]));
  const extras = new Map((ds.extras ?? []).map(i => [i.id, i]));
  ds.lookup = key => ds.byId.get(key) ?? extras.get(key);
}

function regionOptions(ds) {
  return [['all', 'All'], ...ds.regions.map(r => [r, r])];
}
function itemsIn(ds, region) {
  return region === 'all' ? ds.items : ds.items.filter(i => i.region === region);
}

/* ---------------------------------------------------------------------- map */

class GeoMap {
  constructor(container, ds, { onClick } = {}) {
    const [W, H] = ds.size;
    Object.assign(this, { ds, W, H, k: 1 });
    this.projection = ds.projection();
    this.path = d3.geoPath(this.projection);
    const features = ds.features();
    // Some dependencies share their parent's id in the source data; keep the largest shape.
    this.byKey = new Map();
    const areas = new Map();
    for (const f of features) {
      const key = ds.key(f), area = this.path.area(f);
      if (!(areas.get(key) >= area)) { areas.set(key, area); this.byKey.set(key, f); }
    }

    this.svg = d3.select(container).append('svg')
      .attr('class', 'map' + (onClick ? ' clickable' : ''))
      .attr('viewBox', `0 0 ${W} ${H}`)
      .attr('role', 'img').attr('aria-label', `${ds.label} map`);
    this.root = this.svg.append('g');
    if (ds.sphere) this.root.append('path').attr('class', 'sphere').attr('d', this.path({ type: 'Sphere' }));

    this.land = this.root.append('g').selectAll('path').data(features).join('path')
      .attr('class', 'land').attr('d', this.path)
      .on('click', (e, f) => onClick?.(ds.key(f)));

    this.outline = this.root.append('path').attr('class', 'outline');

    // Countries too small to see (or missing from the map) get a ring at their capital.
    const micro = [];
    for (const item of ds.items) {
      const f = this.byKey.get(item.id);
      const area = f ? areas.get(item.id) : 0;
      const p = this.projection([item.lon, item.lat]);
      if (area < 12 && p) micro.push({ item, area, x: p[0], y: p[1] });
    }
    this.microIds = new Set(micro.map(m => m.item.id));
    this.micro = this.root.append('g').selectAll('g').data(micro).join('g')
      .attr('class', 'micro')
      .on('click', (e, d) => onClick?.(d.item.id));
    this.micro.append('circle').attr('r', 5);

    this.pinLayer = this.root.append('g').attr('class', 'pin');

    this.zoom = d3.zoom()
      .scaleExtent([1, ds.maxZoom])
      .translateExtent([[0, 0], [W, H]])
      .on('zoom', e => {
        this.k = e.transform.k;
        this.root.attr('transform', e.transform);
        this.rescale();
      });
    this.svg.call(this.zoom).on('dblclick.zoom', null);
    this.rescale();
  }

  /** Keep rings and pins a constant on-screen size while zooming. */
  rescale() {
    const k = this.k;
    this.micro
      .attr('transform', d => `translate(${d.x},${d.y}) scale(${1 / k})`)
      .attr('display', d => (d.area * k * k > 250 ? 'none' : null));
    this.pinLayer.selectAll('g').attr('transform', d => `translate(${d.x},${d.y}) scale(${1 / k})`);
  }

  highlight(key) {
    const f = key == null ? null : this.byKey.get(key);
    this.land.classed('sel', d => d === f);
    this.outline.attr('d', f ? this.path(f) : null);
    this.micro.classed('sel', d => d.item.id === key);
  }

  /** Drop a pin on an item's capital, optionally labelled. */
  pin(item, label) {
    const p = item && this.projection([item.lon, item.lat]);
    const g = this.pinLayer.selectAll('g').data(p ? [{ x: p[0], y: p[1] }] : []).join('g');
    g.selectAll('*').remove();
    g.append('circle').attr('class', 'halo').attr('r', 11);
    g.append('circle').attr('class', 'dot').attr('r', 5);
    if (label) g.append('text').attr('x', 10).attr('y', -9).text(label);
    this.rescale();
  }

  /** Largest polygon of a feature, so far-flung islands don't skew the framing. */
  mainPart(f) {
    const g = f.geometry;
    if (g.type !== 'MultiPolygon') return f;
    let best = f, bestArea = -1;
    for (const coordinates of g.coordinates) {
      const part = { type: 'Polygon', coordinates };
      const a = this.path.area(part);
      if (a > bestArea) { bestArea = a; best = part; }
    }
    return best;
  }

  focus(item, maxK = this.ds.quizZoom) {
    const { W, H } = this;
    const f = this.byKey.get(item.id);
    let cx, cy, k = maxK;
    if (f && this.path.area(f) > 0) {
      const [[x0, y0], [x1, y1]] = this.path.bounds(this.mainPart(f));
      cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
      k = Math.max(1, Math.min(maxK, 0.3 / Math.max((x1 - x0) / W, (y1 - y0) / H)));
    } else {
      const p = this.projection([item.lon, item.lat]);
      if (!p) return;
      [cx, cy] = p;
    }
    const t = d3.zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-cx, -cy);
    this.svg.transition().duration(650).call(this.zoom.transform, t);
  }

  zoomBy(factor) { this.svg.transition().duration(250).call(this.zoom.scaleBy, factor); }
  reset() { this.svg.transition().duration(450).call(this.zoom.transform, d3.zoomIdentity); }
}

function mapWrap(ds, opts) {
  const wrap = el('div', { class: 'mapwrap' });
  const map = new GeoMap(wrap, ds, opts);
  wrap.append(el('div', { class: 'zoomctl' },
    el('button', { type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => map.zoomBy(1.8) }, '+'),
    el('button', { type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => map.zoomBy(1 / 1.8) }, '−'),
    el('button', { type: 'button', title: 'Reset view', 'aria-label': 'Reset view', onclick: () => map.reset() }, '⟲'),
  ));
  return { wrap, map };
}

function field(kind, value) {
  return el('div', { class: 'field' }, el('div', { class: 'kind' }, kind), el('div', { class: 'val' }, value));
}

/* --------------------------------------------------------------- flashcards */

function cardsView(ds, root) {
  const s = { region: 'all', front: 'name', order: 'shuffled', deck: [], i: 0, flipped: false };

  const front = el('div', { class: 'face front' });
  const back = el('div', { class: 'face back' });
  const card = el('button', { class: 'card', type: 'button', 'aria-label': 'Flip card', onclick: flip },
    el('div', { class: 'card-inner' }, front, back));
  const bar = el('i');
  const count = el('span', { class: 'count' });
  const prevBtn = el('button', { class: 'btn', type: 'button', onclick: () => go(-1) }, '← Prev');
  const nextBtn = el('button', { class: 'btn', type: 'button', onclick: () => go(1) }, 'Next →');

  function build() {
    const items = itemsIn(ds, s.region);
    const ordered = s.order === 'shuffled' ? shuffle(items) : items.slice().sort((a, b) => a.name.localeCompare(b.name));
    s.deck = ordered.map(item => ({
      item,
      face: s.front === 'random' ? (Math.random() < 0.5 ? 'name' : 'capital') : s.front,
    }));
    s.i = 0;
    show();
  }

  function fill(face, kind, big, sub, note, hint) {
    put(face, 
      el('div', { class: 'kind' }, kind),
      el('div', { class: 'big' }, big),
      sub && el('div', { class: 'sub' }, sub),
      note && el('div', { class: 'note' }, note),
      hint && el('div', { class: 'hint' }, hint),
    );
  }

  function show() {
    // Snap back to the front without animating, so the next answer never flashes by.
    s.flipped = false;
    card.classList.add('no-anim');
    card.classList.remove('flipped');
    const { item, face } = s.deck[s.i];
    if (face === 'name') {
      fill(front, ds.Item, item.name, 'What is the capital?', null, 'Click or press Space to flip');
      fill(back, 'Capital', item.capital, item.name, item.note);
    } else {
      fill(front, 'Capital', item.capital, `Which ${ds.item}?`, null, 'Click or press Space to flip');
      fill(back, ds.Item, item.name, `Capital: ${item.capital}`, item.note);
    }
    void card.offsetWidth;
    card.classList.remove('no-anim');
    count.textContent = `${s.i + 1} / ${s.deck.length}`;
    bar.style.width = `${((s.i + 1) / s.deck.length) * 100}%`;
    prevBtn.disabled = s.i === 0;
    nextBtn.disabled = s.i === s.deck.length - 1;
  }

  function flip() { s.flipped = !s.flipped; card.classList.toggle('flipped', s.flipped); }
  function go(d) {
    const n = s.i + d;
    if (n < 0 || n >= s.deck.length) return;
    s.i = n; show();
  }

  root.append(el('div', { class: 'cards' },
    el('div', { class: 'controls' },
      control(ds.regionLabel, seg(ds.regionLabel, regionOptions(ds), s.region, v => { s.region = v; build(); })),
      control('Show first', seg('Show first', [['name', ds.Item], ['capital', 'Capital'], ['random', 'Random']], s.front, v => { s.front = v; build(); })),
      control('Order', seg('Order', [['shuffled', 'Shuffled'], ['az', 'A–Z']], s.order, v => { s.order = v; build(); })),
    ),
    card,
    el('div', { class: 'progress' }, bar),
    el('div', { class: 'row' },
      prevBtn, count, nextBtn,
      el('button', { class: 'btn primary', type: 'button', onclick: flip }, 'Flip'),
      el('button', { class: 'btn', type: 'button', onclick: build }, 'Restart'),
    ),
    el('div', { class: 'keys' }, el('kbd', {}, '←'), ' ', el('kbd', {}, '→'), ' move  ·  ', el('kbd', {}, 'Space'), ' flip'),
  ));
  build();

  return { ArrowLeft: () => go(-1), ArrowRight: () => go(1), ' ': flip, ArrowUp: flip, ArrowDown: flip };
}

/* ----------------------------------------------------------------- map quiz */

function quizView(ds, root) {
  const s = { region: 'all', show: 'country', deck: [], i: 0, revealed: false };
  const { wrap, map } = mapWrap(ds);

  const count = el('div', { class: 'count' });
  const prompt = el('div', { class: 'prompt' });
  const answer = el('div', { class: 'answer' });
  const revealBtn = el('button', { class: 'btn primary', type: 'button', onclick: toggle });
  const prevBtn = el('button', { class: 'btn', type: 'button', onclick: () => go(-1) }, '← Prev');
  const nextBtn = el('button', { class: 'btn', type: 'button', onclick: () => go(1) }, 'Next →');

  const PROMPTS = {
    country: `Which ${ds.item} is highlighted, and what is its capital?`,
    capital: `Which capital is pinned, and which ${ds.item} is it in?`,
    both: `Name this ${ds.item} and its capital.`,
  };

  function build() {
    s.deck = shuffle(itemsIn(ds, s.region));
    s.i = 0;
    show(true);
  }

  function show(move) {
    const item = s.deck[s.i];
    if (move) s.revealed = false;
    map.highlight(s.revealed || s.show !== 'capital' ? item.id : null);
    map.pin(s.revealed || s.show !== 'country' ? item : null, s.revealed ? item.capital : null);
    if (move) map.focus(item);

    count.textContent = `${s.i + 1} / ${s.deck.length}`;
    prompt.textContent = PROMPTS[s.show];
    if (s.revealed) {
      put(answer, 
        field(ds.Item, item.name), field('Capital', item.capital),
        item.note && el('div', { class: 'note' }, item.note));
    } else {
      const tiny = map.microIds.has(item.id) && s.show !== 'capital';
      put(answer, el('div', { class: 'placeholder' },
        tiny ? 'Small one: look for the highlighted ring. Say it out loud, then reveal.' : 'Say it out loud, then reveal.'));
    }
    revealBtn.textContent = s.revealed ? 'Hide' : 'Reveal';
    prevBtn.disabled = s.i === 0;
    nextBtn.disabled = s.i === s.deck.length - 1;
  }

  function toggle() { s.revealed = !s.revealed; show(false); }
  function go(d) {
    const n = s.i + d;
    if (n < 0 || n >= s.deck.length) return;
    s.i = n; show(true);
  }

  root.append(
    el('div', { class: 'controls' },
      control(ds.regionLabel, seg(ds.regionLabel, regionOptions(ds), s.region, v => { s.region = v; build(); })),
      control('Show on map', seg('Show on map',
        [['country', `Highlighted ${ds.item}`], ['capital', 'Pinned capital'], ['both', 'Both']],
        s.show, v => { s.show = v; show(false); })),
    ),
    el('div', { class: 'maplayout' },
      wrap,
      el('aside', { class: 'panel' },
        count, prompt, answer,
        el('div', { class: 'row' }, revealBtn, prevBtn, nextBtn),
        el('div', { class: 'row' },
          el('button', { class: 'btn', type: 'button', onclick: () => map.focus(s.deck[s.i]) }, 'Re-centre'),
          el('button', { class: 'btn', type: 'button', onclick: build }, 'Reshuffle')),
        el('div', { class: 'muted' }, el('kbd', {}, '←'), ' ', el('kbd', {}, '→'), ' move  ·  ', el('kbd', {}, 'Space'), ' reveal'),
      ),
    ),
  );
  build();

  return { ArrowLeft: () => go(-1), ArrowRight: () => go(1), ' ': toggle };
}

/* ------------------------------------------------------------------ explore */

function exploreView(ds, root) {
  const s = { key: null, show: 'none', sticky: false };
  const body = el('div', { class: 'answer' });
  const panel = el('aside', { class: 'panel' });
  const { wrap, map } = mapWrap(ds, { onClick: select });

  let showSeg;
  function makeSeg() {
    showSeg = seg('Display',
      [['country', ds.Item], ['capital', 'Capital'], ['both', 'Both'], ['none', 'Hide']],
      s.show, v => { s.show = v; render(); });
    return showSeg;
  }

  function select(key) {
    s.key = key;
    if (!s.sticky) s.show = 'none';
    map.highlight(key);
    draw();
  }

  function render() {
    // Sovereign countries come from the deck; territories are explore-only extras.
    const item = ds.lookup(s.key);
    const showName = s.show === 'country' || s.show === 'both';
    const showCap = s.show === 'capital' || s.show === 'both';
    const pinned = item && showCap && item.capital ? item : null;
    map.pin(pinned, pinned?.capital);

    if (s.show === 'none') {
      put(body, el('div', { class: 'placeholder' }, 'Guess it, then choose what to display.'));
      return;
    }
    if (!item) {
      put(body, field('Area', map.byKey.get(s.key)?.properties.name ?? '—'),
        el('div', { class: 'note' }, 'No capital is listed for this area.'));
      return;
    }
    put(body,
      showName && field(item.territory ? 'Territory' : ds.Item, item.name),
      showCap && field('Capital', item.capital ?? 'None'),
      (s.show === 'both' || (showCap && !item.capital)) && item.note && el('div', { class: 'note' }, item.note));
  }

  function draw() {
    if (s.key == null) {
      put(panel, 
        el('div', { class: 'prompt' }, `Click any ${ds.item}`),
        el('div', { class: 'muted' }, `Its border will be highlighted, then you choose whether to show the ${ds.item}, the capital, or both. Scroll or pinch to zoom, drag to pan.`));
      return;
    }
    const sticky = el('input', { type: 'checkbox', checked: s.sticky, onchange: e => { s.sticky = e.target.checked; } });
    put(panel, 
      el('div', { class: 'prompt' }, `Selected ${ds.item}`),
      control('Display', makeSeg()),
      body,
      el('label', { class: 'check' }, sticky, 'Keep this choice for the next click'),
      el('div', { class: 'row' },
        el('button', { class: 'btn', type: 'button', onclick: () => { const it = ds.lookup(s.key); if (it) map.focus(it); } }, 'Zoom to it'),
        el('button', { class: 'btn', type: 'button', onclick: () => { s.key = null; map.highlight(null); map.pin(null); draw(); } }, 'Clear')),
    );
    render();
  }

  root.append(el('div', { class: 'maplayout' }, wrap, panel));
  draw();

  const pick = v => () => { if (s.key != null) { s.show = v; draw(); } };
  return { '1': pick('country'), '2': pick('capital'), '3': pick('both'), '0': pick('none') };
}

/* --------------------------------------------------------------------- shell */

const VIEWS = { cards: cardsView, quiz: quizView, explore: exploreView };
const app = { dataset: 'world', mode: 'cards', keys: {} };
const view = document.getElementById('view');

// The URL hash (e.g. #us/quiz) remembers where you were across reloads.
const [hashDataset, hashMode] = location.hash.slice(1).split('/');
if (DATASETS[hashDataset]) app.dataset = hashDataset;
if (VIEWS[hashMode]) app.mode = hashMode;

function mount() {
  history.replaceState(null, '', `#${app.dataset}/${app.mode}`);
  view.replaceChildren();
  app.keys = VIEWS[app.mode](DATASETS[app.dataset], view) ?? {};
}

document.getElementById('dataset').append(
  seg('Dataset', [['world', 'World'], ['us', 'United States']], app.dataset, v => { app.dataset = v; mount(); }));
document.getElementById('mode').append(
  seg('Study mode', [['cards', 'Flash cards'], ['quiz', 'Map quiz'], ['explore', 'Explore map']], app.mode, v => { app.mode = v; mount(); }));

document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const fn = app.keys[e.key];
  if (!fn) return;
  e.preventDefault();          // also stops Space from re-clicking a focused button
  fn();
});

mount();
})();
