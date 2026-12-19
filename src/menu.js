// A small menu in a popover: the arrow keys move between its items, Esc or a click elsewhere closes it, and focus
// goes back to the button that opened it. On a phone it rises from above the bar, like the layer options.
const compact = matchMedia("(max-width: 700px)");
const items = menu => [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled)')];

function place(menu, button, beside, before) {
  if (compact.matches) {
    menu.style.left = menu.style.top = "";
    return;
  }
  const anchor = button.getBoundingClientRect();
  const side = beside?.getBoundingClientRect();
  const left = side ? side.right + 8 : before ? anchor.left - menu.offsetWidth - 8 : anchor.left + anchor.width / 2 - menu.offsetWidth / 2;
  const top = side ? anchor.top - 6 : before ? anchor.top : anchor.bottom + 6;
  menu.style.left = Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(top, innerHeight - menu.offsetHeight - 8)) + "px";
}

let opener = null, pressedOpener = null;
// A press on the open menu's own button closes the menu (as any press outside it does); the click that follows
// must not open it again. Esc and a chosen item close it without this, so the next click opens it.
document.addEventListener("pointerdown", event => {
  pressedOpener = opener && document.querySelector('[role="menu"]:popover-open') && opener.contains(event.target) ? opener : null;
}, true);
export function bindMenu(menu) {
  if (menu.dataset.bound) return;
  menu.dataset.bound = "1";
  menu.addEventListener("toggle", event => {
    const open = event.newState === "open";
    opener?.setAttribute("aria-expanded", String(open));
    // Esc or a chosen item gives focus back to the button; a click elsewhere keeps the focus it moved.
    const lost = !document.activeElement || document.activeElement === document.body || menu.contains(document.activeElement);
    if (!open && lost && opener?.isConnected) opener.focus();
  });
  menu.addEventListener("keydown", event => {
    const list = items(menu);
    const index = list.indexOf(document.activeElement);
    const target = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (target === undefined) {
      if (event.key === "Tab") menu.hidePopover();
      return;
    }
    event.preventDefault();
    list[(target + list.length) % list.length]?.focus();
  });
}

// Closes the menu and puts focus back on its button before an item's action runs, so the action can move focus
// on from there (or a re-render can find the button again).
export function closeMenu(menu) {
  if (opener?.isConnected) opener.focus();
  if (menu.matches(":popover-open")) menu.hidePopover();
}
// Runs `run` for a menu item after closing its menu.
export function onMenuItem(item, run) {
  item.onclick = () => {
    closeMenu(item.closest('[role="menu"]'));
    run();
  };
}

// Opens `menu` for `button`; `beside` places it to the right of a panel instead of under the button, and
// `before` to the left of the button (for buttons on the right edge).
export function showMenu(menu, button, { beside, before = false } = {}) {
  bindMenu(menu);
  if (pressedOpener === button) {
    pressedOpener = null;
    if (!menu.matches(":popover-open")) return;
  }
  if (menu.matches(":popover-open")) {
    menu.hidePopover();
    if (opener === button) return;
  }
  opener = button;
  button.setAttribute("aria-expanded", "true");
  menu.showPopover();
  place(menu, button, beside, before);
  // A choice menu starts on the current choice.
  (menu.querySelector('[aria-checked="true"]') ?? items(menu)[0])?.focus();
}

// Fills a menu with items: [label, run, { disabled, danger, icon }] or "-" for a separator.
export function fillMenu(menu, entries, makeIcon) {
  menu.replaceChildren();
  for (const entry of entries) {
    if (entry === "-") {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      sep.setAttribute("role", "separator");
      menu.append(sep);
      continue;
    }
    const [label, run, { disabled = false, danger = false, icon } = {}] = entry;
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.disabled = disabled;
    if (danger) item.classList.add("danger");
    if (icon && makeIcon) item.append(makeIcon(icon));
    item.append(label);
    onMenuItem(item, run);
    menu.append(item);
  }
}
