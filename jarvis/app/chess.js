// Finds a chess board in a screenshot, reads its pieces and works out which
// squares a spoken move means. Everything happens on this computer.
const files = "abcdefgh";
const types = "PNBRQK";
const grid = 16;

// ---- the board in the picture -------------------------------------------
// Four squares meet at every inner corner of a board: equal across the
// diagonal, different side by side. 7 by 7 of those in even steps is a board,
// whatever its colours.
function findBoard({ data, width, height }) {
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++)
    gray[p] = (data[i] * 29 + data[i + 1] * 150 + data[i + 2] * 77) >> 8;
  const spots = [];
  const bucket = new Map();
  {
    const d = 4;
    for (let y = 2 * d; y < height - 2 * d; y++)
      for (let x = 2 * d; x < width - 2 * d; x++) {
        const p = y * width + x;
        const a = gray[p - d * width - d],
          b = gray[p - d * width + d],
          c = gray[p + d * width - d],
          e = gray[p + d * width + d];
        if (Math.abs(a - e) > 14 || Math.abs(b - c) > 14 || Math.abs(a + e - b - c) < 36)
          continue;
        const far = 2 * d;
        const a2 = gray[p - far * width - far],
          b2 = gray[p - far * width + far],
          c2 = gray[p + far * width - far],
          e2 = gray[p + far * width + far];
        if (
          Math.abs(a2 - a) > 16 ||
          Math.abs(b2 - b) > 16 ||
          Math.abs(c2 - c) > 16 ||
          Math.abs(e2 - e) > 16
        )
          continue;
        // Neighbouring hits belong to one corner.
        const kx = Math.floor(x / 6),
          ky = Math.floor(y / 6);
        let spot;
        for (let j = -2; j <= 2 && !spot; j++)
          for (let i = -2; i <= 2 && !spot; i++) {
            const s = bucket.get((ky + j) * 10000 + kx + i);
            if (s && Math.abs(s.x / s.n - x) < 9 && Math.abs(s.y / s.n - y) < 9) spot = s;
          }
        if (!spot) {
          spot = { x: 0, y: 0, n: 0 };
          spots.push(spot);
          bucket.set(ky * 10000 + kx, spot);
        }
        spot.x += x;
        spot.y += y;
        spot.n++;
      }
    if (spots.length > 6000) return null;
  }
  const points = spots.filter((s) => s.n >= 3).map((s) => ({ x: s.x / s.n, y: s.y / s.n }));
  if (points.length < 24) return null;
  // The step between corners: the most common gap along a row.
  const votes = new Map();
  for (const a of points)
    for (const b of points) {
      const gap = b.x - a.x;
      if (gap < 18 || gap > 220 || Math.abs(a.y - b.y) > 2.5) continue;
      const key = Math.round(gap);
      votes.set(key, (votes.get(key) || 0) + 1);
    }
  const steps = [...votes.keys()]
    .map((k) => [k, (votes.get(k - 1) || 0) + votes.get(k) + (votes.get(k + 1) || 0)])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k]) => k);
  const corners = (step, ox, oy) => {
    const found = [];
    for (let j = 0; j < 7; j++)
      for (let i = 0; i < 7; i++) {
        const x = ox + i * step,
          y = oy + j * step;
        let near = null,
          distance = Math.max(3, step * 0.06);
        for (const p of points) {
          const gap = Math.max(Math.abs(p.x - x), Math.abs(p.y - y));
          if (gap < distance) ((near = p), (distance = gap));
        }
        if (near) found.push({ i, j, x: near.x, y: near.y });
      }
    return found;
  };
  let best = null;
  const tried = [];
  for (const step of steps)
    for (const { x, y } of points) {
      const found = corners(step, x, y);
      if (found.length >= 20) tried.push({ step, x, y, found });
      if (found.length === 49) break;
    }
  // A board with marked squares misses some corners, perhaps the first one,
  // and then one column too far looks as good. The light and dark squares
  // themselves decide.
  tried.sort((a, b) => b.found.length - a.found.length);
  for (const t of tried.slice(0, 6))
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = t.x + dx * t.step,
          y = t.y + dy * t.step;
        const score = checkered(gray, width, height, x - t.step, y - t.step, t.step);
        if (score < 90 || (best && score <= best.score)) continue;
        const found = corners(t.step, x, y);
        if (found.length >= 20) best = { step: t.step, found, score };
      }
  if (!best) return null;
  // A straight line through the corners found gives the exact step.
  const fit = (index, value) => {
    const n = best.found.length;
    const mi = best.found.reduce((s, p) => s + p[index], 0) / n;
    const mv = best.found.reduce((s, p) => s + p[value], 0) / n;
    let top = 0,
      down = 0;
    for (const p of best.found) {
      top += (p[index] - mi) * (p[value] - mv);
      down += (p[index] - mi) ** 2;
    }
    const slope = down ? top / down : best.step;
    return { slope, start: mv - slope * mi };
  };
  const fx = fit("i", "x"),
    fy = fit("j", "y");
  const size = (fx.slope + fy.slope) / 2;
  if (Math.abs(fx.slope - fy.slope) > size * 0.04) return null;
  const board = { x: fx.start - size, y: fy.start - size, size, sure: best.found.length };
  if (board.x < -size * 0.2 || board.y < -size * 0.2) return null;
  if (board.x + 8 * size > width + size * 0.2 || board.y + 8 * size > height + size * 0.2)
    return null;
  return board;
}

