import { test, expect } from "@playwright/test";
import { mapMenu, sourceMenu } from "./helpers.js";
import { readFile } from "node:fs/promises";

const source = (id, title, offset) => ({
  id,
  dataset: {
    format: "maptory", version: 1, id: "survey-" + id, title,
    data: {
      type: "FeatureCollection",
      features: ["Cedar", "Pine", "Bench"].map((name, index) => ({
        type: "Feature", id: id + index,
        geometry: { type: "Point", coordinates: [offset + index / 4, 0] },
        properties: { name: title + " " + name },
      })),
    },
    layers: [{ id: "points", label: title + " points", geometry: "Point", style: { color: "#287a71", size: 8 } }],
    filters: [],
    details: { titleField: "name", fields: [{ field: "name", label: "Name" }] },
  },
});
const surveys = {
  format: "maptory-workspace", version: 1, revision: 0, groups: [],
  sources: [source("alpha", "Alpha", 0), source("beta", "Beta", 2), source("gamma", "Gamma", 4)],
};
const openWorkspace = (page, workspace = surveys) => page.locator("#file").setInputFiles({
  name: "surveys.maptory.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(workspace)),
});
// The list as a tree: a source's name, or a folder's name with what it holds (subfolders nested the same way).
const shape = page => page.locator("#layers > .source-list").evaluate(function walk(list) {
  return [...list.children].filter(item => item.matches("li.source-item")).map(item => {
    const name = item.querySelector(":scope > .source-row .source-name")?.textContent;
    const inner = item.querySelector(":scope > .folder-sources");
    return item.classList.contains("folder-item") ? [name, inner ? walk(inner) : []] : name;
  });
});
// Drags an item's grip to a point on another row: "before" its top quarter, "into" its middle, "after" its bottom.
async function drag(page, title, target, where) {
  const grip = await page.getByRole("button", { name: `Move ${title}`, exact: true }).boundingBox();
  const row = await page.locator(".source-row", { hasText: target }).first().boundingBox();
  const y = row.y + row.height * { before: 0.1, into: 0.5, after: 0.9 }[where];
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, y, { steps: 8 });
  await page.mouse.up();
}
const folderMenu = async (page, title, item) => {
  await page.getByRole("button", { name: `${title}: folder options` }).click();
  await page.locator("#source-menu").getByRole("menuitem", { name: item }).click();
};

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await openWorkspace(page);
  await expect(page.locator(".source-name")).toHaveText(["Gamma", "Beta", "Alpha"]);
});

test("sources go into named folders that collapse, hide and survive a reload and the exported file", async ({ page }) => {
  await sourceMenu(page, "Beta", "New folder…");
  const rename = page.getByRole("textbox", { name: "Folder name" });
  await expect(rename).toBeFocused();
  await rename.fill("  Field   surveys ");
  await rename.press("Enter");
  await expect(page.getByRole("button", { name: /Field surveys\s*, folder, 1 source/ })).toBeFocused();
  await expect(page.locator("#notice")).toContainText("Renamed to Field surveys.");
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta"]], "Alpha"]);

  await sourceMenu(page, "Alpha", "Move to Field surveys");
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta", "Alpha"]]]);
  await expect(page.locator("#notice")).toContainText("Moved Alpha to Field surveys.");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta"]], "Alpha"]);
  await sourceMenu(page, "Alpha", "Move to Field surveys");

  // One switch hides every source in the folder.
  await expect(page.locator("#count")).toHaveText("9 / 9");
  await page.getByRole("checkbox", { name: "Field surveys: show the folder" }).uncheck();
  await expect(page.locator("#count")).toHaveText("3 / 9");
  await expect(page.getByRole("checkbox", { name: "Alpha: show the source" })).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Field surveys: show the folder" }).check();
  await expect(page.locator("#count")).toHaveText("9 / 9");

  // The folder's row collapses it, and it stays collapsed after a reload.
  await page.getByRole("button", { name: /Field surveys\s*, folder/ }).click();
  await expect(page.getByRole("button", { name: /Field surveys\s*, folder/ })).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".source-name")).toHaveText(["Gamma", "Field surveys"]);
  await page.reload();
  await expect(page.locator(".source-name")).toHaveText(["Gamma", "Field surveys"]);
  await page.getByRole("button", { name: /Field surveys\s*, folder/ }).click();
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta", "Alpha"]]]);

  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  expect(saved.folders.map(folder => folder.title)).toEqual(["Field surveys"]);
  await openWorkspace(page, surveys);
  await expect.poll(() => shape(page)).toEqual(["Gamma", "Beta", "Alpha"]);
  await openWorkspace(page, saved);
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta", "Alpha"]]]);
});

