// Rebuild the two original pixel covers with node scripts/artwork.mjs.
// Integer scanlines keep the geometry crisp at both thumbnail and player sizes.
import { writeFileSync } from 'node:fs'

const N = 256
let state = 0
const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
const roll = (a, b) => Math.floor(a + random() * (b + 1 - a))
const { round, floor, abs, sin, min, max, hypot, sqrt } = Math
const clamp = x => min(1, max(x, 0))
const canvas = new Uint32Array(N * N)
const get = (x, y) => canvas[y * N + x]
function dot(x, y, color) {
  x = round(x); y = round(y)
  if (x >= 0 && x < N && y >= 0 && y < N) canvas[y * N + x] = color
}
function mix(a, b, t, steps = 24) {
  t = round(clamp(t) * steps) / steps
  const channel = shift => round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t) << shift
  return channel(16) | channel(8) | channel(0)
}
function row(x1, x2, y, color) {
  for (let x = round(x1); x <= round(x2); x++) dot(x, y, color)
}
function box(x1, y1, x2, y2, color) {
  for (let y = round(y1); y <= round(y2); y++) row(x1, x2, y, color)
}
function line(x1, y1, x2, y2, color) {
  const n = max(1, round(max(abs(x1 - x2), abs(y1 - y2))))
  for (let i = 0; i <= n; i++) dot(x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n, color)
}
function poly(points, color) {
  const ys = points.map(p => p[1])
  for (let y = min(...ys); y <= max(...ys); y++) {
    const intersections = []
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length]
      if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) intersections.push(x0 + (x1 - x0) * (y - y0) / (y1 - y0))
    }
    intersections.sort((a, b) => a - b)
    for (let i = 0; i < intersections.length; i += 2) row(intersections[i], intersections[i + 1], y, color)
  }
}
function disk(x, y, r, color) {
  for (let j = -r; j <= r; j++) {
    const s = sqrt(r * r - j * j)
    row(x - s, x + s, y + j, color)
  }
}
function glow(x, y, r, color, strength = 1, aspect = 1) {
  for (let v = max(0, y - r); v <= min(255, y + r); v++) {
    for (let u = max(0, floor(x - r * aspect)); u <= min(255, x + r * aspect); u++) {
      const d = hypot((u - x) / aspect, v - y) / r
      if (d < 1) dot(u, v, mix(get(u, v), color, strength * (1 - d) ** 2))
    }
  }
}
function flare(x, y, size, color, tint) {
  glow(x, y, size * 3, tint, 0.6)
  row(x - size, x + size, y, tint)
  line(x, y - size, x, y + size, tint)
  dot(x, y, color)
}
function band(stops) {
  for (let i = 1; i < stops.length; i++) {
    const [y0, a] = stops[i - 1], [y1, b] = stops[i]
    for (let y = y0; y <= y1; y++) row(0, 255, y, mix(a, b, (y - y0) / (y1 - y0)))
  }
}
function save(name) {
  const groups = new Map()
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N;) {
      const start = x, c = get(x++, y)
      while (x < N && get(x, y) === c) x++
      const width = x - start
      groups.set(c, (groups.get(c) || '') + 'M' + start + ' ' + y + 'h' + width + 'v1h-' + width + 'z')
    }
  }
  const paths = [...groups].map(([color, pixels]) =>
    '<path fill="#' + color.toString(16).padStart(6, '0') + '" d="' + pixels + '"/>')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 256 256" shape-rendering="crispEdges">\n'
    + paths.join('\n') + '\n</svg>\n'
  writeFileSync(new URL('../public/' + name + '.svg', import.meta.url), svg)
}

function ridge(points, shade, light, bottom, roughness, sunX) {
  let noise = 0
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i]
    const lit = (y1 > y0) === (x1 < sunX)
    for (let x = x0; x < x1; x++) {
      noise = noise * 0.65 + (random() - 0.5) * roughness
      const top = round(y0 + (y1 - y0) * (x - x0) / (x1 - x0) + noise)
      const depth = lit ? round(5 + 2.5 * sin(x / 4) + 2 * sin(x / 10) + roll(0, 2)) : roll(0, 2)
      line(x, top, x, bottom, shade)
      if (depth) line(x, top, x, min(bottom, top + depth), mix(shade, light, lit ? 0.7 : 0.32))
      if (lit) dot(x, top, light)
    }
  }
}