// How many of the 112 neighbouring pairs differ the way a board's squares do.
function checkered(gray, width, height, left, top, step) {
  if (left < -step * 0.2 || top < -step * 0.2) return 0;
  if (left + 8.2 * step > width + step * 0.4 || top + 8.2 * step > height + step * 0.4) return 0;
  const tone = [];
  for (let k = 0; k < 64; k++) {
    const all = [];
    for (const u of [0.1, 0.9])
      for (const v of [0.1, 0.9]) {
        const x = Math.min(width - 1, Math.max(0, Math.round(left + ((k % 8) + u) * step)));
        const y = Math.min(height - 1, Math.max(0, Math.round(top + ((k >> 3) + v) * step)));
        all.push(gray[y * width + x]);
      }
    all.sort((a, b) => a - b);
    tone.push((all[1] + all[2]) / 2);
  }
  let good = 0;
  for (let k = 0; k < 64; k++) {
    const sign = ((k >> 3) + (k % 8)) % 2 ? -1 : 1;
    if (k % 8 < 7 && sign * (tone[k] - tone[k + 1]) > 8) good++;
    if (k < 56 && sign * (tone[k] - tone[k + 8]) > 8) good++;
  }
  return good;
}

// ---- the pieces ----------------------------------------------------------
const n = 48;
// Every square as 48 by 48 colours, read between the pixels so that half a
// pixel more or less changes nothing.
function samples({ data, width, height }, { x: bx, y: by, size }) {
  const out = [];
  for (let k = 0; k < 64; k++) {
    const cell = new Float32Array(n * n * 3);
    for (let j = 0, at = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = bx + ((k % 8) + (i + 0.5) / n) * size - 0.5,
          y = by + ((k >> 3) + (j + 0.5) / n) * size - 0.5;
        const x0 = Math.min(width - 2, Math.max(0, Math.floor(x))),
          y0 = Math.min(height - 2, Math.max(0, Math.floor(y)));
        const fx = Math.min(1, Math.max(0, x - x0)),
          fy = Math.min(1, Math.max(0, y - y0)),
          p = (y0 * width + x0) * 4,
          q = p + width * 4;
        for (let c = 0; c < 3; c++, at++)
          cell[at] =
            (data[p + c] * (1 - fx) + data[p + 4 + c] * fx) * (1 - fy) +
            (data[q + c] * (1 - fx) + data[q + 4 + c] * fx) * fy;
      }
    out.push(cell);
  }
  return out;
}
const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
// What an empty square of one shade looks like, frame and texture included:
// the value most squares of that shade agree on, place by place. Pieces come
// in two colours, so at the start of a game the empty squares still win.
const agreed = (list) => {
  list.sort((a, b) => a - b);
  const m = 11;
  let best = 0;
  for (let i = 1; i + m <= list.length; i++)
    if (list[i + m - 1] - list[i] < list[best + m - 1] - list[best]) best = i;
  return list[best + (m >> 1)];
};
function emptySquare(cells) {
  const out = new Float32Array(n * n * 3);
  for (let at = 0; at < out.length; at++) out[at] = agreed(cells.map((cell) => cell[at]));
  return out;
}
const corners = [];
for (const v of [3, 5, n - 6, n - 4])
  for (const u of [3, 5, n - 6, n - 4]) corners.push(v * n + u);