test("a folder moves as one; its sources move inside it; Take out and Ungroup keep the sources", async ({ page }) => {
  await sourceMenu(page, "Alpha", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await sourceMenu(page, "Gamma", "Move to New folder");
  await expect.poll(() => shape(page)).toEqual(["Beta", ["New folder", ["Alpha", "Gamma"]]]);

  await folderMenu(page, "New folder", "Move up");
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha", "Gamma"]], "Beta"]);
  await expect(page.locator("#notice")).toContainText("New folder is now drawn above Beta.");
  await page.getByRole("button", { name: "Move New folder" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => shape(page)).toEqual(["Beta", ["New folder", ["Alpha", "Gamma"]]]);
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha", "Gamma"]], "Beta"]);

  // Inside a folder, Move up and down stay among its sources.
  await sourceMenu(page, "Gamma", "Move up");
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Gamma", "Alpha"]], "Beta"]);
  await page.getByRole("button", { name: "Gamma: source options" }).click();
  await expect(page.locator("#source-menu").getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await sourceMenu(page, "Gamma", "Take out of New folder");
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha"]], "Gamma", "Beta"]);
  await folderMenu(page, "New folder", "Rename");
  await page.getByRole("textbox", { name: "Folder name" }).fill("Parks");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await folderMenu(page, "Parks", "Ungroup");
  await expect.poll(() => shape(page)).toEqual(["Alpha", "Gamma", "Beta"]);
  await expect(page.locator("#notice")).toContainText("Ungrouped Parks; its contents stay on the map.");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha"]], "Gamma", "Beta"]);
});

test("a folder dragged by its grip moves to where it is dropped", async ({ page }) => {
  await sourceMenu(page, "Alpha", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await expect.poll(() => shape(page)).toEqual(["Gamma", "Beta", ["New folder", ["Alpha"]]]);
  const grip = await page.getByRole("button", { name: "Move New folder" }).boundingBox();
  const target = await page.locator(".source-item", { hasText: "Gamma" }).first().boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, target.y + 6, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha"]], "Gamma", "Beta"]);
});

test("on a phone folder rows and their menus keep 44 px targets", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator("#toggle-layers").click();
  await sourceMenu(page, "Beta", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  const small = () => page.evaluate(() => [...document.querySelectorAll("#layers button, #layers input, #source-menu button")]
    .filter(node => {
      const box = node.getBoundingClientRect();
      return box.width && box.height && !node.closest("[hidden]") && (box.width < 44 || box.height < 44);
    })
    .map(node => node.ariaLabel || node.textContent.trim().slice(0, 24)));
  expect(await small()).toEqual([]);
  await page.getByRole("button", { name: "New folder: folder options" }).click();
  await expect(page.locator("#source-menu")).toBeVisible();
  expect(await small()).toEqual([]);
});

test("New folder makes an empty folder; sources and folders are dragged into folders and subfolders", async ({ page }) => {
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  const name = page.getByRole("textbox", { name: "Folder name" });
  await expect(name).toBeFocused();
  await name.fill("Parks");
  await name.press("Enter");
  await expect.poll(() => shape(page)).toEqual([["Parks", []], "Gamma", "Beta", "Alpha"]);
  await expect(page.locator(".folder-empty")).toContainText("drag layers here");

  await drag(page, "Alpha", "Parks", "into");
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha"]], "Gamma", "Beta"]);
  await expect(page.locator("#notice")).toContainText("Moved Alpha to Parks.");
  // The draw order follows the tree: what is higher in the list is drawn on top.
  await drag(page, "Gamma", "Alpha", "after");
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha", "Gamma"]], "Beta"]);

  // A subfolder from the folder's menu, then a source dragged into it.
  await folderMenu(page, "Parks", "New subfolder");
  await page.getByRole("textbox", { name: "Folder name" }).fill("North");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await expect.poll(() => shape(page)).toEqual([["Parks", [["North", []], "Alpha", "Gamma"]], "Beta"]);
  await drag(page, "Beta", "North", "into");
  await expect.poll(() => shape(page)).toEqual([["Parks", [["North", ["Beta"]], "Alpha", "Gamma"]]]);

  // A folder drags out with what it holds; it is never offered as a place inside itself.
  await page.getByRole("button", { name: "North: folder options" }).click();
  const menu = page.locator("#source-menu");
  await expect(menu.getByRole("menuitem", { name: /Move to North/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Take out of Parks" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Take out of Parks" }).click();
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha", "Gamma"]], ["North", ["Beta"]]]);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => shape(page)).toEqual([["Parks", [["North", ["Beta"]], "Alpha", "Gamma"]]]);

  // Two folders stay open at once, and the tree survives a reload.
  await expect(page.locator(".folder-expand[aria-expanded='true']")).toHaveCount(2);
  await page.reload();
  await expect.poll(() => shape(page)).toEqual([["Parks", [["North", ["Beta"]], "Alpha", "Gamma"]]]);
});

test("Duplicate keeps a second copy of a source that can live in another folder", async ({ page }) => {
  await sourceMenu(page, "Beta", "Duplicate");
  await expect.poll(() => shape(page)).toEqual(["Gamma", "Beta", "Beta (copy)", "Alpha"]);
  await expect(page.locator("#notice")).toContainText("Made a copy: Beta (copy).");
  await sourceMenu(page, "Beta (copy)", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await expect.poll(() => shape(page)).toEqual(["Gamma", "Beta", ["New folder", ["Beta (copy)"]], "Alpha"]);
  // Each copy is switched on and off on its own.
  await page.getByRole("checkbox", { name: "Beta (copy): show the source" }).uncheck();
  await expect(page.getByRole("checkbox", { name: "Beta: show the source" })).toBeChecked();
  await expect(page.locator("#count")).toHaveText("9 / 12");
});

test("the Layers panel is resized by its edge, with the keyboard, and the width is kept", async ({ page }) => {
  const panel = page.locator("#explorer");
  const handle = page.getByRole("separator", { name: "Panel width" });
  const width = async () => Math.round((await panel.boundingBox()).width);
  expect(await width()).toBe(320);
  const edge = await handle.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 40);
  await page.mouse.down();
  await page.mouse.move(edge.x + 120, edge.y + 40, { steps: 5 });
  await page.mouse.up();
  expect(Math.abs(await width() - 438)).toBeLessThan(6);
  await handle.focus();
  await page.keyboard.press("Home");
  expect(await width()).toBe(280);
  await page.keyboard.press("ArrowRight");
  expect(await width()).toBe(296);
  await page.reload();
  expect(await width()).toBe(296);
  await page.getByRole("separator", { name: "Panel width" }).dblclick();
  expect(await width()).toBe(320);
});

test("the Layers button lines up with the zoom buttons and sits just above the panel", async ({ page }) => {
  const button = await page.locator("#toggle-layers").boundingBox();
  const zoom = await page.locator("#map .maplibregl-ctrl-top-right").boundingBox();
  const panel = await page.locator("#explorer").boundingBox();
  expect(Math.abs(button.y - (zoom.y + 10))).toBeLessThan(3);
  expect(Math.round(panel.y - (button.y + button.height))).toBe(8);
});

test("holding a dragged source over a closed folder opens it, and it stays open only when the drop lands inside", async ({ page }) => {
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  await page.getByRole("textbox", { name: "Folder name" }).fill("Parks");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await drag(page, "Alpha", "Parks", "into");
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha"]], "Gamma", "Beta"]);
  const expand = page.locator(".folder-row", { hasText: "Parks" }).locator(".folder-expand");
  await expand.click();
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".source-name", { hasText: "Alpha" })).toHaveCount(0);

  // Held over the folder, it opens; moved away and dropped elsewhere, it closes again.
  const hold = async title => {
    const grip = await page.getByRole("button", { name: `Move ${title}`, exact: true }).boundingBox();
    const row = await page.locator(".folder-row", { hasText: "Parks" }).boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, row.y + row.height / 2, { steps: 8 });
    await page.waitForTimeout(800);
    await page.mouse.move(grip.x + grip.width / 2, row.y + row.height / 2 + 1);
    await expect(page.locator(".source-name", { hasText: "Alpha" })).toBeVisible();
    return grip;
  };
  let grip = await hold("Beta");
  const beta = await page.locator(".source-row", { hasText: "Beta" }).first().boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, beta.y + beta.height * 0.9, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".source-name", { hasText: "Alpha" })).toHaveCount(0);
  await expect(expand).toHaveAttribute("aria-expanded", "false");

  // Dropped at a place inside, it stays open.
  grip = await hold("Gamma");
  const alpha = await page.locator(".source-row", { hasText: "Alpha" }).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, alpha.y + alpha.height * 0.9, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha", "Gamma"]], "Beta"]);
  await expect(page.locator(".folder-row", { hasText: "Parks" }).locator(".folder-expand")).toHaveAttribute("aria-expanded", "true");
});
