/**
 * The world plan: one road from a Delhi courtyard to the Capitol.
 * DATA ONLY: no three.js, no logic beyond small derivations and freezing.
 * Source: dev/WORLD-PLAN.md sections 2.2-2.4, 3.1 and 7.2 (binding numbers);
 * the measured pack sizes (assets/models/world/*.glb) replace the plan's
 * sizes where they differ, and the positions stay.
 *
 * Units are metres, X east, Z south (north is -Z), Y up. A heading is in
 * radians unless the key ends in Deg: 0 looks along +Z (south) and the angle
 * grows counter-clockwise seen from above, so forward = (sin h, cos h):
 * 90 deg = east, 180 = north, 270 = west. `s` is the distance along the
 * road's centre line from the courtyard gate. A signed `offset` from the road
 * is positive on the right of the direction of travel (increasing s) and
 * negative on the left. The exact geometry of the road (arc length, s of a
 * point, heights at s) is computed by world/route.js: use it, never these
 * points directly.
 *
 * Exports (all frozen):
 *   route       { id, points: [[x, z, sPlan]], widths: [{ from, to, width }], shoulder,
 *                 heights: [[s, y]], planLength, maxGrade }
 *   segments    [{ id, name, from, to, width, country: 'in'|'seam'|'us', character }]
 *   sites       the eight page sites, the secret and the ten attractions, one list:
 *                 { id, kind: 'site'|'attraction', title, holds?, plaque?: [l1, l2], priority?,
 *                   x, z, radius,                          landmark point and zone (zones.js, vehicle.js read these)
 *                   at: { x, z }, zoneR,                   the same, by the plan's 7.2 names
 *                   facing, facingDeg,                     where the landmark's front looks
 *                   asset: { name, pack }|null,            the main model where one exists
 *                   footprint: [w, d], height,             of the main block, metres
 *                   arrive: { x, z, heading, headingDeg },  where a visitor is set down
 *                   view?: { s, bearingDeg, distance, note }  the first view the road is built to give
 *                   camera?: { azimuth, elevation, distance, lift, fov }  the camera preset (views.js)
 *                   pieces: [Piece] }                      what the blockout draws (see below)
 *   attractions the sites with kind 'attraction' (the same objects)
 *   pageSites   the sites with kind 'site' (the same objects, secret included)
 *   milestones  [{ index, s, x, z, heading, headingDeg, offset, title, stone }] filled by route.js at load
 *   blend       { light: { a, b, curve }, ... } the channel table of 3.1
 *   lanes       { swapS, before: 'left', after: 'right', offset }
 *   water       [{ id, name, kind, level, polygon: [[x, z], ...] }]
 *   bridges     [{ id, name, from, to, deck: [[s, y]], width, lens?, piers: [s], priority }]
 *   tunnels     [{ id, name, from, to, width, clearHeight }]
 *   buildings   [{ id, name, segment, from, to, side: -1|1, setback, depth, width: [min, max],
 *                  height: [min, max], gap, assets: [{ name, pack }], party? }]  rows of buildings along the road
 *   spurs       [{ id, name, from s, points: [[x, z]], width, priority }]  side roads and loops (road builder)
 *   signs       [{ s, side, text }]
 *   aliases     { oldId: newId } for old ?at= links
 *   spawn       { x, z, heading } the home arrival
 *   roads       [{ id, width, points: [[x, z]] }] the spine as a polyline, for old readers (terrain.roadInfo)
 *   bounds      { minX, maxX, minZ, maxZ } the world rectangle of 2.1
 *
 * Piece (one block of the blockout, one model of the placement agents):
 *   { id, name, asset?: { name, pack }, x, z, facing (radians), size: [w, d, h], y?, base?,
 *     label?: boolean, collide?: boolean, shape?: 'box'|'disc'|'arch', clear?: [w, h] }
 *   y: a fixed base height (otherwise the ground under x, z); base: metres added to the ground.
 *   A piece with `run` instead of x, z is a row along the road:
 *   run: { from, to, offset, module } -> one block per module, facing the road.
 */

const DEG = Math.PI / 180

// ------------------------------------------------------------------- route

/** Control points of 2.2: [x, z, s as the plan measured it]. */
const POINTS = [
  [-1000, 300, 0], [-955, 255, 64], [-910, 230, 115], [-870, 185, 176], [-850, 125, 239],
  [-830, 60, 307], [-795, -5, 381], [-745, -55, 452], [-690, -70, 510], [-630, -75, 570],
  [-570, -70, 631], [-510, -95, 696], [-430, -130, 783], [-350, -135, 864], [-285, -115, 932],
  [-215, -130, 1004], [-150, -160, 1076], [-80, -175, 1148], [-5, -165, 1223], [60, -150, 1290],
  [120, -135, 1352], [180, -140, 1413], [235, -155, 1470], [270, -155, 1505], [295, -155, 1530],
  [425, -155, 1660], [555, -155, 1790], [600, -150, 1835], [650, -125, 1891], [705, -95, 1955],
  [750, -130, 2013], [765, -190, 2076], [775, -235, 2122], [785, -285, 2173], [815, -300, 2207],
  [855, -300, 2248], [895, -285, 2290], [955, -255, 2357], [1020, -235, 2426], [1075, -255, 2485],
  [1125, -300, 2553], [1170, -335, 2610], [1215, -355, 2659], [1265, -350, 2710], [1330, -372, 2779],
  [1355, -325, 2834], [1365, -265, 2895], [1358, -195, 2966], [1375, -125, 3038], [1372, -70, 3093],
  [1370, 0, 3163], [1370, 70, 3233], [1374, 140, 3303], [1384, 200, 3364], [1397, 255, 3421],
  [1400, 290, 3456],
]

/**
 * Road height profile [s, y] from the prose of 2.2; route.js interpolates it
 * linearly and smooths it over about 24 m, which keeps every grade under 8 percent.
 */