const ink = 0x040e20, indigo = 0x0d2937, teal = 0x187470, glowGold = 0xffac50
function pine(x, y, height, color, edge) {
  const top = y - height, bend = round(height / 16)
  line(x - bend, y, x + bend, top, color)
  if (height > 18) line(x - bend + 1, y, x + bend + 1, top, color)
  for (let v = 2; v < height * 0.87; v++) {
    const center = x + bend * (1 - 2 * v / height)
    const spread = (0.25 + 0.75 * (v % 6) / 6) * (2 + v / 4)
    for (const dir of [-1, 1]) {
      const end = center + dir * (0.5 + random() * spread)
      line(center, top + v, end, top + v + spread * 0.42, color)
      if (dir === 1 && random() < 0.5) dot(end, top + v + spread * 0.42, edge)
    }
  }
}

function temple(x, base) {
  const tip = base - 83
  line(x, tip - 21, x, tip, ink)
  for (let k = 1; k < 7; k++) row(x - k / 3, x + k / 3, tip - 2 * k, ink)
  disk(x, tip - 15, 1, ink)
  box(x - 24, base - 3, x + 24, base, ink)
  for (let story = 0; story < 5; story++) {
    const y = base - 16 * story, w = 30 - 3 * story, core = w - 11
    box(x - core, y - 14, x + core, y, ink)
    box(x - core + 1, y - 9, x + core - 1, y - 2, 0x69332a)
    for (let u = x - core + 2; u < x + core - 1; u++) {
      const c = (u + 128) % 4
      if (c === 0) line(u, y - 10, u, y - 1, ink)
      else if (c !== 1) line(u, y - 8, u, y - 4, u > x ? 0xffcf78 : 0xe77b44)
    }
    row(x - core, x + core, y - 6, 0x4c2624)
    row(x - core - 3, x + core + 3, y - 3, ink)
    box(x - core - 4, y - 1, x + core + 4, y, ink)
    row(x - core - 3, x + core + 4, y, teal)
    for (let u = x - core - 3; u <= x + core + 3; u += 3) line(u, y - 4, u, y, ink)
    for (let j = -w; j <= w; j++) {
      const p = abs(j) / w
      const edge = y - 11 - (story === 4 ? 12 : 7) * (1 - p) ** 2 - 4 * p ** 8
      line(x + j, edge, x + j, y - 9 - 3 * p ** 8, ink)
      if (j > 0) dot(x + j, edge, j % 3 ? teal : 0x45b2a1)
      if (p < 0.85 && j % 4 === 0) dot(x + j, edge + 1, indigo)
    }
    for (const dir of [-1, 1]) {
      const u = x + (w - 4) * dir
      line(u, y - 11, u, y - 6, ink)
      dot(u, y - 7, glowGold)
      glow(u, y - 7, 4, 0xff6533, 0.4)
    }
  }
}

