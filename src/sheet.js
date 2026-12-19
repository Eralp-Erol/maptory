// Phone bottom sheets: the map panel, record details and the assistant rise from above the dock and stop at
// three heights. The handle is a real button: a tap or the arrow keys change the height, a drag moves it, and
// dragging below the lowest height closes the sheet.
const ORDER = ["peek", "half", "full"];
const NAMES = { peek: "low", half: "half height", full: "full height" };
const TOP_GAP = 60;

export function bottomSheet(node, handle, { name, compact, close, initial = "half" }) {
  let state = initial;
  function heights() {
    const bottom = parseFloat(getComputedStyle(node).bottom) || 0;
    const full = Math.max(160, innerHeight - bottom - TOP_GAP);
    return { peek: Math.min(176, full), half: Math.min(full, Math.round(innerHeight * 0.48)), full };
  }
  function label() {
    handle.setAttribute("aria-label", `${name}: ${NAMES[state]}. Change the height`);
  }
  function set(next) {
    state = next;
    node.dataset.sheet = next;
    if (compact.matches) node.style.height = heights()[next] + "px";
    label();
  }
  function reset() {
    node.style.height = "";
    delete node.dataset.sheet;
  }
  function step(direction) {
    const index = ORDER.indexOf(state) + direction;
    if (index < 0) close();
    else set(ORDER[Math.min(index, ORDER.length - 1)]);
  }
  handle.onclick = event => {
    if (handle.dataset.dragged) {
      delete handle.dataset.dragged;
      return;
    }
    // A tap cycles low → half → full → half; the keyboard has the arrows for finer steps.
    if (event.detail === 0) return step(state === "full" ? -1 : 1);
    set(state === "full" ? "half" : state === "peek" ? "half" : "full");
  };
  handle.onkeydown = event => {
    if (event.key === "ArrowUp") step(1);
    else if (event.key === "ArrowDown") step(-1);
    else return;
    event.preventDefault();
  };
  handle.onpointerdown = event => {
    if (!compact.matches || event.button !== 0) return;
    const start = event.clientY, from = node.getBoundingClientRect().height, limits = heights();
    let moved = false;
    handle.setPointerCapture(event.pointerId);
    node.classList.add("sheet-dragging");
    handle.onpointermove = move => {
      const delta = start - move.clientY;
      if (Math.abs(delta) > 4) moved = true;
      node.style.height = Math.max(64, Math.min(limits.full, from + delta)) + "px";
    };
    handle.onpointerup = handle.onpointercancel = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      node.classList.remove("sheet-dragging");
      if (!moved) return;
      handle.dataset.dragged = "1";
      const height = node.getBoundingClientRect().height;
      if (height < limits.peek * 0.6) {
        set(state);
        close();
        return;
      }
      set(ORDER.reduce((best, key) => Math.abs(limits[key] - height) < Math.abs(limits[best] - height) ? key : best, "peek"));
    };
  };
  compact.addEventListener("change", () => (compact.matches ? set(state) : reset()));
  label();
  return {
    open(next = initial) {
      set(next);
    },
  };
}
