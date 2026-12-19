import { test, expect } from "@playwright/test";
import { addFiles } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
});

test("Review keeps Add to map in view, tracks changes, surfaces unmapped rows and asks before discarding", async ({ page }) => {
  const opener = page.locator("#add-data");
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#add-data-panel .file-drop")).toContainText("Choose files or drop them on the map");

  await addFiles(page, {
    name: "cafes.csv", mimeType: "text/csv",
    buffer: Buffer.from("Name,Latitude,Longitude\nCafe A,41.01,28.97\nCafe B,,\nCafe C,41,abc\n"),
  });
  const studio = page.locator("#studio");
  const apply = page.locator("#apply-studio");
  await expect(apply).toBeEnabled();
  await expect(apply).toHaveText("Add to map");
  await expect(page.locator("#studio-dirty")).toHaveText("There are unapplied changes.");
  const dialog = await studio.boundingBox();
  const button = await apply.boundingBox();
  expect(button.y + button.height).toBeLessThanOrEqual(dialog.y + dialog.height);
  const section = page.locator("#studio-records .record-source").filter({ hasText: "cafes" });
  await expect(section.locator(".import-review-summary")).toHaveText("3 records · 1 on the map · 1 layer");
  await expect(section).toContainText("1 missing location");
  await expect(section).toContainText("1 invalid coordinates");
  await section.locator(".record-review summary").click();
  await expect(section.locator(".record-review")).toHaveAttribute("open", "");
  // Review is not modal: the Layers panel stays usable beside it.
  await expect(page.locator("#explorer")).toBeVisible();

  // Unapplied changes: Discard, × and Esc ask first; declining keeps Review open with the draft.
  const asked = [];
  page.once("dialog", dialog => { asked.push(dialog.message()); dialog.dismiss(); });
  await page.keyboard.press("Escape");
  await expect(studio).toBeVisible();
  page.once("dialog", dialog => { asked.push(dialog.message()); dialog.dismiss(); });
  await studio.getByRole("button", { name: "Close Review" }).click();
  await expect(studio).toBeVisible();
  page.once("dialog", dialog => { asked.push(dialog.message()); dialog.accept(); });
  await page.locator("#studio-cancel").click();
  expect(asked).toEqual(Array(3).fill("Discard the unapplied changes?"));
  await expect(studio).toBeHidden();
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);
});

test("single values in details read as plain text", async ({ page }) => {
  await page.locator("#search").fill("Eastbank Shore");
  await page.locator(".result").first().click();
  const city = page.locator("#fields dt", { hasText: "City" }).first().locator("+ dd");
  await expect(city).toHaveText("İstanbul");
  await expect(city.locator("ul")).toHaveCount(0);
});