function tide() {
  state = 3813
  band([[0, 0x04122f], [66, 0x0a5369], [117, 0x3caea7], [149, 0xa2ffe0],
    [153, 0x3ab3ae], [181, 0x156578], [242, 0x072444], [255, 0x081b35]])
  glow(162, 77, 125, 0x33ffdb, 0.8)
  for (let i = 0; i < 180; i++) {
    const x = roll(0, 255), y = roll(0, 96)
    dot(x, y, mix(get(x, y), 0xafffe8, random()))
  }
  for (const [x, y, n] of [[37, 31, 2], [105, 61, 1], [206, 29, 1], [235, 40, 2], [87, 16, 1]]) {
    flare(x, y, n, 0xfeffda, 0x68cbce)
  }
  for (let j = 0; j < 46; j++) dot(92 + j, 45 - j * 0.57, mix(0x9ffff1, 0x0e4259, j / 46))
  flare(92, 45, 1, 0xcafffc, 0x6eeded)
  glow(162, 77, 78, 0x66ffde)
  disk(162, 77, 43, 0x76efd8)
  disk(162, 77, 42, 0xe1ffe9)
  for (let i = 0; i < 80; i++) {
    const x = roll(-36, 36), y = roll(-36, 36), r = roll(1, 7)
    if (hypot(x, y) + r <= 41 && (x + y > 4 || x < -20)) disk(162 + x, 77 + y, r, i % 4 ? 0xc1fbe2 : 0xd1ffe4)
  }
  for (const [x, y, w, h] of [[0, 63, 52, 14], [0, 80, 107, 12], [25, 100, 120, 10],
    [202, 65, 60, 12], [181, 88, 85, 9], [136, 109, 124, 9], [91, 120, 68, 6]]) {
    const light = y > 85 ? 0x80e7cd : 0x49b8b2, shade = y > 85 ? 0x278885 : 0x14586f
    for (let i = 0; i < w; i++) {
      const u = x + i, t = i / w
      const depth = round(h * (x > 120 ? t : 1 - t) * (1 + sin(i / 6) * 0.35 + sin(i / 2) * 0.12) + random() * 1.5)
      if (depth < 1) continue
      line(u, y - depth, u, y, shade)
      if (depth > 2) dot(u, y - depth, light)
      if (i % 6 === 0) row(u - 9, u + 2, y + roll(1, 3), shade)
    }
  }
  ridge([[0, 104], [38, 98], [89, 134], [124, 110], [163, 140], [209, 99], [255, 114]], 0x328c8b, 0x83dbc5, 147, 2, 162)
  ridge([[0, 90], [40, 115], [74, 103], [104, 120], [125, 136], [158, 145], [183, 142], [224, 112], [256, 91]], 0x1b606e, 0x49aaa0, 149, 2.8, 162)
  ridge([[0, 81], [30, 95], [67, 133], [112, 145], [141, 150], [188, 150], [230, 131], [256, 119]], 0x103850, 0x206575, 151, 1.7, 162)
  for (let i = 0; i < 95; i++) {
    const x = roll(50, 255)
    if (abs(x - 162) > 31) dot(x, roll(148, 151), i % 3 ? 0xffcd86 : 0xd37151)
  }
  // Fragment the moon path into horizontal wavelets, broader near the camera.
  for (let y = 152; y < N; y++) {
    const f = (y - 152) / 104
    const width = 17 + 70 * f
    for (let j = 0; j < 40; j++) {
      const x = roll(0, 255), d = abs(x - 162) / width
      const strength = clamp(1.05 - d + (random() - 0.58) * 0.8)
      const c = mix(get(x, y), strength > 0.76 ? 0xc8ffe3 : 0x39e8d1, 0.08 + strength * 0.85)
      const size = roll(1, 4 + 8 * f)
      row(x - floor(size / 2), x + floor(size / 2), y, random() < 0.18 ? mix(get(x, y), ink, 0.32) : c)
    }
  }
  for (let i = 0; i < 18; i++) {
    const x = roll(137, 186), y = roll(156, 210)
    if (i % 3 === 0) flare(x, y, 1, 0xe9ffdc, 0x92fbdf)
  }
  // A fishing boat and a warm lantern against the far shore.
  poly([[201, 181], [224, 181], [228, 179], [224, 184], [205, 184]], ink)
  poly([[207, 181], [210, 178], [217, 178], [221, 181]], ink)
  line(211, 176, 210, 163, ink)
  poly([[212, 165], [219, 176], [212, 177]], 0x174159)
  line(210, 164, 203, 180, indigo)
  glow(221, 180, 5, glowGold, 0.6)
  dot(221, 180, 0xffec94)
  for (let i = 0; i < 6; i++) row(220 - i % 2, 222 + i % 3, 185 + 2 * i, mix(glowGold, 0x186c76, i / 5))
  for (const [x, y, size] of [[135, 85, 3], [147, 90, 2], [141, 96, 2], [205, 79, 3]]) {
    line(x - size, y - 2, x, y, 0x175060)
    line(x, y, x + size, y - 1, 0x175060)
  }
  temple(56, 161)
  ridge([[0, 141], [24, 155], [81, 158], [98, 177], [107, 200], [140, 216], [179, 250], [202, 255], [256, 258]], ink, indigo, 255, 4, 166)
  for (const [x, y, h] of [[86, 169, 40], [99, 185, 26], [13, 165, 84], [25, 168, 43],
    [8, 166, 56], [112, 214, 40], [125, 217, 26], [139, 227, 24], [159, 248, 33]]) pine(x, y, h, ink, 0x205261)
  for (let i = 0; i < 33; i++) {
    const y = 161 + i * 2, x = 58 + i * 0.9 + 12 * sin(i / 4)
    row(x - i / 3 - 3, x + i / 3 + 3, y, i % 2 ? indigo : 0x124045)
    if (i % 6 === 0) {
      const u = round(x + i / 3 + 3)
      line(u, y, u, y - 5, ink)
      glow(u, y - 5, 10, 0xfe7029, 0.65)
      box(u, y - 6, u + 1, y - 4, 0xffcc79)
    }
  }
  ridge([[0, 155], [34, 191], [91, 221], [113, 231], [156, 256], [256, 264]], 0x030916, indigo, 255, 3, 150)
  for (let i = 0; i < 180; i++) {
    const x = roll(0, 184), y = roll(165, 255)
    if (x < 1.36 * (y - 165) + 38) dot(x, y, i % 16 ? 0x0b2533 : 0xff9458)
  }
  ridge([[0, 259], [189, 258], [231, 234], [256, 220]], ink, indigo, 255, 3, 180)
  pine(245, 240, 56, ink, indigo)
  pine(233, 243, 32, ink, indigo)
  save('tide')
}