// One square: is there a piece, whose, and its outline on a 16 by 16 grid.
function readSquare(cell, empty) {
  // A marked square has another colour all over. Its corners show how much.
  const shift = [0, 1, 2].map((c) => median(corners.map((k) => cell[k * 3 + c] - empty[k * 3 + c])));
  const on = new Uint8Array(n * n);
  for (let j = 2; j < n - 2; j++)
    for (let i = 3; i < n - 3; i++) {
      // Coordinates are printed in the corners. No square is judged by them.
      if ((i < n * 0.25 || i >= n * 0.75) && (j < n * 0.27 || j >= n * 0.73)) continue;
      const k = (j * n + i) * 3;
      let off = 0;
      for (let c = 0; c < 3; c++) off += Math.abs(cell[k + c] - empty[k + c] - shift[c]);
      if (off >= 40) on[j * n + i] = 1;
    }
  // A white piece on a light square can fall into parts. All but specks count.
  const piece = [];
  for (let k = 0; k < on.length; k++) {
    if (on[k] !== 1) continue;
    const part = [k];
    on[k] = 2;
    for (let q = 0; q < part.length; q++)
      for (const by of [-1, 1, -n, n, -n - 1, -n + 1, n - 1, n + 1]) {
        const t = part[q] + by;
        if (on[t] === 1) ((on[t] = 2), part.push(t));
      }
    if (part.length > 5) piece.push(...part);
  }
  const spans = Array.from({ length: n }, () => [-1, -1]);
  const tones = [];
  const inside = new Set(piece);
  const count = piece.length;
  for (const k of piece) {
    const i = k % n,
      j = (k / n) | 0,
      span = spans[j];
    if (span[0] < 0 || i < span[0]) span[0] = i;
    if (i > span[1]) span[1] = i;
    // The rim is a blend with the square, so only the inside tells the colour.
    if ([k - 1, k + 1, k - n, k + n].some((t) => !inside.has(t))) continue;
    tones.push((cell[k * 3] * 29 + cell[k * 3 + 1] * 150 + cell[k * 3 + 2] * 77) / 256);
  }
  // Thin white pieces are half outline, so the lighter part decides.
  const bright = tones.sort((a, b) => a - b)[Math.floor(tones.length * 0.7)] || 0;
  const wide = (from, to) =>
    spans.slice(Math.round(from * n), Math.round(to * n)).filter(([a, b]) => a >= 0 && b - a >= 4)
      .length;
  // The dot that marks a possible move is small and never reaches this low.
  if (count < n * n * 0.06 || wide(0.7, 0.84) < 3 || wide(0.4, 0.6) < 3) return null;
  const shape = new Array(grid * grid).fill(0);
  const rows = spans.map(([a], j) => (a >= 0 ? j : -1)).filter((j) => j >= 0);
  const y0 = rows[0],
    y1 = rows.at(-1);
  const x0 = Math.min(...spans.filter(([a]) => a >= 0).map(([a]) => a)),
    x1 = Math.max(...spans.map(([, b]) => b));
  for (let j = 0; j < grid; j++) {
    const [a, b] = spans[Math.round(y0 + ((j + 0.5) / grid) * (y1 - y0))];
    if (a < 0) continue;
    for (let i = 0; i < grid; i++) {
      const x = x0 + ((i + 0.5) / grid) * (x1 - x0);
      if (x >= a && x <= b) shape[j * grid + i] = 1;
    }
  }
  // Height and width too: a pawn is the smallest piece.
  return {
    bright,
    shape,
    tall: (y1 - y0) / n,
    wide: (x1 - x0) / n,
  };
}
function readSquares(picture, board) {
  const all = samples(picture, board);
  const shade = (k) => ((k >> 3) + (k % 8)) % 2;
  const empty = [0, 1].map((s) => emptySquare(all.filter((_, k) => shade(k) === s)));
  const cells = all.map((cell, k) => readSquare(cell, empty[shade(k)]));
  // Two groups, lighter and darker. The widest gap between them is the border.
  const tones = cells.filter(Boolean).map((c) => c.bright).sort((a, b) => a - b);
  let border = 150,
    widest = 20;
  for (let i = 1; i < tones.length; i++) {
    const middle = (tones[i] + tones[i - 1]) / 2;
    if (tones[i] - tones[i - 1] > widest && middle > 60 && middle < 210)
      ((widest = tones[i] - tones[i - 1]), (border = middle));
  }
  for (const c of cells) if (c) c.who = c.bright > border ? "w" : "b";
  return cells;
}
const difference = (a, b) => {
  let off = 0;
  for (let i = 0; i < a.shape.length; i++) if (a.shape[i] !== b.shape[i]) off++;
  return off / a.shape.length + 2.5 * Math.abs(a.tall - b.tall) + 2.5 * Math.abs(a.wide - b.wide);
};
const start = "RNBQKBNR";