const HEIGHTS = [
  [0, 4], [310, 4], [631, 4], [700, 4.2], [783, 6], [864, 8], [932, 5.5], [1004, 7], [1076, 6],
  [1148, 5.6], [1223, 5.5], [1290, 5], [1352, 3], [1413, 1.6], [1470, 2], [1530, 5.5], [1660, 10],
  [1790, 5.5], [1860, 2], [1955, 2], [2013, 2.6], [2076, 4.2], [2122, 5], [2173, 4.6], [2207, 4],
  [2248, 3], [2290, 1.6], [2450, 1.6], [2553, 4.5], [2610, 7.5], [2659, 10], [2710, 12.5],
  [2779, 14], [2834, 14], [2900, 10.6], [3023, 4], [3306, 4], [3456, 12],
]

export const route = {
  id: 'road',
  points: POINTS,
  /** Carriageway width by s (2.1): 5.5 in the Delhi lanes, the Times Square canyon and on campus, 7 elsewhere. */
  widths: [
    { from: 0, to: 310, width: 5.5 },
    { from: 310, to: 2013, width: 7 },
    { from: 2013, to: 2207, width: 5.5 },
    { from: 2207, to: 2680, width: 7 },
    { from: 2680, to: 2834, width: 5.5 },
    { from: 2834, to: 3456, width: 7 },
  ],
  /** Shoulder or footpath each side, metres. */
  shoulder: 2.5,
  heights: HEIGHTS,
  planLength: 3456,
  maxGrade: 0.08,
}

// ---------------------------------------------------------------- segments

export const segments = [
  { id: 'delhi', name: 'Delhi lanes', from: 0, to: 310, width: 5.5, country: 'in', character: 'plastered houses, jharokhas, the Qutub Minar over the roofs' },
  { id: 'market', name: 'Market street and the Red Fort', from: 310, to: 631, width: 7, country: 'in', character: 'shop-houses right, the fort wall left from s 400 to 600' },
  { id: 'countryside', name: 'Countryside', from: 631, to: 1076, width: 7, country: 'in', character: 'fields, a village with a banyan and a pond, the eight milestones' },
  { id: 'river', name: 'The river and the Taj Mahal', from: 1076, to: 1352, width: 7, country: 'in', character: 'the north bank; the Taj across the water; the terrace lay-by at s 1223' },
  { id: 'coast', name: 'Coast and the Gateway', from: 1352, to: 1530, width: 7, country: 'in', character: 'palms, fishing boats, godowns; the Gateway of India at s 1470' },
  { id: 'crossing', name: 'The crossing', from: 1530, to: 1790, width: 7, country: 'seam', character: 'the bridge; the Swap at s 1660' },
  { id: 'newyork', name: 'New York harbour', from: 1790, to: 2013, width: 7, country: 'us', character: 'the seawall promenade; Liberty off the left side' },
  { id: 'timessquare', name: 'Times Square', from: 2013, to: 2207, width: 5.5, country: 'us', character: 'a compact canyon of glowing panels' },
  { id: 'cut', name: 'The cut', from: 2207, to: 2248, width: 7, country: 'us', character: 'a short bright tiled tunnel' },
  { id: 'harbour', name: 'Baltimore harbour', from: 2248, to: 2450, width: 7, country: 'us', character: 'brick warehouses, piers, the red lighthouse, the workshop' },
  { id: 'rowhouses', name: 'Rowhouse streets', from: 2450, to: 2680, width: 7, country: 'us', character: 'red-brick rowhouses with marble steps; the reading room square' },
  { id: 'campus', name: 'The campus', from: 2680, to: 2834, width: 5.5, country: 'us', character: 'a Georgian quad with a clock tower' },
  { id: 'parkway', name: 'The parkway and the river', from: 2834, to: 3038, width: 7, country: 'us', character: 'a tree-lined parkway; the Pentagon across the water' },
  { id: 'mall', name: 'The Mall', from: 3038, to: 3456, width: 7, country: 'us', character: 'elms, the Washington Monument, the Capitol at the end' },
]

// ------------------------------------------------------------------ blend

/** The channel table of 3.1: w_c = curve(a, b, s_eff), 0 = India, 1 = USA. */
export const blend = {
  light: { a: 1370, b: 1940, curve: 'smoothstep' },
  sky: { a: 1370, b: 1940, curve: 'smoothstep' },
  fog: {
    a: 1320,
    b: 1920,
    curve: 'smoothstep',
    bumps: [
      { centre: 1660, width: 300, density: 0.0004, name: 'sea haze' },
      { centre: 1210, width: 220, density: 0.00025, name: 'river mist' },
    ],
  },
  grade: { a: 1420, b: 1920, curve: 'smoothstep' },
  veg: { a: 1300, b: 2000, curve: 'bands', bands: { india: [1300, 1548], coast: [[1368, 1548], [1778, 1938]], usa: [1778, 1998] } },
  arch: { a: 1400, b: 1920, curve: 'step', note: 'stepped by district (3.4)' },
  road: { a: 1470, b: 1870, curve: 'linear', markingsSwitchAt: 1660 },
  sign: { a: 1530, b: 1790, curve: 'step' },
  sound: { a: 1420, b: 1920, curve: 'equalPower' },
  life: { a: 1370, b: 1920, curve: 'bands', bands: { india: [0, 1520], usa: [1790, 3456] } },
  glow: { a: 2000, b: 2230, curve: 'bump', rise: [2000, 2090], fall: [2150, 2230], lean: 0.12, mood: 'dusk', emissive: 1.5 },
  finale: { a: 3080, b: 3430, curve: 'smoothstep', lean: 0.6, mood: 'golden' },
  /** s_eff = s_nearest + noise.amplitude * n(x / noise.scale, z / noise.scale) */
  noise: { amplitude: 45, scale: 90 },
}

/** India drives on the left, the USA on the right; the Swap is mid-span. */
export const lanes = { swapS: 1660, before: 'left', after: 'right', offset: 1.75 }

// ------------------------------------------------------------------ sites

