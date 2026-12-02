/* Giza Nosh: Meadows Courier. Map data (c) OpenStreetMap contributors, ODbL. Heights: Crown copyright Scottish Government and Fugro (2021), OGL. */
(function () {
/* Giza Nosh: a bike-courier game on the real streets around Edinburgh's Meadows.
   Map data (c) OpenStreetMap contributors, ODbL. Built on three.js r149. */
'use strict';
var THREE = window.THREE;
var CITY = window.CITY;
var RECT = CITY.rect; // [xmin, ymin, xmax, ymax] in metres east / north of the Meadows centroid
// World axes: X = east, Y = up, Z = south (so map north n becomes z = -n).

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var rand = mulberry32(20261202);           // world building: same city every load
var grand = mulberry32((+(new URLSearchParams(location.search).get('seed')) || (Date.now() & 0xffffff)) | 1); // gameplay randomness (?seed= for repeatable tests)
function hash(i, s) { var x = Math.sin(i * 127.1 + (s || 0) * 311.7 + 17.13) * 43758.5453; return x - Math.floor(x); }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
function wrapAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
function pick(arr, r) { return arr[Math.floor((r === undefined ? grand() : r) * arr.length) % arr.length]; }
function dist2(ax, az, bx, bz) { var dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }

var IS_TOUCH = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window && Math.min(screen.width, screen.height) < 900);
var QUALITY = (function () {
  var saved = null;
  try { saved = localStorage.getItem('gizanosh.quality'); } catch (e) { /* storage blocked */ }
  return saved && saved !== 'auto' ? saved : (IS_TOUCH ? 'low' : 'medium');
})();
var Q = {
  low: { dpr: 1, shadow: 1024, shadowR: 55, peds: 90, cars: 24, buses: 3, bikes: 5, fogFar: 400, treeDetail: 0, aa: false, chimneys: false },
  medium: { dpr: 1.25, shadow: 2048, shadowR: 70, peds: 150, cars: 36, buses: 4, bikes: 8, fogFar: 520, treeDetail: 1, aa: true, chimneys: true },
  high: { dpr: 1.75, shadow: 2048, shadowR: 90, peds: 220, cars: 50, buses: 6, bikes: 12, fogFar: 650, treeDetail: 2, aa: true, chimneys: true }
}[QUALITY] || null;
if (!Q) { QUALITY = 'medium'; Q = { dpr: 1.25, shadow: 2048, shadowR: 70, peds: 150, cars: 36, buses: 4, bikes: 8, fogFar: 520, treeDetail: 1, aa: true, chimneys: true }; }

/* ---------- measured ground: Scottish LiDAR bare-earth model on a 4 m grid, in metres relative to the Meadows centre ---------- */
var TERR = (function () {
  var t = CITY.terrain; if (!t) return null;
  var bin = atob(t.b64), n = bin.length >> 1, h = new Float32Array(n);
  for (var i = 0; i < n; i++) h[i] = (bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) / 10;
  return { x0: t.x0, y0: t.y0, step: t.step, nx: t.nx, ny: t.ny, h: h, base: t.base, ref: 0 };
})();
// same triangle split as the terrain mesh (diagonal from cell corner 00 to 11), so things sit exactly on the drawn ground
function groundY(x, z) {
  var T = TERR; if (!T) return 0;
  var fx = clamp((x - T.x0) / T.step, 0, T.nx - 1.0001), fy = clamp((-z - T.y0) / T.step, 0, T.ny - 1.0001);
  var i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, k = j * T.nx + i, H = T.h;
  var h00 = H[k], h10 = H[k + 1], h01 = H[k + T.nx], h11 = H[k + T.nx + 1];
  var v = tx >= ty ? h00 + tx * (h10 - h00) + ty * (h11 - h10) : h00 + ty * (h01 - h00) + tx * (h11 - h01);
  return v - T.ref;
}
if (TERR) TERR.ref = groundY(0, 0);
function groundGrade(x, z, fx, fz) { return (groundY(x + fx, z + fz) - groundY(x - fx, z - fz)) / 2; } // rise per metre along (fx, fz)

/* ---------- surface map: 1 cell = 1 m, drawn with canvas and read back ---------- */
var SURF = { PAVE: 0, ROAD: 1, PATH: 2, GRASS: 3, BUILD: 4, WATER: 5, WALL: 6 };
var GRID = { x0: RECT[0], y1: RECT[3], w: Math.ceil(RECT[2] - RECT[0]), h: Math.ceil(RECT[3] - RECT[1]), data: null };
var GRASS_KINDS = { park: 1, grass: 1, golf: 1, garden: 1, wood: 1, shrub: 1, lawn: 1, turf: 1 };

function buildSurface() {
  var cv = document.createElement('canvas');
  cv.width = GRID.w; cv.height = GRID.h;
  var g = cv.getContext('2d', { willReadFrequently: true });
  var data = new Uint8Array(GRID.w * GRID.h);
  function px(x) { return x - GRID.x0; }
  function py(y) { return GRID.y1 - y; }
  function ring(flat) {
    g.moveTo(px(flat[0]), py(flat[1]));
    for (var i = 2; i < flat.length; i += 2) g.lineTo(px(flat[i]), py(flat[i + 1]));
    g.closePath();
  }
  function line(flat) {
    g.beginPath(); g.moveTo(px(flat[0]), py(flat[1]));
    for (var i = 2; i < flat.length; i += 2) g.lineTo(px(flat[i]), py(flat[i + 1]));
    g.stroke();
  }
  function nodeLine(ids) {
    var N = CITY.nodes;
    g.beginPath(); g.moveTo(px(N[ids[0] * 2]), py(N[ids[0] * 2 + 1]));
    for (var i = 1; i < ids.length; i++) g.lineTo(px(N[ids[i] * 2]), py(N[ids[i] * 2 + 1]));
    g.stroke();
  }
  // one pass per class, white on black, thresholded, so anti-aliased edges never mix codes
  function pass(code, draw) {
    g.fillStyle = '#000'; g.fillRect(0, 0, GRID.w, GRID.h);
    g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineJoin = 'round';
    draw();
    var img = g.getImageData(0, 0, GRID.w, GRID.h).data;
    for (var i = 0, j = 0; i < data.length; i++, j += 4) if (img[j] > 127) data[i] = code;
  }
  pass(SURF.GRASS, function () {
    CITY.areas.forEach(function (a) {
      if (!GRASS_KINDS[a.k]) return;
      g.beginPath(); ring(a.r); (a.h || []).forEach(ring); g.fill('evenodd');
    });
  });
  pass(SURF.PAVE, function () { // courts, car parks and paved areas punched back out of grass
    CITY.areas.forEach(function (a) {
      if (GRASS_KINDS[a.k] || a.k === 'water') return;
      g.beginPath(); ring(a.r); g.fill('evenodd');
    });
  });
  pass(SURF.PATH, function () {
    CITY.foot.forEach(function (f) { if (f.s === 2) return; g.lineWidth = Math.max(1.8, f.w); nodeLine(f.n); });
  });
  pass(SURF.ROAD, function () {
    CITY.roads.forEach(function (r) { g.lineWidth = r.w; nodeLine(r.n); });
  });
  pass(SURF.WATER, function () {
    CITY.areas.forEach(function (a) { if (a.k === 'water') { g.beginPath(); ring(a.r); g.fill(); } });
  });
  pass(SURF.BUILD, function () {
    CITY.buildings.forEach(function (b) {
      if ((b.b || 0) > 2.5) return; // raised building parts leave the ground passable
      g.beginPath(); ring(b.p); (b.o || []).forEach(ring); g.fill('evenodd');
    });
  });
  pass(SURF.WALL, function () {
    CITY.walls.forEach(function (w) { g.lineWidth = w.k === 'hedge' ? 1.4 : 1.1; line(w.p); });
  });
  // gates: where a path or street crosses a wall line, open the wall up (narrow strokes so walls beside pavements survive)
  g.fillStyle = '#000'; g.fillRect(0, 0, GRID.w, GRID.h); g.strokeStyle = '#fff';
  CITY.foot.forEach(function (f) { g.lineWidth = Math.min(1.6, f.w); nodeLine(f.n); });
  CITY.roads.forEach(function (r) { g.lineWidth = r.w * 0.7; nodeLine(r.n); });
  var gate = g.getImageData(0, 0, GRID.w, GRID.h).data;
  for (var i = 0, j = 0; i < data.length; i++, j += 4) if (gate[j] > 127 && data[i] === SURF.WALL) data[i] = SURF.PATH;
  GRID.data = data;
  GRID.canvas = cv;
}
// surface under a world position (x east, z south); outside the play area counts as blocked
function surfAt(x, z) {
  var cx = Math.floor(x - GRID.x0), cy = Math.floor(GRID.y1 + z);
  if (cx < 0 || cy < 0 || cx >= GRID.w || cy >= GRID.h) return SURF.BUILD;
  return GRID.data[cy * GRID.w + cx];
}
function blocked(s) { return s === SURF.BUILD || s === SURF.WALL || s === SURF.WATER; }
function insidePlay(x, z, pad) { pad = pad || 0; return x > RECT[0] + pad && x < RECT[2] - pad && -z > RECT[1] + pad && -z < RECT[3] - pad; }

/* ---------- static round obstacles (trees, lamps, bins...) in a spatial hash ---------- */
var OBST = {
  cell: 8, map: new Map(),
  key: function (cx, cz) { return cx * 73856093 ^ cz * 19349663; },
  add: function (x, z, r, kind) {
    var k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    var list = this.map.get(k); if (!list) this.map.set(k, list = []);
    list.push({ x: x, z: z, r: r, kind: kind });
  },
  near: function (x, z, cb) {
    var cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) {
      var list = this.map.get(this.key(cx + i, cz + j));
      if (list) for (var k = 0; k < list.length; k++) cb(list[k]);
    }
  }
};

/* ---------- chunked instancing: frustum culling per 200 m tile with shared geometry ---------- */
var CHUNK = 200;
var LOD = [];
function updateLOD(x, z, all) {
  for (var i = 0; i < LOD.length; i++) { var l = LOD[i], r = l.far + CHUNK * 0.71; l.m.visible = all || dist2(x, z, l.x, l.z) < r * r; }
}
function chunkedInstances(scene, geom, mat, items, opts) {
  // items: [{x, y, z, ry, s, sy, color}] ; one InstancedMesh per tile, positioned at the tile centre
  opts = opts || {};
  var tiles = new Map();
  items.forEach(function (it) {
    var k = Math.floor(it.x / CHUNK) + ',' + Math.floor(it.z / CHUNK);
    var t = tiles.get(k); if (!t) tiles.set(k, t = []);
    t.push(it);
  });
  if (!geom.boundingSphere) geom.computeBoundingSphere();
  var r0 = geom.boundingSphere.radius;
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), CHUNK * 0.75 + r0 * 2);
  var meshes = [], M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), E = new THREE.Euler(), col = new THREE.Color();
  tiles.forEach(function (list, k) {
    var parts = k.split(','), cx = (+parts[0] + 0.5) * CHUNK, cz = (+parts[1] + 0.5) * CHUNK;
    var mesh = new THREE.InstancedMesh(geom, mat, list.length);
    mesh.position.set(cx, 0, cz);
    list.forEach(function (it, i) {
      E.set(it.rx || 0, it.ry || 0, it.rz || 0); Qn.setFromEuler(E);
      S.set(it.sx || it.s || 1, it.sy || it.s || 1, it.sz || it.s || 1);
      P.set(it.x - cx, (it.y || 0) + (opts.abs ? 0 : groundY(it.x, it.z)), it.z - cz);
      M.compose(P, Qn, S); mesh.setMatrixAt(i, M);
      if (it.color !== undefined) { col.set(it.color); mesh.setColorAt(i, col); }
    });
    mesh.castShadow = opts.cast !== false; mesh.receiveShadow = opts.receive !== false;
    mesh.userData.tile = [cx, cz];
    scene.add(mesh); meshes.push(mesh);
    LOD.push({ m: mesh, x: cx, z: cz, far: opts.far || 170 }); // small props fade out early; see updateLOD
  });
  return meshes;
}

/* ---------- geometry helpers ---------- */
function mergeGeometries(list, keepColor) {
  var nv = 0, ni = 0;
  list.forEach(function (g) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; });
  var pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = keepColor ? new Float32Array(nv * 3) : null;
  var idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni), vo = 0, io = 0;
  list.forEach(function (g) {
    var c = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
    if (col) { if (g.attributes.color) col.set(g.attributes.color.array, vo * 3); else col.fill(1, vo * 3, (vo + c) * 3); }
    if (g.index) { var a = g.index.array; for (var k = 0; k < a.length; k++) idx[io + k] = a[k] + vo; io += a.length; }
    else { for (var k2 = 0; k2 < c; k2++) idx[io + k2] = vo + k2; io += c; }
    vo += c;
  });
  var out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
