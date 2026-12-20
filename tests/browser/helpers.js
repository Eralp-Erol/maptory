import { expect } from "@playwright/test";

// The map name at the top opens the map menu: Rename, New map, Open, Export and the layer proposal file.
export async function mapMenu(page, item) {
  const menu = page.locator("#map-menu");
  if (!(await menu.isVisible())) await page.locator("#workspace-name").click();
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: item }).click();
}

// Opens a source's row in the Layers panel (a no-op when it is already open).
export async function openSource(page, title) {
  const row = page.locator(".source-expand", { hasText: title }).first();
  await expect(row).toBeVisible();
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

// Opens one layer of the open source, which shows its legend and filters.
export async function openLayer(page, label) {
  const button = page.locator(".layer-open", { hasText: label }).first();
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  await expect(page.locator(".layer-item", { has: button }).locator(".layer-body")).toBeVisible();
}

// A source's ⋯ menu, then one of its items.
export async function sourceMenu(page, title, item) {
  await page.getByRole("button", { name: `${title}: source options` }).first().click();
  await page.locator("#source-menu").getByRole("menuitem", { name: item }).click();
}

// Files go in through Add data at the foot of the Layers panel; they open in Review.
export async function addFiles(page, files) {
  if (!(await page.locator("#add-data-panel").isVisible())) await page.locator("#add-data").click();
  await page.locator("#studio-file").setInputFiles(files);
  await expect(page.locator("#studio")).toBeVisible();
}

// The names of the sources in the Layers list, top (drawn on top) first.
export function sourceNames(page) {
  return page.locator(".source-name");
}