const asset = (name, pack) => ({ name, pack })
/**
 * frame (optional): how the follow camera stands at this arrival, so a tall or low landmark fits
 * the picture: { pitch (degrees down, absolute), pull (metres further back), raise (look-at metres up) }.
 * camera.js eases it in within ARRIVAL_FRAMING of the point and out again as the car drives off.
 */
const arrive = (x, z, headingDeg, frame) => ({ x, z, heading: headingDeg * DEG, headingDeg, ...(frame ? { frame } : {}) })

/**
 * The eight page sites and the secret (2.4). Positions are the plan's except
 * home, whose block is moved 15 m so that its gate wall meets the road at s 0
 * (the plan's point put the gate 27 m from a 24 x 20 house).
 */
const PAGE_SITES = [
  {
    id: 'home', title: 'The Courtyard House', holds: 'about', x: -1007, z: 307, radius: 22, facingDeg: 135,
    // Spawn 5 m inside the gate (the plan's -1012, 312 lay 17 m in, against the back wing).
    asset: null, footprint: [24, 20], height: 9, arrive: arrive(-1004.5, 304.5, 135),
    // clear: [gate width, height of the back wing]; the chase camera stands 9.3 m behind and 5.8 m above the car.
    pieces: [{ id: 'home-house', name: 'The Courtyard House', shape: 'court', x: -1007, z: 307, facingDeg: 135, size: [24, 20, 9], clear: [4.6, 4.5], collide: true }],
  },
  {
    id: 'studio', title: 'The Rooftop Studio', holds: 'videos', x: -930, z: 205, radius: 18, facingDeg: 39,
    asset: null, footprint: [14, 12], height: 14, arrive: arrive(-919, 229, 204),
    camera: { lift: 13, elevation: 24, distance: 42 },
    pieces: [{ id: 'studio-block', name: 'The Rooftop Studio', x: -930, z: 205, facingDeg: 39, size: [14, 12, 14], collide: true }],
  },
  {
    id: 'chai', title: 'The Chai Stall', holds: 'terminal', x: -572, z: -84, radius: 12, facingDeg: 8,
    asset: asset('ChaiStall', 'india'), footprint: [4, 3.6], height: 3.8, arrive: arrive(-579, -73, 148),
    camera: { elevation: 20, distance: 22 },
    pieces: [{ id: 'chai-stall', name: 'The Chai Stall', asset: asset('ChaiStall', 'india'), x: -572, z: -84, facingDeg: 8, size: [4, 3.6, 3.8], collide: true }],
  },
  {
    id: 'road', title: 'The Road', holds: 'experience', x: -491, z: -110, radius: 10, facingDeg: 0,
    asset: null, footprint: [0.6, 0.3], height: 0.95, arrive: arrive(-497, -103, 117),
    camera: { elevation: 18, distance: 24 },
    // One stone per milestone; route.js fills in their places (see milestones below).
    pieces: [],
  },
  {
    id: 'harbour', title: 'The Harbour', holds: 'resume and contact', x: 958, z: -252, radius: 26, facingDeg: 180,
    asset: asset('ScrewpileLighthouse', 'usa'), footprint: [10.6, 9.2], height: 13.8, arrive: arrive(958, -240, 0),
    pieces: [
      { id: 'harbour-pier', name: 'Pier', x: 958, z: -206, facingDeg: 0, size: [8, 60, 1.2], y: 0.4, label: false, collide: true },
      { id: 'harbour-lighthouse', name: 'The Harbour', asset: asset('ScrewpileLighthouse', 'usa'), x: 958, z: -170, facingDeg: 180, size: [10.6, 9.2, 13.8], y: 0, collide: true },
    ],
  },
  {
    id: 'workshop', title: 'The Workshop', holds: 'selected work', x: 1075, z: -215, radius: 18, facingDeg: 270,
    asset: null, footprint: [22, 14], height: 11, arrive: arrive(1050, -238, 47),
    pieces: [{ id: 'workshop-hall', name: 'The Workshop', x: 1075, z: -215, facingDeg: 270, size: [22, 14, 11], collide: true }],
  },
  {
    id: 'library', title: 'The Reading Room', holds: 'open source', x: 1225, z: -392, radius: 20, facingDeg: 345,
    asset: null, footprint: [28, 24], height: 18, arrive: arrive(1214, -368, 155),
    pieces: [{ id: 'library-hall', name: 'The Reading Room', x: 1225, z: -392, facingDeg: 345, size: [28, 24, 18], collide: true }],
  },
  {
    id: 'campus', title: 'The Campus', holds: 'education', x: 1250, z: -430, radius: 30, facingDeg: 0,
    asset: asset('CampusTower', 'usa'), footprint: [23.2, 18], height: 26.5, arrive: arrive(1262, -375, 185),
    camera: { elevation: 22, distance: 95, lift: 8 },
    pieces: [
      { id: 'campus-quad', name: 'The Quad', shape: 'lawn', x: 1250, z: -440, facingDeg: 0, size: [50, 60, 0.2], label: false, collide: false },
      { id: 'campus-tower', name: 'The Campus', asset: asset('CampusTower', 'usa'), x: 1250, z: -495, facingDeg: 0, size: [23.2, 18, 26.5], collide: true },
      { id: 'campus-hall-west', name: 'West Hall', x: 1210, z: -445, facingDeg: 90, size: [40, 14, 12], label: false, collide: true },
      { id: 'campus-hall-east', name: 'East Hall', x: 1290, z: -445, facingDeg: 270, size: [40, 14, 12], label: false, collide: true },
    ],
  },
  {
    id: 'secret', title: null, holds: 'the reward of the finds', x: 425, z: -108, radius: 10, facingDeg: 90,
    asset: null, footprint: [18, 12], height: 0.6, arrive: arrive(425, -114, 0),
    pieces: [{ id: 'secret-sandbar', name: null, shape: 'sand', x: 425, z: -108, facingDeg: 90, size: [18, 12, 0.6], y: 0, label: false, collide: true }],
  },
]