function tint(g, hex) { // give a geometry a flat vertex colour so merged parts keep their colours
  var c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (var i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function boxAt(w, h, d, x, y, z, hex) { var g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return hex ? tint(g, hex) : g; }
function cylAt(rt, rb, h, x, y, z, seg, hex) { var g = new THREE.CylinderGeometry(rt, rb, h, seg || 8); g.translate(x, y, z); return hex ? tint(g, hex) : g; }
function nodeXZ(i) { return [CITY.nodes[i * 2], -CITY.nodes[i * 2 + 1]]; }
/* ---------- procedural textures (canvas), all seeded so the city looks the same each load ---------- */
function makeCanvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h || w; return c; }
function canvasTex(c, rx, ry) {
  var t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (rx) t.repeat.set(rx, ry);
  return t;
}
function speckle(g, w, h, n, alpha, light, r) {
  for (var i = 0; i < n; i++) {
    var v = rand();
    g.fillStyle = (v > 0.5 ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + (alpha * rand()).toFixed(3) + ')';
    var s = (r || 1.5) * (0.5 + rand());
    g.fillRect(rand() * w, rand() * h, s, s);
  }
}

// Tenement facade atlas: 8 bays (3.4 m) x 6 storeys (3.3 m); ground storey has doors.
var FACADE = { bay: 3.4, storey: 3.3, cols: 8, rows: 6 };
function facadeTextures(modern) {
  var CW = 128, CH = 128, W = CW * FACADE.cols, H = CH * FACADE.rows;
  var c = makeCanvas(W, H), g = c.getContext('2d'), e = makeCanvas(W, H), ge = e.getContext('2d');
  g.fillStyle = '#f2efe8'; g.fillRect(0, 0, W, H);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  // ashlar coursing
  g.fillStyle = 'rgba(90,70,50,0.10)';
  for (var y = 0; y < H; y += 16) g.fillRect(0, y, W, 1);
  for (var y2 = 0; y2 < H; y2 += 16) for (var x = (y2 / 16 % 2) * 24; x < W; x += 48) g.fillRect(x, y2, 1, 16);
  speckle(g, W, H, 9000, 0.10, true, 2);
  var lit = ['#ffd79a', '#ffcf86', '#ffe2b0', '#ffc676', '#f6e6c8', '#cfe0ff'];
  for (var row = 0; row < FACADE.rows; row++) {
    var ground = row === FACADE.rows - 1; // canvas bottom row = ground floor
    for (var col = 0; col < FACADE.cols; col++) {
      var x0 = col * CW, y0 = row * CH;
      if (modern) {
        // ribbon glazing with mullions
        g.fillStyle = '#5b6b78'; g.fillRect(x0, y0 + 26, CW, 70);
        var grd = g.createLinearGradient(0, y0 + 26, 0, y0 + 96); grd.addColorStop(0, 'rgba(210,225,235,0.55)'); grd.addColorStop(1, 'rgba(40,55,70,0.2)');
        g.fillStyle = grd; g.fillRect(x0, y0 + 26, CW, 70);
        g.fillStyle = '#d9dcdc'; g.fillRect(x0, y0 + 24, CW, 3); g.fillRect(x0, y0 + 96, CW, 4);
        g.fillStyle = '#3a444c'; g.fillRect(x0, y0 + 26, 3, 70); g.fillRect(x0 + 64, y0 + 26, 2, 70);
        if (rand() < 0.42) { ge.fillStyle = pick(lit, rand()); ge.globalAlpha = 0.6 + 0.4 * rand(); ge.fillRect(x0 + 4, y0 + 28, CW - 8, 66); ge.globalAlpha = 1; }
        continue;
      }
      var door = ground && (col === 2 || col === 6);
      if (door) {
        // common-stair door with fanlight and stone surround
        g.fillStyle = '#e4dccc'; g.fillRect(x0 + 34, y0 + 14, 60, 114);
        g.fillStyle = pick(['#1f3b2c', '#202020', '#5b1d1d', '#1e2f4f', '#3b2a1e'], rand()); g.fillRect(x0 + 42, y0 + 40, 44, 88);
        g.fillStyle = '#2b3038'; g.beginPath(); g.arc(x0 + 64, y0 + 40, 22, Math.PI, 0); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x0 + 46, y0 + 46, 16, 36); g.fillRect(x0 + 66, y0 + 46, 16, 36);
        g.fillStyle = '#c8a64a'; g.fillRect(x0 + 78, y0 + 84, 4, 4);
        if (rand() < 0.5) { ge.fillStyle = '#ffcf86'; ge.globalAlpha = 0.7; ge.beginPath(); ge.arc(x0 + 64, y0 + 40, 20, Math.PI, 0); ge.fill(); ge.globalAlpha = 1; }
        continue;
      }
      var wx = x0 + 40, wy = y0 + (ground ? 22 : 18), ww = 48, wh = ground ? 82 : 86;
      // lintel, margins and sill
      g.fillStyle = '#e8e2d4'; g.fillRect(wx - 6, wy - 8, ww + 12, 8); g.fillRect(wx - 5, wy, 5, wh); g.fillRect(wx + ww, wy, 5, wh);
      g.fillStyle = '#f7f3ea'; g.fillRect(wx - 8, wy + wh, ww + 16, 6);
      g.fillStyle = 'rgba(60,45,30,0.25)'; g.fillRect(wx - 8, wy + wh + 6, ww + 16, 2);
      // glass with a sky reflection, sash frame, astragals
      var gr = g.createLinearGradient(0, wy, 0, wy + wh);
      gr.addColorStop(0, '#9fb3c2'); gr.addColorStop(0.45, '#4b5a68'); gr.addColorStop(1, '#2b333c');
      g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
      var curtain = rand();
      if (curtain < 0.45) { g.fillStyle = pick(['rgba(180,40,40,0.5)', 'rgba(240,230,200,0.55)', 'rgba(60,90,140,0.5)', 'rgba(120,150,90,0.45)'], rand()); g.fillRect(wx + 2, wy + 2, 10, wh - 4); g.fillRect(wx + ww - 12, wy + 2, 10, wh - 4); }
      if (curtain > 0.85) { g.fillStyle = 'rgba(245,240,230,0.6)'; g.fillRect(wx, wy, ww, wh * 0.35); } // blind half down
      g.fillStyle = '#f4f1ea';
      g.fillRect(wx, wy, ww, 3); g.fillRect(wx, wy + wh - 3, ww, 3); g.fillRect(wx, wy, 3, wh); g.fillRect(wx + ww - 3, wy, 3, wh);
      g.fillRect(wx, wy + wh / 2 - 2, ww, 4); // meeting rail
      g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      if (rand() < 0.6) { g.fillRect(wx, wy + wh / 4 - 1, ww, 2); g.fillRect(wx, wy + wh * 3 / 4 - 1, ww, 2); }
      if (rand() < (ground ? 0.3 : 0.36)) {
        ge.fillStyle = pick(lit, rand()); ge.globalAlpha = 0.55 + 0.45 * rand();
        ge.fillRect(wx + 3, wy + 3, ww - 6, wh - 6); ge.globalAlpha = 1;
        if (curtain < 0.45) { ge.fillStyle = 'rgba(0,0,0,0.5)'; ge.fillRect(wx + 3, wy + 3, 9, wh - 6); ge.fillRect(wx + ww - 12, wy + 3, 9, wh - 6); }
      }
    }
    // string course between storeys, heavier above the ground floor
    g.fillStyle = ground ? 'rgba(70,55,40,0.28)' : 'rgba(70,55,40,0.12)';
    g.fillRect(0, row * CH, W, ground ? 6 : 3);
  }
  // cornice band on the top storey of the atlas
  g.fillStyle = 'rgba(60,45,30,0.25)'; g.fillRect(0, 0, W, 5);
  // extrude side UVs run v = 1 - height (metres), so flip v and shift by 1 m to put the ground floor at the base
  var map = canvasTex(c, 1 / (FACADE.bay * FACADE.cols), -1 / (FACADE.storey * FACADE.rows));
  var em = canvasTex(e, 1 / (FACADE.bay * FACADE.cols), -1 / (FACADE.storey * FACADE.rows));
  map.offset.y = em.offset.y = 1 / (FACADE.storey * FACADE.rows);
  return { map: map, emissive: em };
}

function groundTexture(kind) {
  var S = 256, c = makeCanvas(S), g = c.getContext('2d'), i;
  if (kind === 'asphalt') {
    g.fillStyle = '#56585a'; g.fillRect(0, 0, S, S);
    speckle(g, S, S, 16000, 0.22, true, 1.6);
    for (i = 0; i < 9; i++) { g.fillStyle = 'rgba(0,0,0,' + (0.05 + rand() * 0.06) + ')'; g.fillRect(rand() * S, rand() * S, 20 + rand() * 70, 14 + rand() * 50); }
    g.strokeStyle = 'rgba(20,20,20,0.35)'; g.lineWidth = 1;
    for (i = 0; i < 5; i++) { g.beginPath(); var x = rand() * S, y = rand() * S; g.moveTo(x, y); for (var k = 0; k < 6; k++) { x += (rand() - 0.5) * 30; y += (rand() - 0.5) * 30; g.lineTo(x, y); } g.stroke(); }
    return canvasTex(c, 1 / 8, 1 / 8);
  }
  if (kind === 'paving') {
    g.fillStyle = '#a9a7a1'; g.fillRect(0, 0, S, S);
    // 0.9 x 0.6 m flags over 4 m: 4.44 x 6.67 flags
    var fw = S / 4.44, fh = S / 6.67;
    for (var r = 0; r < 7; r++) for (var q = -1; q < 6; q++) {
      var x0 = q * fw + (r % 2) * fw / 2, y0 = r * fh, tone = 150 + Math.floor(rand() * 30);
      g.fillStyle = 'rgb(' + tone + ',' + (tone - 2) + ',' + (tone - 6) + ')'; g.fillRect(x0 + 1, y0 + 1, fw - 2, fh - 2);
    }
    speckle(g, S, S, 9000, 0.14, true, 1.3);
    for (i = 0; i < 5; i++) { g.fillStyle = 'rgba(40,35,30,' + (0.05 + rand() * 0.08) + ')'; g.beginPath(); g.arc(rand() * S, rand() * S, 3 + rand() * 9, 0, 7); g.fill(); }
    return canvasTex(c, 1 / 4, 1 / 4);
  }
  if (kind === 'grass') {
    g.fillStyle = '#5f8a3c'; g.fillRect(0, 0, S, S);
    for (i = 0; i < 26000; i++) {
      var v = rand();
      g.fillStyle = v < 0.5 ? 'rgba(40,70,25,0.35)' : v < 0.85 ? 'rgba(130,170,80,0.35)' : 'rgba(190,200,120,0.3)';
      g.fillRect(rand() * S, rand() * S, 1, 2 + rand() * 3);
    }
    for (i = 0; i < 18; i++) { g.fillStyle = 'rgba(30,60,20,0.08)'; g.beginPath(); g.arc(rand() * S, rand() * S, 10 + rand() * 30, 0, 7); g.fill(); }
    return canvasTex(c, 1 / 6, 1 / 6);
  }
  if (kind === 'path') {
    g.fillStyle = '#6d6a64'; g.fillRect(0, 0, S, S);
    speckle(g, S, S, 14000, 0.2, true, 1.5);
    return canvasTex(c, 1 / 6, 1 / 6);
  }
  if (kind === 'setts') { // granite setts laid in courses across the street, about 0.2 x 0.12 m each
    g.fillStyle = '#3c3b3a'; g.fillRect(0, 0, S, S);
    var sw = S / 10, sh = S / 16;
    for (var rr = 0; rr < 16; rr++) for (var qq = -1; qq < 11; qq++) {
      var tone = 92 + Math.floor(rand() * 40), pink = rand() < 0.3 ? 10 : 0;
      g.fillStyle = 'rgb(' + (tone + pink) + ',' + (tone - 2) + ',' + (tone - 4) + ')';
      var xx = qq * sw + (rr % 2) * sw * (0.3 + rand() * 0.4);
      g.fillRect(xx + 1.5, rr * sh + 1.5, sw * (0.8 + rand() * 0.25) - 3, sh - 3);
    }
    speckle(g, S, S, 6000, 0.18, true, 1.2);
    return canvasTex(c, 1 / 2, 1 / 2);
  }
  if (kind === 'kerb') {
    g.fillStyle = '#b8b5ad'; g.fillRect(0, 0, S, S);
    g.fillStyle = 'rgba(60,60,60,0.35)'; for (i = 0; i < S; i += 32) g.fillRect(i, 0, 2, S);
    speckle(g, S, S, 4000, 0.2, true, 1.2);
    return canvasTex(c, 1 / 4, 1);
  }
  return null;
}

// Shop fascias: generic trade names only (the food places are real, the names in the game are made up)
var SIGN_WORDS = ['CAFÉ', 'CHIPPY', 'PIZZA', 'NOODLE BAR', 'CURRY HOUSE', 'KEBAB & PIZZA', 'NEWSAGENT', 'OFF LICENCE',
  'BARBER', 'HAIR STUDIO', 'PHARMACY', 'BAKERY', 'DELI', 'LAUNDRETTE', 'CHARITY SHOP', 'BOOKS', 'BICYCLES', 'FLORIST',
  'GROCER', 'BAR', 'PUBLIC HOUSE', 'COFFEE', 'BUBBLE TEA', 'SUSHI', 'THAI KITCHEN', 'TAKEAWAY', 'ICE CREAM', 'OPTICIAN',
  'BEAUTY', 'TATTOO', 'CORNER SHOP', 'BUTCHER'];
var SIGN_FOR = {
  cafe: 0, fast_food: 25, restaurant: 4, pub: 20, bar: 19, ice_cream: 26, convenience: 30, supermarket: 18, hairdresser: 9,
  beauty: 28, charity: 14, clothes: 14, books: 15, bicycle: 16, florist: 17, bakery: 11, pharmacy: 10, alcohol: 7,
  newsagent: 6, laundry: 13, deli: 12, optician: 27, tattoo: 29, butcher: 31, greengrocer: 18, chemist: 10
};
var CUISINE_SIGN = { coffee_shop: 21, chinese: 25, indian: 4, pizza: 2, kebab: 5, thai: 24, japanese: 23, sushi: 23, fish_and_chips: 1, bubble_tea: 22, asian: 3, noodle: 3, curry: 4, vietnamese: 3, italian: 2, sandwich: 12 };
function signAtlas() {
  var cols = 4, rows = 8, CW = 256, CH = 64, c = makeCanvas(cols * CW, rows * CH), g = c.getContext('2d');
  var fascia = ['#1d3b2a', '#1b2a44', '#5a1a1f', '#141414', '#e9e1cf', '#2e4a52', '#6b4a1e', '#3b2242'];
  SIGN_WORDS.forEach(function (w, i) {
    var x = (i % cols) * CW, y = Math.floor(i / cols) * CH, bg = fascia[i % fascia.length], light = bg === '#e9e1cf';
    g.fillStyle = bg; g.fillRect(x, y, CW, CH);
    g.strokeStyle = light ? '#1d3b2a' : '#c9a54a'; g.lineWidth = 3; g.strokeRect(x + 5, y + 5, CW - 10, CH - 10);
    g.fillStyle = light ? '#1d3b2a' : (i % 3 ? '#f1e6c8' : '#d8b25a');
    g.font = '700 ' + (w.length > 11 ? 26 : 32) + 'px Georgia, "Times New Roman", serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(w, x + CW / 2, y + CH / 2 + 2);
  });
  var t = new THREE.CanvasTexture(c); t.anisotropy = 8;
  return { tex: t, cols: cols, rows: rows };
}
function slateTexture() { // Scots slate in courses, uv in metres
  var S = 256, c = makeCanvas(S), g = c.getContext('2d');
  g.fillStyle = '#7d8288'; g.fillRect(0, 0, S, S);
  var rows = 12, h = S / rows;
  for (var r = 0; r < rows; r++) for (var x = -(r % 2) * 10; x < S; x += 14 + rand() * 10) {
    var t = 0.82 + rand() * 0.3; g.fillStyle = 'rgb(' + Math.round(118 * t) + ',' + Math.round(124 * t) + ',' + Math.round(132 * t) + ')';
    g.fillRect(x + 1, r * h + 1, 12 + rand() * 9, h - 2);
  }
  speckle(g, S, S, 4000, 0.12, true, 1);
  return canvasTex(c, 1 / 3, 1 / 3);
}
function shopWindowTexture() {
  var c = makeCanvas(256, 128), g = c.getContext('2d');
  var gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#8fa1ad'); gr.addColorStop(0.5, '#3b4650'); gr.addColorStop(1, '#262c31');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  for (var i = 0; i < 26; i++) { g.fillStyle = 'hsla(' + Math.floor(rand() * 360) + ',40%,' + (35 + rand() * 30) + '%,0.55)'; g.fillRect(10 + rand() * 230, 60 + rand() * 50, 6 + rand() * 18, 6 + rand() * 20); }
  g.fillStyle = '#d9d6cf'; g.fillRect(0, 0, 256, 5); g.fillRect(0, 123, 256, 5); g.fillRect(0, 0, 5, 128); g.fillRect(251, 0, 5, 128); g.fillRect(124, 0, 6, 128);
  g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.moveTo(20, 0); g.lineTo(70, 0); g.lineTo(20, 120); g.lineTo(0, 120); g.fill();
  var t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
}
function brandTexture() { // Giza Nosh courier bag
  var c = makeCanvas(256), g = c.getContext('2d');
  g.fillStyle = '#12b5a5'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#0d8c80'; g.fillRect(0, 210, 256, 46);
  g.fillStyle = '#ff6a3d'; g.beginPath(); g.arc(128, 104, 62, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.font = '900 54px "Arial Black", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('GN', 128, 106);
  g.font = '800 30px "Arial Black", Impact, sans-serif'; g.fillText('GIZA NOSH', 128, 196);
  return new THREE.CanvasTexture(c);
}
function noiseTexture(size, amount) {
  var c = makeCanvas(size), g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data;
  for (var i = 0; i < size * size; i++) { var v = Math.round(255 * (1 - amount + amount * rand())); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  return canvasTex(c);
}
function glowTexture() {
  var c = makeCanvas(64), g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
/* ---------- the city: ground, roads, buildings, trees, street furniture, sky and time of day ---------- */
var WORLD = { time: { value: 0 }, wind: { value: 0 }, dynamic: [] };

/* street layout: kerb-to-kerb widths measured from LiDAR where found, parking sides, lane positions */
CITY.roads.forEach(function (r, ri) {
  if (r.wm) r.w = r.wm;
  var w = r.w, two = r.ow === 0, L = false, Rt = false;
  if (r.pl >= 0 || r.pr >= 0) { L = r.pl > 0; Rt = r.pr > 0; }            // mapped parking
  else if (r.r === 0 || r.r === 1) {                                        // otherwise by street type and width
    if (!two) L = Rt = w >= 6.5;
    else if (w >= 10.5) L = Rt = true;
    else if (w >= 7) { if (hash(ri, 9) > 0.5) Rt = true; else L = true; }
  } else if (r.r === 2 && w >= 13.5) { Rt = hash(ri, 9) > 0.5; L = !Rt; }
  r.parkL = L; r.parkR = Rt;
  var lo = -w / 2 + (L ? 2.1 : 0.4), hi = w / 2 - (Rt ? 2.1 : 0.4);      // carriageway left between parked cars (metres right of node order)
  r.c = two ? (lo + hi) / 2 : (lo + hi) / 2; r.half = two ? clamp((hi - lo) / 4, 1.15, 2.4) : 0;
});

/* road network bookkeeping shared by kerbs, markings, traffic and routing */
var NET = { n: CITY.nodes.length / 2 };
(function () {
  var n = NET.n;
  NET.inc = new Uint8Array(n);       // how many road-way ends/middles touch each node
  NET.maxW = new Float32Array(n);
  CITY.roads.forEach(function (r) {
    r.n.forEach(function (id, i) {
      NET.inc[id] += (i === 0 || i === r.n.length - 1) ? 1 : 2;
      NET.maxW[id] = Math.max(NET.maxW[id], r.w);
    });
  });
  NET.junction = function (id) { return NET.inc[id] >= 3; };
})();

/* segment hash: nearest road/path direction for orienting benches, bins, parked cars, bus stops */
var SEG = {
  cell: 16, map: new Map(),
  key: function (cx, cz) { return cx * 92837111 ^ cz * 689287499; },
  add: function (s) {
    var x0 = Math.min(s.ax, s.bx), x1 = Math.max(s.ax, s.bx), z0 = Math.min(s.az, s.bz), z1 = Math.max(s.az, s.bz);
    for (var cx = Math.floor(x0 / this.cell); cx <= Math.floor(x1 / this.cell); cx++)
      for (var cz = Math.floor(z0 / this.cell); cz <= Math.floor(z1 / this.cell); cz++) {
        var k = this.key(cx, cz), l = this.map.get(k); if (!l) this.map.set(k, l = []); l.push(s);
      }
  },
  nearest: function (x, z, filter) {
    var best = null, bd = 1e9, cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) {
      var l = this.map.get(this.key(cx + i, cz + j)); if (!l) continue;
      for (var k = 0; k < l.length; k++) {
        var s = l[k]; if (filter && !filter(s)) continue;
        var dx = s.bx - s.ax, dz = s.bz - s.az, L = dx * dx + dz * dz || 1, t = clamp(((x - s.ax) * dx + (z - s.az) * dz) / L, 0, 1);
        var px = s.ax + dx * t, pz = s.az + dz * t, d = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d < bd) { bd = d; best = { seg: s, px: px, pz: pz, d: Math.sqrt(d), ang: Math.atan2(dx, dz) }; }
      }
    }
    return best;
  }
};
CITY.roads.forEach(function (r, ri) {
  for (var i = 0; i < r.n.length - 1; i++) {
    var a = nodeXZ(r.n[i]), b = nodeXZ(r.n[i + 1]);
    SEG.add({ ax: a[0], az: a[1], bx: b[0], bz: b[1], w: r.w, road: r, kind: r.r >= 0 ? 'road' : 'lane' });
  }
});
CITY.foot.forEach(function (f) {
  for (var i = 0; i < f.n.length - 1; i++) {
    var a = nodeXZ(f.n[i]), b = nodeXZ(f.n[i + 1]);
    SEG.add({ ax: a[0], az: a[1], bx: b[0], bz: b[1], w: f.w, foot: f, kind: 'foot' });
  }
});

/* split long segments so ribbons can follow the ground (the terrain grid is 4 m) */
function densify(pts, maxLen) {
  var out = [pts[0]];
  for (var i = 1; i < pts.length; i++) {
    var a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / maxLen);
    for (var k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
/* ribbon along a polyline of [x, z] points, draped on the ground; y is a lift above it; uv in metres */
function ribbonInto(out, pts, w, y, caps) {
  if (pts.length > 1) pts = densify(pts, 3);
  var hw = w / 2, n = pts.length, base = out.pos.length / 3, i;
  if (n < 2) return;
  for (i = 0; i < n; i++) {
    var p = pts[i], d0 = null, d1 = null, l;
    if (i > 0) { d0 = [p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]]; l = Math.hypot(d0[0], d0[1]) || 1; d0[0] /= l; d0[1] /= l; }
    if (i < n - 1) { d1 = [pts[i + 1][0] - p[0], pts[i + 1][1] - p[1]]; l = Math.hypot(d1[0], d1[1]) || 1; d1[0] /= l; d1[1] /= l; }
    d0 = d0 || d1; d1 = d1 || d0;
    var tx = d0[0] + d1[0], tz = d0[1] + d1[1], tl = Math.hypot(tx, tz);
    if (tl < 1e-4) { tx = d1[0]; tz = d1[1]; tl = 1; }
    tx /= tl; tz /= tl;
    var nx = tz, nz = -tx; // left normal in x/z (z south)
    var miter = Math.min(2.5, 1 / Math.max(0.4, nx * d1[1] - nz * d1[0]));
    var ax = p[0] + nx * hw * miter, az = p[1] + nz * hw * miter, bx = p[0] - nx * hw * miter, bz = p[1] - nz * hw * miter;
    out.pos.push(ax, y + groundY(ax, az), az, bx, y + groundY(bx, bz), bz);
    out.uv.push(p[0], p[1], p[0] + nx * w, p[1] + nz * w);
    if (i > 0) { var a = base + (i - 1) * 2; out.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  if (caps) { disc(out, pts[0], hw, y); disc(out, pts[n - 1], hw, y); }
}
function disc(out, p, r, y) {
  var base = out.pos.length / 3, seg = 12;
  out.pos.push(p[0], y + groundY(p[0], p[1]), p[1]); out.uv.push(p[0], p[1]);
  for (var i = 0; i <= seg; i++) {
    var a = i / seg * Math.PI * 2, qx = p[0] + Math.cos(a) * r, qz = p[1] + Math.sin(a) * r;
    out.pos.push(qx, y + groundY(qx, qz), qz); out.uv.push(p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r);
    if (i > 0) out.idx.push(base, base + i + 1, base + i);
  }
}
function accGeom(out) {
  var g = new THREE.BufferGeometry(), n = out.pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  var nor = new Float32Array(n * 3); for (var i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(out.idx, 1) : new THREE.Uint16BufferAttribute(out.idx, 1));
  g.computeBoundingSphere();
  return g;
}
function layerMat(opts, layer) {
  var m = new THREE.MeshLambertMaterial(opts);
  m.polygonOffset = true; m.polygonOffsetFactor = -layer; m.polygonOffsetUnits = -layer * 4;
  return m;
}
function roadPts(r) { return r.n.map(nodeXZ); }

/* sample a polyline every `step` metres, returning [x, z, dirx, dirz] */
function samplePolyline(pts, step, offset) {
  var out = [], carry = 0;
  for (var i = 0; i < pts.length - 1; i++) {
    var ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
    if (L < 1e-3) continue;
    dx /= L; dz /= L;
    var nx = dz, nz = -dx;
    for (var s = carry; s <= L; s += step) out.push([ax + dx * s + nx * offset, az + dz * s + nz * offset, dx, dz, s]);
    carry = (carry - L) % step; if (carry < 0) carry += step;
  }
  return out;
}

function buildGround(scene) {
  var tex = { asphalt: groundTexture('asphalt'), paving: groundTexture('paving'), grass: groundTexture('grass'), path: groundTexture('path'), kerb: groundTexture('kerb'), setts: groundTexture('setts') };
  WORLD.tex = tex;
  buildTerrain(scene, tex);

  // water (flat at its lowest bank), courts, play areas and paved yards laid on the ground
  var kinds = {};
  CITY.areas.forEach(function (a) {
    if (GRASS_KINDS[a.k]) return; // grass and woods are painted into the terrain
    var shape = new THREE.Shape(); for (var i = 0; i < a.r.length; i += 2) (i ? shape.lineTo : shape.moveTo).call(shape, a.r[i], a.r[i + 1]);
    (a.h || []).forEach(function (h) { var p = new THREE.Path(); for (var i = 0; i < h.length; i += 2) (i ? p.lineTo : p.moveTo).call(p, h[i], h[i + 1]); shape.holes.push(p); });
    var g = new THREE.ShapeGeometry(shape); g.rotateX(-Math.PI / 2);
    var u = g.attributes.uv, P = g.attributes.position, low = 1e9, j;
    for (j = 0; j < P.count; j++) low = Math.min(low, groundY(P.getX(j), P.getZ(j)));
    for (j = 0; j < u.count; j++) { u.setXY(j, P.getX(j), P.getZ(j)); P.setY(j, a.k === 'water' ? low - 0.25 : groundY(P.getX(j), P.getZ(j))); }
    g.computeVertexNormals();
    var k = a.k === 'water' ? 'water' : (a.k === 'court' ? 'court' : (a.k === 'play' ? 'play' : 'pave'));
    (kinds[k] = kinds[k] || []).push(g);
  });
  var areaMats = { pave: layerMat({ map: tex.paving, color: '#e2ded6' }, 1), water: layerMat({ color: '#4f7f96' }, 1),
    court: layerMat({ map: tex.path, color: '#6aa3a0' }, 1), play: layerMat({ map: tex.path, color: '#c98564' }, 1) };
  Object.keys(kinds).forEach(function (k) { var m = new THREE.Mesh(mergeGeometries(kinds[k]), areaMats[k]); m.position.y = 0.02; m.receiveShadow = true; scene.add(m); });

  // footpaths and cycle tracks
  var foot = { pos: [], uv: [], idx: [] }, side = { pos: [], uv: [], idx: [] };
  CITY.foot.forEach(function (f) {
    if (f.s === 2) return; // crossings are drawn on the road instead
    ribbonInto(f.s === 1 || f.k === 'pedestrian' ? side : foot, f.n.map(nodeXZ), Math.max(1.8, f.w), 0, true);
  });
  var fm = new THREE.Mesh(accGeom(foot), layerMat({ map: tex.path, color: '#c9c3b8' }, 2)); fm.position.y = 0.03; fm.receiveShadow = true; scene.add(fm);
  var sm = new THREE.Mesh(accGeom(side), layerMat({ map: tex.paving, color: '#ebe7df' }, 2)); sm.position.y = 0.03; sm.receiveShadow = true; scene.add(sm);

  // roads: asphalt, with granite setts and paving where OpenStreetMap says so
  var road = { pos: [], uv: [], idx: [] }, setts = { pos: [], uv: [], idx: [] }, paved = { pos: [], uv: [], idx: [] };
  CITY.roads.forEach(function (r) { ribbonInto(r.sf === 1 ? setts : r.sf === 2 ? paved : road, roadPts(r), r.w, 0, true); });
  [[road, tex.asphalt, '#ffffff', 3], [setts, tex.setts, '#ffffff', 4], [paved, tex.paving, '#dcd8cf', 4]].forEach(function (q) {
    if (!q[0].pos.length) return;
    var m = new THREE.Mesh(accGeom(q[0]), layerMat({ map: q[1], color: q[2] }, q[3])); m.position.y = 0.04; m.receiveShadow = true; scene.add(m);
  });

  // kerbs: low granite strips along both road edges, broken at junctions and crossings
  var kerbTop = { pos: [], uv: [], idx: [] };
  function nearGap(x, z) {
    var hit = false;
    WORLD.gaps.near(x, z, function (o) { if (!hit && dist2(x, z, o.x, o.z) < o.r * o.r) hit = true; });
    return hit;
  }
  WORLD.gaps = { cell: 16, map: new Map(), key: OBST.key, add: OBST.add, near: OBST.near };
  for (var id = 0; id < NET.n; id++) {
    var p = nodeXZ(id);
    if (NET.junction(id)) WORLD.gaps.add(p[0], p[1], NET.maxW[id] * 0.5 + 3.5);
    else if (CITY.flags[id] & 2 && NET.inc[id]) WORLD.gaps.add(p[0], p[1], 2.2);
  }
  var markW = { pos: [], uv: [], idx: [] }, markY = { pos: [], uv: [], idx: [] }, zebra = { pos: [], uv: [], idx: [] };
  function line(acc, pts, off, w, dash, gap) { // a painted line offset from the centre line; dash/gap in metres (0 = solid)
    var run = [];
    function flush() { if (run.length > 1) ribbonInto(acc, run, w, 0); run = []; }
    samplePolyline(pts, dash ? 0.5 : 3.0, off).forEach(function (s) {
      var on = !nearGap(s[0], s[1]) && insidePlay(s[0], s[1], -25) && (!dash || (s[4] % (dash + gap)) < dash);
      if (!on) { flush(); return; }
      run.push([s[0], s[1]]);
    });
    flush();
  }
  CITY.roads.forEach(function (r) {
    if (r.r < 0) return;
    var pts = roadPts(r), hw = r.w / 2;
    [-1, 1].forEach(function (sd) {
      var run = [];
      samplePolyline(pts, 1.5, sd * (hw + 0.12)).forEach(function (s) {
        if (nearGap(s[0], s[1]) || !insidePlay(s[0], s[1], -25)) { if (run.length > 1) ribbonInto(kerbTop, run, 0.28, 0); run = []; return; }
        run.push([s[0], s[1]]);
      });
      if (run.length > 1) ribbonInto(kerbTop, run, 0.28, 0);
      var parked = sd > 0 ? r.parkR : r.parkL, cyc = sd > 0 ? r.cr : r.cl;
      if (parked) line(markW, pts, sd * (hw - 2.05), 0.1, 1.0, 1.0);          // edge of the parking bays
      else if (r.r >= 1) { line(markY, pts, sd * (hw - 0.32), 0.1); line(markY, pts, sd * (hw - 0.5), 0.1); } // double yellows
      else line(markY, pts, sd * (hw - 0.32), 0.1);                             // single yellow
      var edge = hw - (parked ? 2.1 : 0);
      if (cyc === 1 || cyc === 2) line(markW, pts, sd * (edge - 1.5), cyc === 2 ? 0.15 : 0.1, cyc === 2 ? 0 : 1.0, cyc === 2 ? 0 : 1.0); // cycle lane
      if (cyc === 4) line(markW, pts, sd * (edge - 3.0), 0.25);                 // bus lane
    });
    if (!r.ow && r.w >= 6.5) line(markW, pts, r.c, 0.12, 3, 6);                // dashed centre line
    var lanes = r.l || 0;
    if (lanes >= 3 && !r.ow) for (var q = 1; q < lanes; q++) { var o = -hw + r.w * q / lanes; if (Math.abs(o - r.c) > 1) line(markW, pts, o, 0.1, 2, 4); }
    if (r.ow && lanes >= 2) for (var q2 = 1; q2 < lanes; q2++) line(markW, pts, -hw + r.w * q2 / lanes, 0.1, 2, 4);
  });
  // give-way lines where a minor street meets a bigger one, stop lines at traffic signals
  CITY.roads.forEach(function (r) {
    if (r.r < 0) return;
    [0, r.n.length - 1].forEach(function (end) {
      var id = r.n[end]; if (!NET.junction(id)) return;
      var nb = end ? r.n[end - 1] : r.n[1], P0 = nodeXZ(id), P1 = nodeXZ(nb), dx = P1[0] - P0[0], dz = P1[1] - P0[1], L = Math.hypot(dx, dz);
      if (L < 8) return;
      dx /= L; dz /= L;
      var bigger = CITY.roads.some(function (o) { return o !== r && o.r > r.r && o.n.indexOf(id) >= 0; });
      var signal = CITY.flags[nb] & 1 || CITY.flags[id] & 1;
      if (!bigger && !signal) return;
      var back = NET.maxW[id] * 0.5 + 1.2, cx = P0[0] + dx * back, cz = P0[1] + dz * back, nx = dz, nz = -dx;
      // only the half of the street that drives toward the junction (traffic keeps left)
      var s0 = end ? 0 : -r.w / 2 + 0.3, s1 = end ? r.w / 2 - 0.3 : 0;
      if (r.ow) { s0 = -r.w / 2 + 0.3; s1 = r.w / 2 - 0.3; }
      if (signal) ribbonInto(zebra, [[cx + nx * s0, cz + nz * s0], [cx + nx * s1, cz + nz * s1]], 0.3, 0);
      else for (var k = 0; k < 2; k++) for (var s = s0; s < s1 - 0.3; s += 1.2) {
        var ox = cx + dx * k * 0.5, oz = cz + dz * k * 0.5;
        ribbonInto(zebra, [[ox + nx * s, oz + nz * s], [ox + nx * (s + 0.6), oz + nz * (s + 0.6)]], 0.2, 0);
      }
    });
  });
  // zebra crossings where a crossing node sits on a road
  WORLD.beacons = [];
  CITY.roads.forEach(function (r) {
    if (r.r < 0) return;
    for (var i = 1; i < r.n.length - 1; i++) {
      var id = r.n[i]; if (!(CITY.flags[id] & 2)) continue;
      var a = nodeXZ(r.n[i - 1]), b = nodeXZ(r.n[i + 1]), p = nodeXZ(id), dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
      dx /= L; dz /= L; var nx = dz, nz = -dx;
      if (CITY.flags[id] & 1) { // signal-controlled: two studded lines, no stripes
        [-1.5, 1.5].forEach(function (o) { ribbonInto(zebra, [[p[0] + dx * o - nx * r.w / 2, p[1] + dz * o - nz * r.w / 2], [p[0] + dx * o + nx * r.w / 2, p[1] + dz * o + nz * r.w / 2]], 0.12, 0); });
        continue;
      }
      for (var s = -r.w / 2 + 0.4; s < r.w / 2 - 0.3; s += 1.0) {
        var cx = p[0] + nx * (s + 0.25), cz = p[1] + nz * (s + 0.25);
        ribbonInto(zebra, [[cx - dx * 1.5, cz - dz * 1.5], [cx + dx * 1.5, cz + dz * 1.5]], 0.5, 0);
      }
      WORLD.beacons.push([p[0] + nx * (r.w / 2 + 0.5), p[1] + nz * (r.w / 2 + 0.5)], [p[0] - nx * (r.w / 2 + 0.5), p[1] - nz * (r.w / 2 + 0.5)]);
    }
  });
  var km = new THREE.Mesh(accGeom(kerbTop), layerMat({ map: tex.kerb, color: '#e6e3dc' }, 6)); km.position.y = 0.13; km.receiveShadow = true; scene.add(km);
  var white = layerMat({ color: '#f2f2ee' }, 5), yellow = layerMat({ color: '#e8c02a' }, 5);
  [[markW, white], [markY, yellow], [zebra, white]].forEach(function (p) { if (!p[0].pos.length) return; var m = new THREE.Mesh(accGeom(p[0]), p[1]); m.position.y = 0.05; m.receiveShadow = true; scene.add(m); });
}

/* the ground itself: a 4 m mesh of the LiDAR terrain, paving everywhere with grass and woods painted in from a mask */
function buildTerrain(scene, tex) {
  var T = TERR;
  // land-cover mask at 1 m: red = grass, green = woods and shrubs
  var W = GRID.w, H = GRID.h, cv = makeCanvas(W, H), g = cv.getContext('2d'), img = g.createImageData(W, H);
  function paint(test) {
    var c2 = makeCanvas(W, H), q = c2.getContext('2d'); q.fillStyle = '#000'; q.fillRect(0, 0, W, H); q.fillStyle = '#fff';
    CITY.areas.forEach(function (a) {
      if (!test(a.k)) return;
      q.beginPath();
      [a.r].concat(a.h || []).forEach(function (r) { q.moveTo(r[0] - GRID.x0, GRID.y1 - r[1]); for (var i = 2; i < r.length; i += 2) q.lineTo(r[i] - GRID.x0, GRID.y1 - r[i + 1]); q.closePath(); });
      q.fill('evenodd');
    });
    return q.getImageData(0, 0, W, H).data;
  }
  var gr = paint(function (k) { return GRASS_KINDS[k] && k !== 'wood' && k !== 'shrub'; }), wd = paint(function (k) { return k === 'wood' || k === 'shrub'; });
  for (var i = 0; i < W * H; i++) { img.data[i * 4] = gr[i * 4]; img.data[i * 4 + 1] = wd[i * 4]; img.data[i * 4 + 2] = 0; img.data[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  var mask = new THREE.CanvasTexture(cv); mask.wrapS = mask.wrapT = THREE.ClampToEdgeWrapping;
  var mat = new THREE.MeshLambertMaterial({ map: tex.paving, color: '#ffffff' });
  mat.onBeforeCompile = function (sh) {
    sh.uniforms.uMask = { value: mask }; sh.uniforms.uGrass = { value: tex.grass }; sh.uniforms.uM = { value: new THREE.Vector4(GRID.x0, GRID.y1, W, H) };
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vWP; uniform sampler2D uMask; uniform sampler2D uGrass; uniform vec4 uM;\n' + sh.fragmentShader.replace('#include <map_fragment>', [
      'vec3 pave = texture2D(map, vUv).rgb * vec3(0.95, 0.94, 0.91);',
      'vec2 mUv = vec2((vWP.x - uM.x) / uM.z, 1.0 - (uM.y + vWP.z) / uM.w);',
      'vec4 mk = texture2D(uMask, mUv);',
      'vec3 gt = texture2D(uGrass, vWP.xz / 6.0).rgb;',
      'vec3 c = mix(pave, gt * vec3(0.78, 0.88, 0.66), smoothstep(0.35, 0.65, mk.r));',
      'c = mix(c, gt * vec3(0.56, 0.68, 0.47), smoothstep(0.35, 0.65, mk.g));',
      'diffuseColor.rgb *= c;'].join('\n'));
  };
  mat.customProgramCacheKey = function () { return 'terrain'; };
  WORLD.grassMat = mat;
  // tiles of 64 x 64 cells so the GPU can skip what is off-screen
  var TS = 64;
  for (var tj = 0; tj < T.ny - 1; tj += TS) for (var ti = 0; ti < T.nx - 1; ti += TS) {
    var ni = Math.min(TS, T.nx - 1 - ti) + 1, nj = Math.min(TS, T.ny - 1 - tj) + 1, pos = new Float32Array(ni * nj * 3), uv = new Float32Array(ni * nj * 2), idx = [];
    for (var j = 0; j < nj; j++) for (var ii = 0; ii < ni; ii++) {
      var k = j * ni + ii, x = T.x0 + (ti + ii) * T.step, z = -(T.y0 + (tj + j) * T.step);
      pos[k * 3] = x; pos[k * 3 + 1] = T.h[(tj + j) * T.nx + ti + ii] - T.ref; pos[k * 3 + 2] = z; uv[k * 2] = x; uv[k * 2 + 1] = z;
      if (ii < ni - 1 && j < nj - 1) idx.push(k, k + 1, k + ni + 1, k, k + ni + 1, k + ni);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    var m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m);
  }
  // beyond the survey: a plain apron, just below the lowest ground
  var lo = 1e9; for (var q = 0; q < T.h.length; q++) lo = Math.min(lo, T.h[q]);
  var g0 = new THREE.PlaneGeometry(6000, 6000); g0.rotateX(-Math.PI / 2);
  var u0 = g0.attributes.uv; for (var n = 0; n < u0.count; n++) u0.setXY(n, u0.getX(n) * 6000, u0.getY(n) * 6000);
  var apron = new THREE.Mesh(g0, new THREE.MeshLambertMaterial({ map: tex.paving, color: '#e6e2da' })); apron.position.y = lo - T.ref - 0.5; apron.receiveShadow = true; scene.add(apron);
}

/* ---------- buildings ---------- */

/* buildings: walls and pitched or flat roofs from the LiDAR survey (eave and ridge measured per building) */
function obb(pts) { // tightest box over a ring: try each edge direction
  var best = null;
  for (var i = 0; i < pts.length; i++) {
    var a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < 0.5) continue;
    var ux = dx / L, uz = dz / L, u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (var k = 0; k < pts.length; k++) { var pu = pts[k][0] * ux + pts[k][1] * uz, pv = -pts[k][0] * uz + pts[k][1] * ux; u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv); }
    var area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area: area, ux: ux, uz: uz, cu: (u0 + u1) / 2, cv: (v0 + v1) / 2, hu: (u1 - u0) / 2, hv: (v1 - v0) / 2 };
  }
  if (best && best.hu < best.hv) { // make u the long axis
    var t = { ux: -best.uz, uz: best.ux }; // rotate the frame 90 degrees: new u = old v
    best = { area: best.area, ux: t.ux, uz: t.uz, cu: best.cv, cv: -best.cu, hu: best.hv, hv: best.hu };
  }
  return best;
}
function clipHalf(poly, a, b, c) { // keep a*u + b*v + c >= 0
  var out = [];
  for (var i = 0; i < poly.length; i++) {
    var P = poly[i], Q = poly[(i + 1) % poly.length], dp = a * P[0] + b * P[1] + c, dq = a * Q[0] + b * Q[1] + c;
    if (dp >= 0) out.push(P);
    if ((dp >= 0) !== (dq >= 0)) { var t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}
var WALL_PAL = [
  ['#d9c8a8', '#cdb894', '#d6c3a0', '#c4ad88', '#bfa785', '#cbb592', '#b9a283'],
  ['#b8b2a7', '#a9a399', '#c2bcb0'], ['#e6ddca', '#ece4d4'], ['#a35f45', '#94553e'], ['#6d7378'], ['#9b7a55'],
  ['#c9d2d8', '#bcc8cf', '#d4d9dc'], ['#c3beb5', '#b4afa7']
];
function buildBuildings(scene) {
  var tFac = facadeTextures(false), mFac = facadeTextures(true);
  var tiles = new Map(), chimneys = [], cTmp = new THREE.Color(), V = new THREE.Vector3(), W2 = new THREE.Vector3(), N3 = new THREE.Vector3();
  function acc(x, z, kind) {
    var k = Math.floor(x / CHUNK) + ',' + Math.floor(z / CHUNK), t = tiles.get(k);
    if (!t) tiles.set(k, t = { old: { p: [], n: [], u: [], c: [] }, modern: { p: [], n: [], u: [], c: [] }, roof: { p: [], n: [], u: [], c: [] }, plain: { p: [], n: [], u: [], c: [] } });
    return t[kind];
  }
  function tri(A, a, b, c, ua, ub, uc, col, nHint) { // a, b, c: [x, y, z]
    V.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); W2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]); N3.crossVectors(V, W2);
    if (N3.lengthSq() < 1e-8) return;
    if (nHint && N3.x * nHint[0] + N3.y * nHint[1] + N3.z * nHint[2] < 0) { var t = b; b = c; c = t; t = ub; ub = uc; uc = t; N3.negate(); }
    N3.normalize();
    [a, b, c].forEach(function (v, i) { A.p.push(v[0], v[1], v[2]); A.n.push(N3.x, N3.y, N3.z); var uu = [ua, ub, uc][i]; A.u.push(uu[0], uu[1]); A.c.push(col.r, col.g, col.b); });
  }
  var REFH = TERR ? TERR.base + TERR.ref : 0, stats = { lidar: 0, pitched: 0 };
  CITY.buildings.forEach(function (b, bi) {
    var ring = []; for (var i = 0; i < b.p.length; i += 2) ring.push([b.p[i], -b.p[i + 1]]);
    if (ring.length < 3) return;
    var holes = (b.o || []).map(function (h) { var r = []; for (var i = 0; i < h.length; i += 2) r.push([h[i], -h[i + 1]]); return r; });
    var cx = 0, cz = 0; ring.forEach(function (p) { cx += p[0]; cz += p[1]; }); cx /= ring.length; cz /= ring.length;
    var bh = CITY.bh && CITY.bh[bi], gMean, gMin, eave, ridge;
    if (bh) { gMean = bh[0] - REFH; gMin = bh[1] - REFH; }
    else { gMean = 0; gMin = 1e9; ring.forEach(function (p) { var g = groundY(p[0], p[1]); gMean += g / ring.length; gMin = Math.min(gMin, g); }); }
    if (bh && bh[2] != null) { eave = bh[2]; ridge = bh[3]; stats.lidar++; }  // measured
    else { ridge = b.h; eave = b.m <= 1 && b.h >= 9 && b.h <= 26 ? b.h - 3.5 : b.h; }  // OSM tags or default
    var raised = (b.b || 0) > 2.5;
    var base = raised ? gMean + b.b : gMin - 0.3;
    var modern = b.m >= 6 || ridge > 26, rs = CITY.rs ? CITY.rs[bi] : 0;
    var E = gMean + Math.max(eave, raised ? b.b + 1 : 2.4), Rr = gMean + Math.max(ridge, eave);
    var box = obb(ring), pitched = !modern && rs !== 1 && Rr - E > 1 && box && box.hv > 1.5 && !holes.length && ring.length < 40;
    if (!pitched) E = Rr;
    else { stats.pitched++; E = Math.max(E, Rr - box.hv * 1.1); } // no steeper than about 48 degrees
    var hip = pitched && (rs === 3 || rs === 4 || (rs === 0 && box.hu / box.hv < 1.5));
    function local(p) { return [p[0] * box.ux + p[1] * box.uz - box.cu, -p[0] * box.uz + p[1] * box.ux - box.cv]; }
    function world(q) { var u = q[0] + box.cu, v = q[1] + box.cv; return [u * box.ux - v * box.uz, u * box.uz + v * box.ux]; }
    var s = pitched ? (Rr - E) / box.hv : 0;
    function roofH(q) { // q in (du, dv)
      if (!pitched) return Rr;
      var d = hip ? Math.min(box.hv - Math.abs(q[1]), box.hu - Math.abs(q[0])) : box.hv - Math.abs(q[1]);
      return E + s * clamp(d, 0, box.hv);
    }
    var pal = WALL_PAL[b.m] || WALL_PAL[0], wallC = new THREE.Color(pal[Math.floor(b.v * pal.length) % pal.length]).multiplyScalar(0.92 + 0.14 * hash(bi, 5));
    var church = CITY.bt && CITY.bt[bi] === 1; // churches: plain dressed stone, no tenement windows
    var kind = church ? 'plain' : modern ? 'modern' : 'old', A = acc(cx, cz, kind), RA = acc(cx, cz, 'roof');
    var roofC = new THREE.Color(modern || !pitched ? '#8e908f' : ['#4f565f', '#58606a', '#4a525b', '#5f656c'][bi % 4]);
    // walls: each edge from the base up to the roof line along it (gables rise to the ridge)
    [ring].concat(holes).forEach(function (r, ri) {
      var area = 0; for (var i = 0; i < r.length; i++) { var p = r[i], q = r[(i + 1) % r.length]; area += p[0] * q[1] - q[0] * p[1]; }
      var sg = (area > 0 ? 1 : -1) * (ri ? -1 : 1);
      for (var e = 0; e < r.length; e++) {
        var P = r[e], Q = r[(e + 1) % r.length], dx = Q[0] - P[0], dz = Q[1] - P[1], L = Math.hypot(dx, dz); if (L < 0.05) continue;
        var nrm = [sg * dz / L, 0, -sg * dx / L];
        var ts = [0, 1];
        if (pitched) { // where the edge crosses the ridge or hip lines the roof line bends
          var lp = local(P), lq = local(Q), du = lq[0] - lp[0], dv = lq[1] - lp[1];
          if (Math.abs(dv) > 1e-6) ts.push(-lp[1] / dv);
          if (hip) [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (sgn) { // sgn0*du - sgn1*dv = hu - hv
            var den = sgn[0] * du - sgn[1] * dv; if (Math.abs(den) > 1e-6) ts.push((box.hu - box.hv - sgn[0] * lp[0] + sgn[1] * lp[1]) / den);
          });
          ts = ts.filter(function (t) { return t >= 0 && t <= 1; }).sort(function (a, b) { return a - b; });
        }
        for (var k = 0; k < ts.length - 1; k++) {
          var t0 = ts[k], t1 = ts[k + 1]; if (t1 - t0 < 1e-4) continue;
          var x0 = P[0] + dx * t0, z0 = P[1] + dz * t0, x1 = P[0] + dx * t1, z1 = P[1] + dz * t1;
          var y0 = pitched ? roofH(local([x0, z0])) : Rr, y1 = pitched ? roofH(local([x1, z1])) : Rr;
          var u0 = L * t0, u1 = L * t1;
          var c1 = wallC;
          var B0 = [x0, base, z0], B1 = [x1, base, z1], T0 = [x0, y0, z0], T1 = [x1, y1, z1];
          var vb = 1 - (base - gMean), v0 = 1 - (y0 - gMean), v1 = 1 - (y1 - gMean);
          tri(A, B0, B1, T1, [u0, vb], [u1, vb], [u1, v1], c1, nrm);
          tri(A, B0, T1, T0, [u0, vb], [u1, v1], [u0, v0], c1, nrm);
        }
      }
    });
    // roof: planar facets between the creases, each triangulated
    var regions = !pitched ? [[]] : hip ? [[[0, 1, 0], [-1, 1, box.hu - box.hv], [1, 1, box.hu - box.hv]], [[0, -1, 0], [-1, -1, box.hu - box.hv], [1, -1, box.hu - box.hv]],
      [[1, 0, 0], [1, -1, box.hv - box.hu], [1, 1, box.hv - box.hu]], [[-1, 0, 0], [-1, -1, box.hv - box.hu], [-1, 1, box.hv - box.hu]]] : [[[0, 1, 0]], [[0, -1, 0]]];
    var lring = pitched ? ring.map(local) : ring;
    regions.forEach(function (hs) {
      var poly = lring;
      hs.forEach(function (h) { if (poly.length) poly = clipHalf(poly, h[0], h[1], h[2]); });
      if (poly.length < 3) return;
      var contour = poly.map(function (q) { return new THREE.Vector2(q[0], q[1]); });
      var hl = pitched ? [] : holes.map(function (h) { return h.map(function (q) { return new THREE.Vector2(q[0], q[1]); }); });
      var faces; try { faces = THREE.ShapeUtils.triangulateShape(contour, hl); } catch (er) { return; }
      var all = poly.concat(pitched ? [] : [].concat.apply([], holes));
      faces.forEach(function (f) {
        var vs = f.map(function (ix) { var q = all[ix], w = pitched ? world(q) : q; return [w[0], (pitched ? roofH(q) : Rr) + 0.02, w[1]]; });
        tri(RA, vs[0], vs[1], vs[2], [vs[0][0], vs[0][2]], [vs[1][0], vs[1][2]], [vs[2][0], vs[2][2]], roofC, [0, 1, 0]);
      });
    });
    // chimney stacks on the ridge of the old stone buildings, at the gables and every 12 m between
    if (Q.chimneys && pitched && !modern && b.m <= 1) {
      var run = hip ? Math.max(0, box.hu - box.hv) : box.hu - 0.9;
      var n = Math.max(1, Math.round(run * 2 / 12));
      for (var c = 0; c <= n; c++) {
        if (hip && run < 2) break;
        var du2 = -run + run * 2 * c / n, w = world([du2, 0]);
        chimneys.push({ x: w[0], z: w[1], y: Rr - 0.4, ry: Math.atan2(-box.uz, box.ux), sz: 1 + 0.5 * hash(bi + c, 3) });
      }
    }
  });
  function sideMat(t) { return new THREE.MeshLambertMaterial({ vertexColors: true, map: t.map, emissiveMap: t.emissive, emissive: new THREE.Color(0, 0, 0) }); }
  var mOld = sideMat(tFac), mMod = sideMat(mFac), mRoof = new THREE.MeshLambertMaterial({ vertexColors: true, map: slateTexture() });
  var stoneTex = noiseTexture(64, 0.25); stoneTex.repeat.set(1 / 2, 1 / 2);
  var mPlain = new THREE.MeshLambertMaterial({ vertexColors: true, map: stoneTex });
  WORLD.windowMats = [mOld, mMod];
  tiles.forEach(function (t) {
    [['old', mOld], ['modern', mMod], ['roof', mRoof], ['plain', mPlain]].forEach(function (q) {
      var a = t[q[0]]; if (!a.p.length) return;
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(a.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(a.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(a.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(a.c, 3));
      var m = new THREE.Mesh(g, q[1]); m.castShadow = true; m.receiveShadow = true; scene.add(m);
    });
  });
  WORLD.buildStats = stats;
  if (chimneys.length) {
    var stack = mergeGeometries([boxAt(2.2, 1.8, 0.9, 0, 0.9, 0, '#b7a283'), boxAt(2.4, 0.2, 1.05, 0, 1.85, 0, '#9a8a70')].concat(
      [-0.75, -0.25, 0.25, 0.75].map(function (x) { return new THREE.CylinderGeometry(0.13, 0.15, 0.55, 6, 1, true).translate(x, 2.2, 0); }).map(function (g) { return tint(g, '#b5653f'); })), true);
    chunkedInstances(scene, stack, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), chimneys.map(function (c) { return { x: c.x, y: c.y, z: c.z, ry: c.ry, sx: 1, sy: c.sz, sz: 1 }; }), { cast: false, far: 320, abs: true });
  }
}

/* shopfronts on the ground floors nearest each real shop, café and restaurant, with its real name on the fascia */
function nameAtlas(names) {
  var CW = QUALITY === 'low' ? 160 : 256, CH = QUALITY === 'low' ? 26 : 40, cols = Math.floor(2048 / CW), rows = Math.ceil(names.length / cols) || 1;
  var c = makeCanvas(cols * CW, rows * CH), g = c.getContext('2d');
  var fascia = ['#1d3b2a', '#1b2a44', '#5a1a1f', '#141414', '#e9e1cf', '#2e4a52', '#6b4a1e', '#3b2242', '#f2f0ea', '#0f3d3a', '#7a1631', '#2b2b2b'];
  var fonts = ['700 {s}px Georgia, "Times New Roman", serif', '800 {s}px "Helvetica Neue", Helvetica, Arial, sans-serif', 'italic 700 {s}px Georgia, serif', '600 {s}px "Gill Sans", "Trebuchet MS", sans-serif'];
  names.forEach(function (nm, i) {
    var x = (i % cols) * CW, y = Math.floor(i / cols) * CH, h = Math.floor(hash(i, 31) * fascia.length), bg = fascia[h], light = bg === '#e9e1cf' || bg === '#f2f0ea';
    g.fillStyle = bg; g.fillRect(x, y, CW, CH);
    g.strokeStyle = light ? '#333' : 'rgba(255,255,255,0.35)'; g.lineWidth = 2; g.strokeRect(x + 3, y + 3, CW - 6, CH - 6);
    var f = fonts[Math.floor(hash(i, 32) * fonts.length)], size = CH * 0.62;
    g.font = f.replace('{s}', size); var tw = g.measureText(nm).width;
    if (tw > CW - 14) { size *= (CW - 14) / tw; g.font = f.replace('{s}', size); }
    g.fillStyle = light ? '#1d2a22' : (hash(i, 33) < 0.3 ? '#d8b25a' : '#f4efe2'); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(nm, x + CW / 2, y + CH / 2 + 1);
  });
  var t = new THREE.CanvasTexture(c); t.anisotropy = 8;
  return { tex: t, cols: cols, rows: rows };
}
function buildShopfronts(scene) {
  var win = shopWindowTexture();
  var EH = { cell: 20, map: new Map(), key: OBST.key };
  CITY.buildings.forEach(function (b) {
    if (b.m >= 6 || (b.b || 0) > 0) return;
    var r = b.p, n = r.length / 2;
    for (var e = 0; e < n; e++) {
      var f = (e + 1) % n, ax = r[e * 2], az = -r[e * 2 + 1], bx = r[f * 2], bz = -r[f * 2 + 1];
      var L = Math.hypot(bx - ax, bz - az); if (L < 4) continue;
      var k = EH.key(Math.floor((ax + bx) / 2 / EH.cell), Math.floor((az + bz) / 2 / EH.cell)), l = EH.map.get(k);
      if (!l) EH.map.set(k, l = []); l.push([ax, az, bx, bz, L]);
    }
  });
  var fronts = [], used = [];
  CITY.shops.forEach(function (s, si) {
    var x = s[0], z = -s[1], best = null, bd = 15 * 15, cx = Math.floor(x / EH.cell), cz = Math.floor(z / EH.cell);
    for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) {
      var l = EH.map.get(EH.key(cx + i, cz + j)); if (!l) continue;
      l.forEach(function (e) {
        var dx = e[2] - e[0], dz = e[3] - e[1], t = clamp(((x - e[0]) * dx + (z - e[1]) * dz) / (e[4] * e[4]), 0.1, 0.9);
        var px = e[0] + dx * t, pz = e[1] + dz * t, d = dist2(x, z, px, pz);
        if (d < bd) { bd = d; best = { e: e, t: t, px: px, pz: pz }; }
      });
    }
    if (!best) return;
    var e = best.e, dx = (e[2] - e[0]) / e[4], dz = (e[3] - e[1]) / e[4], nx = dz, nz = -dx;
    if (blocked(surfAt(best.px + nx * 1.2, best.pz + nz * 1.2))) { nx = -nx; nz = -nz; }
    if (blocked(surfAt(best.px + nx * 1.2, best.pz + nz * 1.2))) return;
    if (used.some(function (u) { return dist2(u[0], u[1], best.px, best.pz) < 30; })) return;
    used.push([best.px, best.pz]);
    var name = s[3] || SIGN_WORDS[SIGN_FOR[s[2]] !== undefined ? SIGN_FOR[s[2]] : Math.floor(hash(si, 9) * SIGN_WORDS.length)];
    var w = Math.min(e[4] - 1, clamp(2.2 + name.length * 0.32, 4, 7.5)), hw = w / 2, o = 0.06;
    var ax = best.px - dx * hw + nx * o, az = best.pz - dz * hw + nz * o, bx = best.px + dx * hw + nx * o, bz = best.pz + dz * hw + nz * o;
    if ((bx - ax) * nz - (bz - az) * nx < 0) { var t1 = ax; ax = bx; bx = t1; t1 = az; az = bz; bz = t1; } // reads left to right from the street
    fronts.push({ ax: ax, az: az, bx: bx, bz: bz, nx: nx, nz: nz, gy: groundY(best.px + nx * 1.5, best.pz + nz * 1.5), type: s[2], name: name, si: si });
  });
  var names = [], index = {};
  fronts.forEach(function (f) { if (index[f.name] === undefined) { index[f.name] = names.length; names.push(f.name); } });
  var atlas = nameAtlas(names);
  var sign = { p: [], u: [], n: [] }, glass = { p: [], u: [], n: [] }, awn = { p: [], u: [], n: [], c: [] };
  function quad(acc, a, b, c, d, nrm, uv, col) {
    [a, b, c, a, c, d].forEach(function (v, i) {
      acc.p.push(v[0], v[1], v[2]); acc.n.push(nrm[0], nrm[1], nrm[2]);
      var t = [uv[0], uv[1], uv[2], uv[0], uv[2], uv[3]][i]; acc.u.push(t[0], t[1]);
      if (acc.c) acc.c.push(col.r, col.g, col.b);
    });
  }
  var awnCols = ['#1f5f46', '#7a1f2b', '#20406b', '#2b2b2b', '#c47a1c'].map(function (c) { return new THREE.Color(c); });
  fronts.forEach(function (f) {
    var idx = index[f.name], y = f.gy, ax = f.ax, az = f.az, bx = f.bx, bz = f.bz, nx = f.nx, nz = f.nz;
    var u0 = (idx % atlas.cols) / atlas.cols, v1 = 1 - Math.floor(idx / atlas.cols) / atlas.rows, u1 = u0 + 1 / atlas.cols, v0 = v1 - 1 / atlas.rows;
    var nrm = [nx, 0, nz];
    quad(sign, [ax, y + 2.9, az], [bx, y + 2.9, bz], [bx, y + 3.7, bz], [ax, y + 3.7, az], nrm, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    quad(glass, [ax, y + 0.45, az], [bx, y + 0.45, bz], [bx, y + 2.85, bz], [ax, y + 2.85, az], nrm, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    if (f.type === 'cafe' || f.type === 'restaurant' || f.type === 'ice_cream' || (hash(f.si, 4) < 0.25)) {
      var c = awnCols[f.si % awnCols.length], ox = nx * 1.4, oz = nz * 1.4;
      quad(awn, [ax + ox, y + 2.35, az + oz], [bx + ox, y + 2.35, bz + oz], [bx, y + 2.95, bz], [ax, y + 2.95, az], [nx * 0.4, 0.9, nz * 0.4], [[0, 0], [1, 0], [1, 1], [0, 1]], c);
    }
  });
  function mk(acc, mat) {
    if (!acc.p.length) return null;
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(acc.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.u, 2)); if (acc.c) g.setAttribute('color', new THREE.Float32BufferAttribute(acc.c, 3));
    var m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m;
  }
  var signMat = new THREE.MeshLambertMaterial({ map: atlas.tex, emissiveMap: atlas.tex, emissive: new THREE.Color(0, 0, 0) });
  var glassMat = new THREE.MeshLambertMaterial({ map: win, emissiveMap: win, emissive: new THREE.Color(0, 0, 0) });
  mk(sign, signMat); mk(glass, glassMat);
  var aw = mk(awn, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })); if (aw) aw.castShadow = true;
  WORLD.shopMats = [signMat, glassMat];
  WORLD.shopFronts = fronts.length;
}

