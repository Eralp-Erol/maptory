import { test, expect } from "@playwright/test";

const PHOTO = "https://photos.example.test/mustafa.svg";
const place = (id, coordinates, properties) => ({ type: "Feature", id, geometry: { type: "Point", coordinates }, properties });
const workspace = {
  format: "maptory-workspace", version: 1, revision: 0, groups: [],
  sources: [{ id: "doner", dataset: {
    format: "maptory", version: 1, id: "doner", title: "Döner places",
    data: { type: "FeatureCollection", features: [
      place("p12", [13.388, 52.494], {
        name: "N° 12 Mustafa's Gemüse Kebap", category: "Kebab stand", rating: "4.5", reviews: "21384",
        description: "Grilled vegetables, feta and lemon. ".repeat(12).trim(), image: PHOTO,
        address: "Mehringdamm 32", city: "Berlin", website: "https://www.mustafas.de/", phone: "+49 30 123 456",
        trap: "javascript:alert(1)", founded: "2006",
      }),
      place("st", [13.5, 52.6], { name: "183rd Street", lines: ["4"], wheelchair: "No" }),
    ] },
    layers: [{ id: "points", label: "Döner places", geometry: "Point", style: { color: "#c0392b", size: 8 } }],
    filters: [],
    details: { titleField: "name", fields: ["name", "category", "rating", "reviews", "description", "image", "address", "city", "website", "phone", "trap", "founded", "lines", "wheelchair"]
      .map(field => ({ field, label: field[0].toUpperCase() + field.slice(1) })) },
  } }],
};

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.route(PHOTO, route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 16 9"><rect width="16" height="9" fill="#d9a35b"/></svg>' }));
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#file").setInputFiles({ name: "doner.maptory.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(workspace)) });
  await expect(page.locator(".source-name")).toHaveText(["Döner places"]);
});
const open = async (page, name) => {
  await page.locator("#search").fill(name);
  await page.locator(".result", { hasText: name }).first().click();
  await expect(page.locator("#detail")).toBeVisible();
};

test("a ranked place shows its badge, rating, chip, picture, clamped description, address and safe links", async ({ page }) => {
  await open(page, "Mustafa");
  const card = page.locator("#detail");
  await expect(page.locator("#detail-title")).toHaveText("N° 12 Mustafa's Gemüse Kebap");
  await expect(card.locator(".place-rank")).toHaveText("N° 12");
  await expect(card.locator(".place-rating")).toHaveAttribute("aria-label", "Rated 4.5 out of 5, 21384 reviews");
  await expect(card.locator(".place-chip")).toHaveText(["Kebab stand"]);
  const img = card.locator(".place-image img");
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(img).toHaveAttribute("alt", "Mustafa's Gemüse Kebap");
  const description = card.locator(".place-description");
  await expect(description).toHaveClass(/clamped/);
  await card.getByRole("button", { name: "More" }).click();
  await expect(description).not.toHaveClass(/clamped/);
  await expect(card.locator(".place-address")).toHaveText(/Mehringdamm 32\s*Berlin/);
  const links = card.locator(".place-links a");
  await expect(links).toHaveText(["mustafas.de", "+49 30 123 456", "OpenStreetMap"]);
  await expect(links.nth(0)).toHaveAttribute("href", "https://www.mustafas.de/");
  await expect(links.nth(0)).toHaveAttribute("rel", "noopener noreferrer");
  await expect(links.nth(1)).toHaveAttribute("href", "tel:+4930123456");
  await expect(links.nth(2)).toHaveAttribute("href", /openstreetmap\.org\/\?mlat=52\.494000&mlon=13\.388000/);
  // A javascript: address is shown as text, never as a link.
  await expect(card.locator("a[href^='javascript']")).toHaveCount(0);
  await expect(card.locator("dl")).toContainText("javascript:alert(1)");
  await expect(card.locator("dl")).toContainText("Founded");
});

test("a station stays short, and a picture that fails, is tiny or never arrives leaves no frame", async ({ page }) => {
  await open(page, "183rd");
  const card = page.locator("#detail");
  await expect(page.locator("#detail-title")).toHaveText("183rd Street");
  await expect(card.locator(".place-rank")).toHaveCount(0);
  await expect(card.locator(".place-chip")).toHaveText(["4"]);
  await expect(card.locator(".place-image, .place-description, .place-address")).toHaveCount(0);
  await expect(card.locator("dl")).toContainText("Wheelchair");
  await page.locator("#close").click();

  await page.unroute(PHOTO);
  await page.route(PHOTO, route => route.abort());
  await open(page, "Mustafa");
  await expect(card.locator(".place-image")).toHaveCount(0);
  await expect(card.locator(".place-description")).toBeVisible();
  await page.locator("#close").click();

  // A tiny placeholder or tracking pixel is not a picture either.
  await page.unroute(PHOTO);
  await page.route(PHOTO, route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
  await open(page, "Mustafa");
  await expect(card.locator(".place-description")).toBeVisible();
  await expect(card.locator(".place-image")).toHaveCount(0);
  await page.locator("#close").click();

  // While a picture has not arrived, no empty frame shows.
  await page.unroute(PHOTO);
  await page.route(PHOTO, () => {});
  await open(page, "Mustafa");
  await expect(card.locator(".place-description")).toBeVisible();
  await expect(card.locator(".place-image")).toBeHidden();
});