/** The attractions of 2.4a: places to see, no page section. Sizes are the packs' measured ones. */
const ATTRACTIONS = [
  {
    id: 'qutub', title: 'Qutub Minar', plaque: ['QUTUB MINAR', 'DELHI'], x: -905, z: 40, radius: 26, facingDeg: 33,
    asset: asset('QutubMinar', 'landmarks-india'), footprint: [10.1, 13.2], height: 36.6, arrive: arrive(-872, 75, 223),
    view: { s: 0, bearingDeg: 25, distance: 277, note: 'from the gate, over the roofs' },
    camera: { elevation: 16, distance: 90, lift: 14 },
    pieces: [
      { id: 'qutub-court', name: null, shape: 'disc', x: -905, z: 40, facingDeg: 0, size: [52, 52, 0.3], label: false, collide: false },
      { id: 'qutub-minar', name: 'Qutub Minar', asset: asset('QutubMinar', 'landmarks-india'), x: -905, z: 40, facingDeg: 33, size: [8, 8, 36.6], collide: true },
    ],
  },
  {
    id: 'redfort', title: 'Red Fort', plaque: ['RED FORT', 'LAHORI GATE'], x: -692.8, z: -107.9, radius: 30, facingDeg: 9,
    asset: asset('RedFort', 'landmarks-india'), footprint: [23.6, 17.4], height: 20.8, arrive: arrive(-697, -83, 178),
    view: { s: 400, bearingDeg: 0, distance: 124, note: 'the gate dead ahead over the shop roofs' },
    camera: { elevation: 18, distance: 75, lift: 8 },
    pieces: [
      { id: 'redfort-gate', name: 'Red Fort', asset: asset('RedFort', 'landmarks-india'), x: -692.8, z: -107.9, facingDeg: 9, size: [23.6, 17.4, 20.8], collide: true },
      { id: 'redfort-wall', name: null, asset: asset('RedFortWall', 'landmarks-india'), run: { from: 400, to: 600, offset: -38, module: 24 }, size: [24, 8, 15.2], label: false, collide: true },
      { id: 'redfort-bastion-w', name: null, at: { s: 400, offset: -38 }, size: [10, 10, 16], label: false, collide: true },
      { id: 'redfort-bastion-e', name: null, at: { s: 600, offset: -38 }, size: [10, 10, 16], label: false, collide: true },
    ],
  },
  {
    id: 'taj', title: 'Taj Mahal', plaque: ['TAJ MAHAL', 'AGRA'], x: -5, z: -25, radius: 34, facingDeg: 180,
    asset: asset('TajMahal', 'landmarks-india'), footprint: [52, 56], height: 37.1, arrive: arrive(-7, -157, 1),
    view: { s: 1148, bearingDeg: -80, distance: 150, note: 'the river face abeam from s 1148 to 1290' },
    camera: { azimuth: 0, elevation: 12, distance: 175, lift: 14 },
    pieces: [
      { id: 'taj-tomb', name: 'Taj Mahal', asset: asset('TajMahal', 'landmarks-india'), x: -5, z: -25, facingDeg: 180, size: [52, 56, 37.1], collide: true },
      { id: 'taj-mosques', name: null, asset: asset('TajMosques', 'landmarks-india'), x: -5, z: -25, facingDeg: 180, size: [106, 30, 20], label: false, collide: true },
      { id: 'taj-garden', name: null, asset: asset('TajGarden', 'landmarks-india'), shape: 'lawn', x: -5, z: 42, facingDeg: 0, size: [26, 80, 1], label: false, collide: false },
    ],
  },
  {
    id: 'gateway', title: 'Gateway of India', plaque: ['GATEWAY OF INDIA', 'MUMBAI'], x: 235, z: -155, radius: 28, facingDeg: 97,
    asset: asset('GatewayOfIndia', 'landmarks-india'), footprint: [28, 23.7], height: 17.5, arrive: arrive(208, -148, 105),
    view: { s: 1352, bearingDeg: 15, distance: 117, note: 'against the sea haze; under the arch at s 1470' },
    pieces: [
      { id: 'gateway-arch', name: 'Gateway of India', asset: asset('GatewayOfIndia', 'landmarks-india'), shape: 'arch', at: { s: 1470, offset: 17.5 }, facingDeg: 97, size: [28, 10.4, 17.5], clear: [7.4, 10.4], collide: true, reserveRadius: 18 }, // the platform is 28 x 23.7 m and its pad banks reach 3 m past it: nothing grows on them (the circle stops at the road's centre line)
    ],
  },
  {
    id: 'liberty', title: 'Statue of Liberty', plaque: ['STATUE OF LIBERTY', 'NEW YORK'], x: 665, z: -285, radius: 24, facingDeg: 292,
    asset: asset('StatueOfLiberty', 'landmarks-usa-1'), footprint: [12, 12], height: 46.5, arrive: arrive(656, -136, 175),
    view: { s: 1790, bearingDeg: 45, distance: 148, note: 'the torch glints from the Swap; the whole statue from the bridge end' },
    camera: { elevation: 12, distance: 140, lift: 22 },
    pieces: [
      { id: 'liberty-island', name: null, asset: asset('LibertyIsland', 'landmarks-usa-1'), x: 665, z: -285, facingDeg: 180, size: [82, 82, 2], y: 0, label: false, collide: true },
      { id: 'liberty-statue', name: 'Statue of Liberty', asset: asset('StatueOfLiberty', 'landmarks-usa-1'), x: 665, z: -285, facingDeg: 292, size: [12, 12, 46.5], y: 0, collide: true },
    ],
  },
  {
    id: 'timessquare', title: 'Times Square', plaque: ['TIMES SQUARE', 'NEW YORK'], x: 775, z: -235, radius: 45, facingDeg: 169,
    asset: asset('TimesSquare', 'landmarks-usa-2'), footprint: [52.6, 68.5], height: 49.4, arrive: arrive(768, -204, 168),
    view: { s: 2013, bearingDeg: 0, distance: 108, note: 'the canyon opens ahead from the seawall turn' },
    camera: { elevation: 30, distance: 120, lift: 10 },
    pieces: [
      { id: 'timessquare-west', name: 'Times Square', run: { from: 2090, to: 2156, offset: -15, module: 16.5 }, size: [16.5, 18, [22, 40]], collide: true },
      { id: 'timessquare-east', name: null, run: { from: 2090, to: 2156, offset: 15, module: 16.5 }, size: [16.5, 18, [22, 40]], label: false, collide: true },
    ],
  },
  {
    id: 'monument', title: 'Washington Monument', plaque: ['WASHINGTON MONUMENT', 'WASHINGTON'], x: 1400, z: 35, radius: 30, facingDeg: 270,
    asset: asset('WashingtonMonument', 'landmarks-usa-1'), footprint: [5, 5], height: 56.3, arrive: arrive(1378, 0, 32),
    view: { s: 3038, bearingDeg: 0, distance: 162, note: 'the white needle almost dead ahead, the dome beyond' },
    camera: { elevation: 12, distance: 110, lift: 22 },
    pieces: [
      { id: 'monument-knoll', name: null, shape: 'mound', x: 1400, z: 35, facingDeg: 0, size: [60, 60, 4], label: false, collide: false },
      { id: 'monument-shaft', name: 'Washington Monument', asset: asset('WashingtonMonument', 'landmarks-usa-1'), x: 1400, z: 35, facingDeg: 270, size: [5, 5, 56.3], base: 4, collide: true },
    ],
  },
  {
    id: 'pentagon', title: 'The Pentagon', plaque: ['THE PENTAGON', 'ARLINGTON'], x: 1264, z: -165, radius: 28, facingDeg: 90,
    asset: asset('Pentagon', 'landmarks-usa-1'), footprint: [64.8, 61.7], height: 3.4, arrive: arrive(1350, -194, 290),
    view: { s: 2834, bearingDeg: -47, distance: 181, note: 'the low five-sided ring across the water' },
    camera: { elevation: 34, distance: 120, lift: 2 },
    pieces: [{ id: 'pentagon-ring', name: 'The Pentagon', asset: asset('Pentagon', 'landmarks-usa-1'), shape: 'prism5', x: 1264, z: -165, facingDeg: 90, size: [64.8, 61.7, 3.4], collide: true }],
  },
  {
    id: 'capitol', title: 'U.S. Capitol', plaque: ['U.S. CAPITOL', 'WASHINGTON'], x: 1400, z: 365, radius: 40, facingDeg: 180,
    asset: asset('USCapitol', 'landmarks-usa-2'), footprint: [79.2, 50], height: 29.3, arrive: arrive(1397, 255, 2),
    view: { s: 3038, bearingDeg: 0, distance: 491, note: 'the dome dead ahead down a 400 m straight' },
    camera: { azimuth: 0, elevation: 14, distance: 150, lift: 12 },
    pieces: [{ id: 'capitol-building', name: 'U.S. Capitol', asset: asset('USCapitol', 'landmarks-usa-2'), x: 1400, z: 365, facingDeg: 180, size: [79.2, 50, 29.3], collide: true }],
  },
  {
    id: 'wallstreet', title: 'Wall Street', plaque: ['NEW YORK STOCK EXCHANGE', 'WALL STREET'], x: 639, z: -101.4, radius: 36, facingDeg: 151,
    asset: asset('NYSEBuilding', 'landmarks-usa-3'), footprint: [28.4, 21.8], height: 16.2, arrive: arrive(642.6, -126.2, 352),
    view: { s: 1850, bearingDeg: 25, distance: 60, note: 'the bull by the kerb, the columns beyond it' },
    camera: { elevation: 14, distance: 56, lift: 6 },
    pieces: [
      { id: 'wallstreet-exchange', name: 'New York Stock Exchange', asset: asset('NYSEBuilding', 'landmarks-usa-3'), x: 639, z: -101.4, facingDeg: 151, size: [28.4, 21.8, 16.2], collide: true },
      { id: 'wallstreet-bull', name: 'Charging Bull', asset: asset('ChargingBull', 'landmarks-usa-3'), x: 625.4, z: -128.4, facingDeg: 196, size: [8.3, 9.1, 4.6], collide: true },
    ],
  },
  {
    id: 'empire', title: 'Empire State Building', plaque: ['EMPIRE STATE BUILDING', 'NEW YORK'], x: 773.6, z: -76.9, radius: 38, facingDeg: 225,
    asset: asset('EmpireState', 'landmarks-usa-3'), footprint: [28.2, 14.2], height: 87.5, arrive: arrive(738.4, -111.7, 45),
    view: { s: 1900, bearingDeg: 0, distance: 130, note: 'the spire above the seawall rooftops' },
    camera: { elevation: 14, distance: 150, lift: 40 },
    pieces: [{ id: 'empire-tower', name: 'Empire State Building', asset: asset('EmpireState', 'landmarks-usa-3'), x: 773.6, z: -76.9, facingDeg: 225, size: [28.2, 14.2, 87.5], collide: true }],
  },
  {
    id: 'lincoln', title: 'Lincoln Memorial', plaque: ['LINCOLN MEMORIAL', 'WASHINGTON'], x: 1431.7, z: -86.9, radius: 42, facingDeg: 264,
    asset: asset('LincolnMemorial', 'landmarks-usa-3'), footprint: [41, 36], height: 16.1, arrive: arrive(1377.3, -100.7, 85),
    view: { s: 3000, bearingDeg: 80, distance: 90, note: 'the white colonnade on its stair, beside the Mall road' },
    camera: { elevation: 16, distance: 80, lift: 8 },
    pieces: [{ id: 'lincoln-temple', name: 'Lincoln Memorial', asset: asset('LincolnMemorial', 'landmarks-usa-3'), x: 1431.7, z: -86.9, facingDeg: 264, size: [41, 36, 16.1], collide: true, reserveRadius: 24 }], // the stair reaches 23.5 m out: nothing grows on it
  },
  {
    id: 'indiagate', title: 'India Gate', priority: 'C', plaque: ['INDIA GATE', 'DELHI'], x: -610, z: 70, radius: 24, facingDeg: 180,
    asset: asset('IndiaGate', 'landmarks-india'), footprint: [17.6, 13.9], height: 20.5, arrive: arrive(-610, -20, 0),
    view: { s: 590, bearingDeg: 90, distance: 144, note: 'down the side avenue from the market street' },
    pieces: [{ id: 'indiagate-arch', name: 'India Gate', asset: asset('IndiaGate', 'landmarks-india'), x: -610, z: 70, facingDeg: 180, size: [17.6, 13.9, 20.5], collide: true, reserveRadius: 27 }], // the forecourt reaches 26 m out (court.js): nothing grows on it
  },
]

