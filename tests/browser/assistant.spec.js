import { test, expect } from "@playwright/test";
import { addFiles, openLayer, openSource } from "./helpers.js";

const SESSION = "11111111-2222-3333-4444-555555555555";

async function mockSnapshot(page) {
  const snapshots = [];
  await page.route("**/__maptory/claude/snapshot", route => {
    const request = route.request();
    snapshots.push({ method: request.method(), body: request.method() === "PUT" ? request.postDataJSON() : null });
    return route.fulfill({ json: { ok: true } });
  });
  return snapshots;
}

async function mockBridge(page, { ok = true, replies = [] } = {}) {
  const requests = [];
  requests.snapshots = await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({
    json: ok ? { ok: true, version: "test" } : { ok: false, error: "Claude Code was not found on this computer. `claude login`" },
  }));
  await page.route("**/__maptory/claude/chat", async route => {
    const request = route.request();
    requests.push({ body: request.postDataJSON(), header: request.headers()["x-maptory"] });
    await route.fulfill({ json: replies.shift() ?? { message: "OK.", actions: [], session: SESSION } });
  });
  return requests;
}

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});

test("chat applies a validated view, rejects an unknown value and undoes the view", async ({ page }) => {
  const requests = await mockBridge(page, { replies: [
    {
      message: "There are 163 records in Ankara.\n- Showing them on the map.",
      session: SESSION,
      actions: [
        { type: "view", filters: { cities: ["ankara"] }, fit: true },
        { type: "view", filters: { cities: ["Atlantis"] } },
      ],
    },
    { message: "The search and filters are still set.", actions: [], session: SESSION },
  ] });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const opener = page.locator("#assistant-open");
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  const panel = page.locator("#assistant");
  await expect(panel.locator("#assistant-starters button").first()).toHaveText("What's on this map?");
  await panel.getByText("Where does my data go?").click();
  await expect(panel.getByText("go to Anthropic")).toBeVisible();

  await page.locator("#assistant-input").fill("Show only Ankara");
  await page.keyboard.press("Enter");
  const reply = panel.locator(".assistant-msg.claude").first();
  await expect(reply).toContainText("There are 163 records in Ankara.");
  await expect(page.locator("#count")).toHaveText("163 / 1,791");
  // The filter shows in the strip at the top of the Layers panel, and in the filters of an open layer.
  await expect(page.locator("#filter-strip-text")).toHaveText("1 filter on · Sample rail systems");
  await openLayer(page, "Stations");
  await expect(page.locator("#filters select").first()).toHaveValue("Ankara");
  await expect(reply.locator(".assistant-action").first()).toContainText("View: City: Ankara · shown on the map");
  await expect(reply.locator(".assistant-action.rejected")).toContainText('Not applied: The "City" filter has no "Atlantis" value.');

  const first = requests[0];
  expect(first.header).toBe("1");
  expect(first.body.session).toBeNull();
  expect(first.body.message).toBe("Show only Ankara");
  expect(first.body.context).toContain('Source "Sample rail systems"');
  expect(first.body.context).toContain('field "cities" "City": ');
  expect(first.body.context).toContain('Current view: source "Sample rail systems"');

  await page.locator("#assistant-input").fill("What is the status?");
  await page.locator("#assistant-send").click();
  await expect(panel.locator(".assistant-msg.claude")).toHaveCount(2);
  expect(requests[1].body.session).toBe(SESSION);
  expect(requests[1].body.context).not.toContain("Workspace:");
  expect(requests[1].body.context).toContain("filters cities=Ankara; 163 / 1791 records shown");

  await reply.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");
  await expect(reply.locator(".assistant-action").first()).toContainText("Undone: City: Ankara");

  await page.locator("#assistant-new").click();
  await expect(panel.locator(".assistant-msg")).toHaveCount(0);
  await page.locator("#assistant-input").fill("Again");
  await page.keyboard.press("Enter");
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[2].body.session).toBeNull();
  expect(requests[2].body.context).toContain("Workspace:");

  await page.locator("#assistant-input").focus();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
});

