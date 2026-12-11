/* RugRush landing page: sprite playback and the scroll-driven scenes.
   styles.css reads the custom properties this file sets. */
import SPRITES from './sprites.json';

(() => {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;

  const $ = (selector, from = document) => from.querySelector(selector);
  const $$ = (selector, from = document) => Array.from(from.querySelectorAll(selector));
  const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
  /** How far `p` is through the stretch from `from` to `to`, as 0..1. */
  const span = (p, from, to) => clamp((p - from) / (to - from));
  const ease = (t) => t * t * (3 - 2 * t);

  /* ----- sprites --------------------------------------------------------------------------- */
  // A sheet is a grid of frames. A player shows one frame on all of its elements by moving
  // the background, so a whole row of sea tiles stays in step.
  const players = [];

  function dress(el, name, def) {
    el.style.backgroundImage = `url(/assets/sprites/${name}.webp)`;
    el.style.backgroundSize = `${def.columns * 100}% ${def.rows * 100}%`;
    el.style.aspectRatio = `${def.frameWidth} / ${def.frameHeight}`;
  }

  function show(player, frame) {
    if (frame === player.frame) return;
    player.frame = frame;
    const { columns, rows } = player.def;
    const x = columns > 1 ? ((frame % columns) / (columns - 1)) * 100 : 0;
    const y = rows > 1 ? (Math.floor(frame / columns) / (rows - 1)) * 100 : 0;
    for (const el of player.els) el.style.backgroundPosition = `${x}% ${y}%`;
  }

  function mount(el) {
    const name = el.dataset.sprite;
    const def = SPRITES[name];
    if (!def) return null;
    const tiled = el.classList.contains('tile-row');
    const mode = el.dataset.play || 'loop';
    const player = {
      root: el,
      name,
      def,
      mode,
      els: tiled ? [] : [el],
      frame: -1,
      clock: 0,
      start: 0,
      running: mode === 'loop' && !still,
      visible: true,
    };
    if (tiled) fillRow(player);
    else dress(el, name, def);
    show(player, 0);
    players.push(player);
    return player;
  }

  /** Lays enough copies of a tile side by side to cover its row. */
  function fillRow(player) {
    const row = player.root;
    const { def, name } = player;
    const tileHeight = parseFloat(getComputedStyle(row).getPropertyValue('--tile-h')) || 80;
    const tileWidth = Math.round((tileHeight * def.frameWidth) / def.frameHeight);
    const wanted = Math.ceil(row.clientWidth / tileWidth) + 1;
    while (player.els.length < wanted) {
      const tile = document.createElement('i');
      tile.className = 'spr';
      tile.style.setProperty('--w', `${tileWidth}px`);
      dress(tile, name, def);
      row.appendChild(tile);
      player.els.push(tile);
    }
    const frame = player.frame;
    player.frame = -1;
    show(player, Math.max(0, frame));
  }

  function restart(player, from = 0) {
    player.start = from;
    player.clock = 0;
    player.running = !still;
    show(player, from);
  }

  function hold(player, frame) {
    player.running = false;
    show(player, frame);
  }

  /** Walks the frames before a sheet's loop as `t` goes 0..1, and lets the loop run at 1. */
  function scrub(player, t) {
    const lead = player.def.loopFrom;
    if (t < 1) hold(player, Math.min(lead - 1, Math.floor(lead * t)));
    else if (!player.running && !still) restart(player, lead);
    else if (still) hold(player, lead);
  }

  function advance(seconds) {
    for (const player of players) {
      if (!player.running || !player.visible) continue;
      player.clock += seconds;
      const { frames, fps, loopFrom } = player.def;
      let frame = player.start + Math.floor(player.clock * fps);
      if (frame >= frames) {
        if (player.mode === 'once') {
          frame = frames - 1;
          player.running = false;
        } else {
          frame = loopFrom + ((frame - frames) % (frames - loopFrom));
        }
      }
      show(player, frame);
    }
  }

  const bySprite = {};
  for (const el of $$('[data-sprite]')) {
    const player = mount(el);
    if (player) (bySprite[player.name] ||= []).push(player);
  }

  // Sprites that are off screen do not tick
  if ('IntersectionObserver' in window) {
    const watching = new Map(players.map((player) => [player.root, player]));
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) watching.get(entry.target).visible = entry.isIntersecting;
    });
    for (const player of players) observer.observe(player.root);
  }

  /* ----- text ---------------------------------------------------------------------------------
     Headings are split into letters and paragraphs into words, each with its place in --i, so
     the stylesheet can bring them in one after another. Words stay whole (they never break
     across lines), and a heading keeps its plain text as its label for screen readers. */
  function splitText(el, unit) {
    let place = 0;
    const walk = (node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.tagName !== 'BR') walk(child);
          continue;
        }
        if (child.nodeType !== Node.TEXT_NODE) continue;
        const pieces = document.createDocumentFragment();
        for (const part of child.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (!part.trim()) {
            pieces.append(' ');
            continue;
          }
          const word = document.createElement('span');
          word.className = 'word';
          if (unit === 'words') {
            word.textContent = part;
            word.style.setProperty('--i', place);
            place += 1;
          } else {
            for (const letter of part) {
              const ch = document.createElement('span');
              ch.className = 'ch';
              ch.textContent = letter;
              ch.style.setProperty('--i', place);
              // Each letter its own lean and drop, the same on every visit
              ch.style.setProperty('--r', `${((place * 37) % 29) - 14}deg`);
              ch.style.setProperty('--k', (((place * 53) % 10) / 10).toFixed(1));
              word.append(ch);
              place += 1;
            }
          }
          pieces.append(word);
        }
        child.replaceWith(pieces);
      }
    };
    if (unit === 'letters') {
      el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
      const shown = document.createElement('span');
      shown.setAttribute('aria-hidden', 'true');
      shown.append(...el.childNodes);
      el.append(shown);
    }
    walk(el);
  }

  for (const el of $$('[data-fx]')) {
    const kind = el.dataset.fx;
    if (kind === 'rows') Array.from(el.children).forEach((row, place) => row.style.setProperty('--i', place));
    else if (kind === 'words') splitText(el, 'words');
    else if (kind !== 'slide') splitText(el, 'letters');
  }

  /* ----- the chart: thirty candles and the one in the fog -------------------------------------- */
  const UP = '#00E5A0';
  const DOWN = '#FF3358';
  const SVG = 'http://www.w3.org/2000/svg';

  function svgNode(tag, attributes) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function drawCandles(svg) {
    // The same chart on every visit: a small seeded generator, not Math.random
    let seed = 1719;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const bars = [];
    let price = 100;
    for (let i = 0; i < 31; i += 1) {
      const drift = i < 9 ? -0.6 : i < 20 ? 1.1 : i < 27 ? -0.9 : 1.6;
      const open = price;
      const close = i === 30 ? open + 5.2 : open + drift + (random() - 0.5) * 6.4;
      const high = Math.max(open, close) + random() * 2.6;
      const low = Math.min(open, close) - random() * 2.6;
      bars.push({ open, close, high, low });
      price = close;
    }
    const top = Math.max(...bars.map((bar) => bar.high));
    const bottom = Math.min(...bars.map((bar) => bar.low));
    const y = (value) => 28 + ((top - value) / (top - bottom)) * 304;

    for (let line = 1; line < 4; line += 1) {
      svg.appendChild(
        svgNode('line', {
          x1: 0,
          x2: 640,
          y1: line * 90,
          y2: line * 90,
          stroke: 'rgba(163,184,217,0.13)',
          'stroke-width': 1.5,
          'stroke-dasharray': '3 9',
        }),
      );
    }

    // Thirty candles share the left 86% of the plot; candle 31 sits in the fogged slot
    const step = (640 * 0.86 - 10) / 30;
    return bars.map((bar, index) => {
      const centre = index < 30 ? 8 + step * (index + 0.5) : 640 * 0.93;
      const colour = bar.close >= bar.open ? UP : DOWN;
      const width = index < 30 ? step * 0.62 : step * 0.9;
      const group = svgNode('g', { class: 'candle' });
      group.appendChild(
        svgNode('line', {
          x1: centre,
          x2: centre,
          y1: y(bar.high),
          y2: y(bar.low),
          stroke: colour,
          'stroke-width': 2.4,
        }),
      );
      group.appendChild(
        svgNode('rect', {
          x: centre - width / 2,
          y: Math.min(y(bar.open), y(bar.close)),
          width,
          height: Math.max(3, Math.abs(y(bar.open) - y(bar.close))),
          fill: colour,
          stroke: '#14110F',
          'stroke-width': 1.5,
        }),
      );
      svg.appendChild(group);
      return group;
    });
  }

  /* ----- the map: a dotted route that is drawn as the sheet comes up ------------------------------ */
  function drawRoute(path) {
    const length = path.getTotalLength();
    const box = path.ownerSVGElement.viewBox.baseVal;
    // The dots are revealed through a mask: a solid copy of the route, drawn by its dash offset
    const pen = path.cloneNode();
    pen.removeAttribute('id');
    pen.setAttribute('stroke', '#fff');
    pen.setAttribute('stroke-width', '44');
    pen.setAttribute('stroke-dasharray', String(length));
    pen.style.vectorEffect = 'none';
    const mask = svgNode('mask', {
      id: 'route-mask',
      maskUnits: 'userSpaceOnUse',
      x: 0,
      y: 0,
      width: box.width,
      height: box.height,
    });
    mask.appendChild(pen);
    path.ownerSVGElement.prepend(mask);
    path.classList.add('dashes');
    path.setAttribute('mask', 'url(#route-mask)');

    const ship = $('.route-ship');
    return (drawn) => {
      pen.setAttribute('stroke-dashoffset', String(length * (1 - drawn)));
      // The ship stops just short of the X
      const point = path.getPointAtLength(length * Math.min(drawn, 0.9));
      ship.style.left = `${(point.x / box.width) * 100}%`;
      ship.style.top = `${(point.y / box.height) * 100}%`;
    };
  }

  /* ----- scenes ------------------------------------------------------------------------------
     For each scene main.js works out three numbers from the scroll position and hands them to
     the scene and to the stylesheet (--enter, --p, --exit):
       enter  0..1 while the scene comes in over the one before it
       p      0..1 while the scene plays
       exit   0..1 while the next scene comes in over it */
  const candles = drawCandles($('#candles'));
  const lastCandle = candles[30];
  const setRoute = drawRoute($('#route-path'));

  const fuse = $('.fuse');
  const posterRig = $('.poster-rig');
  const countdown = $('#countdown');
  const cards = $$('.card');
  const one = (name) => bySprite[name][0];
  const fogClear = one('fog-clear');
  const wreck = one('scene-loss');
  const hourglass = one('hourglass');
  const chest = one('scene-win');
  const sunset = one('scene-tie');

  const CARD_AT = [0.56, 0.66, 0.76];
  const CALL_SECONDS = 15;
  /** The chest rattles in its mound on these frames; the next one throws the lid open. */
  const CHEST_SHUT = 5;

  /** Sets a class only when it changes, and says whether it did. */
  function flag(el, name, on) {
    if (el.classList.contains(name) === on) return false;
    el.classList.toggle(name, on);
    return true;
  }

  /** Sets a custom property only when its value changes. */
  const written = new WeakMap();
  function set(el, name, value) {
    const text = typeof value === 'number' ? value.toFixed(4) : value;
    let seen = written.get(el);
    if (!seen) written.set(el, (seen = {}));
    if (seen[name] === text) return;
    seen[name] = text;
    el.style.setProperty(name, text);
  }

  /** Remembers a yes/no that turns on at `on` and only off again below `off`. */
  function latch(holder, value, on, off) {
    if (value >= on) holder.latched = true;
    else if (value < off) holder.latched = false;
    return holder.latched === true;
  }

  /** Brings a group of text in, or sends it out. */
  function tell(group, on) {
    for (const el of group) flag(el, 'in', on);
  }

  const play = {
    // The ship crosses the harbour, then a wave rises over the whole stage and knocks the
    // letters of the name about
    harbour(el, p) {
      set(el, '--sail', p);
      set(el, '--sink', span(p, 0.2, 0.62));
      set(el, '--wipe', ease(span(p, 0.3, 0.96)));
    },

    // Candles fill in while the fuse burns; near the end the fog lifts on candle 31
    arcade(el, p) {
      const drawn = 6 + Math.round(24 * span(p, 0.03, 0.6));
      for (let i = 0; i < 30; i += 1) flag(candles[i], 'on', i < drawn);
      set(fuse, '--burn', 0.84 * span(p, 0, 0.8));
      const revealed = p >= 0.8;
      if (flag(el, 'revealed', revealed)) {
        flag(lastCandle, 'on', revealed);
        if (revealed) restart(fogClear);
        else hold(fogClear, 0);
      }
    },

    // Ink spreads to let the scene in. The ship is hit and goes down while the poster swings
    // up; the spyglass reads it, and the call is stamped, timed and paid
    blitz(el, p, enter) {
      set(el, '--ink', enter ** 1.7);
      scrub(wreck, 0.22 * enter + 0.78 * span(p, 0, 0.34));
      set(posterRig, '--in', ease(span(p, 0, 0.14)));
      set(posterRig, '--scan', span(p, 0.16, 0.4));
      set(posterRig, '--swipe', ease(span(p, 0.5, 0.6)));
      flag(el, 'is-scanning', p >= 0.16 && p < 0.42);
      flag(el, 'is-xrayed', p >= 0.4);
      flag(el, 'is-stamped', p >= 0.6);
      flag(el, 'is-paid', p >= 0.88);
      const spent = span(p, 0.62, 0.86);
      const seconds = String(Math.ceil(CALL_SECONDS * (1 - spent)));
      if (countdown.textContent !== seconds) countdown.textContent = seconds;
      hold(hourglass, Math.round((hourglass.def.frames - 1) * spent));
    },

    // The chest is dug out of its mound, then scrolling throws it open: the dark lifts, the
    // coins rise and the cards come up one by one
    hoard(el, p) {
      const open = p >= 0.44;
      set(el, '--dug', ease(span(p, 0.02, 0.22)));
      set(el, '--open', span(p, 0.24, 0.44));
      set(el, '--rise', ease(span(p, 0.44, 0.9)));
      set(el, '--settle', ease(span(p, 0.4, 0.6)));
      if (flag(el, 'is-open', open) && open) restart(chest, chest.def.loopFrom);
      if (!open) {
        const lid = span(p, 0.24, 0.44);
        const last = chest.def.loopFrom - 1;
        hold(chest, lid > 0 ? CHEST_SHUT + Math.round((last - CHEST_SHUT) * lid) : Math.floor(p * 70) % CHEST_SHUT);
      }
      cards.forEach((card, index) => flag(card, 'on', p >= CARD_AT[index]));
    },
  };

  const scenes = $$('.scene').map((el) => ({
    el,
    run: play[el.dataset.scene],
    stage: $('.stage', el),
    anchor: $('.anchor', el),
    rises: el.dataset.enter === 'rise',
    text: $$('[data-fx]', el),
    // How far in the scene must be before its text starts, and how far out before it resets
    textAt: { surface: [0.55, 0.3], ink: [0.72, 0.45], rise: [0.72, 0.4] }[el.dataset.enter] || [0, 0],
    top: 0,
    enterLength: 0,
    playLength: 1,
    exitLength: 0,
  }));
  const map = $('.map');
  const sheetWrap = $('.sheet-wrap');
  const foot = $('.foot');
  const mapTitle = { text: $$('.kicker, h2', map) };
  const mapSteps = { text: $$('.steps', map) };
  const farewell = { text: $$('[data-fx]', foot) };
  const topbar = $('#topbar');
  const fathoms = $('#fathoms');
  let viewport = window.innerHeight;
  let furthest = 0;
  let sheetTop = 0;
  let footTop = 0;
  let footHeight = 1;

  function measure() {
    viewport = window.innerHeight;
    furthest = Math.max(0, root.scrollHeight - viewport);
    const scrolled = window.scrollY;
    for (const scene of scenes) {
      scene.top = scene.el.offsetTop;
      // The anchor sits where the scene has finished coming in
      scene.enterLength = scene.anchor ? scene.anchor.offsetTop : 0;
    }
    scenes.forEach((scene, index) => {
      const next = scenes[index + 1];
      const stageHeight = scene.stage.offsetHeight;
      const pinned = scene.el.offsetHeight - stageHeight;
      // A scene that rises covers the one before it over one screen of scrolling
      scene.exitLength = next ? (next.rises ? next.stage.offsetHeight : next.enterLength) : 0;
      scene.playLength = Math.max(1, pinned - scene.enterLength - scene.exitLength);
    });
    sheetTop = sheetWrap.getBoundingClientRect().top + scrolled;
    footTop = foot.getBoundingClientRect().top + scrolled;
    footHeight = Math.max(1, foot.offsetHeight);
    for (const player of players) if (player.root.classList.contains('tile-row')) fillRow(player);
  }

  /** Lays the page out for the scroll position `y` (which trails the real one, to stay smooth). */
  function update(y) {
    const page = furthest > 0 ? clamp(y / furthest) : 0;
    set(root, '--page', page);
    const depth = String(Math.round(page * 100));
    if (fathoms.textContent !== depth) fathoms.textContent = depth;

    for (const scene of scenes) {
      const pinned = y - scene.top;
      const enter = scene.enterLength > 0 ? clamp(pinned / scene.enterLength) : 1;
      const p = clamp((pinned - scene.enterLength) / scene.playLength);
      const exit = scene.exitLength > 0 ? clamp((pinned - scene.enterLength - scene.playLength) / scene.exitLength) : 0;
      set(scene.el, '--enter', enter);
      set(scene.el, '--p', p);
      set(scene.el, '--exit', exit);
      if (scene.enterLength > 0) {
        flag(scene.el, 'is-out', enter <= 0);
        flag(scene.el, 'is-in', enter >= 1);
      }
      scene.run(scene.el, p, enter, exit);
      // A scene that rises has no --enter: go by how much of its stage is on screen
      const arrived = scene.rises ? (pinned + viewport) / viewport : enter;
      tell(scene.text, latch(scene, arrived, scene.textAt[0], scene.textAt[1]));
    }

    // The map unrolls as it comes up the screen, then the route is drawn across it. Both are
    // sure to finish, however short the rest of the page is
    const reach = Math.max(1, Math.min(viewport * 0.85, furthest + viewport * 0.9 - sheetTop));
    const m = clamp((y + viewport * 0.9 - sheetTop) / reach);
    set(map, '--m', m);
    set(map, '--unroll', ease(span(m, 0, 0.72)));
    setRoute(span(m, 0.62, 1));
    flag(map, 'is-found', m >= 0.99);
    tell(mapTitle.text, latch(mapTitle, m, 0.2, 0.08));
    tell(mapSteps.text, latch(mapSteps, m, 0.34, 0.18));

    // The sun goes down as the foot of the page comes into view
    const dusk = clamp((y + viewport - footTop) / (footHeight * 0.9));
    scrub(sunset, dusk);
    tell(farewell.text, latch(farewell, dusk, 0.5, 0.2));
  }

  /** With motion switched off every scene is laid out finished, and nothing follows the scroll. */
  function finish() {
    for (const scene of scenes) {
      scene.el.classList.add('is-in');
      set(scene.el, '--enter', 1);
      scene.run(scene.el, 1, 1, 0);
    }
    hold(fogClear, fogClear.def.frames - 1);
    hold(chest, chest.def.loopFrom);
    set(map, '--m', 1);
    set(map, '--unroll', 1);
    setRoute(1);
    map.classList.add('is-found');
    scrub(sunset, 1);
    tell($$('[data-fx]'), true);
  }

  /* ----- links ------------------------------------------------------------------------------- */
  const downloadUrl = (
    import.meta.env.VITE_DOWNLOAD_URL ||
    document.body.dataset.downloadUrl ||
    ''
  ).trim();
  const mainButton = $('[data-download-main]');
  if (downloadUrl) {
    for (const link of $$('[data-download]')) {
      link.href = downloadUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    $('#soon-note').hidden = true;
  } else {
    mainButton.textContent = 'APK coming soon';
    mainButton.classList.add('is-soon');
    mainButton.setAttribute('aria-disabled', 'true');
  }

  const legalUrl = (
    import.meta.env.VITE_LEGAL_URL ||
    document.body.dataset.legalUrl ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (legalUrl) {
    for (const link of $$('[data-legal]')) {
      link.href = legalUrl + link.dataset.legal;
      link.hidden = false;
    }
  }

  /* ----- run --------------------------------------------------------------------------------- */
  if (still) {
    finish();
    const page = () => {
      const most = root.scrollHeight - window.innerHeight;
      const depth = most > 0 ? clamp(window.scrollY / most) : 0;
      set(root, '--page', depth);
      fathoms.textContent = String(Math.round(depth * 100));
      flag(topbar, 'is-solid', window.scrollY > 24);
    };
    window.addEventListener('scroll', page, { passive: true });
    page();
    return;
  }

  measure();
  // `shown` chases the real scroll position, so a mouse wheel's jumps come out as a glide
  let shown = window.scrollY;
  let dirty = true;
  let before = performance.now();
  const remeasure = () => {
    measure();
    dirty = true;
  };
  window.addEventListener('resize', remeasure);
  window.addEventListener('load', remeasure);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(remeasure);

  function tick(now) {
    // A long gap means the tab was in the background: do not jump ahead
    const seconds = Math.min(0.1, (now - before) / 1000);
    before = now;
    const target = window.scrollY;
    const gap = target - shown;
    if (dirty || Math.abs(gap) > 0.3) {
      shown = Math.abs(gap) < 0.6 ? target : shown + gap * (1 - Math.exp(-seconds * 11));
      dirty = false;
      flag(topbar, 'is-solid', target > 24);
      update(shown);
    }
    advance(seconds);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