const plum = 0x170d31, night = 0x0d0a21, burgundy = 0x45113a, red = 0xff3443, amber = 0xff9544
function peak(a, peakX, peakY, b, base, dark, lit, sunX) {
  const dir = peakX < sunX ? 1 : -1
  const flank = dir > 0 ? b : a
  poly([[a, base], [peakX, peakY], [b, base]], dark)
  const offset = (flank - peakX) * 0.32
  poly([[peakX, peakY], [peakX + offset * 0.6, peakY * 0.55 + base * 0.45],
    [peakX + offset * 0.15, peakY * 0.65 + base * 0.35], [peakX + offset, base], [flank, base]], lit)
  for (let j = 0; j < 5; j++) {
    const t = 0.18 + j * 0.125 + random() / 10
    const x = peakX + (flank - peakX) * t
    const y = peakY + (base - peakY) * t
    const n = random() * 0.8
    poly([[x, y], [x + offset * n, base], [x - offset * random(), base]], mix(dark, lit, random() * 0.46))
    line(x, y, x + offset * n, base, mix(dark, lit, 0.7))
  }
  line(peakX, peakY, flank, base, mix(lit, red, 0.45))
}

function powerLine(x, y, h, color) {
  const top = y - h, w = round(h * 0.064)
  for (const dir of [-1, 1]) {
    line(x, top, x + dir * w, y, color)
    line(x, top, x + dir * (w - 1), y, color)
    for (let j = 1; j <= 7; j++) line(x - dir * w * (j - 1) / 7, top + h * (j - 1) / 7, x + dir * w * j / 7, top + h * j / 7, color)
  }
  for (const k of [0.09, 0.18, 0.29]) {
    const offset = h * k
    const arm = (0.067 + k / 3) * h
    row(x - arm, x + arm, top + offset, color)
    for (const dir of [-1, 1]) {
      line(x, top + offset + h / 20, x + dir * arm, top + offset, color)
      line(x + dir * arm, top + offset, x + dir * arm, top + offset + h / 35, color)
    }
  }
  flare(x, top, 1, 0xffebab, red)
}

function roadAt(y) {
  const t = (y - 147) / 108
  return { center: 149 - 39 * sin(1.35 * Math.PI * t) + 10 * t, w: 1 + t ** 1.16 * 170, t }
}