test("without Claude Code the panel shows the setup steps instead of the chat", async ({ page }) => {
  const requests = await mockBridge(page, { ok: false });
  await page.goto("/");
  await page.locator("#assistant-open").click();
  const setup = page.locator("#assistant-setup");
  await expect(setup).toBeVisible();
  await expect(page.locator("#setup-server")).toHaveAttribute("data-state", "done");
  await expect(page.locator("#setup-install")).toHaveAttribute("data-state", "next");
  await expect(page.locator("#setup-login")).toHaveAttribute("data-state", "waiting");
  await expect(page.locator("#assistant-form")).toBeHidden();
  await expect(page.locator("#assistant-send")).toBeDisabled();
  await page.evaluate(() => { document.querySelector("#assistant-input").value = "Hello"; document.querySelector("#assistant-form").requestSubmit(); });
  await expect(page.locator("#assistant .assistant-msg")).toHaveCount(0);
  expect(requests).toHaveLength(0);
});

test("a signed-out Claude Code asks for claude auth login, and Check again opens the chat once signed in", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let signedIn = false;
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test", signedIn } }));
  await page.goto("/");
  await page.locator("#assistant-open").click();
  await expect(page.locator("#setup-install")).toHaveAttribute("data-state", "done");
  await expect(page.locator("#setup-login")).toHaveAttribute("data-state", "next");
  await expect(page.locator("#setup-login")).toContainText("claude auth login");
  await page.locator("#setup-copy").click();
  await expect(page.locator("#assistant-status")).toHaveText("Copied: claude auth login");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("claude auth login");
  await expect(page.locator("#assistant").getByRole("link", { name: "Setup guide" })).toHaveAttribute("target", "_blank");
  await page.locator("#setup-check").click();
  await expect(page.locator("#assistant-status")).toHaveText("Not ready yet.");
  signedIn = true;
  await page.locator("#setup-check").click();
  await expect(page.locator("#assistant-setup")).toBeHidden();
  await expect(page.locator("#assistant-form")).toBeVisible();
  await expect(page.locator("#assistant-send")).toBeEnabled();
});

test("replies render as text and bridge errors appear in the conversation", async ({ page }) => {
  await mockBridge(page);
  await page.route("**/__maptory/claude/chat", route => route.fulfill({ status: 502, json: { error: "Not logged in · Please run /login" } }));
  await page.goto("/");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-input").fill("<img src=x onerror=alert(1)>");
  await page.keyboard.press("Enter");
  await expect(page.locator("#assistant .assistant-msg.user")).toHaveText("<img src=x onerror=alert(1)>");
  await expect(page.locator("#assistant img")).toHaveCount(0);
  await expect(page.locator("#assistant .assistant-msg.error")).toContainText("Not logged in");
  await expect(page.locator("#assistant-send")).toBeEnabled();
});