function swayMaterial(opts, amount) {
  var m = new THREE.MeshLambertMaterial(opts);
  m.onBeforeCompile = function (sh) {
    sh.uniforms.uTime = WORLD.time; sh.uniforms.uWind = WORLD.wind;
    sh.vertexShader = 'uniform float uTime; uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n' +
      '#ifdef USE_INSTANCING\n float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17;\n#else\n float ph = 0.0;\n#endif\n' +
      ' float k = max(position.y - 0.3, 0.0) * ' + amount.toFixed(3) + ';\n' +
      ' transformed.x += k * uWind * (sin(uTime * 1.3 + ph) * 0.6 + sin(uTime * 2.7 + ph * 1.7) * 0.25);\n' +
      ' transformed.z += k * uWind * cos(uTime * 1.1 + ph * 1.3) * 0.4;\n');
  };
  return m;
}
function buildTrees(scene) {
  var detail = Q.treeDetail;
  var lumps = [[0, 0.62, 0, 0.42], [0.22, 0.7, 0.12, 0.3], [-0.2, 0.68, -0.1, 0.32], [0.05, 0.86, -0.18, 0.26], [-0.1, 0.5, 0.22, 0.28]];
  // low: 5 faceted lumps (100 tris), medium: 3 smooth lumps (240), high: 5 smooth lumps (400)
  var crownParts = lumps.slice(0, detail === 1 ? 3 : 5).map(function (l, i) {
    var g = new THREE.IcosahedronGeometry(l[3], detail ? 1 : 0); g.translate(l[0], l[1], l[2]);
    var P = g.attributes.position, col = new Float32Array(P.count * 3);
    for (var k = 0; k < P.count; k++) {
      var x = P.getX(k), y = P.getY(k), z = P.getZ(k), j = 1 + 0.12 * Math.sin(x * 23 + y * 17) + 0.08 * Math.sin(z * 31);
      P.setXYZ(k, l[0] + (x - l[0]) * j, l[1] + (y - l[1]) * j, l[2] + (z - l[2]) * j);
      var shade = 0.74 + 0.36 * clamp((y - 0.3) / 0.7, 0, 1);
      col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = shade;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
    return g;
  });
  var crown = mergeGeometries(crownParts, true);
  var trunk = cylAt(0.09, 0.16, 0.62, 0, 0.31, 0, 6);
  var branch = mergeGeometries([cylAt(0.04, 0.07, 0.3, 0.06, 0.62, 0, 5), cylAt(0.04, 0.07, 0.28, -0.06, 0.6, 0.03, 5)]);
  trunk = mergeGeometries([trunk, branch]);
  var leafTex = noiseTexture(64, 0.35);
  var greens = ['#4f7f34', '#5d8f39', '#6c9c41', '#4a7330', '#7aa648', '#587d3a'], pinks = ['#f2b8c9', '#f6c8d6', '#eaa6bd', '#fbd7e2'];
  var crowns = [], trunks = [], T = CITY.trees;
  for (var i = 0; i < T.length; i += 2) {
    var x = T[i], z = -T[i + 1], ti = i / 2, cherry = CITY.cherry[ti], r1 = hash(ti, 1), r2 = hash(ti, 2);
    var H = cherry ? 6 + 2.5 * r1 : 9 + 9 * r1, sp = cherry ? 0.85 : 0.7 + 0.25 * r2, th = CITY.th && CITY.th[ti];
    if (th) { H = th[0]; sp = clamp(th[1] * 2 / 0.9 / H, 0.35, 1.15); } // LiDAR canopy height and crown radius
    crowns.push({ x: x, z: z, ry: r2 * 6.28, sx: H * sp, sy: H, sz: H * sp, color: cherry ? pick(pinks, hash(ti, 3)) : pick(greens, hash(ti, 3)) });
    trunks.push({ x: x, z: z, ry: r2 * 6.28, sx: 1.4 + H * 0.06, sy: H, sz: 1.4 + H * 0.06 });
    OBST.add(x, z, cherry ? 0.25 : 0.38, 'tree');
  }
  var C = CITY.conifers;
  for (var c = 0; c < C.length; c += 2) {
    crowns.push({ x: C[c], z: -C[c + 1], sx: 4, sy: 13, sz: 4, color: '#2f5a35' }); trunks.push({ x: C[c], z: -C[c + 1], sx: 2, sy: 12, sz: 2 });
    OBST.add(C[c], -C[c + 1], 0.35, 'tree');
  }
  var crownMat = swayMaterial({ vertexColors: true, map: leafTex }, 0.06);
  var trunkMat = new THREE.MeshLambertMaterial({ color: '#5b4a3c' });
  chunkedInstances(scene, crown, crownMat, crowns, { far: 9999 });
  chunkedInstances(scene, trunk, trunkMat, trunks, { far: 380 });
}

/* ---------- street furniture (real positions from OpenStreetMap) ---------- */
function orientToStreet(x, z) { var s = SEG.nearest(x, z); return s ? s.ang : 0; }
function buildProps(scene) {
  var P = CITY.props, items;
  function each(list, fn) { var out = []; for (var i = 0; i < list.length; i += 2) { var r = fn(list[i], -list[i + 1], i / 2); if (r) out.push(r); } return out; }

  // lamp posts: slim dark column, swan-neck arm, lantern
  var lampGeo = mergeGeometries([cylAt(0.16, 0.2, 0.8, 0, 0.4, 0, 8, '#2f3337'), cylAt(0.07, 0.1, 6.6, 0, 4.1, 0, 8, '#3a3f44'),
    boxAt(0.08, 0.08, 1.1, 0, 7.35, 0.5, '#3a3f44'), boxAt(0.5, 0.18, 0.7, 0, 7.3, 1.0, '#2c3034')], true);
  var lampItems = each(P.lamp, function (x, z) {
    var s = SEG.nearest(x, z, function (s) { return s.kind !== 'foot'; });
    var ry = 0;
    if (s && s.d < 14) { ry = Math.atan2(s.px - x, s.pz - z); } // lantern reaches out over the road
    OBST.add(x, z, 0.18, 'lamp');
    return { x: x, z: z, ry: ry };
  });
  chunkedInstances(scene, lampGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), lampItems, { far: 330 });
  // lantern glass glows at night; plus a soft glow sprite per lamp
  var headGeo = boxAt(0.42, 0.06, 0.6, 0, 7.18, 1.0);
  WORLD.lampHeadMat = new THREE.MeshBasicMaterial({ color: '#4a4a40' });
  chunkedInstances(scene, headGeo, WORLD.lampHeadMat, lampItems, { cast: false, far: 330 });
  var gp = [];
  lampItems.forEach(function (l) { gp.push(l.x + Math.sin(l.ry) * 1.0, 7.0 + groundY(l.x, l.z), l.z + Math.cos(l.ry) * 1.0); });
  var glowGeo = new THREE.BufferGeometry(); glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
  WORLD.lampGlow = new THREE.Points(glowGeo, new THREE.PointsMaterial({ map: glowTexture(), color: '#ffd9a0', size: 7, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(WORLD.lampGlow);
  WORLD.lampPositions = gp;
  var poolGeo = new THREE.PlaneGeometry(13, 13); poolGeo.rotateX(-Math.PI / 2); poolGeo.translate(0, 0.16, 0);
  WORLD.poolMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#000000', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
  chunkedInstances(scene, poolGeo, WORLD.poolMat, lampItems.map(function (l) { return { x: l.x + Math.sin(l.ry) * 1.2, z: l.z + Math.cos(l.ry) * 1.2 }; }), { cast: false, receive: false, far: 300 });

  // benches face the path they sit beside
  var benchGeo = mergeGeometries([boxAt(1.8, 0.06, 0.45, 0, 0.45, 0, '#8a5a35'), boxAt(1.8, 0.4, 0.05, 0, 0.72, -0.22, '#8a5a35'),
    boxAt(0.06, 0.45, 0.45, -0.8, 0.22, 0, '#222222'), boxAt(0.06, 0.45, 0.45, 0.8, 0.22, 0, '#222222')], true);
  items = each(P.bench, function (x, z) { var s = SEG.nearest(x, z); OBST.add(x, z, 0.75, 'bench'); return { x: x, z: z, ry: s ? s.ang + Math.PI / 2 : 0 }; });
  WORLD.benches = items;
  chunkedInstances(scene, benchGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), items, { far: 200 });

  var binGeo = mergeGeometries([cylAt(0.28, 0.25, 0.95, 0, 0.48, 0, 10, '#1f2a22'), cylAt(0.3, 0.3, 0.06, 0, 0.97, 0, 10, '#3b4a3f')], true);
  chunkedInstances(scene, binGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.bin, function (x, z) { OBST.add(x, z, 0.3, 'bin'); return { x: x, z: z }; }), { cast: false });

  // Edinburgh's big on-street communal bins
  var cbGeo = mergeGeometries([boxAt(2.0, 1.25, 1.1, 0, 0.75, 0), boxAt(2.05, 0.12, 1.2, 0, 1.42, 0, '#cccccc'), cylAt(0.09, 0.09, 0.1, -0.8, 0.08, 0.45, 6, '#111111'), cylAt(0.09, 0.09, 0.1, 0.8, 0.08, 0.45, 6, '#111111')], true);
  var cbCols = ['#3e4a52', '#2f5d3a', '#2d4e85', '#6b4a2a', '#5a5f63'];
  chunkedInstances(scene, cbGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.communal, function (x, z, i) {
    OBST.add(x, z, 1.0, 'bin'); return { x: x, z: z, ry: orientToStreet(x, z) + Math.PI / 2, color: cbCols[i % cbCols.length] };
  }));

  // Sheffield cycle stands
  var hoop = new THREE.TorusGeometry(0.42, 0.03, 5, 14, Math.PI); hoop.translate(0, 0.42, 0); hoop.scale(1, 1.6, 1);
  chunkedInstances(scene, tint(hoop, '#5d646a'), new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.bikepark, function (x, z) { return { x: x, z: z, ry: orientToStreet(x, z) + Math.PI / 2 }; }), { cast: false });

  var pbGeo = mergeGeometries([cylAt(0.27, 0.27, 1.3, 0, 0.75, 0, 12, '#c8102e'), cylAt(0.3, 0.3, 0.1, 0, 0.05, 0, 12, '#151515'),
    tint(new THREE.SphereGeometry(0.29, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.4, 0), '#c8102e'), boxAt(0.3, 0.05, 0.05, 0, 1.15, 0.27, '#111111')], true);
  chunkedInstances(scene, pbGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.postbox, function (x, z) { OBST.add(x, z, 0.3, 'postbox'); return { x: x, z: z, ry: orientToStreet(x, z) }; }));

  var phGeo = mergeGeometries([boxAt(1.0, 2.4, 1.0, 0, 1.2, 0, '#c8102e'), boxAt(0.8, 1.5, 1.02, 0, 1.35, 0, '#2b3a44'), boxAt(1.02, 1.5, 0.8, 0, 1.35, 0, '#2b3a44'),
    boxAt(1.1, 0.25, 1.1, 0, 2.5, 0, '#c8102e'), boxAt(0.6, 0.12, 1.06, 0, 2.2, 0, '#f0f0f0')], true);
  chunkedInstances(scene, phGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.phone, function (x, z) { OBST.add(x, z, 0.65, 'phone'); return { x: x, z: z, ry: orientToStreet(x, z) }; }));

  var bolGeo = mergeGeometries([cylAt(0.1, 0.11, 0.95, 0, 0.47, 0, 8, '#1b1b1b'), cylAt(0.105, 0.105, 0.08, 0, 0.82, 0, 8, '#d8b440')], true);
  chunkedInstances(scene, bolGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.bollard, function (x, z) { OBST.add(x, z, 0.12, 'bollard'); return { x: x, z: z }; }), { cast: false });

  var cabGeo = boxAt(1.1, 1.25, 0.45, 0, 0.62, 0, '#3f5a46');
  chunkedInstances(scene, cabGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), each(P.cabinet, function (x, z) { OBST.add(x, z, 0.5, 'cabinet'); return { x: x, z: z, ry: orientToStreet(x, z) }; }), { cast: false });

  // bus stops: flag pole everywhere, a glass shelter at most
  var flagGeo = mergeGeometries([cylAt(0.05, 0.05, 2.9, 0, 1.45, 0, 6, '#2b2b2b'), boxAt(0.55, 0.55, 0.05, 0, 2.75, 0, '#7a1631'), boxAt(0.3, 0.45, 0.06, 0, 1.9, 0, '#f2f2f2')], true);
  var shelterGeo = mergeGeometries([boxAt(3.2, 0.08, 1.5, 0, 2.45, 0, '#2a2d30'), boxAt(0.06, 2.4, 0.06, -1.55, 1.2, -0.7, '#2a2d30'), boxAt(0.06, 2.4, 0.06, 1.55, 1.2, -0.7, '#2a2d30'),
    boxAt(0.06, 2.4, 0.06, -1.55, 1.2, 0.7, '#2a2d30'), boxAt(0.06, 2.4, 0.06, 1.55, 1.2, 0.7, '#2a2d30'), boxAt(3.1, 1.9, 0.03, 0, 1.25, -0.7, '#a9c1cc'),
    boxAt(0.03, 1.9, 1.3, -1.55, 1.25, 0, '#a9c1cc'), boxAt(1.6, 0.06, 0.35, 0.4, 0.55, -0.5, '#555555')], true);
  var stops = [], shelters = [];
  each(P.busstop, function (x, z, i) {
    var s = SEG.nearest(x, z, function (s) { return s.kind === 'road'; }); var ry = s ? s.ang + Math.PI / 2 : 0;
    stops.push({ x: x, z: z, ry: ry }); OBST.add(x, z, 0.12, 'pole');
    if (i % 3 !== 2 && s) {
      // shelter sits behind the flag, back to the buildings
      var ox = Math.sin(ry) * 1.2, oz = Math.cos(ry) * 1.2, sx = x + ox, sz = z + oz;
      if (dist2(sx, sz, s.px, s.pz) < dist2(x, z, s.px, s.pz)) { sx = x - ox; sz = z - oz; }
      ry = Math.atan2(x - sx, z - sz); // back panel (local -z) faces away from the road
      if (!blocked(surfAt(sx, sz))) { shelters.push({ x: sx, z: sz, ry: ry }); OBST.add(sx - Math.cos(ry) * 1.0, sz + Math.sin(ry) * 1.0, 0.7, 'shelter'); OBST.add(sx + Math.cos(ry) * 1.0, sz - Math.sin(ry) * 1.0, 0.7, 'shelter'); }
    }
  });
  WORLD.busStops = stops;
  chunkedInstances(scene, flagGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), stops, { cast: false });
  chunkedInstances(scene, shelterGeo, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }), shelters, { far: 220 });

  // Belisha beacons at zebra crossings
  var bp = mergeGeometries([cylAt(0.06, 0.06, 2.6, 0, 1.3, 0, 8, '#eeeeee')].concat([0.4, 0.9, 1.4, 1.9].map(function (y) { return cylAt(0.062, 0.062, 0.25, 0, y, 0, 8, '#111111'); })), true);
  var beaconItems = WORLD.beacons.filter(function (b) { return !blocked(surfAt(b[0], b[1])); }).map(function (b) { OBST.add(b[0], b[1], 0.1, 'pole'); return { x: b[0], z: b[1] }; });
  chunkedInstances(scene, bp, new THREE.MeshLambertMaterial({ vertexColors: true }), beaconItems, { cast: false });
  WORLD.beaconMat = new THREE.MeshBasicMaterial({ color: '#ff9a1f' });
  chunkedInstances(scene, new THREE.SphereGeometry(0.2, 12, 8).translate(0, 2.78, 0), WORLD.beaconMat, beaconItems, { cast: false });
}

/* garden walls and hedges, broken wherever the surface map has a gate (so what you see is what you hit) */
function buildWalls(scene) {
  var items = [], box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  CITY.walls.forEach(function (w, wi) {
    var hedge = w.k === 'hedge';
    for (var i = 0; i < w.p.length - 2; i += 2) {
      var ax = w.p[i], az = -w.p[i + 1], bx = w.p[i + 2], bz = -w.p[i + 3], L = Math.hypot(bx - ax, bz - az);
      if (L < 0.5) continue;
      var n = Math.ceil(L / 0.8), run = -1;
      for (var k = 0; k <= n; k++) {
        var t = k / n, x = lerp(ax, bx, t), z = lerp(az, bz, t), on = k < n && surfAt(x, z) === SURF.WALL;
        if (on && run < 0) run = k;
        if (!on && run >= 0) {
          var t0 = run / n, t1 = Math.min(1, k / n), x0 = lerp(ax, bx, t0), z0 = lerp(az, bz, t0), x1 = lerp(ax, bx, t1), z1 = lerp(az, bz, t1), len = Math.hypot(x1 - x0, z1 - z0);
          var pieces = Math.ceil(len / 4);
          for (var pc = 0; pc < pieces; pc++) {
            var xa = lerp(x0, x1, pc / pieces), za = lerp(z0, z1, pc / pieces), xb = lerp(x0, x1, (pc + 1) / pieces), zb = lerp(z0, z1, (pc + 1) / pieces);
            if (len > 0.4) items.push({ x: (xa + xb) / 2, z: (za + zb) / 2, y: -0.3, ry: Math.atan2(-(zb - za), xb - xa), sx: len / pieces + 0.15, sy: (hedge ? w.h : Math.min(w.h, 2.2)) + 0.3, sz: hedge ? 0.9 : 0.34,
              color: hedge ? ['#3d6a30', '#466f36', '#355f2b'][wi % 3] : ['#9b8f7c', '#8f8371', '#a49882', '#857a69'][wi % 4] });
          }
          run = -1;
        }
      }
    }
  });
  chunkedInstances(scene, box, new THREE.MeshLambertMaterial({ map: noiseTexture(64, 0.3) }), items, { far: 260 });
}

/* railings and fences from OpenStreetMap: see-through bars on a strip that follows the ground */
function buildFences(scene) {
  var c = makeCanvas(128), g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128); g.fillStyle = '#fff';
  for (var x = 4; x < 128; x += 16) g.fillRect(x, 0, 3, 128);
  g.fillRect(0, 6, 128, 5); g.fillRect(0, 112, 128, 5);
  var tex = new THREE.CanvasTexture(c); tex.wrapS = THREE.RepeatWrapping;
  var acc = { p: [], u: [], n: [] };
  (CITY.fences || []).forEach(function (f) {
    var pts = []; for (var i = 0; i < f.p.length; i += 2) pts.push([f.p[i], -f.p[i + 1]]);
    pts = densify(pts, 2); var d = 0;
    for (var k = 1; k < pts.length; k++) {
      var a = pts[k - 1], b = pts[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ga = groundY(a[0], a[1]), gb = groundY(b[0], b[1]);
      var nx = (b[1] - a[1]) / (L || 1), nz = -(b[0] - a[0]) / (L || 1);
      [[a[0], ga, a[1], d, 0], [b[0], gb, b[1], d + L, 0], [b[0], gb + f.h, b[1], d + L, 1], [a[0], ga, a[1], d, 0], [b[0], gb + f.h, b[1], d + L, 1], [a[0], ga + f.h, a[1], d, 1]].forEach(function (v) {
        acc.p.push(v[0], v[1], v[2]); acc.u.push(v[3] / 1.0, v[4]); acc.n.push(nx, 0, nz);
      });
      d += L;
    }
  });
  if (!acc.p.length) return;
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.p, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.u, 2)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.n, 3));
  var m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: '#1b1d1c', map: tex, alphaTest: 0.5, side: THREE.DoubleSide }));
  m.castShadow = true; m.receiveShadow = true; scene.add(m);
}

/* landmarks: mapped towers and spires (OSM heights), LiDAR-found spires and towers, Tollcross clock, Masons' Pillars, the sundial */
function buildLandmarks(scene) {
  var stone = [], dark = [];
  function tower(x, z, side, h0, h1, spire, col) {
    var gy = groundY(x, z) - 0.5, shaft = spire ? h0 : h1;
    stone.push(tint(new THREE.BoxGeometry(side, shaft + 0.5, side).translate(x, gy + (shaft + 0.5) / 2, z), col));
    if (spire) {
      stone.push(tint(new THREE.BoxGeometry(side * 1.12, 0.6, side * 1.12).translate(x, gy + shaft + 0.3, z), col));
      var cone = new THREE.ConeGeometry(side * 0.62, h1 - shaft, 8); cone.rotateY(Math.PI / 8); cone.translate(x, gy + shaft + (h1 - shaft) / 2 + 0.5, z);
      stone.push(tint(cone, col));
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (q) { // corner pinnacles
        stone.push(tint(new THREE.ConeGeometry(side * 0.09, side * 0.8, 4).translate(x + q[0] * side * 0.46, gy + shaft + side * 0.4 + 0.5, z + q[1] * side * 0.46), col));
      });
    }
    OBST.add(x, z, side * 0.6, 'tower');
  }
  var osmTowers = [];
  (CITY.landmarks || []).forEach(function (l) {
    var x = l.x, z = -l.y, gy = groundY(x, z);
    if (l.k === 'tower') {
      osmTowers.push([x, z]);
      var side = clamp(l.r * 1.6, 3, 8), spire = l.h > 30;
      tower(x, z, side, spire ? l.h * 0.5 : l.h, l.h, spire, l.nm === 'Fire Tower' ? '#b39a7d' : '#a8946f');
    } else if (l.k === 'clock') { // Tollcross: cast-iron street clock on a column
      dark.push(new THREE.CylinderGeometry(0.16, 0.24, 4.2, 10).translate(x, gy + 2.1, z), new THREE.CylinderGeometry(0.34, 0.3, 0.5, 10).translate(x, gy + 0.25, z));
      dark.push(new THREE.BoxGeometry(0.9, 0.9, 0.9).translate(x, gy + 4.6, z), new THREE.ConeGeometry(0.62, 0.6, 4).rotateY(Math.PI / 4).translate(x, gy + 5.35, z));
      stone.push(tint(new THREE.BoxGeometry(0.92, 0.7, 0.7).translate(x, gy + 4.6, z), '#f4f1e8'), tint(new THREE.BoxGeometry(0.7, 0.7, 0.92).translate(x, gy + 4.6, z), '#f4f1e8'));
      OBST.add(x, z, 0.35, 'clock');
    } else if (l.k === 'pillar') { // Masons' Pillars at the west end of Melville Drive
      stone.push(tint(new THREE.BoxGeometry(1.6, 1.2, 1.6).translate(x, gy + 0.6, z), '#c2a77f'), tint(new THREE.BoxGeometry(1.1, 6, 1.1).translate(x, gy + 4.2, z), '#c7ad86'),
        tint(new THREE.BoxGeometry(1.5, 0.5, 1.5).translate(x, gy + 7.4, z), '#b99d76'), tint(new THREE.SphereGeometry(0.55, 10, 8).translate(x, gy + 8.2, z), '#b99d76'));
      OBST.add(x, z, 0.9, 'pillar');
    } else if (l.k === 'sundial') {
      if (osmTowers.some(function (t) { return dist2(t[0], t[1], x, z) < 9; })) return;
      osmTowers.push([x, z]);
      stone.push(tint(new THREE.CylinderGeometry(0.7, 0.9, 0.8, 8).translate(x, gy + 0.4, z), '#b9a283'), tint(new THREE.BoxGeometry(0.6, 3.2, 0.6).translate(x, gy + 2.4, z), '#c4ad88'),
        tint(new THREE.BoxGeometry(0.9, 0.9, 0.9).translate(x, gy + 4.4, z), '#c4ad88'), tint(new THREE.ConeGeometry(0.4, 0.8, 4).rotateY(Math.PI / 4).translate(x, gy + 5.25, z), '#b9a283'));
      OBST.add(x, z, 0.6, 'sundial');
    }
  });
  (CITY.towers || []).forEach(function (t) { // spires and towers found in the LiDAR surface model
    var x = t.x, z = -t.y;
    if (osmTowers.some(function (o) { return dist2(o[0], o[1], x, z) < 12 * 12; })) return;
    var side = clamp(Math.sqrt(t.a) * (t.spire ? 0.9 : 1), 2.5, 9);
    tower(x, z, side, t.spire ? t.base + (t.h - t.base) * 0.35 : t.h, t.h, t.spire, '#b9a587');
  });
  if (stone.length) { var m = new THREE.Mesh(mergeGeometries(stone, true), new THREE.MeshLambertMaterial({ vertexColors: true })); m.castShadow = m.receiveShadow = true; scene.add(m); }
  if (dark.length) { var d = new THREE.Mesh(mergeGeometries(dark), new THREE.MeshLambertMaterial({ color: '#1f3a2f' })); d.castShadow = d.receiveShadow = true; scene.add(d); }
}

