// The living start photo of PICK YOUR SIN (kit/backdrop.js): the pool on the left, the bunker on the right.
// The side you point at lights up and the other one steps back. A tap left is a splash, a tap right is the drop.
const PINK = [255, 60, 150], RED = [255, 90, 80];
let drop = 0;

/** Keeps drawings on the bunker side of the slanted cut. */
function bunker(s, fn) {
  const { g } = s, [a, b] = s.spec.split, top = s.at(a, 0, 0.45), end = s.at(b, 1, 0.45);
  g.save(); g.beginPath(); g.moveTo(...top); g.lineTo(s.width, top[1]); g.lineTo(s.width, end[1]); g.lineTo(...end); g.closePath(); g.clip(); fn(); g.restore();
}

let swapWait = 0;

export default {
  bpm: 145, amp: 0.014,
  torch: { color: [255, 170, 190], size: 0.26, power: 0.5 },
  photos: {
    home: { eggs: [[0.06, 0.66, 0.06]], split: [0.533, 0.473], lasers: [[0.548, 0.085], [0.945, 0.065]], glasses: [0.19, 0.62, 0.26, 0.82],
      lamps: [{ x: 0.726, y: 0.0625, r: 0.05, c: [255, 170, 240], kind: "spot" }, { x: 0.86, y: 0.042, r: 0.035, c: [255, 170, 240], kind: "spot" }, { x: 0.157, y: 0.368, r: 0.035, c: [255, 240, 200] }] },
    "home-small": { eggs: [[0.1, 0.05, 0.045]], split: [0.595, 0.4], lasers: [[0.55, 0.25], [1, 0.27]], glasses: [0.23, 0.65, 0.37, 0.78],
      lamps: [{ x: 0.69, y: 0.236, r: 0.035, c: [255, 170, 240], kind: "spot" }, { x: 0.93, y: 0.222, r: 0.025, c: [255, 170, 240], kind: "spot" }, { x: 0.175, y: 0.515, r: 0.02, c: [255, 240, 200] }] },
  },
  sounds: { swap: (t, k) => { [523, 659, 784, 1047].forEach((f, i) => k.blip("triangle", f, t + i * 0.07, 0.3, 0.09)); [131, 123, 110, 98].forEach((f, i) => k.blip("sawtooth", f, t + 0.45 + i * 0.12, 0.25, 0.1)); }, fizz: (t, k) => { k.noise(t, 0.5, 0.14, 4000, 9000, 1); k.blip("triangle", 2093, t, 0.35, 0.09); k.blip("triangle", 2637, t + 0.05, 0.35, 0.07); } },
  tick(s, dt) {
    drop = Math.max(0, drop - dt * 0.7);
    const p = s.ptr, on = Math.max(0, s.side || 0), top = s.spec.lasers[0][1];
    bunker(s, () => {
      s.spec.lasers.forEach(([x, y], j) => { for (let i = -2; i <= 2; i++) {
        const w = s.calm ? 0 : Math.sin(s.t * 0.8 + i * 1.3 + j) * 0.05, tx = (j ? 0.5 : 1.02), ty = top + 0.22 + w + i * (0.045 + drop * 0.08) + (p.y - top - 0.22) * on * 0.8;
        s.beam(x, y, tx, ty, 0.3, i % 2 ? PINK : RED, 0.16 + on * 0.32 + drop * 0.45);
      } });
      s.behind(0.74);
    });
  },
  // Easter egg: rest the pointer on the folded towel by the pool (tall photo: the top of the curtain). Heaven and hell trade places: devils over the pool, angels in the bunker.
  egg: {
    life: 7, sound: "swap",
    start() { swapWait = 0; },
    draw(s, k, dt) {
      s.swap = Math.max(0, Math.min(1, k * 9, (1 - k) * 7)); if (k > 0.8 || (swapWait -= dt) > 0) return; swapWait = s.calm ? 0.9 : 0.16;
      const cut = s.spec.split[1], left = Math.random() < 0.5, [l, r] = s.span, x = left ? s.rnd(l, cut - 0.03) : s.rnd(cut + 0.08, r), [px] = s.at(x, 1);
      s.add({ x: px, y: s.height + s.unit * 5, vx: 0, vy: s.rnd(-46, -28), size: s.rnd(4.5, 8), life: s.rnd(2.2, 3.2), w: s.rnd(0, 6), face: left ? "😈" : "😇", draw(g, p, f, u) { g.rotate(Math.sin(p.age * 3 + p.w) * 0.25); g.globalAlpha = Math.min(1, f * 4); g.font = `${p.size * u}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(p.face, Math.sin(p.age * 2 + p.w) * u * 2, 0); } });
    },
  },
  click(s, x, y) {
    const [a, b] = s.spec.split, [gx0, gy0, gx1, gy1] = s.spec.glasses;
    if (x > a + (b - a) * y) {
      drop = 1; s.flash([255, 60, 140], 0.3); for (const l of s.spec.lamps) if (l.kind === "spot") l.hit = 1.4;
      s.pulse("stir", x, 0.42, { r: 0.12, v: 1, life: 1.7, grow: 0.5 }); s.burst(x, y, 44, { speed: 62, up: 25, colors: [PINK, RED, [255, 255, 255]] }); return "impact";
    }
    if (x > gx0 && x < gx1 && y > gy0 && y < gy1) { s.burst((gx0 + gx1) / 2, gy0 + 0.02, 46, { speed: 26, up: 30, g: -6, size: 0.5, life: 1.5, spread: 1.6, dir: -Math.PI / 2, colors: [[255, 236, 180], [255, 255, 255]] }); return "fizz"; }
    if (s.water(x, y) > 0.3) { s.burst(x, y, 34, { speed: 42, up: 46, g: 125, size: 0.7, life: 0.85, spread: 2, dir: -Math.PI / 2, colors: [[215, 252, 255], [90, 220, 245]] }); return "drip"; }
    s.burst(x, y, 26, { colors: [[0, 224, 255], [255, 255, 255], [255, 226, 160]] });
  },
};