test("on a phone the assistant fills the screen, and with the keyboard up the thread still scrolls above the box", async ({ page }) => {
  const long = "A long answer about the stations. ".repeat(12);
  await mockBridge(page, { replies: [1, 2, 3, 4].map(() => ({ message: long, actions: [], session: SESSION })) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  const sheet = await page.locator("#assistant").boundingBox();
  expect(sheet.y).toBeLessThan(60);
  expect(sheet.y + sheet.height).toBeGreaterThan(780);
  expect(sheet.x).toBeGreaterThanOrEqual(0);
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(390);
  // The bar with the Assistant button hides while the sheet is open; × closes it.
  await expect(page.locator(".shell-dock")).toBeHidden();
  await expect(page.locator(".map-panel-actions")).toBeHidden();
  await expect(page.locator("#assistant-input")).toHaveCSS("font-size", "16px");

  // A keyboard takes the lower half of the screen: the sheet shrinks to what is left.
  const input = page.locator("#assistant-input");
  for (let n = 0; n < 4; n++) {
    await input.fill("Tell me about the stations " + n);
    await input.press("Enter");
    await expect(page.locator(".assistant-msg.claude")).toHaveCount(n + 1);
  }
  await input.focus();
  await page.setViewportSize({ width: 390, height: 420 });
  await expect.poll(async () => (await page.locator("#assistant").boundingBox()).height).toBeLessThan(420);
  await expect(input).toBeInViewport();
  await expect(page.locator(".assistant-head")).toBeInViewport();
  const log = page.locator("#assistant-log");
  const sizes = await log.evaluate(node => ({ scroll: node.scrollHeight, client: node.clientHeight, top: node.scrollTop }));
  expect(sizes.client).toBeGreaterThan(60);
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  // The latest message is in view, and the thread scrolls back to the first one.
  expect(sizes.top + sizes.client).toBeGreaterThan(sizes.scroll - 4);
  await log.evaluate(node => { node.scrollTop = 0; });
  await expect(page.locator(".assistant-msg.user").first()).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#assistant-close").click();
  await expect(page.locator("#assistant")).toBeHidden();
  await expect(page.locator(".shell-dock")).toBeVisible();
  await expect(page.locator("#assistant-open")).toBeFocused();
});

test("a layer proposal waits for Studio review, applies with Apply and is rejected once the workspace changes", async ({ page }) => {
  const requests = [];
  await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  await page.route("**/__maptory/claude/chat", async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    const sourceId = body.context.match(/Source "Sample rail systems" id="([^"]+)"/)[1];
    await route.fulfill({ json: { session: SESSION, message: "I prepared a proposal that makes the stations orange; you can review and apply it in Studio.", actions: [{
      type: "proposal", summary: "Make the stations orange",
      commands: [{ selector: { sourceId, layerId: "stops" }, style: { color: "#e07b24" }, group: "Rail system" }],
    }] } });
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-input").fill("Make the stations orange");
  await page.keyboard.press("Enter");
  const row = page.locator("#assistant .assistant-action").first();
  await expect(row).toContainText("Proposal: Make the stations orange · 1 layer will change");
  expect(requests[0].context).toContain('- "Stations" layerId="stops": Point, visible, color #616477');
  await expect(page.locator("#studio")).toBeHidden();

  await row.getByRole("button", { name: "Review the change" }).click();
  const studio = page.locator("#studio");
  await expect(studio).toBeVisible();
  await expect(page.locator("#studio-panel-proposals")).toBeVisible();
  await expect(page.locator("#proposal-file-tools")).toBeHidden();
  const review = page.locator("#proposal-review");
  await expect(review).toContainText("Make the stations orange");
  await expect(review).toContainText("#616477 → #e07b24");
  await expect(page.locator("#apply-studio")).toBeEnabled();
  await page.locator("#apply-studio").click();
  await expect(studio).toBeHidden();
  await expect(page.locator("#layers").getByRole("checkbox", { name: "Rail system: show the group" })).toBeChecked();

  // The workspace moved on (revision changed), so the same proposal can no longer open.
  await row.getByRole("button", { name: "Review the change" }).click();
  await expect(row).toContainText("The proposal could not be opened: The workspace changed in the meantime. Ask for the proposal again.");
  await expect(studio).toBeHidden();
  await page.locator("#undo-studio").click();
  await expect(page.locator("#layers").getByRole("checkbox", { name: "Rail system: show the group" })).toHaveCount(0);
});

test("the workspace snapshot is uploaded once per revision, streamed replies arrive and closing removes it", async ({ page }) => {
  const snapshots = await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  await page.route("**/__maptory/claude/chat", route => route.fulfill({
    status: 200, contentType: "text/event-stream",
    body: [
      'event: status\ndata: {"text":"Searching the records…"}\n\n',
      `event: reply\ndata: ${JSON.stringify({ message: "There are 4 line sections under construction in Ankara.", actions: [], session: SESSION })}\n\n`,
    ].join(""),
  }));
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await expect(page.locator(".assistant-privacy")).toContainText("the records Claude looks up");
  await page.locator("#assistant-input").fill("How many lines are under construction in Ankara?");
  await page.keyboard.press("Enter");
  await expect(page.locator("#assistant .assistant-msg.claude")).toHaveText("There are 4 line sections under construction in Ankara.");
  await expect(page.locator("#assistant-status")).toHaveText("");
  expect(snapshots).toHaveLength(1);
  expect(snapshots[0].method).toBe("PUT");
  expect(snapshots[0].body.sources[0].dataset.title).toBe("Sample rail systems");
  expect(snapshots[0].body.sources[0].dataset.data.features).toHaveLength(1791);

  await page.locator("#assistant-input").fill("And İstanbul?");
  await page.keyboard.press("Enter");
  await expect(page.locator("#assistant .assistant-msg.claude")).toHaveCount(2);
  expect(snapshots.filter(item => item.method === "PUT")).toHaveLength(1);

  await page.locator("#assistant-close").click();
  await expect.poll(() => snapshots.at(-1).method).toBe("DELETE");
});

test("a column mapping from the assistant previews new pins in Studio and applies with Apply", async ({ page }) => {
  await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  const contexts = [];
  await page.route("**/__maptory/claude/chat", async route => {
    const { context } = route.request().postDataJSON();
    contexts.push(context);
    const source = context.match(/Source "cafes" id="([^"]+)"/)[1];
    await route.fulfill({ json: { session: SESSION, message: "The locations are in the Y and X columns. One row has a decimal comma; it needs fixing in the file.",
      actions: [{ type: "mapping", source, lat: "Y", lon: "X" }] } });
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await addFiles(page, { name: "cafes.csv", mimeType: "text/csv",
    buffer: Buffer.from('Name,Y,X\nCafe A,41.01,28.97\nCafe B,41.02,29.01\nCafe C,"41,03",29.02\n') });
  await expect(page.locator(".record-source").filter({ hasText: "cafes" })).toContainText("0 on the map");
  await page.locator("#apply-studio").click();
  // The assistant talks about the source open in the Layers panel.
  await openSource(page, "cafes");

  await page.locator("#assistant-open").click();
  await expect(page.locator("#assistant-starters")).toContainText("Why are some rows missing from the map?");
  await page.locator("#assistant-starters button", { hasText: "Why are some rows" }).click();
  const row = page.locator("#assistant .assistant-action").first();
  await expect(row).toContainText("Mapping proposal (cafes): title Name, latitude Y, longitude X · on the map 0 → 2 / 3");
  expect(contexts[0]).toContain('Imported table. Column mapping: title "Name", latitude "", longitude "". Rows: mapped 0, unmapped 3, invalid 0.');

  await row.getByRole("button", { name: "Review the change" }).click();
  await expect(page.locator("#studio")).toBeVisible();
  await expect(page.locator("#studio-panel-sources")).toBeVisible();
  await expect(page.locator("#studio-status")).toContainText("The assistant's column mapping is in the preview");
  await expect(page.locator(".record-source").filter({ hasText: "cafes" })).toContainText("2 on the map");
  await expect(page.locator('#studio-records [data-source] .record-review[open]')).toHaveCount(1);
  await page.locator("#apply-studio").click();
  await expect(page.locator("#count")).toHaveText("1,793 / 1,793");
  await row.getByRole("button", { name: "Review the change" }).click();
  await expect(row).toContainText("The mapping could not be opened: The workspace changed in the meantime.");
});

test("a file attached to the panel is repaired before import, previewed in Studio, applied and downloadable", async ({ page }) => {
  const snapshots = await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  const contexts = [];
  await page.route("**/__maptory/claude/chat", async route => {
    const { context } = route.request().postDataJSON();
    contexts.push(context);
    const source = context.match(/Attached file "places" id="([^"]+)"/)?.[1] ?? "missing";
    await route.fulfill({ json: { session: SESSION, message: "I mapped the location columns and fixed a decimal comma. The file has no location for Belgrad Ormanı.",
      actions: [{ type: "repair", source, lat: "coord_n", lon: "coord_e",
        edits: [{ row: "1", column: "coord_n", value: "41.0369", reason: "Decimal comma" }, { row: "1", column: "District", value: "Üsküdar", reason: "Typo" }] }] } });
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-file").setInputFiles({ name: "places.csv", mimeType: "text/csv",
    buffer: Buffer.from('Place,District,coord_n,coord_e\nModa Sahil,Kadıköy,40.9812,29.0247\nKuzguncuk,Üskdar,"41,0369",29.0310\nBelgrad Ormanı,Sarıyer,,\n') });
  await expect(page.locator("#assistant-attachment")).toContainText("Attached file: places.csv · 3 rows · 0 on the map");
  await page.locator("#assistant-starters button", { hasText: "Check this file" }).click();

  const row = page.locator("#assistant .assistant-action").first();
  await expect(row).toContainText("Fix proposal (places): 2 cell fixes · new column mapping · on the map 0 → 2 / 3");
  expect(contexts[0]).toContain("Not in the workspace yet");
  expect(snapshots[0].body.sources.map(source => source.dataset.title)).toEqual(["Sample rail systems", "places"]);
  expect(snapshots[0].body.sources[1].pending).toBe(true);
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");

  const download = page.waitForEvent("download");
  await row.getByRole("button", { name: "Download the fixed CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("places-fixed.csv");
  const text = (await (await import("node:fs/promises")).readFile(await file.path(), "utf8")).replace(/^﻿/, "");
  expect(text.split("\r\n")[2]).toBe('Kuzguncuk,Üsküdar,41.0369,29.0310,"coord_n: 41,0369 → 41.0369; District: Üskdar → Üsküdar"');

  await row.getByRole("button", { name: "Review the change" }).click();
  await expect(page.locator("#studio")).toBeVisible();
  await expect(page.locator("#studio-status")).toContainText("The assistant's fixes are in the preview");
  await expect(page.locator(".record-source").filter({ hasText: "places" })).toContainText("2 on the map");
  const repairs = page.locator("#studio-records .repair-review");
  await expect(repairs.locator("summary")).toHaveText("Assistant fixes (2)");
  await expect(repairs.locator("li").first()).toContainText("Row 3 · coord_n: 41,0369 → 41.0369Decimal comma");
  await page.locator("#apply-studio").click();
  await expect(page.locator(".source-name").first()).toHaveText("places");
  await expect(page.locator("#count")).toHaveText("1,793 / 1,793");

  await row.getByRole("button", { name: "Review the change" }).click();
  await expect(row).toContainText("The fix could not be opened: This file is already in the workspace.");
  await page.locator("#undo-studio").click();
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");
  // The same fix can also go straight on the map with one click, and Undo takes it off.
  await row.getByRole("button", { name: "Add to map" }).click();
  await expect(row.locator(".state")).toHaveText("On the map · 2 places");
  await expect(page.locator("#count")).toHaveText("1,793 / 1,793");
  await expect(page.locator("#assistant-attachment")).toBeHidden();
  await page.locator("#assistant-input").fill("Thanks");
  await page.keyboard.press("Enter");
  await expect(page.locator("#assistant-attachment")).toBeHidden();
});

test("a non-table file is refused and files dropped on the panel attach instead of opening Studio", async ({ page }) => {
  await mockBridge(page);
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-file").setInputFiles({ name: "area.geojson", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "A" }, geometry: { type: "Point", coordinates: [29, 41] } }] })) });
  await expect(page.locator("#assistant .assistant-msg.error")).toContainText("area.geojson · This file is already located map data");
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["Name,lat,lon\nA,41,29\n"], "list.csv", { type: "text/csv" }));
    return data;
  });
  await page.locator("#assistant-log").dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page.locator("#assistant-attachment")).toContainText("list.csv · 1 row · 1 on the map");
  await expect(page.locator("#studio")).toBeHidden();
  await page.locator("#assistant-detach").click();
  await expect(page.locator("#assistant-attachment")).toBeHidden();
});

