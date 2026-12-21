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
  return el(node.tagName === 'SELECT' ? 'label' : 'div', { class: 'control' }, el('span', {}, label), node);
}

function choice(label, options, value, onChange) {
  return control(label, el('select', { onchange: e => onChange(e.target.value) },
    options.map(([v, text]) => el('option', { value: v, selected: v === value }, text))));
}

/* ----------------------------------------------------------------- datasets */

function memo(fn) { let v; return () => (v ??= fn()); }

// The bundled atlas groups several overseas areas into mainland MultiPolygons.
// Split out their polygon indices for Explore without editing the source atlas.
function worldFeatures() {
  const features = topojson.feature(window.WORLD_TOPO, window.WORLD_TOPO.objects.countries).features;
  const parts = {
    '250': { '175': [3], '638': [4], '474': [5], '312': [6, 7, 8], '254': [9] },
    '528': { Bonaire: [9], 'Sint Eustatius': [10], Saba: [11] },
    '554': { '772': [11, 12] },
    '578': { 'Jan Mayen': [22], Svalbard: [23, 24, 25, 26, 27, 28, 29, 30, 31] },
    'Indian Ocean Ter.': { '162': [0], '166': [1, 2] },
  };
  return features.flatMap(f => {
    const name = f.properties.name;
    if (name === 'Ashmore and Cartier Is.') return { ...f, id: name };
    const groups = parts[f.id ?? name];
    if (!groups) return f;
    const polygons = f.geometry.coordinates;
    const used = new Set(Object.values(groups).flat());
    const remaining = polygons.filter((_, i) => !used.has(i));
    const areas = Object.entries(groups).map(([id, indices]) => ({
      type: 'Feature', id, properties: { name: DATASETS.world.lookup(id).name },
      geometry: { type: 'MultiPolygon', coordinates: indices.map(i => polygons[i]) },
    }));
    if (remaining.length) areas.push({ ...f, geometry: { type: 'MultiPolygon', coordinates: remaining } });
    return areas;
  });
}

const DATASETS = {
  world: {
    label: 'World',
    item: 'country', Item: 'Country', regionLabel: 'Continent',
    items: window.COUNTRIES.map(c => ({ ...c, region: c.continent })),
    extras: window.TERRITORIES,
    regions: ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'],
    size: [960, 500], maxZoom: 80, quizZoom: 10, sphere: true,
    key: f => f.id ?? f.properties.name,
    features: memo(worldFeatures),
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
for (const [key, ds] of Object.entries(DATASETS)) {
  ds.byId = new Map(ds.items.map(i => [i.id, i]));
  const extras = new Map((ds.extras ?? []).map(i => [i.id, i]));
  ds.lookup = key => ds.byId.get(key) ?? extras.get(key);
  ds.progress = loadProgress(`capitals.progress.${key}`, ds.byId);
}

function regionOptions(ds) {
  return [['all', 'All'], ...ds.regions.map(r => [r, r])];
}
function itemsIn(ds, region) {
  return region === 'all' ? ds.items : ds.items.filter(i => i.region === region);
}

// One mark per country or state, independent of region, study mode and card side.
function loadProgress(key, items) {
  const progress = {
    known: new Set(), filter: 'all', saved: true,
    save() {
      try {
        localStorage.setItem(key, JSON.stringify({ known: [...this.known], filter: this.filter }));
        this.saved = true;
      } catch { this.saved = false; }
    },
  };
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(data?.known)) {
      progress.known = new Set(data.known.filter(id => items.has(id)));
    }
    if (['unknown', 'known'].includes(data?.filter)) progress.filter = data.filter;
  } catch { progress.saved = false; }
  return progress;
}

/* ---------------------------------------------------------------------- map */

