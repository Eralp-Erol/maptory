// Center of the map area left free by the floating panels, mirroring overlayPadding() in src/main.js.
export async function freeCenter(page) {
  return page.evaluate(() => {
    const map = document.getElementById("map").getBoundingClientRect();
    const shown = node => node && !node.hidden && node.getClientRects().length && getComputedStyle(node).display !== "none";
    const pad = { top: 64, right: 56, bottom: 40, left: 40 };
    const dock = document.querySelector(".shell-dock");
    if (shown(dock)) pad.bottom = Math.max(pad.bottom, map.bottom - dock.getBoundingClientRect().top + 16);
    const rail = document.querySelector(".map-panel-actions");
    if (shown(rail)) pad.bottom = Math.max(pad.bottom, map.bottom - rail.getBoundingClientRect().top + 12);
    const compact = matchMedia("(max-width: 700px)").matches;
    for (const id of ["explorer", "layer-panel"]) {
      const panel = document.getElementById(id);
      if (shown(panel) && !compact) pad.left = Math.max(pad.left, panel.getBoundingClientRect().right - map.left + 24);
    }
    for (const [a, b, size] of [["left", "right", map.width], ["top", "bottom", map.height]]) {
      const total = pad[a] + pad[b], limit = size * 2 / 3;
      if (total > limit) { pad[a] = pad[a] * limit / total; pad[b] = pad[b] * limit / total; }
    }
    return {
      x: Math.round(pad.left + (map.width - pad.left - pad.right) / 2),
      y: Math.round(pad.top + (map.height - pad.top - pad.bottom) / 2),
    };
  });
}