test("estimated locations need an OpenStreetMap candidate, show as rings with their source and can be removed and restored", async ({ page }) => {
  await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  const candidate = { candidate: "way/25453450", name: "Belgrad Ormanı", label: "Belgrad Ormanı, Sarıyer, İstanbul, Türkiye", kind: "boundary/protected_area",
    address: { city_district: "Sarıyer" }, lat: 41.1806, lon: 28.9805, query: "Belgrad Ormanı, Sarıyer, İstanbul" };
  let replies = 0, source = "missing";
  await page.route("**/__maptory/claude/chat", async route => {
    const { context } = route.request().postDataJSON();
    source = context.match(/Attached file "parks" id="([^"]+)"/)?.[1] ?? source;
    replies++;
    const fabricated = replies === 1;
    await route.fulfill({ json: { session: SESSION, message: "I found Belgrad Ormanı on OpenStreetMap; Sarıyer and İstanbul match.",
      geocoded: fabricated ? [] : [candidate],
      actions: [{ type: "repair", source, estimates: [{ row: "1", candidate: "way/25453450", reason: "District and city match" }] }] } });
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-file").setInputFiles({ name: "parks.csv", mimeType: "text/csv",
    buffer: Buffer.from("Name,District,lat,lon\nYıldız Parkı,Beşiktaş,41.0486,29.0122\nBelgrad Ormanı,Sarıyer,,\n") });
  await expect(page.locator("#assistant-attachment")).toContainText("parks.csv · 2 rows · 1 on the map");
  await page.locator("#assistant-input").fill("Find the missing location.");
  await page.keyboard.press("Enter");
  await expect(page.locator("#assistant .assistant-action").first()).toContainText("Not applied: Row 1: the estimate is not based on a candidate OpenStreetMap returned in this reply.");

  await page.locator("#assistant-input").fill("Try again.");
  await page.keyboard.press("Enter");
  const row = page.locator("#assistant .assistant-action").nth(1);
  await expect(row).toContainText("Fix proposal (parks): on the map 1 → 1 / 2 · 1 estimated location (OpenStreetMap)");
  await row.getByRole("button", { name: "Review the change" }).click();
  const estimates = page.locator("#studio-records .estimate-review");
  await expect(estimates.locator("summary")).toHaveText("Estimated locations (1)");
  await expect(estimates.locator("li")).toContainText("Row 3 · 41.18060, 28.98050 · OpenStreetMap way/25453450: Belgrad Ormanı, Sarıyer, İstanbul, Türkiye");
  await expect(page.locator(".record-source").filter({ hasText: "parks" })).toContainText("2 on the map");
  await page.locator("#apply-studio").click();
  await expect(page.locator("#count")).toHaveText("1,793 / 1,793");
  await openSource(page, "parks");
  await expect(page.locator(".layer-open", { hasText: "Estimated locations" }).locator(".swatch.ring")).toHaveCount(1);

  await page.locator("#search").fill("Belgrad");
  await page.locator(".result", { hasText: "Belgrad Ormanı" }).click();
  await expect(page.locator("#detail .estimate-note")).toHaveText("Estimated location · source: OpenStreetMap (way/25453450) · Belgrad Ormanı, Sarıyer, İstanbul, Türkiye. The file has no location.");
  await page.locator("#close").click();
  await page.locator("#search").fill("Yıldız");
  await page.locator(".result", { hasText: "Yıldız Parkı" }).click();
  await expect(page.locator("#detail .estimate-note")).toHaveCount(0);
  await page.locator("#close").click();
  await page.locator("#search").fill("");

  await page.locator("#assistant-close").click();
  await openSource(page, "parks");
  await page.getByRole("button", { name: "parks: remove estimated locations" }).click();
  await expect(page.locator("#count")).toHaveText("1,792 / 1,792");
  await expect(page.locator(".layer-open", { hasText: "Estimated locations" })).toHaveCount(0);
  await page.locator("#undo-studio").click();
  await expect(page.locator("#count")).toHaveText("1,793 / 1,793");
  await openSource(page, "parks");
  await expect(page.locator(".layer-open", { hasText: "Estimated locations" })).toHaveCount(1);
});