/* ---------- outside the play area: more tenements fading into the haar, Arthur's Seat and the Castle ---------- */
function buildSkyline(scene) {
  var parts = [], col = new THREE.Color();
  var x0 = RECT[0] - 520, x1 = RECT[2] + 520, z0 = -RECT[3] - 520, z1 = -RECT[1] + 520;
  for (var x = x0; x < x1; x += 46) for (var z = z0; z < z1; z += 40) {
    var cx = x + 23, cz = z + 20;
    if (cx > RECT[0] - 45 && cx < RECT[2] + 45 && -cz > RECT[1] - 45 && -cz < RECT[3] + 45) continue;
    var h = 13 + 9 * rand(), w = 30 + 8 * rand(), d = 26 + 6 * rand();
    var g = new THREE.BoxGeometry(w, h + 6, d); g.translate(cx, (h + 6) / 2 - 6 + groundY(cx, cz), cz);
    var uvA = g.attributes.uv, P = g.attributes.position, N = g.attributes.normal;
    for (var k = 0; k < uvA.count; k++) {
      var ax = Math.abs(N.getX(k)) > 0.5 ? P.getZ(k) : P.getX(k);
      uvA.setXY(k, ax, 1 - P.getY(k));
    }
    col.set(pick(WALL_PAL[0], rand())).multiplyScalar(0.9); tint(g, '#' + col.getHexString());
    parts.push(g);
  }
  var fac = facadeTextures(false);
  var mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: fac.map, emissiveMap: fac.emissive, emissive: new THREE.Color(0, 0, 0) });
  WORLD.windowMats.push(mat);
  var m = new THREE.Mesh(mergeGeometries(parts, true), mat); scene.add(m);

  // stylised landmarks at their real bearings (not surveyed shapes)
  WORLD.farMats = []; WORLD.farGroup = new THREE.Group(); scene.add(WORLD.farGroup);
  // drawn as a backdrop straight after the sky: no depth test, so the real city always draws in front
  function far(geo, hex) { var mt = new THREE.MeshLambertMaterial({ color: hex, fog: false, depthTest: false, depthWrite: false }); mt.userData.base = new THREE.Color(hex); WORLD.farMats.push(mt); var me = new THREE.Mesh(geo, mt); me.frustumCulled = false; me.renderOrder = -999; WORLD.farGroup.add(me); return me; }
  var seat = new THREE.ConeGeometry(560, 180, 28, 6, true);
  var p = seat.attributes.position;
  for (var i = 0; i < p.count; i++) {
    var vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i), a = Math.atan2(vz, vx), rr = Math.hypot(vx, vz);
    var crag = vy > -30 && a > 2.0 && a < 3.6 ? 0.78 : 1; // steep west face (Salisbury Crags side)
    p.setXYZ(i, vx * crag * (1 + 0.08 * Math.sin(a * 5)), vy + 20 * Math.sin(a * 3 + rr * 0.01), vz * (1 + 0.1 * Math.cos(a * 4)));
  }
  seat.computeVertexNormals(); seat.translate(1795, 70, -245);
  far(seat, '#6f7a55');
  var rock = new THREE.CylinderGeometry(130, 210, 60, 16); rock.translate(-588, 30, -745); far(rock, '#5f5a50');
  var castle = mergeGeometries([boxAt(150, 26, 60, -588, 73, -745), boxAt(40, 40, 40, -640, 80, -735), boxAt(30, 34, 30, -540, 77, -760), boxAt(18, 52, 18, -600, 86, -730)]);
  far(castle, '#8a8170');
}

/* ---------- sky dome with sun, soft clouds and stars ---------- */
function buildSky(scene) {
  var u = WORLD.skyU = {
    uTop: { value: new THREE.Color('#5d8fc4') }, uHorizon: { value: new THREE.Color('#cfe0ea') }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunCol: { value: new THREE.Color('#fff2d0') }, uTime: WORLD.time, uNight: { value: 0 }, uCloud: { value: 0.55 }
  };
  var mat = new THREE.ShaderMaterial({
    uniforms: u, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }',
    fragmentShader: [
      'uniform vec3 uTop, uHorizon, uSunDir, uSunCol; uniform float uTime, uNight, uCloud; varying vec3 vDir;',
      'float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }',
      'float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }',
      'float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n(p); p*=2.03; a*=0.5; } return s; }',
      'void main(){',
      ' vec3 d = normalize(vDir); float t = clamp(d.y, -0.1, 1.0);',
      ' vec3 c = mix(uHorizon, uTop, pow(max(t,0.0), 0.55));',
      ' float s = max(dot(d, normalize(uSunDir)), 0.0);',
      ' c += uSunCol * (pow(s, 600.0) * 4.0 + pow(s, 12.0) * 0.35 + pow(s, 3.0) * 0.12 * (1.0 - t));',
      ' if (d.y > 0.0) {',
      '  vec2 cp = d.xz / (d.y + 0.15) * 1.6 + vec2(uTime * 0.004, uTime * 0.002);',
      '  float cl = smoothstep(1.0 - uCloud, 1.0, fbm(cp));',
      '  vec3 cc = mix(vec3(1.0), uSunCol, 0.35) * (1.0 - uNight * 0.85) + uHorizon * 0.25;',
      '  c = mix(c, cc, cl * 0.75 * smoothstep(0.0, 0.15, d.y));',
      '  float st = step(0.9975, h(floor(d.xz / (d.y + 0.3) * 260.0)));',
      '  c += vec3(st) * uNight * (1.0 - cl) * smoothstep(0.05, 0.3, d.y);',
      ' }',
      ' gl_FragColor = vec4(c, 1.0);',
      '}'].join('\n')
  });
  var sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
  sky.renderOrder = -1000; sky.frustumCulled = false;
  scene.add(sky); WORLD.sky = sky;
}

/* ---------- time of day: late spring evening in Edinburgh ---------- */
var KEYS = [ // hour, sky top, horizon/fog, sun colour, sun intensity, hemi intensity, lamps 0..1, windows 0..1
  [16.0, '#5d8fc4', '#cddce6', '#fff2d8', 1.0, 0.62, 0, 0.0],
  [19.0, '#6b8fc0', '#e4d6c4', '#ffd9a8', 0.85, 0.68, 0, 0.1],
  [20.2, '#5a6fa8', '#f0b48a', '#ff9e5e', 0.55, 0.56, 0.3, 0.45],
  [21.0, '#36406e', '#c98a7a', '#ff7a4a', 0.2, 0.42, 0.9, 0.8],
  [21.8, '#1a2045', '#5d5577', '#9aa6d8', 0.16, 0.34, 1, 1],
  [23.5, '#0b1029', '#2a3050', '#8ea0d8', 0.16, 0.3, 1, 1],
  [26.0, '#070b1e', '#1c2240', '#8ea0d8', 0.14, 0.28, 1, 0.8]
];
function setTimeOfDay(hour, renderer, scene) {
  var a = KEYS[0], b = KEYS[KEYS.length - 1];
  for (var i = 0; i < KEYS.length - 1; i++) if (hour >= KEYS[i][0] && hour <= KEYS[i + 1][0]) { a = KEYS[i]; b = KEYS[i + 1]; break; }
  if (hour > KEYS[KEYS.length - 1][0]) a = b;
  var t = a === b ? 0 : (hour - a[0]) / (b[0] - a[0]);
  var c1 = new THREE.Color(), c2 = new THREE.Color();
  function mixC(i) { return c1.set(a[i]).lerp(c2.set(b[i]), t).clone(); }
  var top = mixC(1), hor = mixC(2), sunC = mixC(3), sunI = lerp(a[4], b[4], t), hemiI = lerp(a[5], b[5], t), lamps = lerp(a[6], b[6], t), wins = lerp(a[7], b[7], t);
  // sun path for late April at 55.9 N: sets in the west-north-west about 20:30
  var dayFrac = (hour - 5.8) / (20.6 - 5.8), elev = 47 * Math.sin(Math.PI * clamp(dayFrac, -0.2, 1.2)), az = lerp(70, 292, clamp(dayFrac, 0, 1));
  var night = smooth(-2, -10, elev);
  var er = THREE.MathUtils.degToRad(Math.max(elev, 6)), ar = THREE.MathUtils.degToRad(az);
  WORLD.sunDir.set(Math.sin(ar) * Math.cos(er), Math.sin(er), -Math.cos(ar) * Math.cos(er));
  if (night > 0.5) WORLD.sunDir.set(0.35, 0.8, 0.45).normalize(); // moonlight from the south-east
  WORLD.sun.color.copy(sunC); WORLD.sun.intensity = sunI;
  WORLD.hemi.intensity = hemiI; WORLD.hemi.color.copy(top).lerp(new THREE.Color('#ffffff'), 0.55); WORLD.hemi.groundColor.set(night > 0.5 ? '#202028' : '#6a6050');
  WORLD.skyU.uTop.value.copy(top); WORLD.skyU.uHorizon.value.copy(hor); WORLD.skyU.uSunCol.value.copy(sunC); WORLD.skyU.uNight.value = night;
  var sd = new THREE.Vector3(Math.sin(ar) * Math.cos(THREE.MathUtils.degToRad(elev)), Math.sin(THREE.MathUtils.degToRad(elev)), -Math.cos(ar) * Math.cos(THREE.MathUtils.degToRad(elev)));
  WORLD.skyU.uSunDir.value.copy(sd);
  scene.fog.color.copy(hor).lerp(top, 0.15);
  renderer.setClearColor(scene.fog.color);
  var lampOn = lamps;
  WORLD.lampHeadMat.color.set('#4a4a40').lerp(new THREE.Color('#ffe2a8'), lampOn);
  WORLD.lampGlow.material.opacity = lampOn * 0.85;
  WORLD.poolMat.color.setRGB(0.42 * lampOn, 0.32 * lampOn, 0.18 * lampOn);
  WORLD.beaconMat.color.set('#ff9a1f');
  WORLD.windowMats.forEach(function (m) { m.emissive.setRGB(wins, wins * 0.92, wins * 0.8); });
  WORLD.shopMats.forEach(function (m, i) { var k = i ? 0.75 : 0.35; m.emissive.setRGB(wins * k, wins * k * 0.95, wins * k * 0.85); });
  WORLD.farMats.forEach(function (m) { m.color.copy(m.userData.base).lerp(scene.fog.color, 0.55 + 0.25 * night); });
  WORLD.lights = lampOn; WORLD.night = night;
}

function buildWorld(renderer) {
  var scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#cfdce4', 60, Q.fogFar);
  WORLD.scene = scene;
  WORLD.hemi = new THREE.HemisphereLight('#dfe9f5', '#6a6050', 0.6); scene.add(WORLD.hemi);
  var sun = WORLD.sun = new THREE.DirectionalLight('#fff2d8', 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(Q.shadow, Q.shadow);
  var sc = sun.shadow.camera; sc.left = -Q.shadowR; sc.right = Q.shadowR; sc.top = Q.shadowR; sc.bottom = -Q.shadowR; sc.near = 1; sc.far = 600;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
  scene.add(sun); scene.add(sun.target);
  WORLD.sunDir = new THREE.Vector3(0, 1, 0);
  buildSky(scene);
  buildGround(scene);
  buildBuildings(scene);
  buildShopfronts(scene);
  buildTrees(scene);
  buildProps(scene);
  buildWalls(scene);
  buildFences(scene);
  buildLandmarks(scene);
  buildSkyline(scene);
  return scene;
}
/* ---------- the courier: bike + rider model, physics, collisions, camera ---------- */
var G = 9.81;
// Surface behaviour: grip (tyre friction), rolling resistance, bumpiness (food damage per second at speed)
var SURF_PHYS = [
  { mu: 0.78, crr: 0.009, bump: 0.15, name: 'pavement' },
  { mu: 0.85, crr: 0.006, bump: 0, name: 'road' },
  { mu: 0.74, crr: 0.011, bump: 0.1, name: 'path' },
  { mu: 0.52, crr: 0.04, bump: 0.9, name: 'grass' }
];

function tube(a, b, r, hex) { // cylinder from point a to point b
  var A = new THREE.Vector3().fromArray(a), B = new THREE.Vector3().fromArray(b), d = B.clone().sub(A), L = d.length();
  var g = new THREE.CylinderGeometry(r, r, L, 8); g.translate(0, L / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate(A.x, A.y, A.z);
  return hex ? tint(g, hex) : g;
}
function limb(r, len, hex) { // a limb segment pointing down -Y from its pivot
  var g = new THREE.CylinderGeometry(r, r * 0.85, len, 8); g.translate(0, -len / 2, 0);
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: hex }));
}

function buildCourier(scene) {
  var root = new THREE.Group(); root.rotation.order = 'YXZ';
  var bikeCol = '#e4572e', dark = '#1b1d20', metal = '#b9bec4';
  var R = [0, 0.34, -0.5], F = [0, 0.34, 0.55], BB = [0, 0.3, -0.05], S = [0, 0.95, -0.22], H = [0, 0.92, 0.38], Hb = [0, 0.7, 0.43];
  var frame = mergeGeometries([
    tube(BB, S, 0.022, bikeCol), tube(H, S, 0.02, bikeCol), tube(Hb, BB, 0.024, bikeCol), tube(H, Hb, 0.026, bikeCol),
    tube([0.06, 0.32, -0.5], [0.04, 0.3, -0.06], 0.012, bikeCol), tube([-0.06, 0.32, -0.5], [-0.04, 0.3, -0.06], 0.012, bikeCol),
    tube([0.06, 0.34, -0.5], [0.02, 0.93, -0.21], 0.011, bikeCol), tube([-0.06, 0.34, -0.5], [-0.02, 0.93, -0.21], 0.011, bikeCol),
    tube([0, 0.95, -0.22], [0, 1.02, -0.25], 0.014, metal), boxAt(0.14, 0.05, 0.26, 0, 1.04, -0.26, dark),
    // rear rack and mudguard
    tube([0.06, 0.36, -0.5], [0.07, 0.72, -0.58], 0.008, dark), tube([-0.06, 0.36, -0.5], [-0.07, 0.72, -0.58], 0.008, dark),
    boxAt(0.16, 0.02, 0.34, 0, 0.73, -0.56, dark)
  ], true);
  var bike = new THREE.Group();
  bike.add(new THREE.Mesh(frame, new THREE.MeshLambertMaterial({ vertexColors: true })));
  // steering assembly turns about the head tube
  var steer = new THREE.Group(); steer.position.set(0, 0.7, 0.43); steer.rotation.order = 'YXZ';
  var steerGeo = mergeGeometries([
    tube([0.05, 0, 0], [0.05, -0.36, 0.12], 0.012, metal), tube([-0.05, 0, 0], [-0.05, -0.36, 0.12], 0.012, metal),
    tube([0, 0, 0], [0, 0.32, -0.02], 0.016, dark), tube([0, 0.32, -0.02], [0, 0.36, -0.1], 0.014, dark),
    tube([-0.3, 0.37, -0.1], [0.3, 0.37, -0.1], 0.013, dark), cylAt(0.022, 0.022, 0.12, 0, 0, 0, 8, dark),
    boxAt(0.1, 0.06, 0.06, 0, 0.26, 0.04, '#f4f4f0') // headlamp
  ], true);
  steer.add(new THREE.Mesh(steerGeo, new THREE.MeshLambertMaterial({ vertexColors: true })));
  bike.add(steer);
  function wheel() {
    var w = new THREE.Group();
    w.add(new THREE.Mesh(new THREE.TorusGeometry(0.325, 0.028, 8, 28), new THREE.MeshLambertMaterial({ color: '#16171a' })));
    w.add(new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.01, 6, 28), new THREE.MeshLambertMaterial({ color: metal })));
    var sp = [];
    for (var i = 0; i < 16; i++) { var a = i / 16 * Math.PI * 2; sp.push(0, 0, 0, Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0); } // in the rim's plane (XY) before the wheel is turned side-on
    var sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    w.add(new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: '#4a4e52' })));
    w.children.forEach(function (c) { c.rotation.y = Math.PI / 2; });
    return w;
  }
  var wr = wheel(), wf = wheel();
  wr.position.fromArray(R); bike.add(wr);
  wf.position.set(0, -0.36, 0.12); steer.add(wf);
  var crank = new THREE.Group(); crank.position.fromArray(BB);
  crank.add(new THREE.Mesh(tint(new THREE.CylinderGeometry(0.1, 0.1, 0.01, 18).rotateZ(Math.PI / 2).translate(0.05, 0, 0), '#555a60'), new THREE.MeshLambertMaterial({ vertexColors: true })));
  var arms = mergeGeometries([boxAt(0.02, 0.17, 0.03, 0.08, -0.085, 0, metal), boxAt(0.02, 0.17, 0.03, -0.08, 0.085, 0, metal),
    boxAt(0.1, 0.02, 0.06, 0.13, -0.17, 0, dark), boxAt(0.1, 0.02, 0.06, -0.13, 0.17, 0, dark)], true);
  crank.add(new THREE.Mesh(arms, new THREE.MeshLambertMaterial({ vertexColors: true })));
  bike.add(crank);
  root.add(bike);

  // rider (Giza Nosh teal jacket, orange helmet) with simple IK legs and arms
  var rider = new THREE.Group(); bike.add(rider);
  var jacket = '#12a596', skin = '#e0b394', trousers = '#2b2f36';
  var torso = new THREE.Mesh(mergeGeometries([boxAt(0.36, 0.56, 0.22, 0, 0.28, 0, jacket), boxAt(0.37, 0.06, 0.23, 0, 0.1, 0, '#ff6a3d')], true), new THREE.MeshLambertMaterial({ vertexColors: true }));
  var torsoPivot = new THREE.Group(); torsoPivot.position.set(0, 1.04, -0.22); torsoPivot.rotation.x = 0.72; torsoPivot.add(torso); rider.add(torsoPivot);
  var head = new THREE.Group(); head.position.set(0, 0.68, 0.02); torsoPivot.add(head);
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), new THREE.MeshLambertMaterial({ color: skin })));
  var helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshLambertMaterial({ color: '#ff6a3d' }));
  helmet.position.y = 0.02; helmet.scale.set(1, 0.95, 1.15); head.add(helmet);
  head.rotation.x = -0.55;
  var bag = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.3), [
    new THREE.MeshLambertMaterial({ color: '#12b5a5' }), new THREE.MeshLambertMaterial({ color: '#12b5a5' }), new THREE.MeshLambertMaterial({ color: '#0d8c80' }),
    new THREE.MeshLambertMaterial({ color: '#0d8c80' }), new THREE.MeshLambertMaterial({ color: '#12b5a5' }), new THREE.MeshLambertMaterial({ map: brandTexture() })]);
  bag.position.set(0, 0.28, -0.27); bag.rotation.y = Math.PI; torsoPivot.add(bag);
  var legs = [], armsL = [];
  [-1, 1].forEach(function (s) {
    var thigh = limb(0.065, 0.44, trousers), shin = limb(0.05, 0.44, trousers);
    var foot = new THREE.Mesh(boxAt(0.09, 0.07, 0.24, 0, -0.03, 0.06), new THREE.MeshLambertMaterial({ color: '#1a1a1a' }));
    rider.add(thigh); rider.add(shin); rider.add(foot);
    legs.push({ s: s, thigh: thigh, shin: shin, foot: foot });
    var up = limb(0.045, 0.32, jacket), fore = limb(0.04, 0.3, jacket);
    var hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), new THREE.MeshLambertMaterial({ color: '#222222' }));
    rider.add(up); rider.add(fore); rider.add(hand);
    armsL.push({ s: s, up: up, fore: fore, hand: hand });
  });
  root.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(root);

  // headlight for the night streets
  var lamp = new THREE.SpotLight('#fff3dd', 0, 40, 0.55, 0.6, 1.2);
  lamp.position.set(0, 1.0, 0.55); lamp.target.position.set(0, 0, 9);
  bike.add(lamp); bike.add(lamp.target);

  return { root: root, bike: bike, steer: steer, wr: wr, wf: wf, crank: crank, rider: rider, torsoPivot: torsoPivot, head: head, legs: legs, arms: armsL, lamp: lamp, bag: bag };
}

// two-bone IK in the bike's side plane (y up, z forward); knee/elbow bends toward `bend`
var _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _down = new THREE.Vector3(0, -1, 0);
function placeLimb(upper, lower, end, a, b, L1, L2, bend) {
  var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, D = Math.min(Math.hypot(dx, dy, dz), L1 + L2 - 1e-3);
  var cosA = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1), A = Math.acos(cosA);
  var dir = _v1.set(dx, dy, dz).normalize();
  var side = _v2.copy(bend).sub(dir.clone().multiplyScalar(bend.dot(dir))).normalize();
  var knee = new THREE.Vector3().copy(a).addScaledVector(dir, Math.cos(A) * L1).addScaledVector(side, Math.sin(A) * L1);
  upper.position.copy(a); upper.quaternion.setFromUnitVectors(_down, knee.clone().sub(a).normalize());
  lower.position.copy(knee); lower.quaternion.setFromUnitVectors(_down, _v1.set(b.x - knee.x, b.y - knee.y, b.z - knee.z).normalize());
  if (end) end.position.copy(b);
}

var BIKE = {
  x: 0, z: 0, yaw: 0, v: 0, lean: 0, steer: 0, yawRate: 0, y: 0, vy: 0, crank: 0, wheel: 0,
  stamina: 1, skid: 0, crashed: 0, crashT: 0, airborne: false, lastSurf: 1, shake: 0, impact: 0, reversing: false,
  input: { pedal: 0, brake: 0, steer: 0, sprint: false, hop: false },
  up: { power: 0, tyres: 0, brakes: 0, susp: 0, bag: 0, fit: 0, ebike: 0, lights: 0 },
  events: [] // impacts for the game layer: {type, severity}
};

function bikePower(b) {
  var P = 320 * (1 + 0.1 * b.up.power);  // a fit courier; real commuters hold 150-250 W, this is tuned for fun
  if (b.input.sprint && b.stamina > 0.02) P = 700 * (1 + 0.08 * b.up.power);
  if (b.up.ebike) P += 250 * clamp(1 - (b.v - 6.0) / 0.95, 0, 1); // assist fades out at 15.5 mph, the UK e-bike limit
  return P;
}

function stepBike(b, dt) {
  var inp = b.input, sp = SURF_PHYS[Math.min(surfAt(b.x, b.z), 3)] || SURF_PHYS[0];
  var wet = WORLD.wet || 0;
  var mu = sp.mu * (1 + 0.06 * b.up.tyres) * (1 - 0.28 * wet), crr = sp.crr * (1 - 0.08 * b.up.tyres), m = 92, CdA = 0.48;
  var fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);

  if (b.crashed) { // lying on the ground, sliding to a stop
    b.crashT -= dt;
    b.v *= Math.pow(0.08, dt);
    b.x += fx * b.v * dt; b.z += fz * b.v * dt;
    b.lean = lerp(b.lean, b.crashSide * 1.45, clamp(dt * 7, 0, 1));
    if (b.crashT <= 0) { b.crashed = 0; b.lean = 0; b.v = 0; b.steer = 0; }
    return;
  }

  // stamina for sprints
  if (inp.sprint && inp.pedal > 0 && b.stamina > 0) b.stamina = Math.max(0, b.stamina - dt / (6 * (1 + 0.3 * b.up.fit)));
  else b.stamina = Math.min(1, b.stamina + dt / (11 / (1 + 0.3 * b.up.fit)));

  // longitudinal forces
  var Fped = inp.pedal * Math.min(bikePower(b) / Math.max(Math.abs(b.v), 1.2), 260 + 30 * b.up.power);
  var Fdrag = 0.5 * 1.225 * CdA * b.v * Math.abs(b.v), Froll = crr * m * G * Math.sign(b.v);
  var brakeMax = m * G * 0.62 * (1 + 0.18 * b.up.brakes), Fbrake = inp.brake * brakeMax * Math.sign(b.v);
  var gripLong = mu * m * G;
  b.skid = Math.max(0, b.skid - dt * 3);
  if (Math.abs(Fbrake) > gripLong * 0.92 && Math.abs(b.v) > 1) { Fbrake = Math.sign(b.v) * gripLong * 0.8; b.skid = 1; }
  if (b.airborne) { Fped = 0; Fbrake *= 0.2; Froll = 0; }
  var aLong = (Fped - Fbrake - Fdrag - Froll) / m;
  if (b.v <= 0.3 && inp.brake > 0.5 && inp.pedal === 0) { b.reversing = true; b.v = lerp(b.v, -1.2, clamp(dt * 3, 0, 1)); aLong = 0; }
  else if (b.reversing) { if (inp.pedal > 0 || inp.brake === 0) { b.reversing = false; if (b.v < 0) b.v = 0; } }
  else { var v0 = b.v; b.v += aLong * dt; if (v0 > 0 && b.v < 0) b.v = 0; }
  if (!b.reversing && b.v < 0) b.v = Math.min(0, b.v + dt * 2);
  // hills: gravity along the measured ground slope (rider holds the bike still when stopped)
  var grade = groundGrade(b.x, b.z, fx, fz);
  if (!b.reversing && (Math.abs(b.v) > 0.3 || inp.pedal > 0)) { var ag = G * grade / Math.sqrt(1 + grade * grade); aLong -= ag; b.v -= ag * dt; }
  b.grade = grade;
  if (aLong < -0.62 * G && Math.abs(b.v) > 2) b.events.push({ type: 'harsh', severity: (-aLong / G - 0.62) * dt * 40 });

  // leaning turns: steer sets the lean; the lean sets the turn radius (R = v^2 / g tan(lean))
  var v = Math.abs(b.v), leanMax = Math.min(Math.atan(mu * 0.95), 0.75) * smooth(0.5, 3, v);
  var targetLean = inp.steer * leanMax;
  b.lean += (targetLean - b.lean) * clamp(dt * (4.5 + 0.6 * b.up.tyres), 0, 1);
  b.steer += (inp.steer * 0.6 / (1 + v * 0.18) - b.steer) * clamp(dt * 10, 0, 1);
  var rLean = v > 0.5 ? G * Math.tan(b.lean) / Math.max(v, 2.2) : 0;
  var rKin = b.v * Math.tan(inp.steer * 0.6) / 1.05;
  var yawRate = lerp(rKin, rLean, smooth(1.5, 4, v));
  // friction circle: braking hard while leaned over can wash the front out
  var aLat = Math.abs(yawRate * v), aBr = Math.abs(Fbrake) / m, demand = Math.hypot(aLat, aBr), grip = mu * G;
  if (demand > grip && v > 3) {
    var lim = Math.sqrt(Math.max(0, grip * grip - aBr * aBr)) / Math.max(aLat, 1e-3);
    yawRate *= lim; b.skid = 1;
    b.slipT = (b.slipT || 0) + dt * (demand / grip - 1) * 3;
    if (b.slipT > 0.6) { crash(b, v * 0.6, inp.steer >= 0 ? 1 : -1, 'Lost grip'); return; }
  } else b.slipT = Math.max(0, (b.slipT || 0) - dt);
  b.yawRate = yawRate;
  b.yaw -= yawRate * dt; // positive steer = right turn
  fx = Math.sin(b.yaw); fz = Math.cos(b.yaw);

  // vertical: hops, kerb drops
  if (inp.hop && !b.airborne && v > 0.8) { b.vy = 3.1; b.airborne = true; inp.hop = false; Sound.play('hop'); }
  inp.hop = false;
  if (b.airborne) {
    b.vy -= G * dt; b.y += b.vy * dt;
    if (b.y <= 0) { if (b.vy < -3.6) b.events.push({ type: 'landing', severity: (-b.vy - 3.6) * 2 }); b.y = 0; b.vy = 0; b.airborne = false; Sound.play('land'); }
  }

  // move with collision against the surface map and round obstacles
  var nx = b.x + fx * b.v * dt, nz = b.z + fz * b.v * dt;
  var hit = collideStatic(nx, nz, fx * Math.sign(b.v || 1), fz * Math.sign(b.v || 1));
  if (hit) {
    var vn = -(fx * hit.nx + fz * hit.nz) * b.v; // closing speed into the obstacle
    if (vn > 4.2 * (b.airborne ? 0.8 : 1)) { crash(b, vn, hash(b.x, b.z) > 0.5 ? 1 : -1, hit.kind === 'wall' ? 'Hit a wall' : 'Hit a ' + hit.kind); return; }
    // slide along it, lose speed, nudge food
    var tx = fx - hit.nx * (fx * hit.nx + fz * hit.nz), tz = fz - hit.nz * (fx * hit.nx + fz * hit.nz), tl = Math.hypot(tx, tz);
    if (tl > 0.2 && vn < 3) { b.yaw = Math.atan2(tx, tz); }
    b.v *= vn > 1.5 ? 0.35 : 0.8;
    if (vn > 1.2) { b.events.push({ type: 'bump', severity: vn * 1.5 }); b.shake = Math.min(1, vn * 0.15); Sound.play('thud', vn); }
    nx = b.x + hit.nx * 0.05; nz = b.z + hit.nz * 0.05;
    if (collideStatic(nx, nz, 0, 0)) { nx = b.x; nz = b.z; }
  }
  // kerbs: a jolt when riding between road and pavement away from dropped kerbs
  var s1 = surfAt(nx + fx * 0.55, nz + fz * 0.55);
  if (!b.airborne && s1 !== b.lastSurf && (s1 === SURF.ROAD) !== (b.lastSurf === SURF.ROAD) && (s1 === SURF.PAVE || b.lastSurf === SURF.PAVE) && v > 2.5) {
    var gap = false; WORLD.gaps.near(nx, nz, function (o) { if (!gap && dist2(nx, nz, o.x, o.z) < o.r * o.r) gap = true; });
    if (!gap) {
      var sev = (v - 2.5) * (1 - 0.2 * b.up.susp);
      b.events.push({ type: 'kerb', severity: sev }); b.shake = Math.min(1, 0.25 + v * 0.05); b.v *= 0.93; b.y = 0.04; Sound.play('kerb', v);
      if (v > 9.5 && Math.abs(b.lean) > 0.25) { crash(b, v * 0.5, b.lean > 0 ? 1 : -1, 'Clipped the kerb'); return; }
    }
  }
  if (!b.airborne) b.lastSurf = s1;
  // grass and rough paving shake the bag a little at speed
  if (!b.airborne && sp.bump > 0 && v > 4) b.events.push({ type: 'rough', severity: sp.bump * (v - 4) * 0.12 * dt * (1 - 0.2 * b.up.susp) });
  b.x = nx; b.z = nz;

  // keep inside the delivery zone
  var mx = clamp(b.x, RECT[0] + 3, RECT[2] - 3), mz = clamp(b.z, -RECT[3] + 3, -RECT[1] - 3);
  if (mx !== b.x || mz !== b.z) { b.x = mx; b.z = mz; b.v *= 0.5; b.events.push({ type: 'edge', severity: 0 }); }

  b.wheel += b.v * dt / 0.34;
  if (inp.pedal > 0 && b.v >= 0) b.crank += dt * clamp(b.v * 2.4 + 2, 2, 14 + 4 * b.up.power) * (inp.sprint && b.stamina > 0.02 ? 1.25 : 1);
}

function crash(b, speed, side, reason) {
  b.crashed = 1; b.crashT = 1.7; b.crashSide = side; b.v = Math.min(b.v, 4); b.shake = 1; b.skid = 0;
  b.events.push({ type: 'crash', severity: speed, reason: reason });
  Sound.play('crash', speed);
}

// static collision: buildings/walls from the surface map, plus round obstacles; returns a push-out normal
function collideStatic(x, z, fx, fz) {
  var px = x + fx * 0.75, pz = z + fz * 0.75, best = null;
  [[px, pz], [x, z]].forEach(function (p) {
    if (best) return;
    if (blocked(surfAt(p[0], p[1]))) {
      var sx = 0, sz = 0;
      for (var a = 0; a < 8; a++) {
        var ca = Math.cos(a * Math.PI / 4), sa = Math.sin(a * Math.PI / 4);
        if (blocked(surfAt(p[0] + ca * 1.2, p[1] + sa * 1.2))) { sx -= ca; sz -= sa; }
      }
      var l = Math.hypot(sx, sz);
      if (l < 1e-3) { sx = -fx; sz = -fz; l = Math.hypot(sx, sz) || 1; }
      best = { nx: sx / l, nz: sz / l, kind: 'wall' };
    }
  });
  if (best) return best;
  [[px, pz, 0.28], [x, z, 0.32]].forEach(function (p) {
    if (best) return;
    OBST.near(p[0], p[1], function (o) {
      if (best) return;
      var dx = p[0] - o.x, dz = p[1] - o.z, d = Math.hypot(dx, dz);
      if (d < o.r + p[2]) best = { nx: dx / (d || 1), nz: dz / (d || 1), kind: o.kind };
    });
  });
  if (best) return best;
  return Traffic.collideStatic(px, pz) || Traffic.collideStatic(x, z);
}

/* pose the model from the physics state */
var _hip = new THREE.Vector3(), _ped = new THREE.Vector3(), _sh = new THREE.Vector3(), _grip = new THREE.Vector3();
var KNEE_DIR = new THREE.Vector3(0, 0.2, 1).normalize(), ELBOW_DIR = new THREE.Vector3(0, -0.4, -1).normalize();
function poseCourier(c, b) {
  c.root.position.set(b.x, b.y + groundY(b.x, b.z), b.z);
  c.root.rotation.set(-Math.atan(b.grade || 0), b.yaw, b.lean);
  c.steer.rotation.y = b.steer;
  c.wr.rotation.x = b.wheel; c.wf.rotation.x = b.wheel;
  c.crank.rotation.x = b.crank;
  var standing = b.input.sprint && b.input.pedal > 0 && b.v < 9 && !b.crashed;
  var lift = standing ? 0.12 + 0.04 * Math.sin(b.crank * 2) : 0;
  c.torsoPivot.position.set(standing ? Math.sin(b.crank) * 0.05 : 0, 1.04 + lift, -0.2 + lift * 0.4);
  c.torsoPivot.rotation.x = standing ? 0.55 : 0.72;
  c.torsoPivot.rotation.z = standing ? Math.sin(b.crank) * 0.12 : 0;
  c.head.rotation.x = -0.55 - (standing ? 0.1 : 0);
  // legs to the pedals
  c.legs.forEach(function (l) {
    var ang = b.crank + (l.s > 0 ? 0 : Math.PI);
    _hip.set(l.s * 0.1 + c.torsoPivot.position.x, c.torsoPivot.position.y - 0.04, c.torsoPivot.position.z - 0.02);
    _ped.set(l.s * 0.14, 0.3 - Math.cos(ang) * 0.17, -0.05 + Math.sin(ang) * 0.17);
    if (b.crashed || (b.v < 0.2 && b.input.pedal === 0)) { if (l.s < 0) _ped.set(-0.3, 0.02, 0.05); } // foot down at a stop
    placeLimb(l.thigh, l.shin, l.foot, _hip, _ped, 0.44, 0.45, KNEE_DIR);
    l.foot.quaternion.identity();
  });
  // arms to the bars (bars turn with steering)
  c.arms.forEach(function (a) {
    _sh.set(a.s * 0.19, 0, 0.46).applyEuler(c.torsoPivot.rotation).add(c.torsoPivot.position);
    _grip.set(a.s * 0.27, 0.37, -0.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), b.steer).add(c.steer.position);
    var bend = ELBOW_DIR.clone().add(new THREE.Vector3(a.s * 0.6, 0, 0)).normalize();
    placeLimb(a.up, a.fore, a.hand, _sh, _grip, 0.31, 0.3, bend);
  });
  var night = WORLD.night || 0;
  c.lamp.intensity = night * (1.3 + 0.9 * b.up.lights);
}