function finishSite(site, kind) {
  site.kind = kind
  site.at = { x: site.x, z: site.z }
  site.zoneR = site.radius
  site.facing = site.facingDeg * DEG
  for (const piece of site.pieces) {
    piece.site = site.id
    if (piece.facingDeg !== undefined) piece.facing = piece.facingDeg * DEG
    if (piece.label === undefined) piece.label = Boolean(piece.name)
  }
  return site
}

export const pageSites = PAGE_SITES.map(site => finishSite(site, 'site'))
export const attractions = ATTRACTIONS.map(site => finishSite(site, 'attraction'))
export const sites = [...pageSites, ...attractions]

// -------------------------------------------------------------- milestones

/** The eight roles in date order (2.4); the stone carries only the short title and the year. Positions come from route.js. */
const ROLES = [
  { title: 'Community Lead', stone: ['COMMUNITY LEAD', '2021'] },
  { title: 'Security Analyst', stone: ['SECURITY ANALYST', '2021'] },
  { title: 'Head of Technical Department', stone: ['HEAD OF TECHNICAL', '2022'] },
  { title: 'Penetration Tester', stone: ['PENETRATION TESTER', '2023'] },
  { title: 'Co-Founder — mIsolate', stone: ['CO-FOUNDER', '2023'] },
  { title: 'Critical Infrastructure Security Engineer', stone: ['INFRASTRUCTURE SECURITY', '2023'] },
  { title: 'YouTube Educator', stone: ['EDUCATOR', '2023'] },
  { title: 'Cyber Security Research Intern', stone: ['RESEARCH INTERN', '2025'] },
]
const MILESTONE_FIRST_S = 720
const MILESTONE_STEP = 50
/** On the left verge: the stone's centre this far left of the centre line. */
const MILESTONE_OFFSET = -5.5