test("model choice is sent and kept; conversations survive a reload and can be reopened and deleted", async ({ page }) => {
  const requests = await mockBridge(page, { replies: [
    { message: "Showing Ankara.", session: SESSION, actions: [{ type: "view", filters: { cities: ["ankara"] } }] },
    { message: "Continuing.", session: SESSION, actions: [] },
  ] });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  const panel = page.locator("#assistant");
  await panel.locator("#assistant-model").selectOption("sonnet");
  await page.locator("#assistant-input").fill("Only Ankara");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".assistant-msg.claude")).toContainText("Showing Ankara.");
  expect(requests[0].body.model).toBe("sonnet");

  await page.reload();
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await expect(panel.locator("#assistant-model")).toHaveValue("sonnet");
  await expect(panel.locator(".assistant-msg.user")).toHaveText("Only Ankara");
  const past = panel.locator(".assistant-action.past");
  await expect(past).toContainText("View: City: Ankara");
  await expect(past.locator("button")).toHaveCount(0);
  await expect(panel.locator("#assistant-status")).toContainText("old proposals are not applied again");

  await page.locator("#assistant-input").fill("Go on");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".assistant-msg.claude").last()).toHaveText("Continuing.");
  expect(requests[1].body.session).toBe(SESSION);
  expect(requests[1].body.context).toContain("Workspace");

  await panel.getByRole("button", { name: "New conversation" }).click();
  await expect(panel.locator(".assistant-msg")).toHaveCount(0);
  await panel.getByRole("button", { name: "History" }).click();
  const items = panel.locator(".assistant-history-item");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Only Ankara");
  await expect(items.first()).toContainText("2 messages · Sonnet · Sample rail systems");
  await items.first().click();
  await expect(panel.locator("#assistant-history")).toBeHidden();
  await expect(panel.locator(".assistant-msg")).toHaveCount(4);

  await panel.getByRole("button", { name: "History" }).click();
  await panel.getByRole("button", { name: "Only Ankara: delete the conversation" }).click();
  await expect(panel.locator("#assistant-history-list")).toHaveText("No saved conversations yet.");
  await expect(panel.getByRole("button", { name: "Delete all" })).toBeHidden();
});