function coupe() {
  // Long-exposure taillight streaks and a low, backlit rear silhouette.
  for (let y = 188; y < 256; y++) {
    const { center, w } = roadAt(y)
    for (const dir of [-1, 1]) {
      const x = round(center + dir * 0.235 * w) - 1
      const t = (y - 188) / 68
      const width = round(7 + t * 9)
      for (let i = -width; i <= width; i++) {
        const c = (1 - abs(i) / width) ** 2 * (1 - t * 0.64)
        dot(x + i, y, mix(get(x + i, y), 0xff1547, c))
      }
      if (t <= 0.6) row(x, x + 1, y, mix(0xff9d50, 0xff194b, t / 0.6))
    }
  }
  const black = 0x09081b
  glow(111, 190, 6, 0xd71038, 0.95, 4)
  box(94, 186, 98, 191, black)
  box(125, 186, 129, 191, black)
  poly([[93, 182], [97, 180], [103, 175], [121, 175], [126, 180], [130, 182], [130, 188], [128, 190], [95, 190], [93, 188]], black)
  row(104, 120, 175, 0xc13e49)
  poly([[104, 176], [120, 176], [124, 180], [99, 180]], 0x4c1638)
  line(103, 176, 98, 180, 0xee3a42)
  line(121, 176, 125, 180, 0xca3146)
  row(94, 129, 181, black)
  row(95, 128, 181, burgundy)
  box(108, 186, 114, 187, 0x793746)
  for (const [x0, x1] of [[95, 107], [116, 128]]) {
    const middle = round((x0 + x1) / 2)
    glow(middle, 184, 5, 0xff0f3f, 0.8, 2.9)
    box(x0, 183, x1, 184, 0xff283a)
    row(x0 + 1, x1 - 1, 183, 0xffdc90)
    row(x0 + 2, x1 - 2, 188, 0x4c1433)
  }
}