/** Filled in by create(): [{ index, s, x, z, heading, headingDeg, offset, title, stone }]. */
export const milestones = ROLES.map((role, i) => ({
  index: i + 1,
  s: MILESTONE_FIRST_S + i * MILESTONE_STEP,
  offset: MILESTONE_OFFSET,
  x: 0,
  z: 0,
  heading: 0,
  headingDeg: 0,
  title: role.title,
  stone: role.stone,
}))

// --------------------------------------------------------------- buildings

const DELHI_HOUSE = [asset('DelhiHouse', 'india')]
const SUBURBS = ['SuburbColonial', 'SuburbCraftsman', 'SuburbVictorian', 'SuburbRanch', 'SuburbCape'].map(n => asset(n, 'homes'))
const ROWHOUSES = [asset('Rowhouse', 'usa'), asset('RowhouseB', 'usa'), asset('RowhouseC', 'usa'), asset('RowhouseD', 'usa')]

/**
 * Rows of buildings along the road (3.4 and 4.3/4.7), the blockout's and the
 * scatter's shared plan. side -1 = left of travel, 1 = right; setback is the
 * distance from the centre line to the front face; a building is skipped where
 * it would stand on a site piece, a spur or water. `assets` are models that
 * exist now; `kit` names the planned kit models of the row.
 */