/* ---------- cameras ---------- */
var CAM = { mode: 'chase', pos: new THREE.Vector3(), look: new THREE.Vector3(), shake: 0, fov: 62 };
function updateCamera(camera, b, dt) {
  var fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), v = Math.max(0, b.v);
  CAM.shake = Math.max(CAM.shake * Math.pow(0.02, dt), b.shake); b.shake = 0;
  var sh = CAM.shake * 0.08;
  if (CAM.mode === 'first' && !b.crashed) {
    var head = new THREE.Vector3(0, 1.68 + (b.input.sprint ? 0.08 : 0), 0.15);
    head.applyEuler(new THREE.Euler(-Math.atan(b.grade || 0), b.yaw, b.lean, 'YXZ')).add(new THREE.Vector3(b.x, b.y + groundY(b.x, b.z), b.z));
    camera.position.copy(head).add(new THREE.Vector3((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, 0));
    CAM.look.set(head.x + fx * 10, head.y - 1.1, head.z + fz * 10);
    camera.up.set(Math.sin(-b.lean) * Math.cos(b.yaw) * 0.8, 1, -Math.sin(-b.lean) * Math.sin(b.yaw) * 0.8).normalize();
    camera.lookAt(CAM.look);
    CAM.fov = lerp(CAM.fov, 74 + v * 0.6, clamp(dt * 3, 0, 1));
  } else {
    var back = 3.6 + v * 0.07, upH = 1.7 + v * 0.025;
    var gb = groundY(b.x, b.z), want = new THREE.Vector3(b.x - fx * back, gb + upH + b.y * 0.5, b.z - fz * back);
    // pull in rather than clip through a building
    for (var k = 1; k <= 6; k++) {
      var t = k / 6, sx = lerp(b.x, want.x, t), sz = lerp(b.z, want.z, t);
      if (blocked(surfAt(sx, sz))) { want.x = lerp(b.x, want.x, (k - 1.5) / 6); want.z = lerp(b.z, want.z, (k - 1.5) / 6); want.y += 0.8; break; }
    }
    want.y = Math.max(want.y, groundY(want.x, want.z) + 1.3); // never under a hill behind us
    var kpos = 1 - Math.pow(0.0008, dt), klook = 1 - Math.pow(0.0001, dt);
    if (CAM.snap) { CAM.pos.copy(want); kpos = klook = 1; CAM.snap = false; }
    CAM.pos.lerp(want, kpos);
    var lx = b.x + fx * (2.4 + v * 0.25), lz = b.z + fz * (2.4 + v * 0.25);
    CAM.look.lerp(new THREE.Vector3(lx, 1.05 + b.y + groundY(lx, lz), lz), klook);
    camera.position.copy(CAM.pos).add(new THREE.Vector3((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh));
    camera.up.set(0, 1, 0);
    camera.lookAt(CAM.look);
    camera.rotateZ(-b.lean * 0.18);
    CAM.fov = lerp(CAM.fov, 62 + v * 0.85, clamp(dt * 3, 0, 1));
  }
  camera.fov = CAM.fov; camera.updateProjectionMatrix();
}
/* ---------- road graph, traffic lights, cars / taxis / vans / buses / cyclists, parked cars ---------- */

function buildGraph(opts) {
  var out = [], edges = [];
  for (var i = 0; i < NET.n; i++) out.push(null);
  function add(a, b, ref, kind, off, rank) {
    var A = nodeXZ(a), B = nodeXZ(b), dx = B[0] - A[0], dz = B[1] - A[1], len = Math.hypot(dx, dz);
    if (len < 0.05) return;
    var e = { i: edges.length, a: a, b: b, ax: A[0], az: A[1], bx: B[0], bz: B[1], ux: dx / len, uz: dz / len, len: len, ref: ref, kind: kind, off: off, rank: rank };
    edges.push(e); (out[a] = out[a] || []).push(e);
  }
  CITY.roads.forEach(function (r) {
    if (!opts.roads(r)) return;
    for (var i = 0; i < r.n.length - 1; i++) {
      var a = r.n[i], b = r.n[i + 1];
      if (opts.sidewalks) {
        var o = r.w / 2 + 1.4;
        [1, -1].forEach(function (side) { add(a, b, r, 'side', side * o, r.r); add(b, a, r, 'side', -side * o, r.r); });
        continue;
      }
      var fwdOff = r.ow ? r.c : r.c - r.half, backOff = -(r.c + r.half);
      if (opts.bike) { fwdOff -= 0.6; backOff -= 0.6; }
      if (r.ow >= 0) add(a, b, r, r.r >= 0 ? 'road' : 'lane', fwdOff, r.r); else if (opts.bike) add(a, b, r, 'contra', fwdOff, r.r);
      if (r.ow <= 0) add(b, a, r, r.r >= 0 ? 'road' : 'lane', r.ow ? -r.c : backOff, r.r); else if (opts.bike) add(b, a, r, 'contra', -r.c, r.r);
    }
  });
  if (opts.foot) CITY.foot.forEach(function (f) {
    if (!opts.foot(f)) return;
    for (var i = 0; i < f.n.length - 1; i++) {
      var o = opts.bike ? -Math.min(0.6, f.w / 4) : 0;
      add(f.n[i], f.n[i + 1], f, 'foot', o, -3); add(f.n[i + 1], f.n[i], f, 'foot', o, -3);
    }
  });
  edges.forEach(function (e) { e.rev = null; (out[e.b] || []).forEach(function (o) { if (o.b === e.a && o.ref === e.ref) e.rev = o; }); });
  return { edges: edges, out: out };
}
function edgePoint(e, s, extra) { // a point s metres along e, at its lane offset (+ extra to the right)
  var o = e.off + (extra || 0);
  return [e.ax + e.ux * s - e.uz * o, e.az + e.uz * s + e.ux * o];
}

var CARG = buildGraph({ roads: function (r) { return r.r >= 0; } });
var BIKEG = buildGraph({ roads: function () { return true; }, foot: function (f) { return f.k !== 'steps'; }, bike: true });

/* ---------- traffic lights: signal nodes clustered into junctions, two phases by approach axis ---------- */
var SIGNALS = (function () {
  var clusters = [], byNode = new Map();
  for (var i = 0; i < NET.n; i++) {
    if (!(CITY.flags[i] & 1) || !NET.inc[i]) continue;
    var p = nodeXZ(i), c = null;
    for (var k = 0; k < clusters.length; k++) if (dist2(p[0], p[1], clusters[k].x, clusters[k].z) < 32 * 32) { c = clusters[k]; break; }
    if (!c) { c = { x: p[0], z: p[1], nodes: [], junction: false, offset: 0 }; clusters.push(c); }
    c.nodes.push(i); if (NET.junction(i)) c.junction = true; byNode.set(i, c);
  }
  clusters.forEach(function (c, k) { c.offset = hash(k, 4) * 40; c.peds = !c.junction; });
  // state for a car arriving at node along direction (ux,uz): 0 green, 1 amber, 2 red
  function state(node, ux, uz, t) {
    var c = byNode.get(node); if (!c) return 0;
    var ph = (t + c.offset) % 40;
    if (c.peds) return ph < 28 ? 0 : ph < 31 ? 1 : 2;           // stand-alone pedestrian crossing
    var ns = Math.abs(uz) >= Math.abs(ux);
    var p = ns ? ph : (ph + 20) % 40;
    return p < 15 ? 0 : p < 18 ? 1 : 2;
  }
  return { clusters: clusters, byNode: byNode, state: state, pedsGreen: function (node, t) { var c = byNode.get(node); if (!c) return true; var ph = (t + c.offset) % 40; return c.peds ? ph >= 31 : (ph % 20) >= 18; } };
})();

/* ---------- vehicle meshes (local +z forward, origin on the ground) ---------- */
function carGeometry(kind) {
  var W = '#ffffff', glass = '#1d252c', tyre = '#141414', trim = '#7d8186', parts;
  function wheel(x, y, z, r) { var g = new THREE.CylinderGeometry(r, r, 0.24, 8); g.rotateZ(Math.PI / 2); g.translate(x, y, z); return tint(g, tyre); }
  if (kind === 'bus') {
    parts = [boxAt(2.5, 1.3, 10.4, 0, 1.0, 0, '#7a1631'), boxAt(2.52, 0.95, 10.2, 0, 2.05, 0.05, glass), boxAt(2.5, 0.35, 10.4, 0, 2.7, 0, '#f1efe8'),
      boxAt(2.52, 0.95, 10.0, 0, 3.35, -0.1, glass), boxAt(2.5, 0.45, 10.4, 0, 4.05, 0, '#f1efe8'), boxAt(2.3, 0.6, 0.06, 0, 3.0, 5.21, '#111111'),
      boxAt(1.2, 0.25, 0.04, 0.4, 3.9, 5.22, '#ffb21a'),
      wheel(1.12, 0.5, 3.6, 0.5), wheel(-1.12, 0.5, 3.6, 0.5), wheel(1.12, 0.5, -2.8, 0.5), wheel(-1.12, 0.5, -2.8, 0.5)];
  } else if (kind === 'van') {
    parts = [boxAt(2.0, 2.0, 3.6, 0, 1.45, -0.7, W), boxAt(1.95, 1.1, 1.5, 0, 1.0, 1.75, W), boxAt(1.9, 0.75, 0.9, 0, 1.75, 1.55, glass).rotateX(0),
      boxAt(2.02, 0.3, 5.2, 0, 0.55, 0, trim), wheel(0.95, 0.36, 1.7, 0.36), wheel(-0.95, 0.36, 1.7, 0.36), wheel(0.95, 0.36, -1.7, 0.36), wheel(-0.95, 0.36, -1.7, 0.36)];
  } else if (kind === 'taxi') {
    parts = [boxAt(1.85, 0.75, 4.5, 0, 0.72, 0, W), boxAt(1.7, 0.75, 2.6, 0, 1.45, -0.35, glass), boxAt(1.72, 0.08, 2.5, 0, 1.86, -0.35, W),
      boxAt(0.55, 0.16, 0.22, 0, 1.97, 0.4, '#ffcf2e'), boxAt(1.9, 0.18, 4.6, 0, 0.42, 0, '#1a1a1a'),
      wheel(0.85, 0.34, 1.45, 0.34), wheel(-0.85, 0.34, 1.45, 0.34), wheel(0.85, 0.34, -1.45, 0.34), wheel(-0.85, 0.34, -1.45, 0.34)];
  } else {
    parts = [boxAt(1.8, 0.62, 4.3, 0, 0.66, 0, W), boxAt(1.62, 0.55, 2.2, 0, 1.24, -0.25, glass), boxAt(1.6, 0.06, 2.0, 0, 1.53, -0.3, W),
      boxAt(1.84, 0.16, 4.36, 0, 0.42, 0, trim),
      wheel(0.82, 0.32, 1.35, 0.32), wheel(-0.82, 0.32, 1.35, 0.32), wheel(0.82, 0.32, -1.35, 0.32), wheel(-0.82, 0.32, -1.35, 0.32)];
  }
  return mergeGeometries(parts, true);
}
function carLightsGeometry(kind) {
  var L = { car: [0.62, 0.72, 2.16, 0.62, 0.72, -2.16], taxi: [0.7, 0.8, 2.26, 0.7, 0.78, -2.26], van: [0.75, 0.9, 2.53, 0.8, 0.8, -2.52], bus: [0.95, 0.75, 5.22, 1.0, 0.8, -5.22] }[kind];
  var parts = [];
  [1, -1].forEach(function (s) {
    parts.push(boxAt(0.36, 0.14, 0.04, s * L[0], L[1], L[2], '#fff4d6'));
    parts.push(boxAt(0.3, 0.16, 0.04, s * L[3], L[4], L[5], '#ff2010'));
  });
  return mergeGeometries(parts, true);
}
function cyclistGeometry() {
  var dark = '#222222', parts = [];
  [0.52, -0.52].forEach(function (z) { var t = new THREE.TorusGeometry(0.33, 0.025, 5, 16); t.rotateY(Math.PI / 2); t.translate(0, 0.34, z); parts.push(tint(t, dark)); });
  parts.push(tube([0, 0.34, -0.52], [0, 0.95, -0.2], 0.02, '#8d949b'), tube([0, 0.95, -0.2], [0, 0.92, 0.38], 0.02, '#8d949b'), tube([0, 0.34, 0.52], [0, 1.0, 0.4], 0.02, '#8d949b'));
  parts.push(boxAt(0.36, 0.55, 0.22, 0, 1.3, -0.05, '#ffffff').rotateX(0)); // jacket (instance colour)
  var torso = boxAt(0.36, 0.55, 0.22, 0, 0, 0, '#ffffff'); torso.rotateX(0.6); torso.translate(0, 1.3, -0.02); parts[parts.length - 1] = torso;
  parts.push(tint(new THREE.SphereGeometry(0.12, 10, 8).translate(0, 1.66, 0.22), '#d8b090'), tint(new THREE.SphereGeometry(0.135, 10, 6, 0, Math.PI * 2, 0, 1.6).translate(0, 1.69, 0.21), '#2b2b2b'));
  parts.push(tube([0.1, 1.05, -0.12], [0.12, 0.62, 0.1], 0.055, '#2b2f36'), tube([-0.1, 1.05, -0.12], [-0.12, 0.7, -0.1], 0.055, '#2b2f36'));
  parts.push(tube([0.12, 0.62, 0.1], [0.12, 0.3, 0.0], 0.045, '#2b2f36'), tube([-0.12, 0.7, -0.1], [-0.12, 0.25, -0.15], 0.045, '#2b2f36'));
  parts.push(tube([0.17, 1.45, 0.05], [0.25, 1.05, 0.38], 0.04, '#ffffff'), tube([-0.17, 1.45, 0.05], [-0.25, 1.05, 0.38], 0.04, '#ffffff'));
  return mergeGeometries(parts, true);
}

function hideAll(m) { var z = new THREE.Matrix4().makeScale(0, 0, 0); for (var i = 0; i < m.count; i++) m.setMatrixAt(i, z); m.instanceMatrix.needsUpdate = true; }

var VTYPES = {
  car: { len: 4.3, wid: 1.8, v0: 8.6, cols: ['#c9ccd1', '#2a2d33', '#8b1e22', '#1f3a5f', '#f2f2f0', '#5b6168', '#2f4f3a', '#9aa3ab', '#c47a2c', '#383b40', '#d6d0c2', '#14284a'] },
  taxi: { len: 4.5, wid: 1.85, v0: 9.2, cols: ['#121212', '#121212', '#e9e9e6'] },
  van: { len: 5.2, wid: 2.0, v0: 8.2, cols: ['#f2f2f0', '#f2f2f0', '#d9dde0', '#22303c'] },
  bus: { len: 10.6, wid: 2.5, v0: 7.6, cols: ['#ffffff'] },
  cyclist: { len: 1.8, wid: 0.6, v0: 5.2, cols: ['#d63c2f', '#2f6fd6', '#e8c330', '#3a3a3a', '#5aa04a', '#f07a2a', '#7a4ac8', '#e6e6e6'] }
};

var Traffic = {
  list: [], mesh: {}, lights: {}, parked: [], dyn: new Map(), clock: 0,
  init: function (scene) {
    var self = this;
    // parked cars along tenement streets, broken at junctions, crossings and bus stops
    var parked = [];
    CITY.roads.forEach(function (r, ri) {
      if (!r.parkL && !r.parkR) return;
      var sides = (r.parkR ? [1] : []).concat(r.parkL ? [-1] : []);
      for (var i = 0; i < r.n.length - 1; i++) {
        var A = nodeXZ(r.n[i]), B = nodeXZ(r.n[i + 1]), dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz);
        if (L < 6) continue;
        var ux = dx / L, uz = dz / L;
        sides.forEach(function (side) {
          for (var s = 3; s < L - 3; s += 5.4 + hash(ri * 31 + i, s) * 1.2) {
            if (hash(ri + s, side + 7) < 0.16) { s += 3; continue; }
            var o = side * (r.w / 2 - 1.05), x = A[0] + ux * s - uz * o, z = A[1] + uz * s + ux * o;
            if (!insidePlay(x, z, 2)) continue;
            var gap = false; WORLD.gaps.near(x, z, function (g) { if (dist2(x, z, g.x, g.z) < (g.r + 3) * (g.r + 3)) gap = true; });
            if (gap) continue;
            var nearStop = WORLD.busStops.some(function (b) { return dist2(x, z, b.x, b.z) < 15 * 15; });
            if (nearStop || blocked(surfAt(x, z))) continue;
            // two-way streets: parked facing the way traffic flows on that side (drive on the left); one-way: either way
            var fwd = Math.atan2(ux, uz), ry = r.ow ? fwd + (hash(ri * 7 + s, 3) < 0.5 ? Math.PI : 0) : (side > 0 ? fwd + Math.PI : fwd);
            var kind = hash(ri * 13 + s, side) < 0.1 ? 'van' : 'car';
            var gr = groundGrade(x, z, Math.sin(ry) * 1.8, Math.cos(ry) * 1.8) / 1.8;
            parked.push({ x: x, z: z, ry: ry, rx: -Math.atan(gr), kind: kind, color: pick(VTYPES[kind].cols, hash(ri * 3 + s, side * 2)) });
            for (var k = -1; k <= 1; k++) OBST.add(x + ux * k * 1.5, z + uz * k * 1.5, 0.92, 'parked car');
          }
        });
      }
    });
    ['car', 'van'].forEach(function (k) {
      var items = parked.filter(function (p) { return p.kind === k; });
      chunkedInstances(scene, carGeometry(k), new THREE.MeshLambertMaterial({ vertexColors: true }), items, { far: 260 });
    });
    this.parked = parked;

    // moving traffic: instanced pools
    var counts = { car: Q.cars, taxi: Math.round(Q.cars * 0.22), van: Math.round(Q.cars * 0.18), bus: Q.buses, cyclist: Q.bikes };
    this.lightMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    Object.keys(counts).forEach(function (k) {
      var g = k === 'cyclist' ? cyclistGeometry() : carGeometry(k);
      var m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), counts[k]);
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); hideAll(m);
      scene.add(m); self.mesh[k] = m; WORLD.dynamic.push(m);
      if (k !== 'cyclist') {
        var lm = new THREE.InstancedMesh(carLightsGeometry(k), self.lightMat, counts[k]); lm.frustumCulled = false; hideAll(lm);
        scene.add(lm); self.lights[k] = lm; WORLD.dynamic.push(lm);
      }
      for (var i = 0; i < counts[k]; i++) {
        var vt = VTYPES[k];
        var a = { kind: k, idx: i, len: vt.len, wid: vt.wid, v0: vt.v0 * (0.88 + grand() * 0.24), v: 0, x: 0, z: 0, yaw: 0, e: null, s: 0, next: null, stopT: 0, wait: 0, ghost: 0, honk: 0, busWait: 0, lastStop: -1 };
        m.setColorAt(i, new THREE.Color(pick(vt.cols)));
        self.list.push(a);
      }
      m.instanceColor.needsUpdate = true;
    });
    this.buildSignalHeads(scene);
  },

  graphFor: function (a) { return a.kind === 'cyclist' ? BIKEG : CARG; },
  okEdge: function (a, e) {
    if (a.kind === 'bus') return e.rank >= 1;
    if (a.kind === 'cyclist') return e.kind !== 'lane' && e.kind !== 'contra';
    return true;
  },
  chooseNext: function (a, e) {
    var g = this.graphFor(a), opts = (g.out[e.b] || []).filter(function (o) { return o !== e.rev; }), self = this;
    var good = opts.filter(function (o) { return self.okEdge(a, o); });
    if (good.length) opts = good;
    if (!opts.length) return e.rev && this.okEdge(a, e.rev) ? e.rev : null;
    // prefer carrying straight on, like real traffic
    var w = opts.map(function (o) { var d = o.ux * e.ux + o.uz * e.uz; return 0.35 + Math.max(0, d) * 1.6 + (o.rank >= e.rank ? 0.3 : 0); });
    var t = grand() * w.reduce(function (s, x) { return s + x; }, 0);
    for (var i = 0; i < opts.length; i++) { t -= w[i]; if (t <= 0) return opts[i]; }
    return opts[opts.length - 1];
  },
  place: function (a, px, pz, rMin, rMax, avoidView) {
    var g = this.graphFor(a), E = g.edges;
    for (var tries = 0; tries < 40; tries++) {
      var e = E[Math.floor(grand() * E.length)];
      if (!this.okEdge(a, e) || e.len < 4) continue;
      var s = grand() * e.len, p = edgePoint(e, s), d = Math.sqrt(dist2(p[0], p[1], px, pz));
      if (d < rMin || d > rMax || !insidePlay(p[0], p[1], 5)) continue;
      if (avoidView && tries < 30 && avoidView(p[0], p[1])) continue;
      var clash = false, self = this;
      this.near(p[0], p[1], 12, function (o) { if (o !== a) clash = true; });
      if (clash) continue;
      a.e = e; a.s = s; a.next = this.chooseNext(a, e); a.x = p[0]; a.z = p[1]; a.yaw = Math.atan2(e.ux, e.uz); a.v = a.v0 * 0.6; a.wait = 0; a.ghost = 0; a.busWait = 0;
      return true;
    }
    return false;
  },
  // dynamic spatial hash (cars, cyclists, pedestrians, the player) rebuilt every frame
  addDyn: function (o) { var k = Math.floor(o.x / 12) * 4099 + Math.floor(o.z / 12); var l = this.dyn.get(k); if (!l) this.dyn.set(k, l = []); l.push(o); },
  near: function (x, z, r, cb) {
    var c0 = Math.floor((x - r) / 12), c1 = Math.floor((x + r) / 12), d0 = Math.floor((z - r) / 12), d1 = Math.floor((z + r) / 12);
    for (var cx = c0; cx <= c1; cx++) for (var cz = d0; cz <= d1; cz++) { var l = this.dyn.get(cx * 4099 + cz); if (l) for (var i = 0; i < l.length; i++) cb(l[i]); }
  },
  collideStatic: function (x, z) { // queued (near-stationary) vehicles act like parked ones
    var hit = null;
    this.near(x, z, 7, function (o) {
      if (hit || !o.isVehicle || o.v > 1.2 || o.kind === 'cyclist') return;
      var dx = x - o.x, dz = z - o.z, fx = Math.sin(o.yaw), fz = Math.cos(o.yaw), lz = dx * fx + dz * fz, lx = dx * fz - dz * fx;
      if (Math.abs(lz) < o.len / 2 + 0.3 && Math.abs(lx) < o.wid / 2 + 0.3) {
        var px = o.wid / 2 + 0.3 - Math.abs(lx), pz = o.len / 2 + 0.3 - Math.abs(lz);
        hit = px < pz ? { nx: fz * Math.sign(lx), nz: -fx * Math.sign(lx), kind: 'car' } : { nx: fx * Math.sign(lz), nz: fz * Math.sign(lz), kind: 'car' };
      }
    });
    return hit;
  },

  update: function (dt, bike, cam) {
    var self = this; this.clock += dt;
    var px = bike.x, pz = bike.z, cfx = Math.sin(bike.yaw), cfz = Math.cos(bike.yaw);
    var avoidView = function (x, z) { var dx = x - px, dz = z - pz, d = Math.hypot(dx, dz); return d < 260 && (dx * cfx + dz * cfz) / d > 0.2; };
    this.dyn.clear();
    this.list.forEach(function (a) { a.isVehicle = true; if (a.e) self.addDyn(a); });
    this.playerDyn = { x: px, z: pz, yaw: bike.yaw, v: bike.v, len: 1.8, wid: 0.7, kind: 'player', isPlayer: true };
    this.addDyn(this.playerDyn);
    if (typeof Peds !== 'undefined') Peds.list.forEach(function (p) { if (p.active && !p.sit) self.addDyn(p); });

    var R = 330;
    this.list.forEach(function (a) {
      if (!a.e || dist2(a.x, a.z, px, pz) > (R + 40) * (R + 40) || a.wait > 25) {
        if (!self.place(a, px, pz, a.e ? 150 : 25, R, a.e ? avoidView : function (x, z) { return dist2(x, z, px, pz) < 30 * 30; })) { a.e = null; }
        if (!a.e) return;
      }
      self.drive(a, dt, bike);
    });

    // bump into the player
    if (!bike.crashed) this.near(px, pz, 8, function (o) {
      if (!o.isVehicle) return;
      var fx = Math.sin(o.yaw), fz = Math.cos(o.yaw), dx = px - o.x, dz = pz - o.z, lz = dx * fx + dz * fz, lx = dx * fz - dz * fx;
      if (Math.abs(lz) < o.len / 2 + 0.45 && Math.abs(lx) < o.wid / 2 + 0.3) {
        var rvx = Math.sin(bike.yaw) * bike.v - fx * o.v, rvz = Math.cos(bike.yaw) * bike.v - fz * o.v, rel = Math.hypot(rvx, rvz);
        if ((o.v > 2.2 && o.kind !== 'cyclist') || rel > 5) {
          crash(bike, rel, lx > 0 ? 1 : -1, o.kind === 'cyclist' ? 'Hit a cyclist' : o.v > 2.2 ? 'Hit by a ' + (o.kind === 'bus' ? 'bus' : o.kind) : 'Hit a ' + o.kind);
          o.v = 0; o.honk = 2.5; Sound.play(o.kind === 'cyclist' ? 'bell' : 'horn', 1);
        } else {
          var pxx = o.wid / 2 + 0.3 - Math.abs(lx), pzz = o.len / 2 + 0.45 - Math.abs(lz);
          if (pxx < pzz) { bike.x += fz * Math.sign(lx) * pxx; bike.z += -fx * Math.sign(lx) * pxx; } else { bike.x += fx * Math.sign(lz) * pzz; bike.z += fz * Math.sign(lz) * pzz; }
          bike.v *= 0.5; bike.events.push({ type: 'bump', severity: rel * 1.5 });
          if (o.honk <= 0 && o.kind !== 'cyclist') { o.honk = 3; Sound.play('horn', 0.6); }
        }
      }
    });
    this.render();
    this.signalT = (this.signalT || 0) - dt;
    if (this.signalT <= 0) { this.signalT = 0.25; this.updateSignalHeads(); }
  },

  drive: function (a, dt, bike) {
    var e = a.e, self = this;
    // how fast may we go? road speed, the corner ahead, lights, the queue in front
    var vmax = a.v0 * (e.kind === 'lane' || e.kind === 'foot' ? 0.6 : 1), b = a.kind === 'bus' ? 1.8 : 2.6;
    var distEnd = e.len - a.s;
    if (a.next) {
      var turn = Math.acos(clamp(e.ux * a.next.ux + e.uz * a.next.uz, -1, 1));
      if (turn > 0.35) vmax = Math.min(vmax, Math.sqrt(Math.max(0, (turn > 1.2 ? 4.2 : 6.5) * (turn > 1.2 ? 4.2 : 6.5) + 2 * b * Math.max(0, distEnd - 2))));
    } else vmax = Math.min(vmax, Math.sqrt(2 * b * Math.max(0, distEnd - 2)));
    if (CITY.flags[e.b] & 1 && distEnd < 45 && e.kind !== 'foot') {
      var st = SIGNALS.state(e.b, e.ux, e.uz, this.clock);
      if ((st === 2 && distEnd > 4) || (st === 1 && distEnd > 12)) vmax = Math.min(vmax, Math.sqrt(2 * b * Math.max(0, distEnd - 4.5)));
    }
    if (a.kind === 'bus' && a.busWait > 0) { a.busWait -= dt; vmax = 0; }
    else if (a.kind === 'bus' && distEnd > 0) {
      var stop = this.busStopOn(e);
      if (stop && stop.s > a.s && a.lastStop !== stop.id) {
        var ds = stop.s - a.s;
        vmax = Math.min(vmax, Math.sqrt(2 * b * Math.max(0, ds - 1)));
        if (ds < 1.5) { a.busWait = 7; a.lastStop = stop.id; }
      }
    }
    // whatever is in front of us
    var fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), lead = 1e9, leadObj = null;
    if (a.ghost <= 0) this.near(a.x + fx * 12, a.z + fz * 12, 16, function (o) {
      if (o === a) return;
      var dx = o.x - a.x, dz = o.z - a.z, along = dx * fx + dz * fz;
      if (along <= 0 || along > 30) return;
      var lat = Math.abs(dx * fz - dz * fx), ofx = Math.sin(o.yaw || 0), ofz = Math.cos(o.yaw || 0);
      var same = (ofx * fx + ofz * fz) > 0.3, w = (a.wid + (o.wid || 0.6)) / 2 + 0.4;
      if (o.isVehicle && !same && along > 8) return;     // oncoming traffic in the other lane
      if (lat > w + (o.isPlayer || o.isPed ? 0.4 : 0)) return;
      var gap = along - a.len / 2 - (o.len || 0.6) / 2;
      if (gap < lead) { lead = gap; leadObj = o; }
    });
    if (leadObj) {
      var vl = Math.max(0, (leadObj.v || 0) * (leadObj.isVehicle || leadObj.isPlayer ? 1 : 0));
      vmax = Math.min(vmax, Math.sqrt(vl * vl + 2 * 3.2 * Math.max(0, lead - 2.2)));
      if (leadObj.isPlayer && lead < 8 && Math.abs(bike.v) < 0.8 && a.v < 0.5) { a.stopT += dt; if (a.stopT > 4 && a.honk <= 0 && a.kind !== 'cyclist') { a.honk = 6; Sound.play('horn', clamp(1 - Math.sqrt(dist2(a.x, a.z, bike.x, bike.z)) / 60, 0, 1)); } }
      else a.stopT = 0;
    }
    a.honk -= dt; a.ghost -= dt;
    var acc = vmax > a.v ? (a.kind === 'bus' ? 1.1 : 1.9) : -6.5;
    a.v = vmax > a.v ? Math.min(vmax, a.v + acc * dt) : Math.max(vmax, a.v + acc * dt);
    a.v = Math.max(0, a.v);
    if (a.v < 0.2) { a.wait += dt; if (a.wait > 9 && leadObj && leadObj.isVehicle) a.ghost = 2; } else a.wait = 0;

    // advance along the lane and steer the body toward a point ahead (pure pursuit)
    a.s += a.v * dt;
    while (a.e && a.s > a.e.len) {
      a.s -= a.e.len;
      if (!a.next) { a.e = null; return; }
      a.e = a.next; a.next = this.chooseNext(a, a.e);
    }
    var look = 3 + a.v * 0.5, ep = a.e, sp = a.s + look;
    if (sp > ep.len && a.next) { sp -= ep.len; ep = a.next; }
    sp = Math.min(sp, ep.len);
    var tgt = edgePoint(ep, sp, a.kind === 'cyclist' && ep.kind !== 'foot' ? -0.4 : 0);
    var here = edgePoint(a.e, a.s, 0);
    var want = Math.atan2(tgt[0] - a.x, tgt[1] - a.z);
    a.yaw += clamp(wrapAngle(want - a.yaw), -2.4 * dt, 2.4 * dt) * (a.v > 0.1 ? 1 : 0);
    var fx2 = Math.sin(a.yaw), fz2 = Math.cos(a.yaw);
    a.x += fx2 * a.v * dt; a.z += fz2 * a.v * dt;
    // stay glued to the lane (prevents drift on long runs)
    a.x += (here[0] - a.x) * clamp(dt * 1.5, 0, 1) * 0.5; a.z += (here[1] - a.z) * clamp(dt * 1.5, 0, 1) * 0.5;
  },

  busStopOn: function (e) {
    if (e.stops === undefined) {
      e.stops = null;
      var best = null;
      WORLD.busStops.forEach(function (b, id) {
        var dx = b.x - e.ax, dz = b.z - e.az, s = dx * e.ux + dz * e.uz, lat = dx * e.uz - dz * e.ux; // lat > 0: left of travel
        if (s > 2 && s < e.len - 1 && lat > 0 && lat < 12 && (!best || s < best.s)) best = { s: s, id: id };
      });
      e.stops = best;
    }
    return e.stops;
  },

  render: function () {
    var M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), EU = new THREE.Euler(), self = this;
    var hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    this.list.forEach(function (a) {
      var m = self.mesh[a.kind];
      if (!a.e) { m.setMatrixAt(a.idx, hidden); if (self.lights[a.kind]) self.lights[a.kind].setMatrixAt(a.idx, hidden); return; }
      var fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), pitch = a.kind === 'cyclist' ? 0 : Math.atan(groundGrade(a.x, a.z, fx * a.len * 0.4, fz * a.len * 0.4) / (a.len * 0.4));
      EU.set(-pitch, a.yaw, 0, 'YXZ'); Qn.setFromEuler(EU); P.set(a.x, groundY(a.x, a.z) + (a.kind === 'cyclist' ? 0 : Math.sin(self.clock * 9 + a.idx) * 0.008), a.z);
      M.compose(P, Qn, S); m.setMatrixAt(a.idx, M);
      if (self.lights[a.kind]) self.lights[a.kind].setMatrixAt(a.idx, M);
    });
    Object.keys(this.mesh).forEach(function (k) { self.mesh[k].instanceMatrix.needsUpdate = true; if (self.lights[k]) self.lights[k].instanceMatrix.needsUpdate = true; });
    var n = WORLD.night || 0, k2 = 0.22 + 0.9 * Math.max(n, (WORLD.lights || 0) * 0.8);
    this.lightMat.color.setRGB(k2, k2, k2);
  },

  /* signal heads: a pole on the near-side kerb for each approach, three lamps in an instanced mesh */
  buildSignalHeads: function (scene) {
    var heads = [], self = this;
    CARG.edges.forEach(function (e) {
      if (!(CITY.flags[e.b] & 1) || e.len < 6) return;
      var r = e.ref, o = -(r.w / 2 + 0.5), s = Math.max(0, e.len - 3);
      var x = e.ax + e.ux * s - e.uz * o, z = e.az + e.uz * s + e.ux * o;
      if (blocked(surfAt(x, z))) return;
      if (heads.some(function (h) { return dist2(h.x, h.z, x, z) < 4; })) return;
      heads.push({ x: x, z: z, ry: Math.atan2(-e.ux, -e.uz), e: e });
      OBST.add(x, z, 0.14, 'pole');
    });
    var pole = mergeGeometries([cylAt(0.07, 0.08, 3.4, 0, 1.7, 0, 8, '#2a2c2e'), boxAt(0.36, 1.0, 0.24, 0, 3.0, 0.02, '#1b1c1d'), boxAt(0.5, 1.15, 0.03, 0, 3.0, -0.1, '#e8e8e8'),
      boxAt(0.22, 0.32, 0.14, 0, 1.15, 0.1, '#2a2c2e')], true);
    chunkedInstances(scene, pole, new THREE.MeshLambertMaterial({ vertexColors: true }), heads, { far: 300 });
    var lampG = new THREE.CircleGeometry(0.11, 12); lampG.translate(0, 0, 0.14);
    var lm = new THREE.InstancedMesh(lampG, new THREE.MeshBasicMaterial({ color: '#ffffff' }), heads.length * 3);
    var M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
    heads.forEach(function (h, i) {
      Qn.setFromAxisAngle(Y, h.ry);
      for (var k = 0; k < 3; k++) { M.compose(new THREE.Vector3(h.x, 3.32 - k * 0.32 + groundY(h.x, h.z), h.z), Qn, new THREE.Vector3(1, 1, 1)); lm.setMatrixAt(i * 3 + k, M); lm.setColorAt(i * 3 + k, new THREE.Color('#222222')); }
    });
    lm.frustumCulled = false; scene.add(lm);
    this.heads = heads; this.headLamps = lm;
  },
  updateSignalHeads: function () {
    var lm = this.headLamps, t = this.clock, c = new THREE.Color(), off = new THREE.Color('#1e1e1e');
    var on = [new THREE.Color('#ff2a1a'), new THREE.Color('#ffb21a'), new THREE.Color('#2bff8a')];
    this.heads.forEach(function (h, i) {
      var st = SIGNALS.state(h.e.b, h.e.ux, h.e.uz, t); // 0 green 1 amber 2 red
      lm.setColorAt(i * 3, st === 2 ? on[0] : off); lm.setColorAt(i * 3 + 1, st === 1 ? on[1] : off); lm.setColorAt(i * 3 + 2, st === 0 ? on[2] : off);
    });
    lm.instanceColor.needsUpdate = true;
  }
};
/* ---------- pedestrians: walkers, joggers, dog walkers, people on benches and picnics on the Meadows ---------- */
var PEDG = buildGraph({ roads: function (r) { return r.r >= -1; }, sidewalks: true, foot: function () { return true; } });