function rush() {
  state = 51984
  band([[0, 0x2d0b38], [42, 0xb5143c], [86, 0xfa2e2f], [133, 0xff8e47], [163, 0xff5945], [255, 0x210f37]])
  glow(147, 90, 150, 0xff5124, 0.95)
  for (let i = 0; i < 145; i++) {
    const x = roll(0, 255), y = roll(0, 90)
    dot(x, y, mix(get(x, y), 0xffceb0, random() * 0.8))
  }
  // Wind-swept cloud bands angled towards the horizon.
  for (let i = 0; i < 85; i++) {
    const x = roll(-60, 300), y = roll(-16, 104)
    const dir = x < 145 ? 1 : -1, w = roll(12, 72)
    const h = random() * 6
    if (abs(x - 145) < 70 && y > 24) continue
    const c = mix(y < 40 ? 0x470e34 : 0xb91d41, 0xff6234, random() * 0.7)
    const dy = w * ((115 - y) / 220) * (1 + random() * 0.4)
    poly([[x, y], [x + w * dir, y + dy], [x + w * dir * 0.55, y + dy * 0.55], [x, y + h]], c)
    if (i % 3 === 0) line(x, y + h, x + w * dir * 0.64, y + dy * 0.64 + 0.7, 0xff6a48)
  }
  glow(146, 85, 95, 0xffac31, 0.88)
  for (let y = -46; y <= 46; y++) {
    const w = sqrt(46 * 46 - y * y)
    if ((y > 5 && y % 6 === 0) || (y > 20 && y % 6 === 1)) continue
    row(146 - w, 146 + w, y + 85, mix(0xfff3a5, 0xff8134, ((y + 46) / 92) ** 1.8))
  }
  for (let i = 0; i < 15; i++) {
    const x = roll(109, 185), y = roll(60, 109)
    if (abs(x - 146) > 27) row(x - 11, x + 7, y, 0xff5d20)
  }
  for (const [x, y, r] of [[89, 39, 2], [40, 19, 1], [214, 27, 1], [192, 75, 2]]) flare(x, y, r, 0xffefb8, 0xff975e)
  ridge([[0, 87], [22, 75], [59, 96], [90, 84], [138, 139], [164, 120], [177, 128], [228, 70], [256, 87]], 0xb4213d, 0xff6844, 155, 2.4, 146)
  // The city is almost dissolved in the glare, far beyond the mountain pass.
  for (let j = 0; j < 55; j++) {
    const x = roll(112, 179), y = roll(117, 146), w = roll(1, 5)
    box(x, y, x + w, 153, 0xb7243c)
    line(x, y, x, y - roll(0, 9), 0xb7243c)
    for (let i = y + 1; i < 148; i += 4) dot(x + 1, i, 0xff9442)
  }
  peak(22, 101, 90, 148, 157, 0x70123e, 0xc42541, 146)
  peak(149, 196, 92, 250, 159, 0x70123e, 0xbd2744, 146)
  peak(-10, 59, 61, 136, 158, 0x501331, 0xa41942, 146)
  peak(162, 224, 71, 290, 167, 0x421339, 0xa91943, 146)
  peak(-15, 23, 50, 133, 205, 0x2a1036, 0x68113a, 146)
  peak(-17, 81, 102, 144, 186, 0x2b1239, 0x78163d, 146)
  peak(150, 211, 107, 268, 187, 0x331239, 0x79153f, 146)
  peak(143, 266, 35, 275, 178, 0x2a123b, 0x66133d, 146)
  peak(-55, -28, 57, 123, 194, plum, burgundy, 146)
  peak(156, 256, 90, 306, 218, plum, 0x531338, 146)
  peak(-50, 27, 102, 154, 244, plum, 0x371034, 146)
  peak(118, 228, 144, 369, 266, night, 0x2d1339, 146)
  ridge([[0, 144], [65, 167], [98, 157], [124, 170], [161, 168], [211, 166], [256, 138]], night, 0x36103b, 255, 1.4, 146)
  for (const [x, y, h] of [[92, 167, 39], [69, 172, 65], [28, 190, 133]]) powerLine(x, y, h, night)
  for (const [x1, x2, y1, y2, sag] of [[-25, 28, 21, 69, 9], [28, 69, 69, 113, 9], [69, 92, 113, 132, 5], [92, 120, 132, 147, 5]]) {
    for (const offset of [-0.3, 0.18, 0.76]) {
      for (let i = 0; i <= 50; i++) {
        const t = i / 50
        const y = (y1 + offset * (184 - y1) / 5) * (1 - t) + (y2 + offset * (184 - y2) / 5) * t + 4 * t * (1 - t) * sag
        dot(x1 + (x2 - x1) * t, y, night)
      }
    }
  }
  for (let y = 147; y <= 255; y++) {
    const { center: x, w, t } = roadAt(y)
    row(x - w, x + w, y, mix(0x92103b, 0x180d30, t ** 0.5))
    for (const dir of [-1, 1]) {
      const shoulder = x + w * dir
      const width = 4 + t * 38
      for (let k = -width; k < width; k++) {
        dot(shoulder + k, y, mix(night, 0xff143c, (1 - abs(k / width)) ** 2))
      }
      const lane = x + 0.33 * w * dir
      if (floor(190 / (5 + t * 100)) % 2 === 0) row(lane - 2 * t, lane + 2 * t, y, 0xee5976)
      for (const [k, color, size] of [[1.12, red, 0.9], [1, 0xffdc91, 2.8], [0.96, amber, 1],
        [0.90, 0xff2746, 1.7], [0.8, 0xff5046, 0.8], [0.72, 0xca194d, 1]]) {
        const center = x + w * dir * k
        row(center - size * t, center + size * t, y, color)
      }
    }
  }
  for (const [y, h] of [[151, 3], [155, 4], [161, 6], [172, 9], [192, 15], [225, 22]]) {
    const { center, w } = roadAt(y)
    for (const dir of [-1, 1]) {
      const x = round(center + w * dir * 1.17)
      box(x - floor(h / 10), y - h, x + floor(h / 10), y, night)
      box(x - floor(h / 12), y - h, x, y - h * 0.75, amber)
      glow(x, y - h, floor(h / 2) + 2, red, 0.6)
      dot(x, y - h, 0xffefb7)
    }
  }
  glow(149, 145, 32, 0xff5418, 1.1)
  glow(149, 147, 8, 0xffdf70, 1, 4)
  flare(149, 147, 2, 0xffffff, 0xffedb5)
  coupe()
  save('rush')
}

tide()
rush()