export const buildings = [
  { id: 'delhi-left', name: 'Delhi houses', segment: 'delhi', from: 22, to: 305, side: -1, setback: 4.5, depth: 10, width: [6, 10], height: [7, 13], gap: 0, party: true, assets: DELHI_HOUSE, kit: ['DelhiHouse'] },
  { id: 'delhi-right', name: 'Delhi houses', segment: 'delhi', from: 22, to: 305, side: 1, setback: 4.5, depth: 10, width: [6, 10], height: [7, 13], gap: 0, party: true, assets: DELHI_HOUSE, kit: ['DelhiHouse'] },
  { id: 'market-right', name: 'Shop-houses', segment: 'market', from: 318, to: 622, side: 1, setback: 6, depth: 10, width: [5, 8], height: [7, 10], gap: 0, party: true, assets: DELHI_HOUSE, kit: ['ShopHouse'] },
  { id: 'market-left', name: 'Shop-houses', segment: 'market', from: 318, to: 392, side: -1, setback: 6, depth: 10, width: [5, 8], height: [7, 10], gap: 0, party: true, assets: DELHI_HOUSE, kit: ['ShopHouse'] },
  { id: 'village-left', name: 'Village', segment: 'countryside', from: 905, to: 962, side: -1, setback: 8, depth: 8, width: [6, 9], height: [4, 7], gap: 7, assets: DELHI_HOUSE, kit: ['VillageHouse'] },
  { id: 'village-right', name: 'Village', segment: 'countryside', from: 905, to: 962, side: 1, setback: 8, depth: 8, width: [6, 9], height: [4, 7], gap: 7, assets: DELHI_HOUSE, kit: ['VillageHouse'] },
  { id: 'coast-godowns', name: 'Godowns', segment: 'coast', from: 1362, to: 1452, side: -1, setback: 7, depth: 14, width: [10, 16], height: [6, 9], gap: 4, assets: [], kit: ['Godown'] },
  { id: 'newyork-shore', name: 'Seawall buildings', segment: 'newyork', from: 1935, to: 2005, side: 1, setback: 9, depth: 14, width: [9, 14], height: [12, 24], gap: 2, assets: [], kit: ['Brownstone', 'BrickWarehouse'] },
  { id: 'avenue-left', name: 'Avenue towers', segment: 'timessquare', from: 2022, to: 2084, side: -1, setback: 6, depth: 16, width: [12, 18], height: [16, 30], gap: 1, assets: [], kit: ['AvenueTower'] },
  { id: 'avenue-right', name: 'Avenue towers', segment: 'timessquare', from: 2022, to: 2084, side: 1, setback: 6, depth: 16, width: [12, 18], height: [16, 30], gap: 1, assets: [], kit: ['AvenueTower'] },
  { id: 'canyon-left', name: 'Towers', segment: 'timessquare', from: 2162, to: 2200, side: -1, setback: 6, depth: 16, width: [12, 18], height: [24, 40], gap: 1, assets: [], kit: ['AvenueTower'] },
  { id: 'canyon-right', name: 'Towers', segment: 'timessquare', from: 2162, to: 2200, side: 1, setback: 6, depth: 16, width: [12, 18], height: [24, 40], gap: 1, assets: [], kit: ['AvenueTower'] },
  { id: 'harbour-warehouses', name: 'Warehouses', segment: 'harbour', from: 2296, to: 2446, side: -1, setback: 8, depth: 16, width: [14, 22], height: [8, 14], gap: 3, assets: [], kit: ['BrickWarehouse', 'MarketHall'] },
  { id: 'rowhouses-left', name: 'Rowhouses', segment: 'rowhouses', from: 2458, to: 2676, side: -1, setback: 6.5, depth: 9.7, width: [4.8, 4.8], height: [11.1, 11.1], gap: 0, party: true, assets: ROWHOUSES, kit: ['Rowhouse'] },
  { id: 'rowhouses-right', name: 'Rowhouses', segment: 'rowhouses', from: 2458, to: 2676, side: 1, setback: 6.5, depth: 9.7, width: [4.8, 4.8], height: [11.1, 11.1], gap: 0, party: true, assets: ROWHOUSES, kit: ['Rowhouse'] },
  { id: 'suburb-left', name: 'Suburban houses', segment: 'parkway', from: 2850, to: 3030, side: -1, setback: 9, depth: 14, width: [15, 22], height: [5, 11], gap: 0.4, assets: SUBURBS, kit: ['SuburbHouse'] },
  { id: 'mall-halls', name: 'Mall halls', segment: 'mall', from: 3215, to: 3400, side: -1, setback: 62, depth: 30, width: [40, 56], height: [14, 18], gap: 26, assets: [], kit: ['MallHall'] },
]

// ------------------------------------------------------------------- water

function circle(cx, cz, r, n = 14) {
  return Array.from({ length: n }, (_, i) => [Math.round((cx + r * Math.cos((i / n) * 2 * Math.PI)) * 10) / 10, Math.round((cz + r * Math.sin((i / n) * 2 * Math.PI)) * 10) / 10])
}

/** Water surfaces (level y) as simple polygons [[x, z], ...]; the sea's level is the world's sea level. */
export const water = [
  {
    id: 'river', name: 'The river', kind: 'river', level: 3,
    polygon: [
      [-205, 180], [-195, 100], [-186, 20], [-176, -40], [-152, -95], [-110, -122], [-40, -124], [40, -122], [110, -124],
      [165, -121], [215, -112], [215, -66], [165, -72], [110, -74], [40, -72], [-40, -74], [-100, -72], [-126, -40], [-150, 20],
      [-160, 100], [-172, 180],
    ],
  },
  {
    id: 'sea', name: 'The strait and New York harbour', kind: 'sea', level: 0,
    polygon: [
      [282, -640], [600, -640], [600, -350], [722, -342], [732, -215], [718, -110], [705, -112], [680, -130], [660, -150], [640, -152], [600, -165],
      [560, -168], [562, -142], [600, -80], [612, 200], [600, 640], [150, 640], [160, 200], [190, -40], [198, -100],
      [235, -128], [262, -140], [272, -168], [282, -220],
    ],
  },
  {
    id: 'basin', name: 'The harbour basin', kind: 'sea', level: 0,
    polygon: [[895, -238], [940, -236], [980, -234], [1000, -232], [1020, -226], [1055, -230], [1062, -180], [1050, -100], [990, -60], [900, -70], [880, -160]],
  },
  {
    id: 'potomac', name: 'The Potomac', kind: 'river', level: 0,
    polygon: [[1300, -335], [1340, -335], [1343, -230], [1338, -150], [1342, -60], [1336, 200], [1340, 640], [1294, 640], [1300, 200], [1304, -60], [1306, -150], [1303, -230]],
  },
  { id: 'pond', name: 'The village pond', kind: 'pond', level: 4, polygon: circle(-292, -78, 14) },
]

// --------------------------------------------------- bridges, tunnels, spurs

export const bridges = [
  {
    id: 'crossing', name: 'The bridge', priority: 'A', from: 1530, to: 1790, width: 16, module: 25,
    // Deck heights at s; route.heights carries the same profile.
    deck: [[1530, 5.5], [1660, 10], [1790, 5.5]],
    lens: { from: 1640, to: 1680, width: 22 },
    piers: [1556, 1582, 1608, 1634, 1660, 1686, 1712, 1738, 1764],
    /** The pier with the service ramp down to the sandbar (the secret). */
    secretPier: 1660,
  },
  {
    id: 'taj-spur', name: 'The Taj spur bridge', priority: 'B', width: 6,
    points: [[60, -150], [62, -128], [62, -66], [56, -20], [55, 10]],
    deck: [[0, 5], [1, 5]],
  },
]

export const tunnels = [{ id: 'cut', name: 'The cut', from: 2207, to: 2248, width: 9, clearHeight: 6.5, ridge: { width: 46, height: 14 } }]