var PED_STYLE = {
  jackets: ['#2b2f36', '#1f2a3a', '#4a4f55', '#6b2d2d', '#2f4a3a', '#7b6a55', '#16181b', '#a33a2a', '#3d5a80', '#c9b79c', '#5c4b8a', '#2a6f6a', '#d9d4c8', '#8a8f45'],
  jog: ['#ff4f7b', '#35e0ff', '#c8ff3a', '#ff8a2a', '#ffffff'],
  legs: ['#2a3550', '#23272e', '#3b4a6b', '#5d5446', '#1b1b1d', '#6d6a63', '#2f3b55'],
  skin: ['#f1c7a6', '#e0ac8a', '#c68a64', '#8d5a3c', '#5e3a26', '#f5d0b5', '#d39b78'],
  dogs: ['#3b2a1e', '#c9a66b', '#111111', '#e8e2d6', '#7a5233']
};

var Peds = {
  list: [], dogs: [],
  init: function (scene) {
    PEDG.edges.forEach(function (e) { // pull pavement lanes in where a building sits on the kerb, drop them if there is no room
      if (e.kind !== 'side') return;
      var m = edgePoint(e, e.len / 2);
      if (blocked(surfAt(m[0], m[1]))) { e.off = Math.sign(e.off) * (e.ref.w / 2 + 0.6); m = edgePoint(e, e.len / 2); if (blocked(surfAt(m[0], m[1]))) e.bad = true; }
    });
    var nWalk = Q.peds, nSit = Math.round(Q.peds * 0.3), self = this;
    var N = nWalk + nSit;
    var torsoG = mergeGeometries([boxAt(0.4, 0.6, 0.23, 0, 0.32, 0, '#ffffff'), boxAt(0.1, 0.56, 0.12, 0.26, 0.31, 0, '#ffffff'), boxAt(0.1, 0.56, 0.12, -0.26, 0.31, 0, '#ffffff'),
      boxAt(0.42, 0.1, 0.25, 0, 0.02, 0, '#bdbdbd')], true);
    var headG = mergeGeometries([tint(new THREE.SphereGeometry(0.11, 10, 8).translate(0, 0.76, 0.01), '#ffffff'),
      tint(new THREE.SphereGeometry(0.118, 10, 6, 0, Math.PI * 2, 0, 1.5).translate(0, 0.78, -0.01), '#3a2a22'), cylAt(0.05, 0.06, 0.1, 0, 0.64, 0, 6, '#ffffff')], true);
    var legG = mergeGeometries([boxAt(0.15, 0.84, 0.16, 0, -0.42, 0, '#ffffff'), boxAt(0.16, 0.09, 0.27, 0, -0.88, 0.05, '#2a2a2a')], true);
    var dogG = mergeGeometries([boxAt(0.22, 0.24, 0.62, 0, 0.42, 0, '#ffffff'), boxAt(0.18, 0.2, 0.24, 0, 0.56, 0.38, '#ffffff'), boxAt(0.06, 0.06, 0.12, 0, 0.5, 0.52, '#222222'),
      boxAt(0.06, 0.3, 0.06, 0.08, 0.15, 0.24, '#ffffff'), boxAt(0.06, 0.3, 0.06, -0.08, 0.15, 0.24, '#ffffff'), boxAt(0.06, 0.3, 0.06, 0.08, 0.15, -0.24, '#ffffff'),
      boxAt(0.06, 0.3, 0.06, -0.08, 0.15, -0.24, '#ffffff'), boxAt(0.05, 0.05, 0.25, 0, 0.55, -0.38, '#ffffff').rotateX(0)], true);
    function inst(g, n) { var m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), n); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); hideAll(m); scene.add(m); WORLD.dynamic.push(m); return m; }
    this.torso = inst(torsoG, N); this.head = inst(headG, N); this.legs = inst(legG, N * 2); this.dog = inst(dogG, Math.ceil(nWalk * 0.12) + 1);
    var c = new THREE.Color();
    for (var i = 0; i < N; i++) {
      var r = grand(), kind = i >= nWalk ? 'sit' : r < 0.12 ? 'jog' : r < 0.24 ? 'dog' : 'walk';
      var p = { idx: i, kind: kind, isPed: true, active: false, x: 0, z: 0, yaw: 0, v: 0, len: 0.5, wid: 0.5, e: null, s: 0, next: null, lat: (grand() - 0.5) * 1.0,
        phase: grand() * 6.28, speed: kind === 'jog' ? 2.7 + grand() * 0.8 : kind === 'dog' ? 1.0 + grand() * 0.3 : 1.15 + grand() * 0.45, dodge: 0, dodgeV: 0, fall: 0, look: 0, sit: kind === 'sit', hipY: 0.92 };
      this.torso.setColorAt(i, c.set(kind === 'jog' ? pick(PED_STYLE.jog) : pick(PED_STYLE.jackets)));
      this.head.setColorAt(i, c.set(pick(PED_STYLE.skin)));
      var lc = kind === 'jog' ? '#151515' : pick(PED_STYLE.legs);
      this.legs.setColorAt(i * 2, c.set(lc)); this.legs.setColorAt(i * 2 + 1, c.set(lc));
      if (kind === 'dog') { p.dogIdx = this.dogs.length; this.dogs.push({ x: 0, z: 0, yaw: 0, owner: p, phase: grand() * 6 }); this.dog.setColorAt(p.dogIdx, c.set(pick(PED_STYLE.dogs))); }
      this.list.push(p);
    }
    this.dog.count = this.dogs.length;
    [this.torso, this.head, this.legs, this.dog].forEach(function (m) { if (m.instanceColor) m.instanceColor.needsUpdate = true; });
    this.placeSitters(this.list.filter(function (p) { return p.sit; }));
  },

  placeSitters: function (sitters) {
    var spots = [];
    // benches (seat faces local +z)
    (WORLD.benches || []).forEach(function (b, i) {
      if (hash(i, 21) < 0.4) [-0.45, 0.45].forEach(function (o, k) {
        if (k && hash(i, 22) < 0.5) return;
        spots.push({ x: b.x + Math.cos(b.ry) * o + Math.sin(b.ry) * 0.05, z: b.z - Math.sin(b.ry) * o + Math.cos(b.ry) * 0.05, yaw: b.ry, y: 0.47, legs: -1.35 });
      });
    });
    // picnic groups on the Meadows grass, sitting in a ring
    for (var g = 0, tries = 0; g < 18 && tries < 600; tries++) {
      var x = (rand() - 0.5) * 900 - 120, z = -((rand() - 0.5) * 380 + 20);
      if (surfAt(x, z) !== SURF.GRASS) continue;
      var bad = false; OBST.near(x, z, function (o) { if (dist2(x, z, o.x, o.z) < 16) bad = true; }); if (bad) continue;
      var n = 2 + Math.floor(rand() * 3);
      for (var k = 0; k < n; k++) { var a = k / n * Math.PI * 2 + rand() * 0.4; spots.push({ x: x + Math.sin(a) * 0.95, z: z + Math.cos(a) * 0.95, yaw: a + Math.PI, y: 0.14, legs: -1.5, group: [x, z] }); }
      g++;
    }
    for (var i = spots.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)), t = spots[i]; spots[i] = spots[j]; spots[j] = t; }
    sitters.forEach(function (p, i) {
      var s = spots[i]; if (!s) return;
      p.active = true; p.x = s.x; p.z = s.z; p.yaw = s.yaw; p.hipY = s.y; p.legAng = s.legs; p.v = 0;
    });
  },

  chooseNext: function (p, e) {
    var opts = (PEDG.out[e.b] || []).filter(function (o) { return !o.bad && !(o.ref === e.ref && o.b === e.a); });
    if (!opts.length) return e.rev && !e.rev.bad ? e.rev : null;
    var crossingNode = (CITY.flags[e.b] & 2) || NET.junction(e.b);
    var w = opts.map(function (o) {
      var straight = Math.max(0, o.ux * e.ux + o.uz * e.uz);
      var sameSide = o.kind !== 'side' || e.kind !== 'side' || Math.sign(o.off) === Math.sign(e.off) || o.ref !== e.ref;
      return (0.3 + straight) * (sameSide ? 1 : crossingNode ? 0.6 : 0.06);
    });
    var t = grand() * w.reduce(function (s, x) { return s + x; }, 0);
    for (var i = 0; i < opts.length; i++) { t -= w[i]; if (t <= 0) return opts[i]; }
    return opts[0];
  },
  place: function (p, px, pz, rMin, rMax, avoidView) {
    var E = PEDG.edges;
    for (var tries = 0; tries < 30; tries++) {
      var e = E[Math.floor(grand() * E.length)];
      if (e.bad || e.len < 3) continue;
      var s = grand() * e.len, q = edgePoint(e, s, p.lat), d = Math.sqrt(dist2(q[0], q[1], px, pz));
      if (d < rMin || d > rMax || !insidePlay(q[0], q[1], 3) || blocked(surfAt(q[0], q[1]))) continue;
      if (avoidView && tries < 22 && avoidView(q[0], q[1])) continue;
      p.e = e; p.s = s; p.next = this.chooseNext(p, e); p.x = q[0]; p.z = q[1]; p.yaw = Math.atan2(e.ux, e.uz); p.active = true; p.fall = 0; p.dodge = 0;
      return true;
    }
    return false;
  },
  bell: function (x, z, yaw) {
    var fx = Math.sin(yaw), fz = Math.cos(yaw);
    this.list.forEach(function (p) {
      if (!p.active || p.sit) return;
      var dx = p.x - x, dz = p.z - z, along = dx * fx + dz * fz, lat = dx * fz - dz * fx;
      if (along > 0 && along < 18 && Math.abs(lat) < 4) { p.dodgeV = (lat >= 0 ? -1 : 1) * 1.8; p.look = 1.2; }
    });
  },

  update: function (dt, bike) {
    var self = this, px = bike.x, pz = bike.z, bfx = Math.sin(bike.yaw), bfz = Math.cos(bike.yaw);
    var avoidView = function (x, z) { var dx = x - px, dz = z - pz, d = Math.hypot(dx, dz); return d < 170 && (dx * bfx + dz * bfz) / d > 0.25; };
    var R = 190;
    this.list.forEach(function (p) {
      if (p.sit) return;
      if (!p.active || dist2(p.x, p.z, px, pz) > R * R) {
        if (!self.place(p, px, pz, p.active ? 110 : 15, 170, p.active ? avoidView : null)) p.active = false;
        if (!p.active) return;
      }
      if (p.fall > 0) { p.fall -= dt; p.v = 0; return; }
      // react to the courier: step aside if a bike is bearing down on them
      var dx = p.x - px, dz = p.z - pz, along = dx * bfx + dz * bfz, lat = dx * bfz - dz * bfx, d2 = dx * dx + dz * dz;
      if (bike.v > 2.5 && along > 0 && along < 4 + bike.v * 1.1 && Math.abs(lat) < 2 && p.dodgeV === 0 && Math.abs(p.dodge) < 0.5) { p.dodgeV = (lat >= 0 ? -1 : 1) * 1.7; p.look = 0.8; }
      if (p.dodgeV) { p.dodge += p.dodgeV * dt * 2.6; if (Math.abs(p.dodge) > Math.abs(p.dodgeV)) { p.dodge = p.dodgeV; p.dodgeV = 0; } }
      else p.dodge *= Math.pow(0.6, dt);
      p.look = Math.max(0, p.look - dt);
      // collision with the bike
      if (d2 < 0.6 * 0.6 && !bike.crashed && Math.abs(bike.v) > 1) {
        p.fall = 3.2; p.fallYaw = bike.yaw;
        if (Math.abs(bike.v) > 3.2) crash(bike, Math.abs(bike.v), lat > 0 ? -1 : 1, 'Hit a pedestrian');
        else { bike.v *= 0.3; bike.events.push({ type: 'bump', severity: 3 }); }
        bike.events.push({ type: 'ped', severity: Math.abs(bike.v) });
        Sound.play('oof', 1);
        return;
      }
      // walk the network
      p.v = p.speed;
      var e = p.e, distEnd = e.len - p.s;
      if (p.next && p.next.kind === 'side' && e.kind === 'side' && p.next.ref === e.ref && Math.sign(p.next.off) !== Math.sign(e.off) && CITY.flags[e.b] & 1 && distEnd < 1.5 && !SIGNALS.pedsGreen(e.b, Traffic.clock)) p.v = 0;
      p.s += p.v * dt;
      while (p.e && p.s > p.e.len) { p.s -= p.e.len; if (!p.next) { p.active = false; return; } p.e = p.next; p.next = self.chooseNext(p, p.e); }
      var ep = p.e, sp = p.s + 1.5;
      if (sp > ep.len && p.next) { sp -= ep.len; ep = p.next; }
      sp = Math.min(sp, ep.len);
      var tgt = edgePoint(ep, sp, p.lat + p.dodge), here = edgePoint(p.e, p.s, p.lat + p.dodge);
      var want = Math.atan2(tgt[0] - p.x, tgt[1] - p.z);
      if (p.v > 0) p.yaw += clamp(wrapAngle(want - p.yaw), -4 * dt, 4 * dt);
      p.x += Math.sin(p.yaw) * p.v * dt; p.z += Math.cos(p.yaw) * p.v * dt;
      p.x += (here[0] - p.x) * clamp(dt * 2, 0, 1); p.z += (here[1] - p.z) * clamp(dt * 2, 0, 1);
      p.phase += dt * p.v * (p.kind === 'jog' ? 3.2 : 4.6);
    });
    // dogs trot behind and to the side of their walker
    this.dogs.forEach(function (d) {
      var o = d.owner, tx = o.x - Math.sin(o.yaw) * 1.3 + Math.cos(o.yaw) * 0.7, tz = o.z - Math.cos(o.yaw) * 1.3 - Math.sin(o.yaw) * 0.7;
      var dx = tx - d.x, dz = tz - d.z, dd = Math.hypot(dx, dz);
      if (dd > 6) { d.x = tx; d.z = tz; } else { d.x += dx * clamp(dt * 3, 0, 1); d.z += dz * clamp(dt * 3, 0, 1); }
      if (dd > 0.05) d.yaw = Math.atan2(dx, dz);
      d.phase += dt * 10 * Math.min(1, dd);
    });
    this.render();
  },

  render: function () {
    var Mb = new THREE.Matrix4(), Mt = new THREE.Matrix4(), Ml = new THREE.Matrix4(), R = new THREE.Matrix4(), self = this;
    var hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    this.list.forEach(function (p) {
      var i = p.idx;
      if (!p.active) { self.torso.setMatrixAt(i, hidden); self.head.setMatrixAt(i, hidden); self.legs.setMatrixAt(i * 2, hidden); self.legs.setMatrixAt(i * 2 + 1, hidden); return; }
      var swing = p.sit ? p.legAng : Math.sin(p.phase) * (p.kind === 'jog' ? 0.75 : 0.45) * Math.min(1, p.v);
      var bob = p.sit ? 0 : Math.abs(Math.cos(p.phase)) * (p.kind === 'jog' ? 0.07 : 0.03);
      var gy = groundY(p.x, p.z);
      Mb.makeRotationY(p.yaw).setPosition(p.x, p.hipY + bob + gy, p.z);
      if (p.fall > 0) { // knocked over: lying on the ground for a moment
        Mb.makeRotationY(p.fallYaw).multiply(R.makeRotationX(Math.PI / 2)).setPosition(p.x, 0.18 + gy, p.z);
        swing = 0;
      }
      var lean = p.kind === 'jog' && !p.sit ? 0.18 : p.sit ? -0.08 : 0.04;
      Mt.copy(Mb).multiply(R.makeRotationX(lean));
      self.torso.setMatrixAt(i, Mt);
      if (p.look > 0) Mt.multiply(R.makeRotationY(0.6 * Math.sin(p.look * 3)));
      self.head.setMatrixAt(i, Mt);
      [1, -1].forEach(function (s, k) {
        Ml.copy(Mb).multiply(R.makeTranslation(s * 0.1, 0, 0)).multiply(R.makeRotationX(p.sit ? swing : s * swing));
        self.legs.setMatrixAt(i * 2 + k, Ml);
      });
    });
    this.dogs.forEach(function (d, i) {
      if (!d.owner.active) { self.dog.setMatrixAt(i, hidden); return; }
      Mb.makeRotationY(d.yaw).setPosition(d.x, Math.abs(Math.sin(d.phase)) * 0.04 + groundY(d.x, d.z), d.z); self.dog.setMatrixAt(i, Mb);
    });
    [this.torso, this.head, this.legs, this.dog].forEach(function (m) { m.instanceMatrix.needsUpdate = true; });
  }
};
/* ---------- the shift: orders, routing, pay, tips, rating, timer, upgrades ---------- */

/* A* over the bike graph (roads one-way aware, shared paths both ways), starting and ending part-way along edges */
var Router = (function () {
  var grid = new Map(), cell = 30;
  BIKEG.edges.forEach(function (e) {
    var x0 = Math.floor(Math.min(e.ax, e.bx) / cell), x1 = Math.floor(Math.max(e.ax, e.bx) / cell), z0 = Math.floor(Math.min(e.az, e.bz) / cell), z1 = Math.floor(Math.max(e.az, e.bz) / cell);
    for (var cx = x0; cx <= x1; cx++) for (var cz = z0; cz <= z1; cz++) { var k = cx * 7919 + cz, l = grid.get(k); if (!l) grid.set(k, l = []); l.push(e); }
  });
  function nearestEdge(x, z) {
    var best = null, bd = 1e18;
    for (var r = 0; r <= 3 && !best; r++) {
      var cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      for (var i = -r; i <= r; i++) for (var j = -r; j <= r; j++) {
        var l = grid.get((cx + i) * 7919 + (cz + j)); if (!l) continue;
        for (var k = 0; k < l.length; k++) {
          var e = l[k], t = clamp((x - e.ax) * e.ux + (z - e.az) * e.uz, 0, e.len), px = e.ax + e.ux * t, pz = e.az + e.uz * t, d = dist2(x, z, px, pz);
          if (d < bd) { bd = d; best = { e: e, s: t, px: px, pz: pz }; }
        }
      }
    }
    return best;
  }
  function cost(e) { return e.len * (e.kind === 'foot' ? 1.12 : e.kind === 'lane' ? 1.25 : e.kind === 'contra' ? 1.6 : 1); }
  function find(fromX, fromZ, toX, toZ) {
    var S = nearestEdge(fromX, fromZ), T = nearestEdge(toX, toZ);
    if (!S || !T) return null;
    var g = new Map(), came = new Map(), open = [], best = 1e18, bestEnd = null;
    function push(item) { open.push(item); var i = open.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (open[p][0] <= open[i][0]) break; var tmp = open[p]; open[p] = open[i]; open[i] = tmp; i = p; } }
    function pop() { var top = open[0], last = open.pop(); if (open.length) { open[0] = last; var i = 0; for (;;) { var l = i * 2 + 1, r = l + 1, m = i; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === i) break; var tmp = open[m]; open[m] = open[i]; open[i] = tmp; i = m; } } return top; }
    function h(n) { var P = nodeXZ(n); return Math.hypot(P[0] - T.px, P[1] - T.pz); }
    function seed(n, c) { if (c < (g.has(n) ? g.get(n) : 1e18)) { g.set(n, c); came.set(n, -1); push([c + h(n), n]); } }
    // same edge, ahead of us: ride straight there
    if (S.e === T.e && T.s >= S.s) { best = T.s - S.s; bestEnd = 'direct'; }
    if (S.e.rev && S.e.rev === T.e && S.e.len - S.s >= T.s) { best = Math.min(best, (S.e.len - S.s) - T.s); bestEnd = 'direct'; }
    seed(S.e.b, (S.e.len - S.s) * cost(S.e) / S.e.len);
    if (S.e.rev) seed(S.e.a, S.s * cost(S.e) / S.e.len);
    var closed = new Set(), guard = 0;
    while (open.length && guard++ < 50000) {
      var top = pop(), cur = top[1];
      if (top[0] >= best) break;
      if (closed.has(cur)) continue; closed.add(cur);
      var gc = g.get(cur);
      // can we finish from here along the target edge?
      if (cur === T.e.a && gc + T.s < best) { best = gc + T.s; bestEnd = cur; }
      if (T.e.rev && cur === T.e.b && gc + (T.e.len - T.s) < best) { best = gc + (T.e.len - T.s); bestEnd = cur; }
      (BIKEG.out[cur] || []).forEach(function (e) {
        var ng = gc + cost(e);
        if (ng < (g.has(e.b) ? g.get(e.b) : 1e18)) { g.set(e.b, ng); came.set(e.b, cur); push([ng + h(e.b), e.b]); }
      });
    }
    if (bestEnd === null) return null;
    var mid = [];
    if (bestEnd !== 'direct') { var n = bestEnd; while (n !== -1 && n !== undefined) { mid.unshift(nodeXZ(n)); n = came.get(n); } }
    var pts = [[fromX, fromZ], [S.px, S.pz]].concat(mid).concat([[T.px, T.pz], [toX, toZ]]), len = 0;
    pts = pts.filter(function (p, i) { return !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.2; });
    for (var i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { pts: pts, len: len };
  }
  return { find: find, nearestEdge: nearestEdge };
})();

/* where a courier actually stops for a place: the nearest rideable spot on the street outside it */
function kerbsideSpot(x, z) {
  var s = SEG.nearest(x, z);
  if (!s) return { x: x, z: z };
  var dx = x - s.px, dz = z - s.pz, d = Math.hypot(dx, dz), sx = s.px, sz = s.pz;
  if (s.seg.kind !== 'foot') { var hw = s.seg.w / 2 + 1.2; if (d > hw) { sx += dx / d * hw; sz += dz / d * hw; } }
  for (var t = 0; t < Math.min(d, 14); t += 0.5) {
    var qx = s.px + dx / d * t, qz = s.pz + dz / d * t;
    if (blocked(surfAt(qx, qz))) break;
    if (t > (s.seg.kind === 'foot' ? 0 : s.seg.w / 2 + 1.2)) { sx = qx; sz = qz; }
  }
  return { x: sx, z: sz, street: s.seg.road ? s.seg.road.nm : (s.seg.foot ? s.seg.foot.nm : '') };
}

/* invented restaurant names (any match with a real business is coincidence) */
var NAMES = {
  pre: ['Kelpie', 'Haar', 'Thistle', 'Bothy', 'Puffin', 'Selkie', 'Lantern', 'Gannet', 'Corbie', 'Bannock', 'Heather', 'Stag', 'Wee', 'Braw', 'Tattie', 'Clootie', 'Saltire', 'Capercaillie', 'Kipper', 'Ptarmigan'],
  kind: {
    pizza: ['Pizza Co.', 'Slice', 'Forno'], italian: ['Trattoria', 'Pasta Bar'], chinese: ['Wok', 'Dumpling House', 'Noodle Bar'], japanese: ['Ramen-ya', 'Izakaya', 'Sushi Bar'],
    sushi: ['Sushi Bar'], ramen: ['Ramen-ya'], noodle: ['Noodle Bar'], indian: ['Tandoor', 'Curry House', 'Masala'], curry: ['Curry House'], pakistani: ['Karahi'], desi: ['Tiffin'],
    kebab: ['Kebab House', 'Grill'], turkish: ['Ocakbasi'], lebanese: ['Meze'], greek: ['Souvlaki'], mediterranean: ['Meze'], fish_and_chips: ['Chippy', 'Fish Bar'],
    burger: ['Burger Bothy', 'Smash Burgers'], american: ['Diner'], chicken: ['Chicken Shack'], thai: ['Thai Kitchen'], vietnamese: ['Pho'], korean: ['Korean BBQ'],
    malaysian: ['Kopitiam'], asian: ['Street Kitchen'], sandwich: ['Deli', 'Sandwich Bar'], cafe: ['Coffee', 'Café', 'Roasters'], coffee_shop: ['Coffee', 'Roasters'],
    bubble_tea: ['Bubble Tea'], ice_cream: ['Gelato'], dessert: ['Sweet Shop'], pub: ['Arms', 'Tavern', 'Inn'], bar: ['Bar', 'Lounge'], restaurant: ['Kitchen', 'Bistro']
  },
  items: {
    pizza: ['Margherita', 'Pepperoni pizza', 'Haggis & chilli pizza'], italian: ['Lasagne', 'Carbonara'], chinese: ['Salt & chilli chicken', 'Crispy beef', 'Dumplings x8'],
    japanese: ['Tonkotsu ramen', 'Katsu curry', 'Sushi platter'], indian: ['Lamb bhuna', 'Chicken pakora', 'Paneer tikka'], kebab: ['Doner wrap', 'Lamb shish'],
    fish_and_chips: ['Fish supper, salt ’n’ sauce', 'Haggis supper', 'Chips & cheese'], burger: ['Double smash burger', 'Veggie burger'], chicken: ['Wings x10', 'Chicken box'],
    thai: ['Pad thai', 'Green curry'], vietnamese: ['Pho bo', 'Banh mi'], korean: ['Bibimbap', 'Korean fried chicken'], sandwich: ['Bacon roll', 'Club sandwich'],
    cafe: ['Flat white & scone', 'Bacon roll & tea'], ice_cream: ['Tub of tablet gelato'], pub: ['Steak pie', 'Haggis, neeps & tatties'], bar: ['Loaded fries'], restaurant: ['Chef’s special', 'Mac & cheese']
  },
  folks: ['Callum', 'Isla', 'Hamish', 'Eilidh', 'Fraser', 'Ailsa', 'Ewan', 'Morag', 'Rory', 'Kirsty', 'Mhairi', 'Lewis', 'Niamh', 'Finlay', 'Skye', 'Struan', 'Priya', 'Wei', 'Olu', 'Zara', 'Tomasz', 'Aisha', 'Mateo', 'Freya', 'Ruaridh', 'Catriona', 'Kenji', 'Leila', 'Duncan', 'Iona']
};
function cuisineKey(f) {
  var c = f.c || '';
  var map = { coffee_shop: 'cafe', tea: 'cafe', teahouse: 'cafe', breakfast: 'cafe', bubble_tea: 'cafe', sushi: 'japanese', ramen: 'japanese', noodle: 'chinese', curry: 'indian', pakistani: 'indian', desi: 'indian',
    turkish: 'kebab', lebanese: 'kebab', greek: 'kebab', mediterranean: 'kebab', american: 'burger', steak_house: 'burger', bar_and_grill: 'burger', malaysian: 'thai', asian: 'thai', taiwanese: 'chinese',
    potato: 'sandwich', sausage_rolls: 'sandwich', dessert: 'ice_cream', 'tex-mex': 'burger', seafood: 'fish_and_chips', spanish: 'restaurant', tapas: 'restaurant', bistro: 'restaurant', regional: 'restaurant' };
  c = map[c] || c;
  if (NAMES.items[c]) return c;
  return f.t === 'cafe' ? 'cafe' : f.t === 'pub' ? 'pub' : f.t === 'bar' ? 'bar' : f.t === 'ice_cream' ? 'ice_cream' : 'restaurant';
}
var PLACES = CITY.food.map(function (f, i) {
  var key = cuisineKey(f), kinds = NAMES.kind[f.c] || NAMES.kind[key] || NAMES.kind.restaurant;
  var name = f.n || NAMES.pre[Math.floor(hash(i, 41) * NAMES.pre.length)] + ' ' + kinds[Math.floor(hash(i, 42) * kinds.length)]; // real name from the map, invented if unnamed
  return { i: i, x: f.x, z: -f.y, name: name, key: key, street: f.s, spot: null };
}).filter(function (p) { return insidePlay(p.x, p.z, 20); });
var HOMES = CITY.addr.map(function (a) { return { x: a[0], z: -a[1], num: a[2], street: a[3] }; }).filter(function (h) { return insidePlay(h.x, h.z, 20); });

var UPGRADES = [
  { id: 'power', name: 'Gears & chainset', desc: 'More drive from every pedal stroke.', prices: [20, 45, 90], fx: '+10% power per level' },
  { id: 'tyres', name: 'Grippy tyres', desc: 'More grip in corners and in the wet, less rolling drag.', prices: [15, 35, 70], fx: '+6% grip per level' },
  { id: 'brakes', name: 'Hydraulic brakes', desc: 'Stop shorter before the lights change.', prices: [12, 30, 60], fx: '+18% braking per level' },
  { id: 'susp', name: 'Suspension fork', desc: 'Kerbs and cobbles shake the bag less.', prices: [25, 55, 100], fx: '-20% kerb damage per level' },
  { id: 'bag', name: 'Insulated bag', desc: 'Food stays hotter and survives knocks.', prices: [18, 40, 80], fx: '-15% heat loss and damage per level' },
  { id: 'fit', name: 'Fitness', desc: 'Sprint for longer and recover faster.', prices: [10, 30, 60], fx: '+30% stamina per level' },
  { id: 'lights', name: 'Lights', desc: 'A brighter beam for the dark lanes.', prices: [8, 20], fx: 'Brighter headlight' },
  { id: 'ebike', name: 'E-bike conversion', desc: 'Motor assist up to the UK 15.5 mph limit.', prices: [280], fx: '+250 W assist' }
];

