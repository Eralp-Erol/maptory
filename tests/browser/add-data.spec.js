import { test, expect } from "@playwright/test";
import { mapMenu } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);
});

test("the map name opens the map menu; Undo and the theme are map tools", async ({ page }) => {
  const name = page.locator("#workspace-name");
  await expect(name).toHaveText("Sample rail systems");
  await expect(name).toHaveAttribute("aria-haspopup", "menu");
  // The bar holds only panel toggles: Layers (top left on wide screens) and the Assistant.
  const bar = page.getByRole("navigation", { name: "Panels" });
  const items = (await bar.locator(":scope > button:visible").allTextContents()).map(text => text.trim());
  expect(items.every(item => item === "Assistant")).toBe(true);
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  await expect(tools.getByRole("button")).toHaveText(["", "", ""]);
  await expect(tools.getByRole("button", { name: "Basemap: Map" })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Undo" })).toBeDisabled();
  const theme = tools.getByRole("button", { name: "Dark theme" });
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "false");

  await name.click();
  const menu = page.locator("#map-menu");
  await expect(menu).toBeVisible();
  await expect(name).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem")).toHaveText(["Rename", "New map", "Delete map…", "Open map file…", "Export map file", "Layer proposal file…"]);
  // The open map leads the menu, checked, and has the focus.
  const open = menu.getByRole("menuitemradio", { checked: true });
  await expect(open).toContainText("open");
  await expect(open).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "New map" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitem", { name: "Layer proposal file…" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-expanded", "false");
  // A second click on the name closes the menu it opened.
  await name.click();
  await expect(menu).toBeVisible();
  await name.click();
  await expect(menu).toBeHidden();
});

test("an example map joins the map from Add data, then Undo takes it away", async ({ page }) => {
  await page.locator("#add-data").click();
  await expect(page.locator("#add-data")).toHaveAttribute("aria-expanded", "true");
  await page.locator("#example-maps").getByRole("button", { name: "Vegan places in Berlin" }).click();
  await expect(page.locator("#notice")).toContainText("Added Vegan places in Berlin");
  await expect(page.locator(".source-name")).toHaveText(["Vegan places in Berlin", "Sample rail systems"]);
  await expect(page.locator("#count-all")).toHaveText("2");
  await expect(page.locator("#workspace-name")).toHaveText("Untitled map");
  await expect(page.locator("#add-data-panel")).toBeHidden();
  await expect(page.locator("#undo-studio")).toBeEnabled();
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);
  await expect(page.locator("#undo-studio")).toBeDisabled();
});

test("a file dropped on the map shows a hint, then opens Review with the file in the preview", async ({ page }) => {
  const files = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["Name,Latitude,Longitude\nCafe A,41.01,28.97\n"], "dropped.csv", { type: "text/csv" }));
    return transfer;
  });
  const map = page.locator("#map");
  await map.dispatchEvent("dragover", { dataTransfer: files });
  await expect(page.locator("#drop-hint")).toBeVisible();
  await expect(page.locator("#drop-hint")).toHaveText("Drop to add data");
  await map.dispatchEvent("drop", { dataTransfer: files });
  await expect(page.locator("#drop-hint")).toBeHidden();
  const review = page.locator("#studio");
  await expect(review).toBeVisible();
  await expect(review.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
  await expect(page.locator("#studio-status")).toHaveText("1 source ready to add.");
  await expect(review.locator(".record-source h3")).toHaveText(["dropped"]);
  await expect(page.locator("#apply-studio")).toHaveText("Add to map");
  await page.locator("#apply-studio").click();
  await expect(review).toBeHidden();
  await expect(page.locator(".source-name")).toHaveText(["dropped", "Sample rail systems"]);
});

test("Review is not modal: the Layers panel stays usable, and Esc or Discard closes it", async ({ page }) => {
  await page.locator("#add-data").click();
  await page.locator("#studio-file").setInputFiles({ name: "cafes.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Latitude,Longitude\nCafe A,41.01,28.97\n") });
  const review = page.locator("#studio");
  await expect(review).toBeVisible();
  // The add-data section closes once the files are chosen.
  await expect(page.locator("#add-data-panel")).toBeHidden();
  await page.locator(".source-expand", { hasText: "Sample rail systems" }).click();
  await expect(page.locator(".source-expand").first()).toHaveAttribute("aria-expanded", "true");
  page.once("dialog", dialog => dialog.dismiss());
  await review.locator("#studio-cancel").click();
  await expect(review).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#studio-x").focus();
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);
});

test("Open map file and Export map file live in the map menu", async ({ page }) => {
  const download = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  expect((await download).suggestedFilename()).toMatch(/\.maptory\.json$/);
  // The open map is kept in the map menu, so the file chooser opens without asking.
  const chooser = page.waitForEvent("filechooser");
  await mapMenu(page, "Open map file…");
  await chooser;
  await expect(page.locator("#open-confirm")).toBeHidden();
});

test("the map credits start folded to their button", async ({ page }) => {
  // A tiny stand-in basemap that carries credits, so the attribution has something to fold.
  await page.unrouteAll();
  await page.route("https://tiles.openfreemap.org/styles/**", route => route.fulfill({ json: {
    version: 8,
    sources: { base: { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: "Test basemap credits" } },
    layers: [{ id: "base", type: "circle", source: "base" }],
  } }));
  await page.goto("/");
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);
  const credits = page.locator(".maplibregl-ctrl-attrib");
  await expect(credits).toHaveClass(/maplibregl-compact/);
  await expect(credits).not.toHaveClass(/maplibregl-compact-show/);
  expect((await credits.boundingBox()).width).toBeLessThanOrEqual(40);
});
