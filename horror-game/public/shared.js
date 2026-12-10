/* Shared between server (Node) and browser: constants + movement/collision.
 * The client predicts its own movement with exactly the same code the server runs. */
(function (root) {
  'use strict';

  const TILE = 48;
  const PLAYER_R = 13;
  const ENEMY_R = 14;

  const C = {
    TILE,
    PLAYER_R,
    ENEMY_R,
    WALK: 118,
    SPRINT: 182,
    SLOW_MULT: 0.55,
    DASH_SPEED: 780,
    DASH_TIME: 0.26,
    SIM_HZ: 30,
    // tile flags
    FREE: 0,
    WALL: 1,
    SLOW: 2,
  };

  function flagAt(map, px, py) {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return 1;
    return map.flags[ty * map.w + tx];
  }

  function blockedCircle(map, x, y, r) {
    // sample the circle's bounding box corners + edge midpoints
    return flagAt(map, x - r, y - r) === 1 || flagAt(map, x + r, y - r) === 1 ||
           flagAt(map, x - r, y + r) === 1 || flagAt(map, x + r, y + r) === 1 ||
           flagAt(map, x, y - r) === 1 || flagAt(map, x, y + r) === 1 ||
           flagAt(map, x - r, y) === 1 || flagAt(map, x + r, y) === 1;
  }

  function pushOutOfColliders(map, e, r) {
    const cs = map.colliders;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      const dx = e.x - c.x, dy = e.y - c.y;
      const min = r + c.r;
      if (Math.abs(dx) > min || Math.abs(dy) > min) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 < min * min) {
        const d = Math.sqrt(d2) || 0.001;
        const push = min - d;
        e.x += (dx / d) * push;
        e.y += (dy / d) * push;
      }
    }
  }

  /** Move entity e by (dx,dy) sliding along walls and props. Returns true if it hit something. */
  function moveSlide(map, e, dx, dy, r) {
    let hit = false;
    const ox = e.x, oy = e.y;
    e.x += dx;
    if (blockedCircle(map, e.x, e.y, r)) { e.x = ox; hit = true; }
    const my = e.y;
    e.y += dy;
    if (blockedCircle(map, e.x, e.y, r)) { e.y = my; hit = true; }
    const px = e.x, py = e.y;
    pushOutOfColliders(map, e, r);
    if (blockedCircle(map, e.x, e.y, r)) { e.x = px; e.y = py; }
    return hit;
  }

  function speedMultAt(map, x, y) {
    return flagAt(map, x, y) === 2 ? C.SLOW_MULT : 1;
  }

  function decodeMap(m) {
    const flags = new Uint8Array(m.w * m.h);
    for (let i = 0; i < flags.length; i++) flags[i] = m.flags.charCodeAt(i) - 48;
    const ground = new Uint8Array(m.w * m.h);
    for (let i = 0; i < ground.length; i++) ground[i] = m.ground.charCodeAt(i) - 65;
    return Object.assign({}, m, { flags, ground });
  }

  const api = { C, flagAt, blockedCircle, moveSlide, speedMultAt, decodeMap, pushOutOfColliders };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Shared = api;
})(typeof window !== 'undefined' ? window : globalThis);