var Game = {
  state: 'title', cash: 0, earned: 0, timer: 120, deliveries: 0, ratings: [5, 5, 5, 4, 5, 5, 5, 5, 5, 5], log: [], crashes: 0, distance: 0, topSpeed: 0,
  order: null, offer: null, offerT: 0, nextOfferT: 2, route: null, routeT: 0, hour: 19.6, toastQ: [], waypoint: null, best: 0, shiftTime: 0, peds: 0,
  init: function (scene) {
    try { this.best = +localStorage.getItem('gizanosh.best') || 0; } catch (e) { this.best = 0; }
    this.markers = this.makeMarkers(scene);
    this.routeMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#ff6a3d', transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    this.routeMesh.frustumCulled = false; this.routeMesh.renderOrder = 2; scene.add(this.routeMesh);
  },
  rating: function () { var r = this.ratings.slice(-25); return r.reduce(function (s, x) { return s + x; }, 0) / r.length; },
  start: function () {
    this.state = 'play'; this.cash = 0; this.earned = 0; this.timer = 180; this.deliveries = 0; this.ratings = [5, 5, 5, 4, 5, 5, 5, 5, 5, 5]; this.log = [];
    this.crashes = 0; this.distance = 0; this.topSpeed = 0; this.order = null; this.offer = null; this.nextOfferT = 2.5; this.route = null; this.hour = 19.6; this.shiftTime = 0; this.peds = 0;
    Object.keys(BIKE.up).forEach(function (k) { BIKE.up[k] = 0; });
    // start outside a café on Middle Meadow Walk-ish ground near the Meadows centre
    var sp = kerbsideSpot(-60, -150); BIKE.x = sp.x; BIKE.z = sp.z; BIKE.v = 0; BIKE.yaw = Math.PI; BIKE.crashed = 0; BIKE.stamina = 1; BIKE.lean = 0;
    var s = SEG.nearest(BIKE.x, BIKE.z); if (s) BIKE.yaw = s.ang;
    CAM.snap = true;
    UI.toast('SHIFT STARTED', 'Keep the clock topped up with deliveries', 'big');
  },
  prices: function (id) { var u = UPGRADES.filter(function (u) { return u.id === id; })[0]; return u.prices[BIKE.up[id]]; },
  buy: function (id) {
    var p = this.prices(id); if (p === undefined || this.cash < p) { Sound.play('error'); return false; }
    this.cash -= p; BIKE.up[id]++; Sound.play('cash'); UI.toast('UPGRADE', UPGRADES.filter(function (u) { return u.id === id; })[0].name + ' → level ' + BIKE.up[id]);
    return true;
  },

  /* offers */
  makeOffer: function () {
    // try a handful of restaurant / customer pairs and keep the first whose real route lengths suit a quick job
    var px = BIKE.x, pz = BIKE.z, best = null, firstJob = this.deliveries === 0, maxPick = firstJob ? 380 : 520, maxDrop = firstJob ? 620 : 820;
    for (var t = 0, tried = 0; t < 120 && tried < 10; t++) {
      var P = PLACES[Math.floor(grand() * PLACES.length)], d = Math.sqrt(dist2(P.x, P.z, px, pz));
      if (d < 50 || d > maxPick * 0.8) continue;
      var H = null;
      for (var k = 0; k < 40 && !H; k++) { var h = HOMES[Math.floor(grand() * HOMES.length)], dd = Math.sqrt(dist2(h.x, h.z, P.x, P.z)); if (dd > 200 && dd < maxDrop * 0.75) H = h; }
      if (!H) continue;
      tried++;
      if (!P.spot) P.spot = kerbsideSpot(P.x, P.z);
      if (!H.spot) H.spot = kerbsideSpot(H.x, H.z);
      var a = Router.find(px, pz, P.spot.x, P.spot.z), b = Router.find(P.spot.x, P.spot.z, H.spot.x, H.spot.z);
      if (!a || !b) continue;
      var c = { P: P, H: H, r1: a, r2: b, total: a.len + b.len };
      if (a.len <= maxPick && b.len <= maxDrop) { best = c; break; }
      if (!best || c.total < best.total) best = c;
    }
    if (!best) return null;
    var P = best.P, H = best.H, r1 = best.r1, r2 = best.r2;
    var km = (r1.len + r2.len) / 1000, night = this.hour >= 21 ? 1.2 : 1, surge = grand() < 0.2 ? 1.3 + grand() * 0.4 : 1;
    var pay = Math.round((3.5 + 3.5 * km) * night * surge * 20) / 20;
    var eta = Math.round((r1.len + r2.len) / 5.2 + 30);
    var item = pick(NAMES.items[P.key] || NAMES.items.restaurant);
    return { place: P, home: H, km: km, pickupLen: r1.len, dropLen: r2.len, pay: pay, surge: surge > 1, night: night > 1, eta: eta, item: item,
      customer: pick(NAMES.folks) + ' ' + String.fromCharCode(65 + Math.floor(grand() * 26)) + '.', expires: 16 };
  },
  accept: function () {
    if (!this.offer || this.order) return;
    var o = this.offer; this.offer = null;
    this.order = { o: o, stage: 'pickup', t: 0, cond: 100, temp: 100, wait: 0, complaint: false };
    Sound.play('accept'); this.routeT = 0;
    UI.toast('ORDER ACCEPTED', o.item + ' · ' + o.place.name);
  },
  decline: function () { if (!this.offer) return; this.offer = null; this.nextOfferT = 3; Sound.play('click'); },

  damage: function (pct, why) {
    var o = this.order; if (!o || o.stage !== 'drop') return;
    var k = 1 - 0.15 * BIKE.up.bag;
    var before = o.cond; o.cond = Math.max(0, o.cond - pct * k);
    if (before - o.cond >= 4) UI.toast('FOOD ' + Math.round(o.cond) + '%', why, 'warn');
  },
  handleEvents: function () {
    var self = this;
    BIKE.events.forEach(function (ev) {
      if (ev.type === 'crash') { self.crashes++; self.damage(28 + ev.severity * 2, 'Crashed'); UI.banner('BINNED IT', ev.reason); }
      else if (ev.type === 'bump') self.damage(ev.severity * 0.8, 'Knocked the bag');
      else if (ev.type === 'kerb') self.damage(ev.severity * 1.3 * (1 - 0.2 * BIKE.up.susp), 'Kerb strike');
      else if (ev.type === 'rough') self.damage(ev.severity, '');
      else if (ev.type === 'landing') self.damage(ev.severity * 1.5, 'Heavy landing');
      else if (ev.type === 'harsh') self.damage(ev.severity * 0.4, 'Hard braking');
      else if (ev.type === 'ped') { self.peds++; if (self.order) self.order.complaint = true; UI.toast('COMPLAINT', 'A pedestrian reported you', 'warn'); }
      else if (ev.type === 'edge') { if (!self.edgeWarn || self.shiftTime - self.edgeWarn > 4) { self.edgeWarn = self.shiftTime; UI.toast('EDGE OF THE ZONE', 'Giza Nosh only covers the Meadows area', 'warn'); } }
    });
    BIKE.events.length = 0;
  },

  update: function (dt) {
    if (this.state !== 'play') return;
    this.shiftTime += dt; this.timer -= dt; this.hour += dt * 10 / 3600;
    this.distance += Math.abs(BIKE.v) * dt; this.topSpeed = Math.max(this.topSpeed, BIKE.v);
    this.handleEvents();
    if (this.timer <= 0) { this.timer = 0; return this.end('time'); }
    if (this.rating() < 4.3 && this.deliveries >= 3) return this.end('rating');

    // offers arrive on the phone while idle
    if (!this.order) {
      if (this.offer) { this.offer.expires -= dt; if (this.offer.expires <= 0) { this.offer = null; this.nextOfferT = 2; } }
      else { this.nextOfferT -= dt; if (this.nextOfferT <= 0) { this.offer = this.makeOffer(); this.nextOfferT = 1; if (this.offer) Sound.play('offer'); } }
    }
    var o = this.order;
    if (o) {
      o.t += dt;
      var tgt = o.stage === 'pickup' ? o.o.place.spot : o.o.home.spot;
      var d = Math.sqrt(dist2(BIKE.x, BIKE.z, tgt.x, tgt.z)), slow = Math.abs(BIKE.v) < 2.2 && !BIKE.crashed;
      if (o.stage === 'drop') o.temp = Math.max(0, o.temp - dt * 0.33 * (1 - 0.15 * BIKE.up.bag));
      if (d < 5.5 && slow) {
        o.wait += dt;
        var need = o.stage === 'pickup' ? 1.6 : 1.2;
        if (o.wait >= need) {
          if (o.stage === 'pickup') { o.stage = 'drop'; o.wait = 0; this.timer += 12; Sound.play('pickup'); UI.toast('ORDER COLLECTED', '+12s · Deliver to ' + o.o.home.num + ' ' + o.o.home.street); this.routeT = 0; }
          else this.complete();
        }
      } else o.wait = Math.max(0, o.wait - dt * 2);
    }
    // GPS route to the current target (or map waypoint)
    this.routeT -= dt;
    var target = o ? (o.stage === 'pickup' ? o.o.place.spot : o.o.home.spot) : this.waypoint;
    if (target && this.routeT <= 0) { this.routeT = 1.2; this.route = Router.find(BIKE.x, BIKE.z, target.x, target.z); this.buildRouteMesh(); }
    if (!target && this.route) { this.route = null; this.buildRouteMesh(); }
    if (this.waypoint && !o && dist2(BIKE.x, BIKE.z, this.waypoint.x, this.waypoint.z) < 100) { this.waypoint = null; Sound.play('click'); }
    this.updateMarkers(dt);
  },
  complete: function () {
    var o = this.order, offer = o.o, late = o.t - offer.eta, pen = 0, notes = [];
    if (late > 0) { pen += Math.min(2, late / offer.eta * 4); notes.push(Math.round(late) + 's late'); }
    if (o.cond < 90) { var c = o.cond < 25 ? 3 : o.cond < 45 ? 2.2 : o.cond < 70 ? 1.3 : 0.5; pen += c; notes.push('food ' + Math.round(o.cond) + '%'); }
    if (o.temp < 60) { pen += o.temp < 35 ? 1 : 0.5; notes.push(o.temp < 35 ? 'cold' : 'lukewarm'); }
    if (o.complaint) { pen += 1; notes.push('complaint'); }
    var stars = clamp(Math.round(5 - pen), 1, 5), tip = 0;
    if (stars === 5) tip = Math.round((1 + grand() * 2.5 + (offer.night ? 0.5 : 0) + 0.5 * BIKE.up.lights * (offer.night ? 1 : 0)) * 20) / 20;
    else if (stars === 4) tip = Math.round((0.3 + grand() * 1) * 20) / 20;
    var pay = offer.pay * (o.cond < 25 ? 0.5 : 1), total = pay + tip;
    this.cash += total; this.earned += total; this.deliveries++; this.ratings.push(stars);
    var bonus = clamp(offer.eta * 0.75, 45, 130) + Math.max(0, -late) * 0.6;
    this.timer = Math.min(240, this.timer + bonus);
    this.log.unshift({ place: offer.place.name, to: offer.home.num + ' ' + offer.home.street, pay: pay, tip: tip, stars: stars, time: o.t, notes: notes });
    this.order = null; this.route = null; this.buildRouteMesh(); this.nextOfferT = 2.5;
    Sound.play('cash');
    UI.delivered(stars, pay, tip, Math.round(bonus), notes);
  },
  end: function (why) {
    this.state = 'over'; this.overWhy = why;
    this.newBest = this.earned > this.best;
    if (this.newBest) { this.best = this.earned; try { localStorage.setItem('gizanosh.best', this.best.toFixed(2)); } catch (e) {} }
    Sound.play('over'); UI.gameOver();
  },

  /* world markers: a tall light beam with a ring, GTA-style */
  makeMarkers: function (scene) {
    function marker(col) {
      var g = new THREE.Group();
      var beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 60, 24, 1, true).translate(0, 30, 0), new THREE.ShaderMaterial({
        uniforms: { uCol: { value: new THREE.Color(col) }, uT: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        vertexShader: 'varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 uCol; uniform float uT; varying float vY; void main(){ float a = (1.0 - smoothstep(0.0, 60.0, vY)) * (0.35 + 0.1 * sin(uT * 3.0 - vY * 0.3)); gl_FragColor = vec4(uCol * a, a); }'
      }));
      var ring = new THREE.Mesh(new THREE.RingGeometry(4.6, 5.5, 48).rotateX(-Math.PI / 2).translate(0, 0.2, 0), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, depthWrite: false }));
      var disc = new THREE.Mesh(new THREE.CircleGeometry(4.6, 48).rotateX(-Math.PI / 2).translate(0, 0.19, 0), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.18, depthWrite: false }));
      g.add(beam); g.add(ring); g.add(disc); g.visible = false; scene.add(g);
      return { g: g, beam: beam, ring: ring };
    }
    return { pickup: marker('#ff6a3d'), drop: marker('#12d0bd'), way: marker('#f4d03f') };
  },
  updateMarkers: function (dt) {
    var m = this.markers, o = this.order, t = performance.now() / 1000;
    m.pickup.g.visible = !!(o && o.stage === 'pickup'); m.drop.g.visible = !!(o && o.stage === 'drop'); m.way.g.visible = !!(!o && this.waypoint);
    if (o) { var sp = o.stage === 'pickup' ? o.o.place.spot : o.o.home.spot, mk = o.stage === 'pickup' ? m.pickup : m.drop; mk.g.position.set(sp.x, groundY(sp.x, sp.z), sp.z); mk.ring.scale.setScalar(1 + 0.04 * Math.sin(t * 4)); mk.beam.material.uniforms.uT.value = t; }
    if (!o && this.waypoint) { m.way.g.position.set(this.waypoint.x, groundY(this.waypoint.x, this.waypoint.z), this.waypoint.z); m.way.beam.material.uniforms.uT.value = t; }
  },
  buildRouteMesh: function () {
    var g = this.routeMesh.geometry;
    if (!this.route) { g.setDrawRange(0, 0); return; }
    // the next ~220 m of the route as a ribbon on the ground
    var pts = [], acc = 0, R = this.route.pts;
    for (var i = 0; i < R.length; i++) { if (i) acc += Math.hypot(R[i][0] - R[i - 1][0], R[i][1] - R[i - 1][1]); pts.push(R[i]); if (acc > 220) break; }
    var out = { pos: [], uv: [], idx: [] };
    pts = pts.filter(function (p, i) { return !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.3; });
    if (pts.length < 2) { g.setDrawRange(0, 0); return; }
    ribbonInto(out, pts, 1.1, 0.24, true);
    var ng = accGeom(out);
    this.routeMesh.geometry.dispose(); this.routeMesh.geometry = ng;
  }
};
/* ---------- HUD, phone, map-first pause menu, title / game-over screens, input ---------- */
function $(id) { return document.getElementById(id); }
function money(v) { return '£' + v.toFixed(2); }
function mmss(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
function hhmm(h) { h = h % 24; var m = Math.floor((h % 1) * 60); return ('0' + Math.floor(h)).slice(-2) + ':' + ('0' + m).slice(-2); }
function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

var SETTINGS = (function () {
  var d = { camera: 'chase', volume: 0.8, units: 'mph', routeLine: true };
  try { var s = JSON.parse(localStorage.getItem('gizanosh.settings') || '{}'); Object.keys(s).forEach(function (k) { d[k] = s[k]; }); } catch (e) {}
  return d;
})();
function saveSettings() { try { localStorage.setItem('gizanosh.settings', JSON.stringify(SETTINGS)); } catch (e) {} }

/* ---------- input: keyboard, touch stick, gamepad ---------- */
var Input = {
  keys: {}, steer: 0, touch: { x: 0, y: 0, on: false, sprint: false }, pad: null, hopQ: false,
  init: function () {
    var self = this;
    addEventListener('keydown', function (e) {
      if (e.repeat) { if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); return; }
      self.keys[e.code] = true; Sound.unlock();
      if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
      UI.key(e.code);
    });
    addEventListener('keyup', function (e) { self.keys[e.code] = false; });
    addEventListener('blur', function () { self.keys = {}; });
    // touch stick: x steers, up pedals, down brakes
    var stick = $('stick'), base = $('stickBase'), knob = $('knob'), id = null, ox = 0, oy = 0;
    stick.addEventListener('pointerdown', function (e) { $('stickHint').style.display = 'none'; id = e.pointerId; ox = e.clientX; oy = e.clientY; base.style.display = 'block'; base.style.left = ox + 'px'; base.style.top = (oy - stick.getBoundingClientRect().top) + 'px'; self.touch.on = true; stick.setPointerCapture(id); Sound.unlock(); });
    stick.addEventListener('pointermove', function (e) {
      if (e.pointerId !== id) return;
      var dx = clamp((e.clientX - ox) / 55, -1, 1), dy = clamp((e.clientY - oy) / 55, -1, 1);
      self.touch.x = dx; self.touch.y = dy; knob.style.transform = 'translate(' + dx * 40 + 'px,' + dy * 40 + 'px)';
    });
    function up(e) { if (e.pointerId !== id) return; id = null; self.touch.on = false; self.touch.x = self.touch.y = 0; base.style.display = 'none'; knob.style.transform = ''; $('stickHint').style.display = ''; }
    stick.addEventListener('pointerup', up); stick.addEventListener('pointercancel', up);
    document.querySelectorAll('#tbtns button').forEach(function (b) {
      var k = b.dataset.k;
      b.addEventListener('pointerdown', function (e) {
        e.preventDefault(); Sound.unlock();
        if (k === 'sprint') { self.touch.sprint = true; b.classList.add('on'); }
        if (k === 'hop') self.hopQ = true;
        if (k === 'bell') UI.key('KeyH');
        if (k === 'act') UI.key('KeyE');
      });
      b.addEventListener('pointerup', function () { if (k === 'sprint') { self.touch.sprint = false; b.classList.remove('on'); } });
      b.addEventListener('pointercancel', function () { if (k === 'sprint') { self.touch.sprint = false; b.classList.remove('on'); } });
    });
  },
  apply: function (dt) {
    var k = this.keys, inp = BIKE.input;
    var right = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
    var pedal = k.KeyW || k.ArrowUp ? 1 : 0, brake = k.KeyS || k.ArrowDown ? 1 : 0, sprint = !!(k.ShiftLeft || k.ShiftRight);
    // keyboard steering ramps in and recentres quickly so it feels analogue
    this.steer += clamp(right - this.steer, -dt * (right ? 3.2 : 6), dt * (right ? 3.2 : 6));
    var steer = this.steer;
    if (this.touch.on) { steer = Math.sign(this.touch.x) * Math.pow(Math.abs(this.touch.x), 1.4); pedal = Math.max(pedal, clamp(-this.touch.y * 1.6, 0, 1)); brake = Math.max(brake, clamp(this.touch.y * 1.6, 0, 1)); }
    if (this.touch.sprint) { sprint = true; pedal = Math.max(pedal, 1); }
    var gp = navigator.getGamepads ? Array.prototype.filter.call(navigator.getGamepads(), Boolean)[0] : null;
    if (gp) {
      var ax = gp.axes[0] || 0; if (Math.abs(ax) > 0.12) steer = ax;
      var rt = gp.buttons[7] ? gp.buttons[7].value : 0, lt = gp.buttons[6] ? gp.buttons[6].value : 0;
      pedal = Math.max(pedal, rt); brake = Math.max(brake, lt); if (gp.buttons[2] && gp.buttons[2].pressed) sprint = true;
      var prev = this.padPrev || [];
      [[0, 'Space'], [1, 'KeyH'], [3, 'KeyE'], [9, 'Escape'], [8, 'KeyM'], [5, 'KeyC']].forEach(function (m) { var p = gp.buttons[m[0]] && gp.buttons[m[0]].pressed; if (p && !prev[m[0]]) UI.key(m[1]); });
      this.padPrev = gp.buttons.map(function (b) { return b.pressed; });
    }
    inp.steer = clamp(steer, -1, 1); inp.pedal = pedal; inp.brake = brake; inp.sprint = sprint;
    if (this.hopQ || k.Space) { inp.hop = true; this.hopQ = false; k.Space = false; }
  }
};

/* ---------- the satellite picture of the city for the maps: a top-down render made at load ---------- */
var SAT = { canvas: null, mpp: 1, x0: RECT[0], n1: RECT[3] };
function makeSatellite(renderer, scene) {
  var W = IS_TOUCH ? 1400 : 2400, wm = RECT[2] - RECT[0], hm = RECT[3] - RECT[1], H = Math.round(W * hm / wm);
  SAT.mpp = wm / W;
  var cam = new THREE.OrthographicCamera(-wm / 2, wm / 2, hm / 2, -hm / 2, 10, 2000);
  cam.up.set(0, 0, -1); cam.position.set((RECT[0] + RECT[2]) / 2, 900, -(RECT[1] + RECT[3]) / 2); cam.lookAt(cam.position.x, 0, cam.position.z);
  var rt = new THREE.WebGLRenderTarget(W, H);
  var fog = [scene.fog.near, scene.fog.far]; scene.fog.near = 1e5; scene.fog.far = 2e5;
  updateLOD(0, 0, true); WORLD.dynamic.forEach(function (o) { o.visible = false; });
  WORLD.sky.visible = false; WORLD.sun.position.set(1e5, 1e5, 1e5); WORLD.sun.target.position.set(1e5, 0, 1e5);
  setTimeOfDay(13.5, renderer, scene);
  var hemi = WORLD.hemi.intensity; WORLD.hemi.intensity = 0.85;
  renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.setRenderTarget(null);
  var buf = new Uint8Array(W * H * 4); renderer.readRenderTargetPixels(rt, 0, 0, W, H, buf); rt.dispose();
  var c = document.createElement('canvas'); c.width = W; c.height = H;
  var g = c.getContext('2d'), img = g.createImageData(W, H);
  for (var y = 0; y < H; y++) img.data.set(buf.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
  g.putImageData(img, 0, 0);
  // a touch of map styling: slight contrast lift and a cool tint
  g.globalCompositeOperation = 'multiply'; g.fillStyle = 'rgba(190,205,225,1)'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over';
  SAT.canvas = c; SAT.w = W; SAT.h = H;
  scene.fog.near = fog[0]; scene.fog.far = fog[1]; WORLD.sky.visible = true; WORLD.hemi.intensity = hemi;
  WORLD.dynamic.forEach(function (o) { o.visible = true; });
  // street names for the big map: one label per named street, on its longest straight piece
  var best = {};
  CITY.roads.forEach(function (r) {
    if (!r.nm || r.r < 0) return;
    for (var i = 0; i < r.n.length - 1; i++) {
      var a = nodeXZ(r.n[i]), b = nodeXZ(r.n[i + 1]), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!best[r.nm] || L > best[r.nm].L) best[r.nm] = { L: L, x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), rank: r.r };
    }
  });
  SAT.labels = Object.keys(best).filter(function (k) { return best[k].L > 35 && insidePlay(best[k].x, best[k].z, 10); }).map(function (k) { var b = best[k]; if (b.ang > Math.PI / 2) b.ang -= Math.PI; if (b.ang < -Math.PI / 2) b.ang += Math.PI; b.name = k; return b; });
}
function satXY(x, z) { return [(x - SAT.x0) / SAT.mpp, (SAT.n1 + z) / SAT.mpp]; }