test("column rules repair every row of a large attached table, with their reach shown before Studio", async ({ page }) => {
  await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  await page.route("**/__maptory/claude/chat", async route => {
    const { context } = route.request().postDataJSON();
    const source = context.match(/Attached file "stops" id="([^"]+)"/)?.[1] ?? "missing";
    await route.fulfill({ json: { session: SESSION, message: "I fixed the decimal commas in latitude and longitude with rules.", actions: [{
      type: "repair", source, lat: "y", lon: "x",
      rules: [{ rule: "decimal-comma", column: "y", reason: "Decimal comma" }, { rule: "decimal-comma", column: "x", reason: "Decimal comma" },
        { rule: "dms", column: "y", reason: "DMS" }],
    }] } });
  });
  const lines = ["name,y,x"];
  for (let i = 0; i < 300; i++) lines.push(`Stop ${i},"41,${String(i).padStart(4, "0")}","29,${String(i).padStart(4, "0")}"`);
  lines.push(`Tower,"41°01'16""N",28.9744`);
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-file").setInputFiles({ name: "stops.csv", mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) });
  await expect(page.locator("#assistant-attachment")).toContainText("stops.csv · 301 rows · 0 on the map");
  await page.locator("#assistant-input").fill("Fix it");
  await page.keyboard.press("Enter");

  const row = page.locator("#assistant .assistant-action").first();
  await expect(row).toContainText("Fix proposal (stops): 3 column rules (601 cells) · new column mapping · on the map 0 → 301 / 301");
  await expect(row.locator(".assistant-rules li")).toHaveText([
    "Turn decimal commas into points (y): 300 rows · e.g. 41,0000 → 41.0000 · 41,0001 → 41.0001 · 41,0002 → 41.0002",
    "Turn decimal commas into points (x): 300 rows · e.g. 29,0000 → 29.0000 · 29,0001 → 29.0001 · 29,0002 → 29.0002",
    "Convert degrees-minutes-seconds to decimal degrees (y): 1 row · e.g. 41°01'16\"N → 41.021111",
  ]);
  await row.getByRole("button", { name: "Review the change" }).click();
  const repairs = page.locator("#studio-records .repair-review").first();
  await expect(repairs.locator("summary")).toHaveText("Assistant fixes (601)");
  await expect(repairs.locator(".repair-rules li")).toHaveText(["Rule decimal-comma · y: 300 cells", "Rule decimal-comma · x: 300 cells", "Rule dms · y: 1 cell"]);
  await expect(repairs.locator(":scope > ul:not(.repair-rules) > li").last()).toHaveText("… and 401 more fixes (the fixed CSV has them all)");
});

