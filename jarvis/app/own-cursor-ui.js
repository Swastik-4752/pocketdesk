const cursor = document.getElementById("cursor");
let hiding;
const put = (p) => (cursor.style.transform = `translate(${p.x - 2}px, ${p.y - 2}px)`);
sky.on("mark", ({ route, click }) => {
  clearTimeout(hiding);
  cursor.classList.add("on");
  if (route) {
    const end = route.at(-1);
    put(end);
    if (route.length > 1 && end.t)
      cursor.animate(
        route.map((p) => ({
          transform: `translate(${p.x - 2}px, ${p.y - 2}px)`,
          offset: Math.min(1, p.t / end.t),
        })),
        { duration: end.t },
      );
  }
  if (click) {
    const ring = document.createElement("div");
    ring.className = "ring";
    ring.style.left = click.x + "px";
    ring.style.top = click.y + "px";
    document.body.append(ring);
    ring.animate(
      [{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1.2)", opacity: 0 }],
      { duration: 320, easing: "ease-out", fill: "forwards" },
    ).onfinish = () => ring.remove();
  }
  hiding = setTimeout(() => cursor.classList.remove("on"), 6000);
});
sky.on("clear", () => cursor.classList.remove("on"));
