// Where the notch is. The window around it is larger than the notch, so that
// it can open. The place that is kept is the edge or middle of the notch
// itself: at the bottom of the screen it opens upwards, at a side inwards.
const WIN = { w: 520, h: 490 };
const GAP = { x: 10, y: 8 }; // from the window's edge to the notch
const OPEN = { w: 500, h: 460 }; // the largest it gets
const between = (n, low, high) => Math.min(Math.max(n, low), Math.max(low, high));

// The window for a place, and the other way round.
function windowAt({ h, v, x, y }) {
  return {
    x: Math.round(h === "left" ? x - GAP.x : h === "right" ? x + GAP.x - WIN.w : x - WIN.w / 2),
    y: Math.round(v === "bottom" ? y + GAP.y - WIN.h : y - GAP.y),
  };
}
function notchAt(win, { h, v }, size) {
  return {
    x: h === "left" ? win.x + GAP.x : h === "right" ? win.x + WIN.w - GAP.x - size.w : win.x + (WIN.w - size.w) / 2,
    y: v === "bottom" ? win.y + WIN.h - GAP.y - size.h : win.y + GAP.y,
    ...size,
  };
}
// The whole notch stays on the screen, up to its very edges.
function keepOn(rect, screen) {
  return {
    ...rect,
    x: between(rect.x, screen.x, screen.x + screen.width - rect.w),
    y: between(rect.y, screen.y, screen.y + screen.height - rect.h),
  };
}
// The place for a notch that was put down here.
function placeFor(rect, screen, workArea = screen) {
  const r = keepOn(rect, screen);
  const right = screen.x + screen.width,
    bottom = screen.y + screen.height;
  const middle = r.x + r.w / 2;
  const h = middle - OPEN.w / 2 < screen.x ? "left" : middle + OPEN.w / 2 > right ? "right" : "center";
  const v = r.y - screen.y <= bottom - (r.y + r.h) ? "top" : "bottom";
  let low = r.y + r.h;
  // Close to the taskbar it rests on it. Pushed on, it goes over it.
  const bar = workArea.y + workArea.height;
  if (v === "bottom" && Math.abs(low - bar) <= 12) low = bar;
  return fit({ h, v, x: h === "left" ? r.x : h === "right" ? r.x + r.w : middle, y: v === "top" ? r.y : low }, screen);
}
// A place still has to be one after the screen changed, with room to open.
function fit({ h, v, x, y }, screen) {
  const right = screen.x + screen.width,
    bottom = screen.y + screen.height;
  return {
    h,
    v,
    x: Math.round(
      h === "left"
        ? between(x, screen.x, right - OPEN.w)
        : h === "right"
          ? between(x, screen.x + OPEN.w, right)
          : between(x, screen.x + OPEN.w / 2, right - OPEN.w / 2),
    ),
    y: Math.round(v === "bottom" ? between(y, screen.y + OPEN.h, bottom) : between(y, screen.y, bottom - OPEN.h)),
  };
}
const home = (screen) => ({ h: "center", v: "top", x: Math.round(screen.x + screen.width / 2), y: screen.y + GAP.y });
// Earlier versions kept the corner of the window.
const upgrade = (saved) =>
  !saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)
    ? null
    : saved.h && saved.v
      ? saved
      : { h: "center", v: "top", x: saved.x + WIN.w / 2, y: saved.y + GAP.y };

module.exports = { WIN, windowAt, notchAt, keepOn, placeFor, fit, home, upgrade };