test("web search lists datasets without the workspace, and one click on Add to map downloads one onto the map with its source", async ({ page }) => {
  const snapshots = await mockSnapshot(page);
  const chats = [], downloads = [];
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  await page.route("**/__maptory/claude/chat", async route => {
    chats.push(route.request().postDataJSON());
    await route.fulfill({ json: { session: "22222222-2222-3333-4444-555555555555", message: "I found two datasets.", actions: [], datasets: [
      { title: "Parks in İzmir", publisher: "İzmir Metropolitan Municipality", page: "https://data.example.org/dataset/parks",
        url: "https://data.example.org/parks.csv", format: "csv", license: "CC BY 4.0", description: "Park names and locations (latitude, longitude)." },
      { title: "Bad link", publisher: "x", page: "javascript:alert(1)", url: "javascript:alert(1)", format: "csv", license: "-", description: "-" },
    ] } });
  });
  await page.route("**/__maptory/claude/download", async route => {
    downloads.push(route.request().postDataJSON());
    await route.fulfill({ json: { name: "parks.csv", text: "name,latitude,longitude\nKültürpark,38.4312,27.1440\nAşık Veysel,38.4560,27.2190\n",
      url: "https://data.example.org/parks.csv", size: 70, type: "text/csv" } });
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  const panel = page.locator("#assistant");
  await panel.getByRole("button", { name: "Search the web for data" }).click();
  await expect(page.locator("#assistant-input")).toHaveAttribute("placeholder", /What data are you looking for/);
  await expect(panel.locator("#assistant-attach")).toBeHidden();
  await page.locator("#assistant-input").fill("Parks in İzmir");
  await page.keyboard.press("Enter");

  const cards = panel.locator(".assistant-dataset");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("İzmir Metropolitan Municipality · License: CC BY 4.0 · CSV");
  expect(chats[0]).toEqual({ message: "Parks in İzmir", mode: "web", session: null });
  expect(snapshots).toEqual([]);
  expect(downloads).toEqual([]);

  await cards.first().getByRole("button", { name: "Add to map" }).click();
  await expect(cards.first().locator(".state")).toHaveText("On the map · 2 places");
  expect(downloads).toEqual([{ url: "https://data.example.org/parks.csv" }]);
  await expect(page.locator("#notice")).toContainText("Added Parks in İzmir · 2 records on the map.");
  await openSource(page, "Parks in İzmir");
  await expect(page.locator(".source-credit")).toHaveText("Source · İzmir Metropolitan Municipality · CC BY 4.0");
  await expect(page.locator(".source-credit")).toHaveAttribute("href", "https://data.example.org/dataset/parks");
});

test("a running reply can be stopped, and closing the panel says the reply stopped", async ({ page }) => {
  await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  // The bridge never answers, so the reply stays running until it is stopped.
  await page.route("**/__maptory/claude/chat", () => {});
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  const panel = page.locator("#assistant");
  const send = page.locator("#assistant-send");
  await page.locator("#assistant-input").fill("What's here?");
  await page.keyboard.press("Enter");
  await expect(send).toHaveAccessibleName("Stop the reply");
  await send.click();
  await expect(panel.locator(".assistant-msg.stopped")).toHaveText("Reply stopped.");
  await expect(send).toHaveAccessibleName("Send");

  await page.locator("#assistant-input").fill("Again");
  await page.keyboard.press("Enter");
  await expect(send).toHaveAccessibleName("Stop the reply");
  await page.locator("#assistant-close").click();
  await page.locator("#assistant-open").click();
  await expect(panel.locator(".assistant-msg.stopped")).toHaveCount(2);
});

test("a link goes to web search, the map assistant hands web requests on, and web search gets the owner's earlier words only", async ({ page }) => {
  const table = { title: "Best döner", page: "https://example.org/top", license: "", columns: ["rank", "name", "city"], rows: [["1", "Kebabi", "Karlsruhe"]] };
  const requests = await mockBridge(page, { replies: [
    { message: "There are 4 systems.", actions: [], session: SESSION },
    { message: "I need the web for that; passing it to web search.", actions: [{ type: "web" }], session: SESSION },
    { message: "I copied the list.", datasets: [], table, session: "web-1" },
    { message: "I could not find Kebabi.", actions: [], session: SESSION },
    { message: "Done.", datasets: [], session: "web-1" },
  ] });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  const replies = page.locator("#assistant .assistant-msg.claude");
  await page.locator("#assistant-input").fill("How many systems are there?");
  await page.keyboard.press("Enter");
  await expect(replies).toHaveCount(1);
  await page.locator("#assistant-input").fill("Make a map of the best döner places");
  await page.keyboard.press("Enter");
  // The copied list is attached and the map assistant is asked for its locations without a click.
  await expect(replies).toHaveCount(4);
  await expect(replies.nth(2)).toContainText("Answered with web search");
  await expect(replies.nth(2)).toContainText("Copied from the page · License: not stated · 1 row");
  expect(requests[2].body).toMatchObject({ mode: "web", message: "Make a map of the best döner places", earlier: ["How many systems are there?"] });
  expect(requests[2].body.context, "the workspace brief never goes to web search").toBeUndefined();
  expect(requests[3].body.mode).toBeUndefined();
  expect(requests[3].body.message).toBe("Find the locations of every place in the attached list in OpenStreetMap.");
  expect(requests[3].body.context).toContain("Attached file");
  expect(requests[3].body.context, "the map assistant sees what web search found").toContain("Web search: I copied the list.");

  await page.locator("#assistant-input").fill("https://example.org/top and the rest");
  await page.keyboard.press("Enter");
  await expect(replies).toHaveCount(5);
  expect(requests[4].body).toMatchObject({ mode: "web", session: "web-1", message: "https://example.org/top and the rest", earlier: ["Find the locations of every place in the attached list in OpenStreetMap."] });
  expect(requests).toHaveLength(5);
});

test("a streamed reply grows in place and is replaced by the finished reply", async ({ page }) => {
  await mockSnapshot(page);
  await page.route("**/__maptory/claude/status", route => route.fulfill({ json: { ok: true, version: "test" } }));
  let release;
  const held = new Promise(ok => { release = ok; });
  await page.route("**/__maptory/claude/chat", async route => {
    await held;
    const events = [["status", { text: "Reading the data…" }], ["text", { text: "There are " }], ["text", { text: "4 systems." }],
      ["reply", { message: "There are 4 systems.", actions: [], session: SESSION }]];
    await route.fulfill({ headers: { "Content-Type": "text/event-stream" }, body: events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("") });
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#assistant-open").click();
  await page.locator("#assistant-input").fill("How many systems?");
  await page.keyboard.press("Enter");
  release();
  const replies = page.locator("#assistant .assistant-msg.claude");
  await expect(replies).toHaveText(["There are 4 systems."]);
  await expect(page.locator("#assistant .assistant-msg.streaming")).toHaveCount(0);
});