class GeoMap {
  constructor(container, ds, { onClick } = {}) {
    const [W, H] = ds.size;
    Object.assign(this, { ds, W, H, k: 1 });
    this.projection = ds.projection();
    this.path = d3.geoPath(this.projection);
    const features = ds.features();
    this.byKey = new Map(features.map(f => [ds.key(f), f]));
    this.explore = !!onClick;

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

    // Uninhabited areas have no capital. Use the shape itself for the tap target.
    const micro = [];
    const items = onClick && ds.extras ? ds.items.concat(ds.extras) : ds.items;
    for (const item of items) {
      const f = this.byKey.get(item.id);
      const area = f ? this.path.area(f) : 0;
      if (area >= 12) continue;
      const p = item.lat == null ? this.path.centroid(this.mainPart(f)) : this.projection([item.lon, item.lat]);
      if (p) micro.push({ item, area, x: p[0], y: p[1] });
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
    this.resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      this.unit = Math.max(1, W / width, H / height);
      this.rescale();
    });
    this.resize.observe(this.svg.node());
    this.rescale();
  }

  dispose() {
    this.resize.disconnect();
    this.svg.interrupt();
  }

  /** Keep pins legible on phones, with smaller rings when zoomed out to avoid overlap. */
  rescale() {
    const k = this.k, unit = this.unit ?? 1;
    const ring = Math.min(unit, 1.4 + (k - 1) / 4);
    this.micro
      .attr('transform', d => `translate(${d.x},${d.y}) scale(${ring / k})`)
      .attr('display', d => (d.area * k * k > 250 * unit * unit ? 'none' : null));
    this.pinLayer.selectAll('g').attr('transform', d => `translate(${d.x},${d.y}) scale(${unit / k})`);
  }

  highlight(key) {
    const f = key == null ? null : this.byKey.get(key);
    const related = new Set();
    if (key && this.explore && this.ds.extras) {
      const country = this.ds.lookup(key)?.relatedId;
      if (country) related.add(country);
      for (const area of this.ds.extras) {
        if (area.relatedId === key) related.add(area.id);
      }
    }
    this.land.classed('sel', d => d === f).classed('related', d => related.has(this.ds.key(d)));
    this.outline.attr('d', f ? this.path(f) : null);
    this.micro.classed('sel', d => d.item.id === key).classed('related', d => related.has(d.item.id));
  }

  /** Drop a pin on an item's capital, optionally labelled. */
  pin(item, label) {
    const p = item && this.projection([item.lon, item.lat]);
    const g = this.pinLayer.selectAll('g').data(p ? [{ x: p[0], y: p[1] }] : []).join('g');
    g.selectAll('*').remove();
    g.append('circle').attr('class', 'halo').attr('r', 11);
    g.append('circle').attr('class', 'dot').attr('r', 5);
    if (label) g.append('text').attr('text-anchor', 'middle').attr('y', -14).text(label);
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
    if (item.territory && item.capital && this.microIds.has(item.id)) {
      // For scattered island groups the largest island may be far from the local centre.
      [cx, cy] = this.projection([item.lon, item.lat]);
    } else if (f && this.path.area(f) > 0) {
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

function continent(item) {
  return item.continent && el('div', { class: 'continent' }, item.continent);
}

function field(kind, value, detail) {
  return el('div', { class: 'field' }, el('div', { class: 'kind' }, kind), el('div', { class: 'val' }, value), detail);
}

function navigation(go, action) {
  const bar = el('i');
  const count = el('span', { class: 'count' });
  const hint = el('span', { class: 'round-hint', role: 'status' });
  const prev = el('button', { class: 'btn', type: 'button', onclick: () => go(-1) }, '← Prev');
  const next = el('button', { class: 'btn', type: 'button', onclick: () => go(1) }, 'Next →');
  const node = el('div', { class: 'navigation' },
    el('div', { class: 'status' }, el('div', { class: 'progress' }, bar), hint, count),
    el('div', { class: 'actions' }, prev, action, next));
  return { node, hint, update(i, length) {
    count.textContent = length ? `${i + 1} / ${length}` : '0 / 0';
    bar.style.width = length ? `${((i + 1) / length) * 100}%` : '0%';
    prev.disabled = i === 0;
    next.disabled = i + 1 >= length;
    action.disabled = !length;
  } };
}

/* --------------------------------------------------------------- progress */

function studyTools(ds, state, build, nav) {
  const progress = ds.progress;
  const { known } = progress;
  const totals = { all: el('span'), unknown: el('span'), known: el('span') };
  const filters = seg('Cards', [
    ['all', ['All ', totals.all]],
    ['unknown', ['Unknown ', totals.unknown]],
    ['known', ['Known ', totals.known]],
  ], progress.filter, value => {
    progress.filter = value;
    progress.save();
    build();
  });
  filters.classList.add('filters');
  const mark = el('button', { type: 'button', class: 'btn', onclick: toggle });
  const warning = el('p', { class: 'storage-warning', role: 'status' },
    'Browser storage is unavailable. Progress will be lost on refresh.');
  const table = el('table');
  const resetButton = el('button', { type: 'button', class: 'btn', onclick: reset }, 'Reset all marks');
  const dialog = el('dialog', { class: 'progress-dialog', 'aria-label': `${ds.label} progress` },
    el('h2', {}, `${ds.label} progress`), table,
    el('div', { class: 'study-actions' },
      resetButton,
      el('button', { type: 'button', class: 'btn primary', autofocus: true, onclick: () => dialog.close() }, 'Done')));
  const controls = el('div', { class: 'study-tools' },
    el('div', { class: 'study-actions' }, mark,
      el('button', { type: 'button', class: 'btn', onclick: openProgress }, 'Progress')),
    warning, dialog);
  let current;

  function counts(region) {
    const items = itemsIn(ds, region);
    const n = items.filter(item => known.has(item.id)).length;
    return { all: items.length, unknown: items.length - n, known: n };
  }

  function openProgress() {
    put(table,
      el('thead', {}, el('tr', {}, [ds.regionLabel, 'Unknown', 'Known'].map(label => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, regionOptions(ds).map(([region, label]) => {
        const { unknown, known } = counts(region);
        return el('tr', { class: region === state.region ? 'current' : '' },
          el('th', { scope: 'row' }, label), el('td', {}, unknown), el('td', {}, known));
      })));
    resetButton.disabled = !known.size;
    dialog.showModal();
  }

  function reset() {
    const scope = ds.item === 'country' ? 'all countries' : 'all US states';
    if (!confirm(`Clear known marks for ${scope} across every region?`)) return;
    known.clear();
    progress.save();
    dialog.close();
    build();
  }

  function update(item) {
    current = item;
    const active = !!item && known.has(item.id);
    mark.disabled = !item;
    mark.textContent = active ? '✓ Known · Undo' : 'Mark known';
    mark.title = active ? 'Mark unknown' : 'Mark known';
    mark.setAttribute('aria-pressed', active);
    const tally = counts(state.region);
    for (const key of Object.keys(totals)) totals[key].textContent = tally[key];
    const changed = state.deck.length !== tally[progress.filter];
    const action = state.order === 'az' ? 'Restart' : 'Reshuffle';
    nav.hint.textContent = changed ? `${action} to update deck` : '';
    warning.hidden = progress.saved;
  }

  function toggle() {
    if (!current) return;
    if (!known.delete(current.id)) known.add(current.id);
    progress.save();
    // Leave the current round intact so an accidental mark is easy to undo.
    update(current);
  }

  function items() {
    const region = itemsIn(ds, state.region);
    if (progress.filter === 'all') return region;
    return region.filter(item => known.has(item.id) === (progress.filter === 'known'));
  }

  function emptyMessage() {
    return progress.filter === 'known' ? 'No known cards here yet. Choose All to start.'
      : 'You know every card here. Choose All to review.';
  }

  return { filters, controls, dialog, items, update, toggle, emptyMessage };
}

/* --------------------------------------------------------------- flashcards */

function cardsView(ds, root) {
  const s = { region: 'all', front: 'name', order: 'shuffled', deck: [], i: 0, flipped: false };
  const restart = el('button', { class: 'btn', type: 'button', onclick: build });

  const front = el('div', { class: 'face front' });
  const back = el('div', { class: 'face back' });
  const card = el('button', { class: 'card', type: 'button', 'aria-label': 'Flip card', onclick: flip },
    el('div', { class: 'card-inner' }, front, back));
  const nav = navigation(go, el('button', { class: 'btn primary', type: 'button', onclick: flip }, 'Flip'));
  const study = studyTools(ds, s, build, nav);
  const auto = el('input', { type: 'checkbox', onchange: schedule });
  const delay = el('input', { type: 'number', min: 1, max: 60, value: 3, required: true,
    inputmode: 'numeric', 'aria-label': 'Seconds before advancing', 'aria-describedby': 'delay-help', oninput: schedule });
  const help = el('p', { class: 'delay-help', id: 'delay-help', hidden: true }, 'Choose a whole number from 1 to 60 seconds.');
  let timer;
  try {
    auto.checked = localStorage.getItem('capitals.auto') === 'true';
    delay.value = localStorage.getItem('capitals.delay') || '3';
    if (!delay.validity.valid) delay.value = '3';
  } catch { /* Storage may be blocked for local files. */ }

  function schedule() {
    clearTimeout(timer);
    help.hidden = delay.validity.valid;
    if (!study.dialog.open && auto.checked && delay.validity.valid && s.flipped && s.i < s.deck.length - 1) {
      timer = setTimeout(() => go(1), delay.valueAsNumber * 1000);
    }
  }
  function saveSettings() {
    try {
      localStorage.setItem('capitals.auto', auto.checked);
      if (delay.validity.valid) localStorage.setItem('capitals.delay', delay.value);
    } catch { /* The controls still work for this session. */ }
  }
  auto.addEventListener('change', saveSettings);
  delay.addEventListener('change', saveSettings);
  study.dialog.addEventListener('close', schedule);

  function build() {
    const items = study.items();
    restart.textContent = s.order === 'shuffled' ? 'Reshuffle' : 'Restart';
    restart.disabled = !items.length;
    const ordered = s.order === 'shuffled' ? shuffle(items) : items.slice().sort((a, b) => a.name.localeCompare(b.name));
    s.deck = ordered.map(item => ({
      item,
      face: s.front === 'random' ? (Math.random() < 0.5 ? 'name' : 'capital') : s.front,
    }));
    s.i = 0;
    show();
  }

  function fill(face, item, countryFirst) {
    const question = face === front;
    put(face,
      el('div', { class: 'kind' }, countryFirst ? ds.Item : 'Capital'),
      el('div', { class: 'big' }, countryFirst ? item.name : item.capital),
      countryFirst && continent(item),
      el('div', { class: 'sub' }, question
        ? (countryFirst ? 'What is the capital?' : `Which ${ds.item}?`)
        : (countryFirst ? `Capital: ${item.capital}` : item.name)),
      !question && !countryFirst && continent(item),
      !question && item.note && el('div', { class: 'note' }, item.note),
      question && el('div', { class: 'hint' }, 'Tap or click to flip'),
    );
  }

  function show() {
    // Snap back to the front without animating, so the next answer never flashes by.
    s.flipped = false;
    clearTimeout(timer);
    card.classList.add('no-anim');
    card.classList.remove('flipped');
    const entry = s.deck[s.i];
    card.disabled = !entry;
    card.setAttribute('aria-label', entry ? 'Flip card' : study.emptyMessage());
    if (entry) {
      fill(front, entry.item, entry.face === 'name');
      fill(back, entry.item, entry.face !== 'name');
    } else {
      put(front, el('div', { class: 'sub' }, study.emptyMessage()));
      put(back);
    }
    study.update(entry?.item);
    void card.offsetWidth;
    card.classList.remove('no-anim');
    nav.update(s.i, s.deck.length);
  }

  function flip() {
    if (!s.deck.length) return;
    s.flipped = !s.flipped;
    card.classList.toggle('flipped', s.flipped);
    schedule();
  }
  function go(d) {
    if (study.dialog.open) return;
    const n = s.i + d;
    if (n < 0 || n >= s.deck.length) return;
    s.i = n; show();
  }

  root.append(el('div', { class: 'cards' },
    el('div', { class: 'controls' },
      choice(ds.regionLabel, regionOptions(ds), s.region, v => { s.region = v; build(); }),
      choice('Show first', [['name', ds.Item], ['capital', 'Capital'], ['random', 'Random']], s.front, v => { s.front = v; build(); }),
      choice('Order', [['shuffled', 'Shuffle'], ['az', 'A–Z']], s.order, v => { s.order = v; build(); }),
    ),
    study.filters, card,
    nav.node,
    study.controls,
    el('div', { class: 'settings' },
      el('label', { class: 'check' }, auto, 'Auto-advance'),
      el('label', { class: 'seconds' }, delay, 'sec'),
      restart,
    ),
    help,
    el('div', { class: 'keys' }, el('kbd', {}, '←'), ' ', el('kbd', {}, '→'), ' move  ·  ', el('kbd', {}, 'Space'), ' flip  ·  ', el('kbd', {}, 'K'), ' mark known'),
  ));
  build();

  return { ArrowLeft: () => go(-1), ArrowRight: () => go(1), ' ': flip, ArrowUp: flip, ArrowDown: flip,
    k: study.toggle, r: build,
    dispose: () => clearTimeout(timer) };
}

/* ----------------------------------------------------------------- map quiz */

function quizView(ds, root) {
  const s = { region: 'all', show: 'country', deck: [], i: 0, revealed: false };
  const { wrap, map } = mapWrap(ds);
  const refocus = el('button', { class: 'btn', type: 'button', onclick: () => map.focus(s.deck[s.i]) }, 'Re-centre');
  const reshuffle = el('button', { class: 'btn', type: 'button', onclick: build }, 'Reshuffle');

  const prompt = el('div', { class: 'prompt' });
  const answer = el('div', { class: 'answer' });
  const revealBtn = el('button', { class: 'btn primary', type: 'button', onclick: toggle });
  const nav = navigation(go, revealBtn);
  const study = studyTools(ds, s, build, nav);

  const PROMPTS = {
    country: `Which ${ds.item} is highlighted, and what is its capital?`,
    capital: `Which capital is pinned, and which ${ds.item} is it in?`,
    both: `Name this ${ds.item} and its capital.`,
  };

  function build() {
    s.deck = shuffle(study.items());
    s.i = 0;
    show(true);
  }

  function show(move) {
    const item = s.deck[s.i];
    if (move) s.revealed = false;
    nav.update(s.i, s.deck.length);
    study.update(item);
    refocus.disabled = reshuffle.disabled = !item;
    revealBtn.textContent = s.revealed ? 'Hide' : 'Reveal';
    if (!item) {
      map.highlight(null);
      map.pin(null);
      map.reset();
      prompt.textContent = study.emptyMessage();
      put(answer);
      return;
    }
    map.highlight(s.revealed || s.show !== 'capital' ? item.id : null);
    map.pin(s.revealed || s.show !== 'country' ? item : null, s.revealed ? item.capital : null);
    if (move) map.focus(item);

    prompt.textContent = PROMPTS[s.show];
    if (s.revealed) {
      put(answer,
        field(ds.Item, item.name, continent(item)), field('Capital', item.capital),
        item.note && el('div', { class: 'note' }, item.note));
    } else {
      const tiny = map.microIds.has(item.id) && s.show !== 'capital';
      put(answer, el('div', { class: 'placeholder' },
        tiny ? 'Look for the highlighted ring.' : 'Say it out loud, then reveal.'));
    }
  }

  function toggle() {
    if (!s.deck.length) return;
    s.revealed = !s.revealed;
    show(false);
  }
  function go(d) {
    const n = s.i + d;
    if (n < 0 || n >= s.deck.length) return;
    s.i = n; show(true);
  }

  root.append(
    el('div', { class: 'controls' },
      choice(ds.regionLabel, regionOptions(ds), s.region, v => { s.region = v; build(); }),
      choice('Show on map',
        [['country', ds.Item], ['capital', 'Capital'], ['both', 'Both']],
        s.show, v => { s.show = v; show(false); }),
    ),
    study.filters,
    el('div', { class: 'maplayout' },
      wrap,
      el('aside', { class: 'panel quiz' },
        nav.node, study.controls, prompt, answer,
        el('div', { class: 'row' }, refocus, reshuffle),
        el('div', { class: 'keys' }, el('kbd', {}, '←'), ' ', el('kbd', {}, '→'), ' move  ·  ', el('kbd', {}, 'Space'), ' reveal  ·  ', el('kbd', {}, 'K'), ' mark known'),
      ),
    ),
  );
  build();

  return { ArrowLeft: () => go(-1), ArrowRight: () => go(1), ' ': toggle,
    k: study.toggle, r: build, dispose: () => map.dispose() };
}

/* ------------------------------------------------------------------ explore */

function exploreView(ds, root) {
  const s = { key: null, show: 'none', sticky: false };
  const body = el('div', { class: 'answer' });
  const panel = el('aside', { class: 'panel' });
  const { wrap, map } = mapWrap(ds, { onClick: select });

  const picker = ds.extras && el('select', { 'aria-label': 'Find a territory or area',
    onchange: e => { if (e.target.value) visit(e.target.value); e.target.value = ''; } },
    el('option', { value: '' }, 'Find a territory or area…'),
    ds.extras.slice().sort((a, b) => a.name.localeCompare(b.name))
      .map(item => el('option', { value: item.id }, item.name)));

  function makeSeg() {
    return seg('Display',
      [['country', ds.lookup(s.key)?.territory ? 'Area' : ds.Item], ['capital', 'Capital'], ['both', 'Both'], ['none', 'Hide']],
      s.show, v => { s.show = v; render(); });
  }

  function visit(key) {
    select(key, 'both');
    map.focus(ds.lookup(key), ds.maxZoom / 2);
    wrap.scrollIntoView({ block: 'nearest' });
  }

  function select(key, show) {
    s.key = key;
    s.show = show ?? (s.sticky ? s.show : 'none');
    map.highlight(key);
    draw();
  }

  function links(item, showCap) {
    if (!ds.extras) return;
    const country = ds.lookup(item.relatedId);
    const link = area => el('button', { type: 'button', class: 'link', onclick: () => visit(area.id) }, area.name);
    if (country) {
      return el('div', { class: 'related-info' },
        el('div', {}, el('div', { class: 'related-label' }, 'Linked country'), link(country), continent(country)),
        showCap && el('div', {}, el('div', { class: 'related-label' }, 'National capital'),
          el('div', { class: 'national' }, country.capital)));
    }
    const areas = ds.extras.filter(area => area.relatedId === item.id);
    if (areas.length) return el('details', { class: 'related-info' },
      el('summary', { class: 'related-label' }, `Linked areas (${areas.length})`), areas.map(link));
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
    body.classList.toggle('paired', showName && showCap);
    // Status notes can mention both the area and its capital.
    put(body,
      showName && field(item.territory ? 'Area' : ds.Item, item.name, continent(item)),
      showCap && field(item.capitalLabel ?? 'Capital', item.capital ?? 'No separate capital'),
      s.show === 'both' && item.note && el('div', { class: 'note' }, item.note),
      showName && links(item, showCap));
  }

  function draw() {
    if (s.key == null) {
      put(panel, picker,
        el('div', { class: 'prompt' }, ds.extras ? 'Select a country or territory' : 'Select a state'),
        el('div', { class: 'muted' }, 'Tap a shape or ring, then choose what to reveal. Pinch or scroll to zoom and drag to pan.'));
      return;
    }
    const sticky = el('input', { type: 'checkbox', checked: s.sticky, onchange: e => { s.sticky = e.target.checked; } });
    put(panel, picker,
      control('Display', makeSeg()),
      body,
      el('label', { class: 'check' }, sticky, 'Keep this display for the next selection'),
      el('div', { class: 'row' },
        el('button', { class: 'btn', type: 'button', onclick: () => { const it = ds.lookup(s.key); if (it) map.focus(it, ds.maxZoom / 2); } }, 'Zoom to it'),
        el('button', { class: 'btn', type: 'button', onclick: () => { s.key = null; map.highlight(null); map.pin(null); draw(); } }, 'Clear')),
    );
    render();
  }

  root.append(el('div', { class: 'maplayout' }, wrap, panel));
  draw();

  const pick = v => () => { if (s.key != null) { s.show = v; draw(); } };
  return { '1': pick('country'), '2': pick('capital'), '3': pick('both'), '0': pick('none'),
    dispose: () => map.dispose() };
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
  app.keys.dispose?.();
  history.replaceState(null, '', `#${app.dataset}/${app.mode}`);
  view.replaceChildren();
  app.keys = VIEWS[app.mode](DATASETS[app.dataset], view) ?? {};
}

document.getElementById('dataset').append(
  seg('Dataset', [['world', 'World'], ['us', 'United States']], app.dataset, v => { app.dataset = v; mount(); }));
document.getElementById('mode').append(
  seg('Study mode', [['cards', 'Flash cards'], ['quiz', 'Map quiz'], ['explore', 'Explore map']], app.mode, v => { app.mode = v; mount(); }));

document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.matches?.('input, select') || document.querySelector('dialog[open]')) return;
  const fn = app.keys[e.key];
  if (!fn) return;
  e.preventDefault();          // also stops Space from re-clicking a focused button
  fn();
});

mount();
})();