var UI = {
  tab: 'map', map: { cx: 0, cz: 0, zoom: 0.7 }, hudT: 0, toastN: 0,
  init: function () {
    var self = this;
    if (IS_TOUCH) document.body.classList.add('touch');
    $('startBtn').onclick = function () { Sound.unlock(); self.startShift(); };
    $('titleSettings').onclick = function () { Sound.unlock(); self.openMenu('settings', true); };
    $('againBtn').onclick = function () { self.startShift(); };
    $('titleBtn').onclick = function () { self.toTitle(); };
    $('pauseBtn').onclick = function () { self.openMenu('map'); };
    document.querySelectorAll('#tabs button').forEach(function (b) { b.onclick = function () { Sound.play('click'); self.setTab(b.dataset.t); }; });
    $('fResume').onclick = function () { self.closeMenu(); };
    $('fPrev').onclick = function () { self.cycleTab(1); };
    $('fRestart').onclick = function () { self.startShift(); };
    $('fQuit').onclick = function () { self.toTitle(); };
    $('zin').onclick = function () { self.zoomMap(1.4); }; $('zout').onclick = function () { self.zoomMap(1 / 1.4); };
    $('zme').onclick = function () { self.map.cx = BIKE.x; self.map.cz = BIKE.z; self.drawBigMap(); };
    this.bindMap();
    $('best').textContent = Game.best > 0 ? 'Best shift: ' + money(Game.best) : '';
    $('unit').textContent = SETTINGS.units === 'mph' ? 'MPH' : 'KM/H';
    this.mini = $('minimap'); this.big = $('bigmap');
    addEventListener('resize', function () { self.scale(); });
    this.scale();
  },
  scale: function () {
    var s = clamp(Math.min(innerWidth / 1440, innerHeight / 900), 0.62, 1.5);
    if (innerWidth < 760) s = clamp(innerWidth / 560, 0.58, 1);
    document.documentElement.style.setProperty('--s', s.toFixed(3));
  },
  show: function (screen) {
    ['loading', 'title', 'hud', 'menu', 'over', 'touch'].forEach(function (id) { $(id).classList.add('hidden'); });
    if (screen === 'play') { $('hud').classList.remove('hidden'); if (IS_TOUCH) $('touch').classList.remove('hidden'); }
    else $(screen).classList.remove('hidden');
  },
  startShift: function () { this.show('play'); Game.start(); this.menuFromTitle = false; $('delivered').classList.add('hidden'); $('banner').classList.add('hidden'); },
  toTitle: function () { Game.state = 'title'; $('best').textContent = Game.best > 0 ? 'Best shift: ' + money(Game.best) : ''; this.show('title'); },
  key: function (code) {
    var menuOpen = !$('menu').classList.contains('hidden');
    if (menuOpen) {
      if (code === 'Escape' || code === 'KeyP' || (code === 'KeyM' && this.tab === 'map')) this.closeMenu();
      else if (code === 'KeyQ') this.cycleTab(-1); else if (code === 'KeyE') this.cycleTab(1);
      else if (code === 'KeyR' && !this.menuFromTitle) this.startShift();
      return;
    }
    if (Game.state !== 'play') { if (Game.state === 'title' && (code === 'Enter' || code === 'Space')) this.startShift(); return; }
    if (code === 'Escape' || code === 'KeyP') this.openMenu('map');
    else if (code === 'KeyM') this.openMenu('map');
    else if (code === 'KeyE') Game.accept();
    else if (code === 'KeyX') Game.decline();
    else if (code === 'KeyC') { SETTINGS.camera = SETTINGS.camera === 'chase' ? 'first' : 'chase'; CAM.mode = SETTINGS.camera; CAM.snap = true; saveSettings(); }
    else if (code === 'KeyH' || code === 'KeyB') { Sound.play('bell'); Peds.bell(BIKE.x, BIKE.z, BIKE.yaw); }
  },

  /* ---------- notifications ---------- */
  toast: function (title, sub, kind) {
    var t = document.createElement('div'); t.className = 'toast ' + (kind || '');
    t.innerHTML = '<b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '');
    var box = $('toasts'); box.appendChild(t); while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(function () { t.style.transition = 'opacity .4s'; t.style.opacity = 0; setTimeout(function () { t.remove(); }, 450); }, kind === 'big' ? 2600 : 2200);
  },
  banner: function (title, sub) {
    var b = $('banner'); b.querySelector('b').textContent = title; b.querySelector('small').textContent = sub || '';
    b.classList.remove('hidden'); b.querySelector('b').style.animation = 'none'; void b.offsetWidth; b.querySelector('b').style.animation = '';
    clearTimeout(this.bannerT); this.bannerT = setTimeout(function () { b.classList.add('hidden'); }, 1700);
  },
  delivered: function (stars, pay, tip, bonus, notes) {
    var d = $('delivered'), s = '';
    for (var i = 1; i <= 5; i++) s += i <= stars ? '★' : '<span class="off">★</span>';
    d.innerHTML = '<div class="h">Delivered</div><div class="stars">' + s + '</div><div class="money">+' + money(pay) + (tip ? ' &nbsp; +' + money(tip) + ' tip' : '') + ' &nbsp; <span style="color:var(--sun3)">+' + bonus + 's</span></div>' +
      (notes.length ? '<div class="notes">' + esc(notes.join(' · ')) + '</div>' : '<div class="notes">Perfect delivery</div>');
    d.classList.remove('hidden'); $('cash').classList.add('gain');
    clearTimeout(this.delT); this.delT = setTimeout(function () { d.classList.add('hidden'); $('cash').classList.remove('gain'); }, 3200);
  },
  gameOver: function () {
    var deact = Game.overWhy === 'rating';
    $('overH').textContent = deact ? 'Deactivated' : 'Shift over';
    $('overWhy').textContent = deact ? 'Your rating fell below 4.3' : 'The shift clock ran out';
    $('overBest').classList.toggle('hidden', !Game.newBest);
    $('overGrid').innerHTML = this.statTiles();
    this.show('over');
  },
  statTiles: function () {
    var avg = Game.log.length ? Game.log.reduce(function (s, l) { return s + l.stars; }, 0) / Game.log.length : 0;
    var spd = SETTINGS.units === 'mph' ? Game.topSpeed * 2.237 : Game.topSpeed * 3.6;
    return [[money(Game.earned), 'Earned this shift'], [Game.deliveries, 'Deliveries'], [Game.rating().toFixed(2) + ' ★', 'Courier rating'], [avg ? avg.toFixed(1) + ' ★' : '–', 'Average this shift'],
      [(Game.distance / 1000).toFixed(2) + ' km', 'Distance ridden'], [Math.round(spd) + ' ' + (SETTINGS.units === 'mph' ? 'mph' : 'km/h'), 'Top speed'], [Game.crashes, 'Crashes'], [mmss(Game.shiftTime), 'Time on shift'], [money(Game.best), 'Best shift']]
      .map(function (t) { return '<div class="card stat"><div class="v">' + t[0] + '</div><div class="k">' + t[1] + '</div></div>'; }).join('');
  },

  /* ---------- per-frame HUD ---------- */
  hud: function (dt) {
    this.hudT -= dt; if (this.hudT > 0) return; this.hudT = 0.1;
    $('cash').textContent = money(Game.cash);
    $('timer').textContent = mmss(Game.timer); $('timerRow').classList.toggle('low', Game.timer < 20);
    var r = Game.rating(); $('rating').textContent = r.toFixed(2); $('ratingRow').classList.toggle('warn', r < 4.55);
    $('clock').textContent = hhmm(Game.hour);
    var v = Math.abs(BIKE.v) * (SETTINGS.units === 'mph' ? 2.237 : 3.6); $('spd').textContent = Math.round(v);
    $('barSta').firstChild.style.width = (BIKE.stamina * 100) + '%';
    var o = Game.order, carrying = o && o.stage === 'drop';
    $('barFood').firstChild.style.width = (carrying ? o.cond : 0) + '%'; $('barTemp').firstChild.style.width = (carrying ? o.temp : 0) + '%';
    // objective line
    var obj = '', dist = Game.route ? Math.round(Game.route.len / 10) * 10 + ' m' : '';
    if (o && o.stage === 'pickup') obj = 'Collect <span class="o">' + esc(o.o.item) + '</span> from <span class="o">' + esc(o.o.place.name) + '</span> <span class="dist">' + dist + '</span>';
    else if (o) obj = 'Deliver to <span class="t">' + esc(o.o.home.num + ' ' + o.o.home.street) + '</span> for ' + esc(o.o.customer) + ' <span class="dist">' + dist + ' · ' + mmss(Math.max(0, o.o.eta - o.t)) + ' left</span>';
    else if (Game.offer) obj = 'New order on your phone — <span class="y">' + (IS_TOUCH ? 'tap ACCEPT' : 'press E') + '</span>';
    else obj = Game.waypoint ? 'Riding to your <span class="y">waypoint</span> <span class="dist">' + dist + '</span>' : 'Waiting for orders…';
    if (o && o.wait > 0) obj += '<div id="collect"><i style="width:' + Math.min(100, o.wait / (o.stage === 'pickup' ? 1.6 : 1.2) * 100) + '%"></i></div>';
    if (o && o.wait === 0 && Game.route && Game.route.len < 30 && Math.abs(BIKE.v) >= 2.2) obj += '<div class="dist" style="margin-top:4px">Slow down in the ring</div>';
    if (obj !== this.lastObj) { $('objective').innerHTML = obj; this.lastObj = obj; }
    // phone offer
    var ph = $('phone');
    if (Game.offer && !o) {
      var of = Game.offer;
      if (this.phoneFor !== of) {
        this.phoneFor = of; ph.classList.remove('hidden');
        ph.innerHTML = '<header><span><span class="gn">GN</span>New order</span><span>' + of.km.toFixed(1) + ' km</span></header><div class="exp"><i></i></div><div class="body">' +
          '<div class="pay">' + money(of.pay) + '</div><div class="tags">' + (of.surge ? '<span>BUSY ×</span>' : '') + (of.night ? '<span>NIGHT +20%</span>' : '') + '<span>' + mmss(of.eta) + ' ETA</span></div>' +
          '<div class="row"><b>' + esc(of.place.name) + '</b> <span class="muted">· ' + Math.round(of.pickupLen / 10) * 10 + ' m away</span></div>' +
          '<div class="row">' + esc(of.item) + '</div><div class="row muted">to ' + esc(of.home.num + ' ' + of.home.street) + ' · ' + Math.round(of.dropLen / 10) * 10 + ' m</div>' +
          '<div class="acts"><button class="no">' + (IS_TOUCH ? 'Decline' : 'X · Decline') + '</button><button class="yes">' + (IS_TOUCH ? 'Accept' : 'E · Accept') + '</button></div></div>';
        ph.querySelector('.yes').onpointerdown = function (e) { e.stopPropagation(); Game.accept(); };
        ph.querySelector('.no').onpointerdown = function (e) { e.stopPropagation(); Game.decline(); };
      }
      ph.querySelector('.exp i').style.width = (of.expires / 16 * 100) + '%';
    } else if (this.phoneFor) { this.phoneFor = null; ph.classList.add('hidden'); }
    var act = document.querySelector('#tbtns [data-k="act"]'); if (act) act.style.visibility = Game.offer && !o ? 'visible' : 'hidden';
    // first-shift tips
    var help = $('help'), tip = '';
    if (Game.shiftTime < 14 && !IS_TOUCH) tip = '<kbd>W</kbd> pedal, <kbd>A</kbd>/<kbd>D</kbd> lean and steer, <kbd>S</kbd> brake. <kbd>Shift</kbd> sprints, <kbd>Space</kbd> hops kerbs.';
    else if (Game.deliveries === 0 && o && o.stage === 'pickup' && !IS_TOUCH) tip = 'Follow the orange line. Stop inside the ring to collect.';
    help.classList.toggle('hidden', !tip); if (tip && help.innerHTML !== tip) help.innerHTML = tip;
    this.drawMinimap();
  },

  /* ---------- minimap: heading-up, satellite view, route and blips ---------- */
  drawMinimap: function () {
    var c = this.mini, dpr = Math.min(2, devicePixelRatio || 1), W = c.clientWidth * dpr, H = c.clientHeight * dpr;
    if (!W || !SAT.canvas) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    var g = c.getContext('2d'), p = satXY(BIKE.x, BIKE.z), mpp = SAT.mpp;
    var range = 110 + Math.abs(BIKE.v) * 6, zoom = (W / 2) / (range / mpp); // canvas px per sat px
    var rot = -Math.PI / 2 - Math.atan2(Math.cos(BIKE.yaw), Math.sin(BIKE.yaw));
    var cx = W / 2, cy = H * 0.62;
    g.save(); g.fillStyle = '#1a2026'; g.fillRect(0, 0, W, H);
    g.translate(cx, cy); g.rotate(rot); g.scale(zoom, zoom); g.translate(-p[0], -p[1]);
    g.imageSmoothingEnabled = true; g.drawImage(SAT.canvas, 0, 0);
    if (Game.route) this.pathOnMap(g, Game.route.pts, 5 * dpr / zoom, Game.order && Game.order.stage === 'drop' ? '#12d0bd' : Game.order ? '#ff6a3d' : '#f4d03f');
    g.restore();
    // blips, clamped to the frame edge when off-screen
    var self = this;
    function blip(x, z, col) {
      var q = satXY(x, z), dx = (q[0] - p[0]) * zoom, dy = (q[1] - p[1]) * zoom, cr = Math.cos(rot), sr = Math.sin(rot);
      var sx = cx + dx * cr - dy * sr, sy = cy + dx * sr + dy * cr, m = 10 * dpr;
      var ex = clamp(sx, m, W - m), ey = clamp(sy, m, H - m), edge = ex !== sx || ey !== sy;
      g.beginPath(); g.arc(ex, ey, (edge ? 6 : 8) * dpr, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 2 * dpr; g.strokeStyle = '#fff'; g.stroke();
    }
    var o = Game.order;
    if (o) { var t = o.stage === 'pickup' ? o.o.place.spot : o.o.home.spot; blip(t.x, t.z, o.stage === 'pickup' ? '#ff6a3d' : '#12d0bd'); }
    else if (Game.waypoint) blip(Game.waypoint.x, Game.waypoint.z, '#f4d03f');
    // player arrow
    g.save(); g.translate(cx, cy); g.beginPath(); g.moveTo(0, -11 * dpr); g.lineTo(7 * dpr, 8 * dpr); g.lineTo(0, 4 * dpr); g.lineTo(-7 * dpr, 8 * dpr); g.closePath();
    g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#ff6a3d'; g.lineWidth = 2 * dpr; g.stroke(); g.restore();
    // north tick
    var nx = cx + Math.sin(-rot) * 0 - Math.cos(rot - Math.PI / 2) * 0, nd = Math.min(W, H) * 0.42;
    var na = rot - Math.PI / 2; g.font = '700 ' + 12 * dpr + 'px "Barlow Condensed", sans-serif'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('N', clamp(cx + Math.cos(na) * nd * 1.6, 10 * dpr, W - 10 * dpr), clamp(cy + Math.sin(na) * nd * 1.6, 10 * dpr, H - 10 * dpr));
  },
  pathOnMap: function (g, pts, w, col) {
    g.beginPath(); pts.forEach(function (pt, i) { var q = satXY(pt[0], pt[1]); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); });
    g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = w * 1.8; g.stroke(); g.strokeStyle = col; g.lineWidth = w; g.stroke();
  },

  /* ---------- pause menu ---------- */
  openMenu: function (tab, fromTitle) {
    this.menuFromTitle = !!fromTitle;
    if (!fromTitle && Game.state !== 'play') return;
    $('menu').classList.remove('hidden'); $('touch').classList.add('hidden');
    if (fromTitle) $('title').classList.add('hidden');
    Game.paused = true; Sound.duck(true); Sound.play('menu');
    this.map.cx = BIKE.x; this.map.cz = BIKE.z;
    document.querySelectorAll('#menu footer button').forEach(function (b) { b.style.display = fromTitle && (b.id === 'fRestart' || b.id === 'fQuit') ? 'none' : ''; });
    this.setTab(tab || 'map');
  },
  closeMenu: function () {
    $('menu').classList.add('hidden'); Game.paused = false; Sound.duck(false);
    if (this.menuFromTitle) { this.menuFromTitle = false; this.show('title'); return; }
    if (IS_TOUCH && Game.state === 'play') $('touch').classList.remove('hidden');
  },
  cycleTab: function (d) { var t = ['map', 'brief', 'progress', 'upgrades', 'settings'], i = t.indexOf(this.tab); this.setTab(t[(i + d + t.length) % t.length]); Sound.play('click'); },
  setTab: function (t) {
    this.tab = t;
    document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.t === t); });
    document.querySelectorAll('.page').forEach(function (p) { p.classList.toggle('on', p.dataset.p === t); });
    $('meCash').textContent = money(Game.cash); $('meMeta').textContent = '★ ' + Game.rating().toFixed(2) + ' · ' + hhmm(Game.hour) + ' · ' + mmss(Game.timer) + ' left';
    if (t === 'map') { this.mapObjective(); this.drawBigMap(); }
    if (t === 'brief') this.renderBrief();
    if (t === 'progress') $('progGrid').innerHTML = this.statTiles();
    if (t === 'upgrades') this.renderUpgrades();
    if (t === 'settings') this.renderSettings();
  },
  mapObjective: function () {
    var o = Game.order;
    $('mapObj').textContent = o ? (o.stage === 'pickup' ? 'Collect: ' + o.o.place.name : 'Deliver: ' + o.o.home.num + ' ' + o.o.home.street) : Game.waypoint ? 'Waypoint set' : 'No order';
    $('mapObjSub').textContent = o ? o.o.item + ' for ' + o.o.customer + ' · ' + money(o.o.pay) : 'Offers arrive on your phone. Set a waypoint to head somewhere busy.';
  },
  renderBrief: function () {
    var o = Game.order, h = '';
    if (o) {
      var of = o.o;
      h += '<div class="card"><h3>Current order</h3><div class="big">' + esc(of.item) + '</div><p>From <b>' + esc(of.place.name) + '</b>' + (of.place.street ? ', ' + esc(of.place.street) : '') + '<br>To <b>' + esc(of.home.num + ' ' + of.home.street) + '</b> for ' + esc(of.customer) + '</p></div>';
      h += '<div class="card"><h3>Status</h3><p>' + (o.stage === 'pickup' ? 'Heading to the restaurant' : 'Food on board') + '<br>Time ' + mmss(o.t) + ' of ' + mmss(of.eta) + ' ETA<br>Food condition ' + Math.round(o.cond) + '% · heat ' + Math.round(o.temp) + '%<br>Pay ' + money(of.pay) + (of.surge ? ' (busy bonus)' : '') + '</p></div>';
    } else h += '<div class="card"><h3>Current order</h3><div class="big">None</div><p>Ride toward the restaurants on Bruntsfield Place, Marchmont Road and Clerk Street. Offers pop up on your phone.</p></div>';
    h += '<div class="card"><h3>How pay and rating work</h3><p>Pay = base fare + distance, more at night and when busy. Customers rate you on time, food condition and heat. Five stars earn tips. Keep your rating above 4.3 or you are deactivated. Every delivery adds time to the shift clock; beating the ETA adds more.</p></div>';
    $('briefMain').innerHTML = h;
    var l = '<div class="card"><h3>Shift log</h3>' + (Game.log.length ? '<table class="log">' + Game.log.slice(0, 12).map(function (x) {
      return '<tr><td>' + esc(x.place) + '<br><span style="color:var(--mute)">' + esc(x.to) + '</span></td><td class="r">' + '★'.repeat(x.stars) + '<br>' + money(x.pay + x.tip) + '</td></tr>';
    }).join('') + '</table>' : '<p>No deliveries yet.</p>') + '</div>';
    $('briefLog').innerHTML = l;
  },
  renderUpgrades: function () {
    var self = this;
    $('upGrid').innerHTML = UPGRADES.map(function (u) {
      var lvl = BIKE.up[u.id], max = u.prices.length, price = u.prices[lvl], pips = '';
      for (var i = 0; i < max; i++) pips += '<i class="' + (i < lvl ? 'on' : '') + '"></i>';
      var btn = lvl >= max ? '<button disabled>Maxed</button>' : '<button data-u="' + u.id + '"' + (Game.cash < price || self.menuFromTitle ? ' disabled' : '') + '>Buy ' + money(price) + '</button>';
      return '<div class="card up"><h3>' + esc(u.name) + '</h3><div class="pips">' + pips + '</div><p style="margin:0">' + esc(u.desc) + '</p><div class="fx">' + esc(u.fx) + '</div>' + btn + '</div>';
    }).join('');
    document.querySelectorAll('#upGrid button[data-u]').forEach(function (b) { b.onclick = function () { if (Game.buy(b.dataset.u)) { self.renderUpgrades(); $('meCash').textContent = money(Game.cash); } }; });
  },
  renderSettings: function () {
    var self = this;
    function seg(key, opts, cur) { return '<span class="seg" data-key="' + key + '">' + opts.map(function (o) { return '<button data-v="' + o[0] + '" class="' + (String(cur) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>'; }).join('') + '</span>'; }
    $('setCard').innerHTML = '<h3>Settings</h3>' +
      '<div class="setrow">Graphics quality ' + seg('quality', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High']], localStorage.getItem('gizanosh.quality') || 'auto') + '</div>' +
      '<div class="setrow">Camera ' + seg('camera', [['chase', 'Chase'], ['first', 'Helmet']], SETTINGS.camera) + '</div>' +
      '<div class="setrow">Speed units ' + seg('units', [['mph', 'mph'], ['kmh', 'km/h']], SETTINGS.units) + '</div>' +
      '<div class="setrow">Route line on the road ' + seg('routeLine', [['true', 'On'], ['false', 'Off']], SETTINGS.routeLine) + '</div>' +
      '<div class="setrow">Volume <input type="range" min="0" max="1" step="0.05" value="' + SETTINGS.volume + '" id="vol"></div>' +
      '<p id="qnote" style="color:var(--mute);margin:8px 0 0">Quality changes apply after the page reloads.</p>';
    document.querySelectorAll('#setCard .seg').forEach(function (s) {
      s.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () {
          var k = s.dataset.key, v = b.dataset.v;
          if (k === 'quality') { try { localStorage.setItem('gizanosh.quality', v); } catch (e) {} $('qnote').innerHTML = 'Saved. <a href="#" style="color:var(--sun2)" onclick="location.reload();return false">Reload now</a> to apply.'; }
          else { SETTINGS[k] = v === 'true' ? true : v === 'false' ? false : v; saveSettings(); }
          if (k === 'camera') { CAM.mode = SETTINGS.camera; CAM.snap = true; }
          if (k === 'units') $('unit').textContent = SETTINGS.units === 'mph' ? 'MPH' : 'KM/H';
          if (k === 'routeLine') Game.routeMesh.visible = SETTINGS.routeLine;
          s.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); }); Sound.play('click');
        };
      });
    });
    $('vol').oninput = function () { SETTINGS.volume = +this.value; Sound.setVolume(SETTINGS.volume); saveSettings(); };
  },

  /* ---------- the big map ---------- */
  bindMap: function () {
    var self = this, wrap = $('mapWrap'), ptrs = new Map(), moved = 0, pinch0 = 0, zoom0 = 1;
    wrap.addEventListener('pointerdown', function (e) { ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; wrap.setPointerCapture(e.pointerId); if (ptrs.size === 2) { var a = Array.from(ptrs.values()); pinch0 = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); zoom0 = self.map.zoom; } });
    wrap.addEventListener('pointermove', function (e) {
      if (!ptrs.has(e.pointerId)) return;
      var prev = ptrs.get(e.pointerId), dx = e.clientX - prev[0], dy = e.clientY - prev[1]; ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2) { var a = Array.from(ptrs.values()), d = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); self.map.zoom = clamp(zoom0 * d / pinch0, 0.12, 4); moved += 10; }
      else { moved += Math.abs(dx) + Math.abs(dy); self.map.cx -= dx / self.map.zoom; self.map.cz -= dy / self.map.zoom; }
      self.drawBigMap();
    });
    function up(e) {
      if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
      if (moved < 6 && ptrs.size === 0 && !self.menuFromTitle && Game.state === 'play') { // a click: set or clear the waypoint
        var r = wrap.getBoundingClientRect(), x = self.map.cx + (e.clientX - r.left - r.width / 2) / self.map.zoom, z = self.map.cz + (e.clientY - r.top - r.height / 2) / self.map.zoom;
        if (Game.waypoint && dist2(x, z, Game.waypoint.x, Game.waypoint.z) < Math.pow(14 / self.map.zoom, 2)) Game.waypoint = null;
        else if (insidePlay(x, z, 5)) { var s = kerbsideSpot(x, z); Game.waypoint = { x: s.x, z: s.z }; Game.routeT = 0; }
        Sound.play('click'); self.mapObjective(); self.drawBigMap();
      }
    }
    wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);
    wrap.addEventListener('wheel', function (e) { e.preventDefault(); self.zoomMap(e.deltaY < 0 ? 1.18 : 1 / 1.18); }, { passive: false });
  },
  zoomMap: function (f) { this.map.zoom = clamp(this.map.zoom * f, 0.12, 4); this.drawBigMap(); },
  drawBigMap: function () {
    var c = this.big, dpr = Math.min(2, devicePixelRatio || 1), W = c.clientWidth * dpr, H = c.clientHeight * dpr;
    if (!W || !SAT.canvas) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    var g = c.getContext('2d'), z = this.map.zoom * dpr; // canvas px per metre
    g.fillStyle = '#0f1317'; g.fillRect(0, 0, W, H);
    g.save(); g.translate(W / 2, H / 2); g.scale(z * SAT.mpp, z * SAT.mpp);
    var p0 = satXY(this.map.cx, this.map.cz); g.translate(-p0[0], -p0[1]);
    g.drawImage(SAT.canvas, 0, 0);
    if (Game.route) this.pathOnMap(g, Game.route.pts, 6 * dpr / (z * SAT.mpp), Game.order && Game.order.stage === 'drop' ? '#12d0bd' : Game.order ? '#ff6a3d' : '#f4d03f');
    g.restore();
    var self = this;
    function at(x, zz) { return [W / 2 + (x - self.map.cx) * z, H / 2 + (zz - self.map.cz) * z]; }
    // street names
    if (this.map.zoom > 0.45) {
      g.font = '600 ' + Math.round(12 * dpr) + 'px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      var placed = [];
      SAT.labels.slice().sort(function (a, b) { return b.rank - a.rank || b.L - a.L; }).forEach(function (l) {
        if (l.rank < 1 && self.map.zoom < 0.9) return;
        var q = at(l.x, l.z); if (q[0] < -50 || q[1] < -20 || q[0] > W + 50 || q[1] > H + 20) return;
        var room = (l.name.length * 3.6 + 16) * dpr; // labels never overlap: skip one that lands on another
        if (placed.some(function (p) { return Math.hypot(p[0] - q[0], p[1] - q[1]) < Math.max(room, p[2]); })) return;
        placed.push([q[0], q[1], room]);
        g.save(); g.translate(q[0], q[1]); g.rotate(l.ang); g.lineWidth = 3 * dpr; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(l.name.toUpperCase(), 0, 0); g.fillStyle = '#f5f1ea'; g.fillText(l.name.toUpperCase(), 0, 0); g.restore();
      });
    }
    // restaurants
    if (this.map.zoom > 0.3) PLACES.forEach(function (pl) { var q = at(pl.x, pl.z); g.beginPath(); g.arc(q[0], q[1], 2.6 * dpr, 0, 7); g.fillStyle = '#ffb08a'; g.fill(); });
    function pin(x, zz, col, label) {
      var q = at(x, zz); g.beginPath(); g.arc(q[0], q[1], 9 * dpr, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 2.5 * dpr; g.strokeStyle = '#fff'; g.stroke();
      if (label) { g.font = '800 ' + Math.round(15 * dpr) + 'px "Barlow Condensed", sans-serif'; g.textAlign = 'left'; g.lineWidth = 4 * dpr; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(label.toUpperCase(), q[0] + 13 * dpr, q[1]); g.fillStyle = '#fff'; g.fillText(label.toUpperCase(), q[0] + 13 * dpr, q[1]); }
    }
    var o = Game.order;
    if (o) { pin(o.o.place.spot.x, o.o.place.spot.z, '#ff6a3d', o.o.place.name); pin(o.o.home.spot.x, o.o.home.spot.z, '#12d0bd', o.o.home.num + ' ' + o.o.home.street); }
    if (Game.waypoint) pin(Game.waypoint.x, Game.waypoint.z, '#f4d03f', 'Waypoint');
    var me = at(BIKE.x, BIKE.z);
    g.save(); g.translate(me[0], me[1]); g.rotate(Math.atan2(Math.cos(BIKE.yaw), Math.sin(BIKE.yaw)) + Math.PI / 2);
    g.beginPath(); g.moveTo(0, -14 * dpr); g.lineTo(9 * dpr, 10 * dpr); g.lineTo(0, 5 * dpr); g.lineTo(-9 * dpr, 10 * dpr); g.closePath();
    g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#ff6a3d'; g.lineWidth = 2.5 * dpr; g.stroke(); g.restore();
    // scale bar
    var m100 = 100 * z; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(14 * dpr, H - 34 * dpr, m100 + 16 * dpr, 22 * dpr);
    g.fillStyle = '#fff'; g.fillRect(22 * dpr, H - 20 * dpr, m100, 3 * dpr); g.font = '700 ' + Math.round(12 * dpr) + 'px "Barlow Condensed", sans-serif'; g.textAlign = 'left'; g.fillText('100 M', 22 * dpr, H - 27 * dpr);
  }
};
/* ---------- sound: everything synthesised with WebAudio, no audio files ---------- */
var Sound = {
  ctx: null, ok: false, vol: 1, tickPhase: 0, birdT: 3,
  unlock: function () {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    var c = this.ctx = new AC();
    this.master = c.createGain(); this.master.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.amb = c.createGain(); this.amb.connect(this.master);
    this.setVolume(SETTINGS.volume);
    var len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0), last = 0;
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
    var bb = c.createBuffer(1, len, c.sampleRate), b = bb.getChannelData(0);
    for (i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    this.brown = bb;
    // continuous beds: wind past the ears, tyre roar, city hum, a nearby engine
    this.wind = this.loop(this.noise, 'bandpass', 500, 0); this.tyre = this.loop(this.noise, 'lowpass', 500, 0); this.city = this.loop(this.brown, 'lowpass', 260, 0.16);
    var eo = c.createOscillator(); eo.type = 'sawtooth'; eo.frequency.value = 42; var ef = c.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 220;
    var eg = c.createGain(); eg.gain.value = 0; eo.connect(ef); ef.connect(eg); eg.connect(this.amb); eo.start(); this.engine = { o: eo, g: eg };
    this.ok = true;
  },
  loop: function (buf, type, f, g) {
    var c = this.ctx, s = c.createBufferSource(); s.buffer = buf; s.loop = true;
    var fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = 0.7;
    var gn = c.createGain(); gn.gain.value = g; s.connect(fl); fl.connect(gn); gn.connect(this.amb); s.start();
    return { f: fl, g: gn };
  },
  setVolume: function (v) { this.vol = v; if (this.master) this.master.gain.value = v * 0.8; },
  duck: function (on) { if (this.amb) this.amb.gain.setTargetAtTime(on ? 0.15 : 1, this.ctx.currentTime, 0.1); },
  tone: function (type, f0, f1, t0, dur, g, dest) {
    var c = this.ctx, o = c.createOscillator(), gn = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t0); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    gn.gain.setValueAtTime(0.0001, t0); gn.gain.exponentialRampToValueAtTime(g, t0 + 0.008); gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(gn); gn.connect(dest || this.sfx); o.start(t0); o.stop(t0 + dur + 0.05);
  },
  burst: function (type, f, q, t0, dur, g) {
    var c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    var fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    var gn = c.createGain(); gn.gain.setValueAtTime(g, t0); gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(fl); fl.connect(gn); gn.connect(this.sfx); s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  },
  play: function (name, k) {
    if (!this.ok) return;
    var t = this.ctx.currentTime, self = this; k = k === undefined ? 1 : k;
    switch (name) {
      case 'bell': [0, 0.16].forEach(function (d) { self.tone('sine', 3150, 3150, t + d, 0.9, 0.18); self.tone('sine', 4220, 4220, t + d, 0.6, 0.08); self.tone('triangle', 6800, 6800, t + d, 0.15, 0.03); }); break;
      case 'horn': var hg = 0.12 * clamp(k, 0.15, 1); this.tone('sawtooth', 392, 388, t, 0.45, hg); this.tone('sawtooth', 494, 490, t, 0.45, hg * 0.8); break;
      case 'crash': this.burst('lowpass', 1800, 0.5, t, 0.5, 0.6); this.tone('sine', 110, 40, t, 0.35, 0.7); [0.05, 0.12, 0.2, 0.31].forEach(function (d, i) { self.burst('bandpass', 2400 + i * 900, 8, t + d, 0.12, 0.25); }); break;
      case 'thud': this.tone('sine', 95, 50, t, 0.18, 0.35 * clamp(k / 4, 0.3, 1)); this.burst('lowpass', 600, 0.7, t, 0.12, 0.2); break;
      case 'kerb': this.tone('sine', 120, 60, t, 0.12, 0.3); this.burst('bandpass', 1500, 3, t + 0.02, 0.08, 0.18); break;
      case 'hop': this.burst('highpass', 1500, 0.7, t, 0.15, 0.05); break;
      case 'land': this.tone('sine', 80, 45, t, 0.15, 0.3); this.burst('bandpass', 1800, 4, t, 0.06, 0.12); break;
      case 'cash': this.tone('square', 1318, 1318, t, 0.08, 0.05); this.tone('square', 1760, 1760, t + 0.08, 0.35, 0.05); this.burst('highpass', 6000, 0.7, t + 0.06, 0.3, 0.08); break;
      case 'pickup': this.tone('triangle', 660, 660, t, 0.12, 0.15); this.tone('triangle', 990, 990, t + 0.1, 0.25, 0.15); break;
      case 'accept': this.tone('sine', 880, 1320, t, 0.18, 0.18); break;
      case 'offer': [1047, 1319, 1568].forEach(function (f, i) { self.tone('sine', f, f, t + i * 0.09, 0.22, 0.14); }); break;
      case 'click': this.tone('square', 1400, 1400, t, 0.025, 0.04); break;
      case 'menu': this.burst('lowpass', 900, 1, t, 0.25, 0.1); break;
      case 'error': this.tone('square', 150, 140, t, 0.2, 0.06); break;
      case 'over': [523, 440, 349, 262].forEach(function (f, i) { self.tone('triangle', f, f, t + i * 0.16, 0.3, 0.14); }); break;
      case 'oof': this.tone('sawtooth', 210, 130, t, 0.22, 0.08); this.burst('bandpass', 700, 2, t, 0.18, 0.12); break;
    }
  },
  update: function (dt, bike, paused) {
    if (!this.ok) return;
    var c = this.ctx, t = c.currentTime, v = paused ? 0 : Math.abs(bike.v), s = surfAt(bike.x, bike.z), air = bike.airborne;
    this.wind.g.gain.setTargetAtTime(Math.min(0.35, Math.pow(v / 11, 2) * 0.35), t, 0.1); this.wind.f.frequency.setTargetAtTime(350 + v * 45, t, 0.1);
    var tyreG = air ? 0 : Math.min(0.22, v / 12 * (s === SURF.GRASS ? 0.35 : s === SURF.PATH ? 0.24 : s === SURF.PAVE ? 0.2 : 0.12));
    this.tyre.g.gain.setTargetAtTime(tyreG, t, 0.06); this.tyre.f.frequency.setTargetAtTime(s === SURF.GRASS ? 1800 : s === SURF.PAVE ? 900 : 500, t, 0.1);
    this.city.g.gain.setTargetAtTime(0.13 - 0.05 * (WORLD.night || 0), t, 0.5);
    // freewheel ticking while coasting
    if (!paused && v > 0.6 && bike.input.pedal === 0 && !bike.crashed) {
      this.tickPhase += dt * v * 5;
      if (this.tickPhase > 1) { this.tickPhase -= 1; this.burst('highpass', 5200, 1, t, 0.012, 0.05); }
    }
    // nearest moving vehicle sets the engine drone
    var best = 1e9, bv = 0;
    if (!paused) Traffic.list.forEach(function (a) { if (!a.e || a.kind === 'cyclist') return; var d = dist2(a.x, a.z, bike.x, bike.z); if (d < best) { best = d; bv = a.v + (a.kind === 'bus' ? -2 : 0); } });
    var dd = Math.sqrt(best), eg = clamp(1 - dd / 45, 0, 1);
    this.engine.g.gain.setTargetAtTime(eg * eg * 0.22, t, 0.15); this.engine.o.frequency.setTargetAtTime(38 + bv * 4.5, t, 0.2);
    // blackbirds and gulls over the Meadows in the evening
    this.birdT -= dt;
    if (!paused && this.birdT <= 0) {
      this.birdT = 2 + Math.random() * 6;
      if ((WORLD.night || 0) < 0.6 && (s === SURF.GRASS || s === SURF.PATH || Math.random() < 0.3)) {
        var f = 2200 + Math.random() * 1600, self = this;
        for (var i = 0; i < 3 + Math.floor(Math.random() * 4); i++) self.tone('sine', f * (0.9 + Math.random() * 0.3), f * (0.8 + Math.random() * 0.5), t + i * 0.11, 0.09, 0.025);
      } else if (Math.random() < 0.3) this.tone('sawtooth', 900, 620, t, 0.35, 0.012); // a distant gull
    }
  }
};
/* ---------- boot and main loop ---------- */
var renderer, scene, camera, courier, clock = { last: 0 }, perf = { acc: 0, n: 0, scale: 1, t: 0 };

function step(msg, pct, fn) {
  return function () {
    return new Promise(function (res, rej) {
      $('loadmsg').textContent = msg; $('loadbar').firstChild.style.width = pct + '%';
      setTimeout(function () { try { var t = performance.now(); fn(); (window.__boot = window.__boot || []).push(msg + ' ' + Math.round(performance.now() - t)); res(); } catch (e) { rej(e); } }, 30); // let the bar paint between heavy steps
    });
  };
}

function boot() {
  UI.scale();
  var steps = [
    step('Starting the renderer', 4, function () {
      renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: Q.aa, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.dpr)); renderer.setSize(innerWidth, innerHeight);
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.15, Q.fogFar + 80); // nothing past the fog is drawn
    }),
    step('Surveying the streets', 12, function () { buildSurface(); }),
    step('Raising the tenements', 22, function () { scene = buildWorld(renderer); }),
    step('Parking the cars', 62, function () { Traffic.init(scene); }),
    step('Filling the pavements', 70, function () { Peds.init(scene); }),
    step('Pumping the tyres', 76, function () { courier = buildCourier(scene); Game.init(scene); WORLD.dynamic.push(courier.root, Game.routeMesh); }),
    step('Drawing the map', 84, function () { makeSatellite(renderer, scene); }),
    step('Warming up the kitchens', 94, function () {
      UI.init(); Input.init(); CAM.mode = SETTINGS.camera; Game.routeMesh.visible = SETTINGS.routeLine;
      // place the courier and let traffic settle before the first frame
      var sp = kerbsideSpot(-60, -150); BIKE.x = sp.x; BIKE.z = sp.z; var s = SEG.nearest(BIKE.x, BIKE.z); if (s) BIKE.yaw = s.ang;
      setTimeOfDay(Game.hour, renderer, scene);
      for (var i = 0; i < 20; i++) { Traffic.update(0.1, BIKE, camera); Peds.update(0.1, BIKE); }
      renderer.compile(scene, camera);
    })
  ];
  steps.reduce(function (p, s) { return p.then(s); }, Promise.resolve()).then(function () {
    $('loadbar').firstChild.style.width = '100%';
    UI.show('title');
    addEventListener('resize', onResize); onResize();
    window.__ready = true;
    requestAnimationFrame(frame);
  }).catch(function (e) {
    $('loadmsg').textContent = 'Could not start: ' + e.message; console.error(e); window.__err = e.message + '\n' + e.stack; window.__ready = true;
  });
}

function onResize() {
  renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}

/* attract-mode camera on the title screen: a slow drift along the Meadows */
function titleCamera(t) {
  var a = t * 0.025, x = -180 + Math.sin(a) * 260, z = -60 + Math.cos(a * 0.7) * 120;
  var lx = x + Math.sin(a + 1.6) * 140, lz = z + Math.cos(a + 1.6) * 140;
  camera.position.set(x, groundY(x, z) + 42 + Math.sin(a * 1.3) * 10, z);
  camera.up.set(0, 1, 0); camera.lookAt(lx, groundY(lx, lz) + 4, lz);
  camera.fov = 55; camera.updateProjectionMatrix();
}

var _lastTod = -1;
function frame(now) {
  requestAnimationFrame(frame);
  var dt = Math.min(0.05, (now - (clock.last || now)) / 1000); clock.last = now;
  var playing = Game.state === 'play' && !Game.paused;
  WORLD.time.value += dt; WORLD.wind.value = 0.5 + 0.3 * Math.sin(now / 9000);

  if (playing) {
    Input.apply(dt);
    // fixed-step bike physics for stable handling at any frame rate
    var sub = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / sub;
    for (var i = 0; i < sub; i++) stepBike(BIKE, h);
    if (BIKE.input.hop) BIKE.input.hop = false;
    Game.update(dt);
  }
  if (Game.state === 'play' || Game.state === 'over') {
    if (!Game.paused) { Traffic.update(playing ? dt : dt * 0.5, BIKE, camera); Peds.update(playing ? dt : dt * 0.5, BIKE); }
    poseCourier(courier, BIKE);
    courier.root.visible = !(CAM.mode === 'first' && !BIKE.crashed);
    if (!Game.paused) updateCamera(camera, BIKE, dt);
    UI.hud(dt);
  } else {
    // title screen: let the city run under a drifting camera
    var cx = camera.position.x, cz = camera.position.z;
    Traffic.update(dt, { x: -180, z: -60, yaw: 0, v: 0, crashed: true, events: [], input: {} }, camera);
    Peds.update(dt, { x: -180, z: -60, yaw: 0, v: 0, crashed: true, events: [], input: {} });
    titleCamera(now / 1000); courier.root.visible = false;
  }
  Sound.update(dt, BIKE, !playing);

  // time of day (cheap enough at a few Hz)
  var hour = Game.state === 'title' ? 20.35 : Game.hour;
  if (Math.abs(hour - _lastTod) > 0.004) { setTimeOfDay(hour, renderer, scene); _lastTod = hour; }
  // the sun's shadow box follows the camera's focus, snapped to texels so edges don't shimmer
  var fx = Game.state === 'title' ? camera.position.x : BIKE.x, fz = Game.state === 'title' ? camera.position.z : BIKE.z;
  var texel = (Q.shadowR * 2) / Q.shadow; fx = Math.round(fx / texel) * texel; fz = Math.round(fz / texel) * texel;
  var fy = groundY(fx, fz); WORLD.sun.target.position.set(fx, fy, fz); WORLD.sun.position.set(fx + WORLD.sunDir.x * 300, fy + WORLD.sunDir.y * 300, fz + WORLD.sunDir.z * 300);
  WORLD.sky.position.copy(camera.position);
  perf.lodT -= dt; if (!(perf.lodT > 0)) { perf.lodT = 0.25; updateLOD(camera.position.x, camera.position.z); }
  // landmarks ~2 km away: scaled toward the camera so they keep their angle but sit inside the far plane
  var k = 0.16; WORLD.farGroup.scale.setScalar(k); WORLD.farGroup.position.set(camera.position.x * (1 - k), 0, camera.position.z * (1 - k));

  renderer.render(scene, camera);

  // automatic resolution: drop the pixel ratio if frames are slow for a few seconds
  perf.acc += dt; perf.n++;
  if (perf.acc > 3) {
    var fps = perf.n / perf.acc; perf.acc = 0; perf.n = 0; window.__fps = fps;
    var maxS = Math.min(devicePixelRatio || 1, Q.dpr);
    if (fps < 34 && perf.scale > 0.6) { perf.scale = Math.max(0.6, perf.scale - 0.15); renderer.setPixelRatio(maxS * perf.scale); }
    else if (fps > 57 && perf.scale < 1) { perf.scale = Math.min(1, perf.scale + 0.1); renderer.setPixelRatio(maxS * perf.scale); }
  }
}

boot();
window.__gn = function () { return { surfAt: surfAt, near: function (x, z) { var o = []; OBST.near(x, z, function (b) { if (dist2(x, z, b.x, b.z) < 9) o.push([b.kind, Math.round(b.x - x), Math.round(b.z - z), b.r]); }); return o; }, BIKE: BIKE, Game: Game, Traffic: Traffic, Peds: Peds, renderer: renderer, camera: camera, scene: scene, UI: UI, CAM: CAM, Router: Router, SAT: SAT, WORLD: WORLD }; }; // handle for automated tests
// test hook: advance the game without rendering (headless software GL is far too slow for real time)
window.__sim = function (sec, keys, auto) {
  Input.keys = keys || {};
  for (var t = 0; t < sec; t += 1 / 30) {
    Input.apply(1 / 30);
    if (auto) auto();
    for (var i = 0; i < 4; i++) stepBike(BIKE, 1 / 120);
    BIKE.input.hop = false;
    Game.update(1 / 30); Traffic.update(1 / 30, BIKE, camera); Peds.update(1 / 30, BIKE);
    updateCamera(camera, BIKE, 1 / 30);
    if (Game.state !== 'play') break;
  }
  Input.keys = {};
  return { x: BIKE.x, z: BIKE.z, v: BIKE.v, yaw: BIKE.yaw, crashed: BIKE.crashed, cash: Game.cash, timer: Game.timer, order: Game.order && Game.order.stage, offer: !!Game.offer, route: Game.route && Math.round(Game.route.len), deliveries: Game.deliveries };
};
})();