/** Side roads and loops (2.3): data for the road builder; points are approximate where the plan gives only a length. */
export const spurs = [
  { id: 'qutub-court', name: 'Qutub court spur', from: 258, priority: 'A', width: 4.5, points: [[-846, 106], [-866, 84], [-884, 64]] },
  // the ring leaves the street square at s 14 and comes back square at s 63.6: it used to start at the
  // Courtyard House's gate and run through the gate and the east wing
  { id: 'delhi-ring', name: 'Ring of lanes', from: 14, priority: 'B', width: 4.5, points: [[-990.32, 289.89], [-1002.05, 279], [-1035, 275], [-1058, 318], [-1030, 352], [-985, 340], [-952, 296], [-945.46, 267.85], [-955.09, 255.07]] },
  { id: 'market-backlane', name: 'Back lane', from: 330, priority: 'B', width: 4.5, along: { from: 330, to: 600, offset: 42 } },
  { id: 'indiagate-avenue', name: 'India Gate avenue', from: 590, priority: 'C', width: 7, points: [[-610, -76], [-610, 52]] }, // ends at the forecourt's north edge (court.js)
  { id: 'village-track', name: 'Village track', from: 915, priority: 'B', width: 3.5, points: [[-305, -118], [-312, -90], [-292, -58], [-262, -70], [-258, -104], [-262, -122]] },
  { id: 'taj-spur', name: 'Taj spur', from: 1290, priority: 'B', width: 6, points: [[60, -150], [62, -128], [62, -66], [56, -20], [55, 10]] },
  { id: 'timessquare-loop', name: 'Times Square block', from: 2076, priority: 'B', width: 5.5, points: [[765, -190], [738, -196], [742, -282], [785, -285]] },
  { id: 'baltimore-grid', name: 'Baltimore blocks', from: 2485, priority: 'B', width: 6, area: { x0: 1085, z0: -400, x1: 1205, z1: -275 } },
  { id: 'quad-loop', name: 'Quad loop', from: 2710, priority: 'A', width: 4.5, points: [[1265, -350], [1222, -404], [1222, -476], [1278, -476], [1278, -404], [1265, -350]] },
  { id: 'pentagon-overlook', name: 'River overlook', from: 2960, priority: 'A', width: 6, points: [[1357.81, -200.71], [1348.81, -200.73]] }, // a short lane square off the road to the terrace on the bank (court.js); its coin lies at the lane's end
  { id: 'monument-loop', name: 'Monument loop', from: 3150, priority: 'B', width: 5, points: circle(1400, 35, 40, 16) },
  { id: 'capitol-loop', name: 'Turn-round loop', from: 3434, priority: 'A', width: 7, points: circle(1400, 290, 22, 16) },
]

/** Guide signs of 3.5 and 3.6 (side -1 left, 1 right). */
export const signs = [
  { s: 30, side: -1, text: 'BALTIMORE 2.3 KM' },
  { s: 690, side: -1, text: 'MILESTONES AHEAD' },
  { s: 1560, side: -1, text: 'KEEP LEFT' },
  { s: 1645, side: -1, text: 'SWAP SIDES' },
  { s: 1690, side: 1, text: 'KEEP RIGHT' },
  { s: 1800, side: 1, text: 'DELHI 1.8 KM', back: true },
  { s: 2200, side: 1, text: 'BALTIMORE' },
  { s: 2840, side: 1, text: 'WASHINGTON 0.6 KM' },
]

/** Old island ids, so that old ?at= links still land somewhere sensible. */
export const aliases = { agora: 'home', sacred: 'road', treasury: 'workshop', theatre: 'studio', academy: 'campus', pharos: 'harbour', oracle: 'chai', cove: 'secret' }

/** @returns {string|null} the site id an id or an old alias names */
export function resolveSiteId(id) {
  if (typeof id !== 'string') return null
  if (sites.some(site => site.id === id)) return id
  return Object.hasOwn(aliases, id) ? aliases[id] : null
}

export const spawn = { x: pageSites[0].arrive.x, z: pageSites[0].arrive.z, heading: pageSites[0].arrive.heading }

/** The world rectangle of 2.1. */
export const bounds = { minX: -1300, maxX: 1600, minZ: -640, maxZ: 640 }

/** The spine as a polyline, for readers of the old plan (terrain.roadInfo). */
export const roads = [{ id: 'road', width: 7, points: POINTS.map(([x, z]) => [x, z]) }]

export const layout = {
  name: null,
  route,
  segments,
  sites,
  pageSites,
  attractions,
  milestones,
  blend,
  lanes,
  water,
  bridges,
  tunnels,
  buildings,
  spurs,
  signs,
  aliases,
  resolveSiteId,
  spawn,
  bounds,
  roads,
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}

let ready = null

/**
 * Fill in what needs the road's geometry (the milestones, the stones of the
 * road site, route.length), then freeze. Safe to call more than once.
 * @returns {Promise<typeof layout>}
 */
export function prepareLayout() {
  if (ready) return ready
  ready = import('./route.js').then(({ getRoute }) => {
    const road = getRoute(layout)
    const site = sites.find(entry => entry.id === 'road')
    for (const stone of milestones) {
      const pose = road.poseAt(stone.s, stone.offset)
      stone.x = Math.round(pose.x * 100) / 100
      stone.z = Math.round(pose.z * 100) / 100
      // The stone's face looks at the road: across the road from the left verge.
      stone.heading = road.headingAt(stone.s) - Math.PI / 2
      stone.headingDeg = Math.round(((stone.heading / DEG) % 360 + 360) % 360)
      site.pieces.push({
        id: `road-stone-${stone.index}`, name: stone.stone.join(' '), site: 'road', x: stone.x, z: stone.z,
        facing: stone.heading, size: [0.6, 0.3, 0.95], label: true, collide: true, shape: 'stone',
      })
    }
    route.length = road.length
    return deepFreeze(layout)
  })
  return ready
}

/** System entry point: the plan itself is the api. */
export async function create() {
  return prepareLayout()
}
