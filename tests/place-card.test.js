import test from "node:test";
import assert from "node:assert/strict";
import { placeCard, normalize } from "../src/place-card.js";
import { firstImage, kmlToGeoJSON } from "../src/kml.js";
import { webTable } from "../src/web-table.js";

const point = (properties, coordinates = [13.4, 52.5]) => ({ type: "Feature", id: "a", geometry: { type: "Point", coordinates }, properties });
const fieldsOf = properties => Object.keys(properties).map(field => ({ field, label: field }));
const dataset = (titleField = "name") => ({ details: { titleField } });
const card = (properties, layer) => placeCard(dataset(), point(properties), fieldsOf(properties), layer);

test("a döner place from a KML ranking gets its rank badge, picture, description and map link", () => {
  const { collection } = kmlToGeoJSON(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark>
    <name>N° 12 Mustafa's Gemüse Kebap</name>
    <description><![CDATA[<img src="https://example.com/photos/mustafa.jpg?w=600&amp;h=400" width="600"><br>Vegetables, feta and lemon.<br>Mehringdamm 32, Berlin]]></description>
    <Point><coordinates>13.388,52.494,0</coordinates></Point></Placemark></Document></kml>`);
  const feature = collection.features[0];
  assert.equal(feature.properties.image, "https://example.com/photos/mustafa.jpg?w=600&h=400");
  const view = placeCard(dataset(), feature, fieldsOf(feature.properties), null);
  assert.equal(view.rank, 12);
  assert.equal(view.title, "Mustafa's Gemüse Kebap");
  assert.equal(view.image, "https://example.com/photos/mustafa.jpg?w=600&h=400");
  assert.match(view.description, /^Vegetables, feta and lemon\.\nMehringdamm 32, Berlin$/);
  assert.match(view.osm, /^https:\/\/www\.openstreetmap\.org\/\?mlat=52\.494000&mlon=13\.388000#map=18\//);
  assert.deepEqual(view.facts, []);
});

test("a metro station stays short: its name, its lines as chips and the remaining rows", () => {
  const view = card({ name: "183rd Street", lines: ["4"], wheelchair: "No" });
  assert.equal(view.title, "183rd Street", "an ordinal street name is not a rank");
  assert.equal(view.rank, null);
  assert.deepEqual(view.chips, [{ text: "4", color: null }]);
  assert.deepEqual(view.facts.map(fact => fact.field), ["wheelchair"]);
  assert.equal(view.image, null);
  assert.equal(view.description, "");
  assert.deepEqual(view.address, []);
});

test("a restaurant gets rating, category, price, address block, hours and its links", () => {
  const view = card({
    name: "Tibet Haus", Rank: "#3", Rating: "4.6/5", "Review count": "1,234", type: "Restaurant", cuisine: ["tibetan", "nepalese"],
    "addr:street": "Zossener Straße", "addr:housenumber": "19", "addr:postcode": "10961", "addr:city": "Berlin", country: "Germany",
    opening_hours: "12:00-24:00", price: "€€", website: "https://www.tibet-haus.de/", phone: "+49 30 123 456", email: "hello@tibet-haus.de",
    Photo: "https://images.example.org/tibet.webp", founded: 1998,
  });
  assert.equal(view.rank, 3);
  assert.deepEqual(view.rating, { score: 4.6, scale: 5 });
  assert.equal(view.reviews, 1234);
  assert.deepEqual(view.chips.map(chip => chip.text), ["Restaurant", "tibetan", "nepalese"]);
  assert.equal(view.price, "€€");
  assert.deepEqual(view.address, ["Zossener Straße 19", "10961 Berlin", "Germany"]);
  assert.equal(view.hours, "12:00-24:00");
  assert.deepEqual(view.links.map(link => [link.kind, link.label, link.href]), [
    ["website", "tibet-haus.de", "https://www.tibet-haus.de/"],
    ["phone", "+49 30 123 456", "tel:+4930123456"],
    ["email", "hello@tibet-haus.de", "mailto:hello@tibet-haus.de"],
  ]);
  assert.equal(view.image, "https://images.example.org/tibet.webp");
  assert.deepEqual(view.facts.map(fact => fact.field), ["founded"]);
});

test("unsafe or unusable values never become links or pictures; they stay as text rows", () => {
  const view = card({
    name: "Somewhere", website: "javascript:alert(1)", image: "data:image/png;base64,AAAA", phone: "12", email: "not an email",
    rating: "great", notes: "", address: "https://example.com/address",
  });
  // A web address is not a street address: it becomes a plain link named after its field.
  assert.deepEqual(view.links, [{ kind: "link", label: "address", href: "https://example.com/address" }]);
  assert.equal(view.image, null);
  assert.equal(view.rating, null);
  assert.deepEqual(view.address, []);
  assert.deepEqual(view.facts.map(fact => fact.field), ["website", "image", "phone", "email", "rating"]);
});

test("the layer's colour field leads the chips in its map colour; a full address is not repeated by its parts", () => {
  const layer = { style: { colorField: "vegan", colors: { "Fully vegan": "#1b7f3a" } } };
  const view = card({ name: "Kopps", vegan: "Fully vegan", address: "Linienstraße 94, 10115 Berlin", city: "Berlin" }, layer);
  assert.deepEqual(view.chips, [{ text: "Fully vegan", color: "#1b7f3a" }]);
  assert.deepEqual(view.address, ["Linienstraße 94, 10115 Berlin"]);
  // Layers split by a field's value already name it under the title, so it is not repeated as a row.
  assert.deepEqual(card({ name: "Coffee Star", vegan: "Vegan options", note: "x" }, { label: "Vegan options", style: {} }).facts.map(fact => fact.field), []);
  assert.equal(normalize("Opening hours"), "opening_hours");
  assert.equal(normalize("addr:street"), "addr_street");
});

test("only http(s) pictures are taken from KML descriptions and copied web tables", () => {
  assert.equal(firstImage(`<p>hi</p><img alt='x' src='https://a.example/p.png'>`), "https://a.example/p.png");
  assert.equal(firstImage(`<img src=javascript:alert(1)>`), null);
  assert.equal(firstImage(`no picture`), null);
  const table = webTable({
    title: "Places", page: "https://example.com/list", license: "",
    columns: ["name", "image"], rows: [["One", "https://example.com/1.jpg"], ["Two", "a photo of the shop"]],
  });
  assert.deepEqual(table.rows, [["One", "https://example.com/1.jpg"], ["Two", ""]]);
});