class ChessBoard {
  // `shapes` are sets of piece outlines, learned from boards that showed the
  // opening position. Each site draws its pieces differently.
  constructor({ shapes = [], save = () => {} } = {}) {
    this.shapes = shapes;
    this.save = save;
    this.white = null;
  }
  read(picture) {
    const board = findBoard(picture);
    if (!board) return null;
    const cells = readSquares(picture, board);
    const found = cells.map((c, i) => ({ c, row: i >> 3 })).filter(({ c }) => c);
    if (found.length < 2) return null;
    // Whose pieces stand lower decides who sits at the bottom.
    const mean = (who) => {
      const rows = found.filter(({ c }) => c.who === who).map(({ row }) => row);
      return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : 3.5;
    };
    const lean = mean("w") - mean("b");
    const place = [board.x, board.y, board.size].map((v) => Math.round(v / 6)).join();
    if (Math.abs(lean) > 1.6 || !this.white || this.white.place !== place)
      this.white = { place, bottom: lean >= 0 };
    const bottom = this.white.bottom;
    this.learn(cells, bottom);
    const pieces = this.name(cells);
    return {
      board,
      width: picture.width,
      height: picture.height,
      me: bottom ? "w" : "b",
      // By square, a8 first as White sees it.
      squares: bottom ? pieces : pieces.slice().reverse(),
    };
  }
  // The opening position tells what every outline is.
  learn(cells, bottom) {
    const top = bottom ? "b" : "w",
      low = bottom ? "w" : "b";
    const full = (row, who) => cells.slice(row * 8, row * 8 + 8).every((c) => c?.who === who);
    const pawns = (from, who) =>
      cells.slice(from, from + 24).filter((c) => c?.who === who).length === 8;
    if (!full(0, top) || !full(7, low) || !pawns(8, top) || !pawns(32, low)) return;
    const order = bottom ? start : [...start].reverse().join("");
    const set = {};
    for (const [row, who] of [
      [0, top],
      [7, low],
    ])
      for (let i = 0; i < 8; i++) (set[who + order[i]] ||= []).push(cells[row * 8 + i]);
    for (const c of cells.slice(8, 56)) if (c) (set[c.who + "P"] ||= []).push(c);
    for (const key of Object.keys(set)) set[key] = set[key].slice(0, 8).map(({ shape, tall, wide }) => ({ shape, tall, wide }));
    const known = this.shapes.findIndex((s) => this.error(cells, s) < 0.05);
    if (known >= 0) return;
    this.shapes = [set, ...this.shapes].slice(0, 5);
    this.save(this.shapes);
  }
  match(cell, set) {
    let best = { type: "", off: Infinity };
    for (const type of types)
      for (const known of set[cell.who + type] || []) {
        const off = difference(cell, known);
        if (off < best.off) best = { type, off };
      }
    return best;
  }
  error(cells, set) {
    const used = cells.filter(Boolean);
    return used.reduce((sum, c) => sum + this.match(c, set).off, 0) / used.length;
  }
  name(cells) {
    const set = this.shapes
      .map((s) => ({ s, off: this.error(cells, s) }))
      .sort((a, b) => a.off - b.off)[0];
    const names = cells.map((c) => c && { who: c.who, type: set ? this.match(c, set.s).type : "" });
    // Outlines of another piece style would give wrong names. Then no names.
    const kings = (who) => names.filter((p) => p?.who === who && p.type === "K").length;
    // Nobody has more extra queens, rooks or knights than lost pawns.
    const possible = (who) => {
      const n = (type) => names.filter((p) => p?.who === who && p.type === type).length;
      const extra = [["Q", 1], ["R", 2], ["B", 2], ["N", 2]].reduce((sum, [t, m]) => sum + Math.max(0, n(t) - m), 0);
      return kings(who) === 1 && n("P") + extra <= 8;
    };
    const sure = set && set.off < 0.2 && possible("w") && possible("b");
    return sure ? names : names.map((p) => p && { who: p.who, type: "" });
  }
}

