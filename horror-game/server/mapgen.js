'use strict';
/* Builds the haunted-estate map from the tileset pieces.
 * Layout (64 x 48 tiles of 48px):
 *   graveyard  NW   (1..25, 1..29)   - spawn, mausoleum (key 1)
 *   manor      N    (27..50, 1..29)  - hall, library (key 2), bedrooms, storage
 *   swamp      NE   (51..62, 1..29)  - crypt gate (exit)
 *   dungeon    S    (1..62, 31..46)  - catacombs, cells, ritual room (key 3)
 */

// ground tile ids in public/assets/tiles.png (7 columns x 3 rows)
const T = {
  STONE: 0, PLANKS: 1, GRATE: 2, COBBLE: 3, DIRT: 4, GRASSPATH: 5, CHECK: 6,
  MOSSFLOOR: 7, BRICK: 8, RUSTWALL: 9, PAPER: 10, STONEWALL: 11, MOSSWALL: 12, RUBBLE: 13,
  STONE2: 14, PLASTER: 15, PLASTER2: 16, BLOCK: 17, WATER: 18, SWAMP: 19, GRASSWATER: 20,
};
const TILE = 48;

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMap(seed) {
  const W = 64, H = 48;
  const rand = rng(seed);
  const ri = (a, b) => a + Math.floor(rand() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const ground = new Array(W * H).fill(T.STONE);
  const flags = new Array(W * H).fill(0);
  const props = [];
  const colliders = [];

  const set = (x, y, t, f) => { if (x >= 0 && y >= 0 && x < W && y < H) { ground[y * W + x] = t; flags[y * W + x] = f; } };
  const rect = (x0, y0, x1, y1, t, f = 0) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, t, f); };
  const scatter = (x0, y0, x1, y1, tiles, f = 0) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, pick(tiles), f); };
  const wallRect = (x0, y0, x1, y1, t) => {
    for (let x = x0; x <= x1; x++) { set(x, y0, t, 1); set(x, y1, t, 1); }
    for (let y = y0; y <= y1; y++) { set(x0, y, t, 1); set(x1, y, t, 1); }
  };
  const gap = (x0, y0, x1, y1, t) => rect(x0, y0, x1, y1, t, 0);

  // px position of a tile centre-bottom (feet)
  const fx = (tx) => Math.round((tx + 0.5) * TILE);
  const fy = (ty) => Math.round((ty + 0.95) * TILE);
  // n = prop name, r = collision radius, d = decal (flat on floor), z = draw-order bias
  const P = (n, tx, ty, r = 0, extra = {}) => {
    const p = Object.assign({ n, x: fx(tx), y: fy(ty), r }, extra);
    props.push(p);
    if (r > 0) colliders.push({ x: p.x, y: p.y - r * 0.6, r });
    return p;
  };
  const Pp = (n, px, py, r = 0, extra = {}) => {
    const p = Object.assign({ n, x: Math.round(px), y: Math.round(py), r }, extra);
    props.push(p);
    if (r > 0) colliders.push({ x: p.x, y: p.y - r * 0.6, r });
    return p;
  };
  const decal = (n, tx, ty, extra = {}) => P(n, tx + (rand() - 0.5) * 0.6, ty + (rand() - 0.5) * 0.4, 0, Object.assign({ d: 1 }, extra));

  // ---------------------------------------------------------------- base: everything is solid rock
  rect(0, 0, W - 1, H - 1, T.BLOCK, 1);

  // ---------------------------------------------------------------- graveyard
  rect(1, 1, 25, 29, T.DIRT);
  for (let y = 1; y <= 29; y++) for (let x = 1; x <= 25; x++) if (rand() < 0.42) set(x, y, T.GRASSPATH, 0);
  rect(1, 14, 26, 16, T.COBBLE); // main path to the manor gate
  rect(12, 1, 14, 30, T.COBBLE); // north-south path
  for (let y = 1; y <= 29; y++) for (let x = 1; x <= 25; x++)
    if (ground[y * W + x] === T.COBBLE && rand() < 0.25) set(x, y, T.GRASSPATH, 0);
  // boundary wall between graveyard and manor
  for (let y = 1; y <= 29; y++) set(26, y, T.MOSSWALL, 1);
  gap(26, 14, 26, 16, T.COBBLE);
  // graves
  for (let gy = 3; gy <= 27; gy += 3) {
    for (let gx = 2; gx <= 24; gx += 3) {
      if (gx >= 11 && gx <= 15) continue;       // path
      if (gy >= 13 && gy <= 17) continue;       // path
      if (gx >= 17 && gy <= 11) continue;       // mausoleum yard
      if (gx <= 6 && gy >= 12 && gy <= 18) continue; // spawn area
      if (rand() < 0.28) continue;
      const kind = pick(['tomb1', 'tomb2', 'cross_moss', 'cross_celtic', 'tomb_moss', 'cross_small', 'tomb1']);
      P(kind, gx + (rand() - 0.5) * 0.8, gy + (rand() - 0.5) * 0.5, 13);
      if (rand() < 0.3) decal('blood_small', gx + 0.4, gy + 0.6);
    }
  }
  P('sarcophagus', 8, 8, 20); P('sarcophagus', 19, 24, 20);
  // trees & bushes
  for (let i = 0; i < 46; i++) {
    const tx = ri(1, 25), ty = ri(1, 29);
    if ((tx >= 11 && tx <= 15) || (ty >= 13 && ty <= 17) || (tx <= 7 && ty >= 11 && ty <= 19)) continue;
    P(pick(['tree_dead', 'tree_bare', 'bush_dead', 'rocks']), tx + rand() * 0.6, ty + rand() * 0.4, 14);
  }
  P('well', 6, 24, 24);
  // mausoleum (key 1 lies at its door)
  P('mausoleum', 20, 6, 40);
  const keyPos = [];
  keyPos.push({ id: 0, x: fx(20), y: fy(8) - 6, name: 'Chìa Khoá Gỉ' });
  // spawn area - torches
  P('torch', 1, 12, 0, { l: 1 }); P('torch', 1, 18, 0, { l: 1 });
  P('torch', 7, 12, 0, { l: 1 }); P('torch', 7, 18, 0, { l: 1 });
  P('lantern', 4, 15, 0, { l: 1 });
  P('gate_iron', 26, 14, 0, { z: -1, w: 1 });
  // iron fence pieces along graveyard north & west edges (decor, no collision)
  for (let i = 0; i < 6; i++) P('fence_iron', 2 + i * 4, 1, 0);

  // ---------------------------------------------------------------- manor shell
  wallRect(27, 1, 50, 29, T.BRICK);
  rect(28, 2, 49, 28, T.PLANKS);
  // hall
  rect(28, 2, 38, 14, T.CHECK);
  // library
  rect(40, 2, 49, 14, T.PLANKS);
  // bedrooms
  rect(28, 16, 38, 28, T.PLANKS);
  // storage / kitchen
  rect(40, 16, 49, 28, T.STONE2);
  // interior walls
  for (let y = 2; y <= 28; y++) set(39, y, T.PAPER, 1);
  for (let x = 28; x <= 49; x++) set(x, 15, T.PAPER, 1);
  // doorways
  gap(27, 14, 27, 16, T.PLANKS);             // from graveyard
  gap(39, 7, 39, 9, T.PLANKS);               // hall <-> library
  gap(39, 21, 39, 23, T.PLANKS);             // bedrooms <-> storage
  gap(33, 15, 35, 15, T.PLANKS);             // hall <-> bedrooms
  gap(44, 15, 46, 15, T.PLANKS);             // library <-> storage
  gap(50, 7, 50, 9, T.MOSSFLOOR);            // library -> swamp
  gap(44, 29, 45, 29, T.STONE);              // storage -> dungeon stairs
  P('frame_wood', 27, 15, 0, { z: 1 }); P('frame_wood', 39, 8, 0, { z: 1 });
  // hall dressing
  P('clock', 29, 3, 14);
  P('armchair', 31, 5, 16); P('armchair', 36, 5, 16);
  P('rug_rune', 33, 9, 0, { d: 1, big: 1 });
  P('candelabra', 29, 13, 0, { l: 1 }); P('candelabra', 37, 13, 0, { l: 1 });
  P('candelabra', 33, 3, 0, { l: 1 });
  P('mirror', 35, 3, 0);
  P('torch', 28, 8, 0, { l: 1 });
  P('torch', 38, 8, 0, { l: 1 });
  decal('blood_big', 32, 11); decal('blood_splat', 35, 12); decal('scratch', 30, 7);
  P('skull', 34, 13, 0, { d: 1 }); P('bones', 31, 10, 0, { d: 1 });
  // library
  for (let i = 0; i < 4; i++) P('bookshelf', 41 + i * 2.2, 3.2, 20);
  P('table_bloody', 45, 8, 26);
  keyPos.push({ id: 1, x: fx(45), y: fy(8) - 38, name: 'Chìa Khoá Bạc' });
  P('candle', 44, 7.2, 0, { l: 1, y2: -20 });
  P('chest_small', 48, 12, 14);
  P('armchair', 42, 10, 16);
  P('web_corner', 40, 2, 0, { d: 0, z: 2 }); P('web', 48, 2, 0, { z: 2 });
  P('lantern', 41, 13, 0, { l: 1 });
  P('torch', 49, 6, 0, { l: 1 });
  P('doll2', 47, 10, 0, { d: 1 });
  decal('blood_splat', 43, 12);
  // bedrooms
  for (let i = 0; i < 3; i++) P('bed', 30 + i * 3.6, 18.5, 28);
  P('cabinet', 29, 26, 16); P('cart_med', 36, 25, 14);
  P('wardrobe', 34, 27, 20);
  P('doll1', 32, 22, 0, { d: 1 }); P('doll3', 36, 21, 0, { d: 1 });
  P('candelabra', 29, 23, 0, { l: 1 });
  decal('blood_big', 33, 24); decal('blood_small', 30, 21); decal('arm', 35, 27);
  P('web_corner', 28, 16, 0, { z: 2 });
  // storage
  P('crates', 42, 19, 24); P('crates', 47, 26, 24);
  P('barrel', 41, 25, 12); P('barrel2', 42.2, 26.2, 12); P('barrel', 48, 18, 12);
  P('chest_big', 45, 23, 20);
  P('wardrobe', 41, 17.6, 20);
  P('lantern', 44, 27, 0, { l: 1 });
  P('spider', 46, 21, 0, { d: 1 });
  P('rat_dead', 43, 22, 0, { d: 1 });
  decal('blood_splat', 44, 20);
  P('stairs', 44, 29, 0, { z: -1, d: 1 });

  // ---------------------------------------------------------------- swamp
  rect(51, 1, 62, 29, T.SWAMP, 2);
  for (let y = 1; y <= 29; y++) for (let x = 51; x <= 62; x++) {
    const v = rand();
    if (v < 0.22) set(x, y, T.WATER, 2);
    else if (v < 0.45) set(x, y, T.GRASSWATER, 2);
    else if (v < 0.52) set(x, y, T.MOSSFLOOR, 0);
  }
  // a dry-ish trail from library door to the crypt gate
  const trail = [[51, 8], [52, 8], [53, 8], [54, 8], [55, 8], [55, 9], [55, 10], [56, 10], [57, 10], [57, 9], [57, 8], [57, 7], [57, 6], [57, 5], [57, 4], [58, 4], [57, 3], [56, 3], [58, 3], [57, 2], [56, 2], [58, 2], [56, 4], [56, 5], [58, 5]];
  for (const [x, y] of trail) { set(x, y, T.MOSSFLOOR, 0); set(x + 1, y, T.MOSSFLOOR, 0); }
  // dry patches near the trail
  for (let i = 0; i < 40; i++) { const x = ri(51, 62), y = ri(2, 29); if (rand() < 0.5) set(x, y, T.MOSSFLOOR, 0); }
  for (let i = 0; i < 34; i++) {
    const tx = ri(51, 62), ty = ri(2, 29);
    if (Math.abs(tx - 57) < 3 && ty < 12) continue;
    if (flags[ty * W + tx] === 1) continue;
    P(pick(['tree_dead', 'tree_bare', 'bush_dead', 'rocks']), tx + rand() * 0.5, ty + rand() * 0.4, 13);
  }
  for (let i = 0; i < 14; i++) decal(pick(['vines', 'vines2']), ri(51, 62), ri(2, 29));
  for (let i = 0; i < 6; i++) P(pick(['wisp_blue', 'wisp_green']), ri(52, 61), ri(11, 28), 0, { l: 1, float: 1 });
  // crypt gate
  const exit = { x: fx(57) + 0, y: fy(3), r: 70 };
  P('crypt_entrance', 57, 3, 0, { z: 3, big: 1, exitgate: 1 });
  P('torch', 55, 3, 0, { l: 1 }); P('torch', 59, 3, 0, { l: 1 });
  P('cross_celtic', 54, 2, 12); P('cross_celtic', 60, 2, 12);
  // swamp walls: north strip already rock
  wallRect(51, 0, 63, 0, T.BLOCK);

  // ---------------------------------------------------------------- dungeon
  rect(1, 31, 62, 46, T.STONE2);
  scatter(1, 31, 62, 46, [T.STONE, T.STONE2, T.MOSSFLOOR, T.STONE2, T.RUBBLE, T.STONE]);
  // ceiling wall row at y=30 (already rock), gaps from graveyard & manor
  rect(1, 30, 62, 30, T.STONEWALL, 1);
  gap(12, 30, 14, 30, T.STONE);
  gap(44, 30, 45, 30, T.STONE);
  P('stairs', 13, 30, 0, { z: -1, d: 1 });
  // dividers
  for (let y = 31; y <= 46; y++) { set(26, y, T.STONEWALL, 1); set(44, y, T.STONEWALL, 1); }
  gap(26, 37, 26, 39, T.STONE);
  gap(44, 37, 44, 39, T.STONE);
  rect(1, 46, 62, 46, T.BLOCK, 1);
  // catacombs
  for (let i = 0; i < 24; i++) decal(pick(['bones', 'skull', 'bone', 'ribs', 'blood_small', 'blood_big']), ri(2, 24), ri(32, 45));
  for (let i = 0; i < 10; i++) P(pick(['cage', 'cage_open', 'tomb_moss', 'tomb1', 'crates']), ri(2, 24) + rand() * 0.4, ri(32, 45), 20);
  for (let i = 0; i < 6; i++) P('chain_hang', ri(2, 24), 32 + rand(), 0, { z: 2 });
  for (const x of [3, 9, 15, 21]) { P('torch', x, 31, 0, { l: 1 }); P('torch', x + 2, 45, 0, { l: 1 }); }
  P('web', 2, 32, 0, { z: 2 }); P('web_corner', 24, 32, 0, { z: 2 });
  // cells
  for (let i = 0; i < 4; i++) { P('cage', 28 + i * 4, 34, 22); P('cage_open', 28 + i * 4, 42, 22); }
  for (let i = 0; i < 8; i++) P('chain_hang', 28 + i * 2, 31.5, 0, { z: 2 });
  P('table_ritual', 40, 38, 24); P('chest_small', 42, 44, 14); P('lantern', 40, 37, 0, { l: 1 });
  for (const x of [29, 33, 37, 41]) P('torch', x, 31, 0, { l: 1 });
  P('barrel', 28, 45, 12); P('barrel2', 29.3, 45.2, 12);
  for (let i = 0; i < 14; i++) decal(pick(['bones', 'skull', 'blood_small', 'blood_splat', 'bone', 'rat_dead']), ri(27, 43), ri(32, 45));
  // ritual room
  rect(45, 32, 61, 45, T.RUBBLE);
  scatter(45, 32, 61, 45, [T.STONE, T.RUBBLE, T.STONE2, T.GRATE, T.STONE]);
  rect(49, 36, 57, 42, T.STONE2);
  P('rug_pentagram', 53, 39, 0, { d: 1, big: 1 });
  P('pentagram_stand', 53, 39, 22, { l: 1 });
  P('altar_candles', 53, 34, 28, { l: 1 });
  keyPos.push({ id: 2, x: fx(53), y: fy(34) - 28, name: 'Chìa Khoá Vàng' });
  P('table_ritual', 47, 36, 24); P('table_ritual', 59, 42, 24);
  P('candelabra', 47, 42, 0, { l: 1 }); P('candelabra', 59, 36, 0, { l: 1 });
  for (const x of [46, 50, 54, 58]) P('torch', x, 31, 0, { l: 1 });
  P('skull_trap', 50, 44, 0, { d: 1 }); P('skull_trap', 56, 33, 0, { d: 1 });
  for (let i = 0; i < 8; i++) P(pick(['wisp_red', 'wisp_grey']), ri(46, 60), ri(33, 44), 0, { l: 1, float: 1 });
  for (let i = 0; i < 10; i++) decal(pick(['blood_big', 'blood_splat', 'bones', 'skull', 'scratch']), ri(46, 60), ri(33, 44));
  P('doll1', 52, 44, 0, { d: 1 });

  // ---------------------------------------------------------------- spawn / enemy spawn points
  const spawn = { x: fx(4), y: fy(15) };
  const free = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (flags[y * W + x] !== 0) continue;
    // keep away from walls a little
    let ok = true;
    for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) if (flags[(y + dy) * W + x + dx] === 1) { ok = false; break; }
    if (ok) free.push([x, y]);
  }
  // make sure props don't overlap the spawn
  const safeSpawn = { x: spawn.x, y: spawn.y };

  // map keys: remove colliders from key positions? (keys are pickups, not props)
  const m = {
    w: W, h: H,
    ground: ground.map((v) => String.fromCharCode(65 + v)).join(''),
    flags: flags.map((v) => String.fromCharCode(48 + v)).join(''),
    props,
    colliders,
    keys: keyPos,
    exit,
    spawn: safeSpawn,
    zones: [
      { n: 'Nghĩa Địa', x0: 1, y0: 1, x1: 25, y1: 29 },
      { n: 'Dinh Thự Hoang', x0: 27, y0: 1, x1: 50, y1: 29 },
      { n: 'Đầm Lầy Chết', x0: 51, y0: 1, x1: 62, y1: 29 },
      { n: 'Hầm Mộ', x0: 1, y0: 31, x1: 25, y1: 45 },
      { n: 'Khu Giam Giữ', x0: 27, y0: 31, x1: 43, y1: 45 },
      { n: 'Phòng Tế Lễ', x0: 45, y0: 31, x1: 62, y1: 45 },
    ],
  };
  return { map: m, freeTiles: free };
}

module.exports = { buildMap, T, TILE };