// ---- the rules -----------------------------------------------------------
const square = (name) => (8 - +name[1]) * 8 + files.indexOf(name[0]);
const nameOf = (i) => files[i % 8] + (8 - (i >> 3));
const rays = {
  B: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  R: [[1, 0], [-1, 0], [0, 1], [0, -1]],
  N: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
};
rays.Q = rays.K = [...rays.B, ...rays.R];
function reach(squares, from) {
  const piece = squares[from];
  const x = from % 8,
    y = from >> 3;
  const out = [];
  const inside = (a, b) => a >= 0 && b >= 0 && a < 8 && b < 8;
  if (piece.type === "P") {
    const up = piece.who === "w" ? -1 : 1;
    const one = (y + up) * 8 + x;
    if (inside(x, y + up) && !squares[one]) {
      out.push(one);
      const two = (y + 2 * up) * 8 + x;
      if (y === (piece.who === "w" ? 6 : 1) && !squares[two]) out.push(two);
    }
    for (const side of [-1, 1]) {
      if (!inside(x + side, y + up)) continue;
      const to = (y + up) * 8 + x + side;
      const beside = squares[y * 8 + x + side];
      if (squares[to] ? squares[to].who !== piece.who
        : y === (piece.who === "w" ? 3 : 4) && beside?.type === "P" && beside.who !== piece.who)
        out.push(to);
    }
    return out;
  }
  for (const [dx, dy] of rays[piece.type] || [])
    for (let k = 1; k < (["N", "K"].includes(piece.type) ? 2 : 8); k++) {
      const a = x + dx * k,
        b = y + dy * k;
      if (!inside(a, b)) break;
      const to = b * 8 + a;
      if (squares[to]?.who !== piece.who) out.push(to);
      if (squares[to]) break;
    }
  return out;
}
function after(squares, from, to) {
  const next = squares.slice();
  if (next[from]?.type === "P" && from % 8 !== to % 8 && !next[to]) next[(from >> 3) * 8 + (to % 8)] = null;
  next[to] = next[from];
  next[from] = null;
  return next;
}
function inCheck(squares, who) {
  const king = squares.findIndex((p) => p?.who === who && p.type === "K");
  return (
    king >= 0 &&
    squares.some((p, i) => p && p.who !== who && p.type && reach(squares, i).includes(king))
  );
}
function castles(squares, who) {
  const home = who === "w" ? 56 : 0;
  const is = (i, type) => squares[home + i]?.who === who && squares[home + i].type === type;
  const out = [];
  if (!is(4, "K") || inCheck(squares, who)) return out;
  const clear = (cells) => cells.every((i) => !squares[home + i]);
  const safe = (i) => !inCheck(after(squares, home + 4, home + i), who);
  if (is(7, "R") && clear([5, 6]) && safe(5) && safe(6)) out.push({ from: home + 4, to: home + 6, castle: "O-O" });
  if (is(0, "R") && clear([1, 2, 3]) && safe(3) && safe(2)) out.push({ from: home + 4, to: home + 2, castle: "O-O-O" });
  return out;
}
function legalMoves(squares, who) {
  const out = [];
  squares.forEach((p, from) => {
    if (p?.who !== who || !p.type) return;
    for (const to of reach(squares, from))
      if (!inCheck(after(squares, from, to), who)) out.push({ from, to, type: p.type });
  });
  return [...out, ...castles(squares, who).map((m) => ({ ...m, type: "K" }))];
}

// ---- a modest opponent for games against the computer ----------------------
const worth = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
function value(squares, who) {
  let sum = 0;
  for (let i = 0; i < 64; i++) {
    const p = squares[i];
    if (!p) continue;
    const x = i % 8,
      y = i >> 3;
    const middle = 3.5 - Math.max(Math.abs(x - 3.5), Math.abs(y - 3.5));
    const ahead = p.who === "w" ? 6 - y : y - 1;
    let v = worth[p.type];
    if (p.type === "P") v += ahead * ahead * 3 + middle * 8;
    else if (p.type === "K") v -= middle * 14;
    else v += middle * (p.type === "Q" ? 3 : 11) - (p.type !== "R" && y === (p.who === "w" ? 7 : 0) ? 12 : 0);
    sum += p.who === who ? v : -v;
  }
  return sum;
}
const other = (who) => (who === "w" ? "b" : "w");
// The move that keeps most after looking a few moves ahead. Leaves out what a
// picture cannot tell: taking in passing, and moves that failed before.
function bestMove(squares, who, { ms = 900, without = [], now = () => performance.now() } = {}) {
  const end = now() + ms;
  const moves = (sq, w, all = true) => {
    const out = [];
    for (let from = 0; from < 64; from++) {
      if (sq[from]?.who !== w) continue;
      for (const to of reach(sq, from)) {
        if (sq[from].type === "P" && from % 8 !== to % 8 && !sq[to]) continue;
        if (all || sq[to]) out.push({ from, to, gain: sq[to] ? worth[sq[to].type] * 10 - worth[sq[from].type] : -10000 });
      }
    }
    return out.sort((a, b) => b.gain - a.gain);
  };
  const play = (sq, { from, to, castle }) => {
    const next = after(sq, from, to);
    if (next[to].type === "P" && (to < 8 || to > 55)) next[to] = { who: next[to].who, type: "Q" };
    if (castle) {
      const row = to & ~7;
      const [rook, beside] = castle === "O-O" ? [row + 7, row + 5] : [row, row + 3];
      next[beside] = next[rook];
      next[rook] = null;
    }
    return next;
  };
  let late = false;
  const search = (sq, w, depth, alpha, beta) => {
    if (late || (late = now() > end)) return 0;
    const quiet = depth <= 0;
    if (quiet) {
      const stand = value(sq, w);
      if (stand >= beta || depth < -4) return stand;
      alpha = Math.max(alpha, stand);
    }
    let any = quiet;
    for (const m of moves(sq, w, !quiet)) {
      const taken = sq[m.to];
      if (taken?.type === "K") return 100000 + depth;
      const next = play(sq, m);
      if (!quiet && inCheck(next, w)) continue;
      any = true;
      const v = -search(next, other(w), depth - 1, -beta, -alpha);
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return any ? alpha : inCheck(sq, w) ? -50000 - depth : 0;
  };
  let list = legalMoves(squares, who).filter(
    (m) => !without.includes(m.from + "-" + m.to) &&
      !(m.type === "P" && m.from % 8 !== m.to % 8 && !squares[m.to]),
  );
  if (!list.length) return null;
  let best = list[0];
  for (let depth = 1; depth <= 6 && !late; depth++) {
    let alpha = -Infinity;
    const scored = [];
    for (const m of list) {
      const v = -search(play(squares, m), other(who), depth - 1, -Infinity, -alpha) + (m.castle ? 40 : 0);
      if (late) break;
      scored.push({ m, v });
      alpha = Math.max(alpha, v);
    }
    if (late) break;
    scored.sort((a, b) => b.v - a.v);
    list = scored.map(({ m }) => m);
    best = list[0];
  }
  return best;
}

// ---- what was said -------------------------------------------------------
const spokenPieces = [
  [/\b(?:pawn|pawns|pyada|pyaada|pyade|sipahi)\b|प्यादा|प्यादे|सिपाही/gu, "P"],
  [/\b(?:knight|night|horse|ghoda|ghode)\b|घोड़ा|घोड़े|घोडा/gu, "N"],
  [/\b(?:bishop|oont|unt)\b|ऊंट|ऊँट/gu, "B"],
  [/\b(?:rook|elephant|hathi|haathi)\b|हाथी/gu, "R"],
  [/\b(?:queen|rani|wazir|vazir)\b|रानी|वज़ीर|वजीर/gu, "Q"],
  [/\b(?:king|raja)\b|राजा/gu, "K"],
];
// "e2e4", "Nf3", "exd5", "O-O" and "pawn to e5", "queen takes d5", "castle".
// Undefined when the words are not a move, so other requests stay requests.
function parseMove(input) {
  let s = String(input || "").trim().replace(/[.!?।]+$/u, "");
  if (/^(?:o-?o-?o|0-0-0)[+#]?$/i.test(s)) return { castle: "O-O-O" };
  if (/^(?:o-?o|0-0)[+#]?$/i.test(s)) return { castle: "O-O" };
  const san = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([QRBN]))?[+#]?$/.exec(s);
  if (san) {
    const [, type, file, rank, to, promote] = san;
    if (file && rank && !type) return { from: file + rank, to, promote };
    return { type: type || "P", file, rank, to, promote };
  }
  s = s.toLowerCase().replace(/^(?:ok(?:ay)?|now|please|play|move|and|then|chalo|chal)[, ]+/g, "").replace(/^(?:the|my|play|move)\s+/g, "");
  if (/^(?:castle|castling)(?: (?:king ?side|short|right))?$/.test(s)) return { castle: "O-O" };
  if (/^(?:castle|castling) (?:queen ?side|long|left)$/.test(s)) return { castle: "O-O-O" };
  for (const [words, letter] of spokenPieces) s = s.replace(words, " " + letter + " ");
  s = s
    .replace(/\b([a-h]) ?[- ]? ?([1-8])\b/g, "$1$2")
    .replace(/\b(?:takes?|captures?|kills?|to|on|at|from|the|my|move|play|and|then|square|maaro|maro|chalo|chalao|pe|par|ko|se)\b|से|पर|को|मारो|चलो/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const said = /^(?:([PNBRQK]) )?(?:([a-h][1-8]) )?([a-h][1-8])(?: (?:promote )?([NBRQ]))?$/.exec(s);
  if (!said) return;
  const [, type, from, to, promote] = said;
  if (from) return { from, to, type, promote };
  return { type: type || "P", to, promote };
}
const names = { P: "pawn", N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" };
// The two squares of a move in this position, or an Error that says why not.
function resolveMove(position, input) {
  const move = parseMove(input);
  if (!move) throw Error("That is not a chess move. Give it like e4, Nf3, exd5, e2e4 or O-O.");
  const { squares, me } = position;
  const known = squares.every((p) => !p || p.type);
  const legal = known ? legalMoves(squares, me) : [];
  const describe = (m) => nameOf(m.from) + nameOf(m.to);
  if (move.castle) {
    const found = castles(squares, me).find((m) => m.castle === move.castle);
    if (known && !found) throw Error(`${move.castle} is not possible in this position.`);
    const home = me === "w" ? 56 : 0;
    const short = move.castle === "O-O";
    if (
      !known &&
      ([4, short ? 7 : 0].some((i) => squares[home + i]?.who !== me) ||
        (short ? [5, 6] : [1, 2, 3]).some((i) => squares[home + i]))
    )
      throw Error(`${move.castle} is not possible in this position.`);
    return found || { from: home + 4, to: home + (move.castle === "O-O" ? 6 : 2) };
  }
  const to = square(move.to);
  if (move.from) {
    const from = square(move.from);
    if (squares[from]?.who !== me)
      throw Error(`There is no ${me === "w" ? "white" : "black"} piece on ${move.from}.`);
    if (known && !legal.some((m) => m.from === from && m.to === to))
      throw Error(`The ${names[squares[from].type]} on ${move.from} cannot go to ${move.to}.`);
    return { from, to, promote: move.promote };
  }
  // A pawn stands right behind the square it moves to.
  if (!known && move.type === "P" && !move.file && !squares[to]) {
    const back = me === "w" ? 8 : -8;
    if (squares[to + back]?.who === me) return { from: to + back, to, promote: move.promote };
    const far = to + 2 * back;
    if (!squares[to + back] && far >> 3 === (me === "w" ? 6 : 1) && squares[far]?.who === me)
      return { from: far, to };
  }
  if (!known)
    throw Error("The pieces could not be told apart. Give both squares, such as e2e4.");
  const found = legal.filter(
    (m) =>
      m.type === move.type &&
      m.to === to &&
      !m.castle &&
      (!move.file || files[m.from % 8] === move.file) &&
      (!move.rank || 8 - (m.from >> 3) === +move.rank),
  );
  if (found.length === 1) return { ...found[0], promote: move.promote };
  if (found.length)
    throw Error(
      `More than one ${names[move.type]} can go to ${move.to}: ${found.map(describe).join(" or ")}. Ask which one.`,
    );
  throw Error(`No ${names[move.type]} can go to ${move.to} in this position.`);
}
// Where a square is, from 0 to 1000 across the whole picture.
function centre({ board, me, width, height }, i) {
  const at = me === "w" ? i : 63 - i;
  return {
    x: ((board.x + ((at % 8) + 0.5) * board.size) * 1000) / width,
    y: ((board.y + ((at >> 3) + 0.5) * board.size) * 1000) / height,
  };
}
// The page itself says that nobody is on the other side.
const againstComputer = (title) =>
  /\b(?:computer|bots?|stockfish|puzzles?|practice|analysis|training|a\.?i\.? level)\b/i.test(String(title));
const key = ({ squares }) => squares.map((p) => (p ? p.who : ".")).join("");
function describe(position) {
  const { squares, me } = position;
  const rows = [];
  for (let r = 0; r < 8; r++)
    rows.push(
      8 - r + "  " +
        squares
          .slice(r * 8, r * 8 + 8)
          .map((p) => (!p ? "." : !p.type ? p.who : p.who === "w" ? p.type : p.type.toLowerCase()))
          .join(" "),
    );
  const known = squares.every((p) => !p || p.type);
  return (
    `Chess board read from the screen (capitals are White, small letters Black):\n${rows.join("\n")}\n   a b c d e f g h\n` +
    `The user plays ${me === "w" ? "White" : "Black"} (at the bottom).` +
    (known
      ? ` Possible moves for the user: ${legalMoves(squares, me).map((m) => nameOf(m.from) + nameOf(m.to)).join(" ")}.`
      : " w and b are pieces whose kind is not known.") +
    (known && inCheck(squares, me) ? " The user is in check." : "")
  );
}

module.exports = {
  findBoard, readSquares, bestMove, ChessBoard, parseMove, resolveMove, legalMoves, centre, describe, nameOf, square, key, againstComputer,
};
