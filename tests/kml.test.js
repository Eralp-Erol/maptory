import test from "node:test";
import assert from "node:assert/strict";
import { parseXml, textOf } from "../src/xml.js";
import { kmlToGeoJSON, plainText } from "../src/kml.js";
import { readSource } from "../src/table-import.js";

const kml = body => `<?xml version="1.0" encoding="UTF-8"?>
<!-- exported -->
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>Best &amp; brightest</name>${body}</Document></kml>`;

test("the XML reader handles CDATA, entities, comments and namespaces, and refuses broken files", () => {
  const root = parseXml('<?xml version="1.0"?><a x="1 &lt; 2"><!-- c --><gx:b>T&#252;rk &amp; <![CDATA[<i>raw</i>]]></gx:b><c/></a>');
  assert.equal(root.name, "a");
  assert.equal(root.attrs.x, "1 < 2");
  assert.equal(root.children[0].name, "b");
  assert.equal(textOf(root.children[0]), "Türk & <i>raw</i>");
  assert.throws(() => parseXml("<a><b></a>"), /does not match/);
  assert.throws(() => parseXml("<a>"), /not closed/);
  assert.throws(() => parseXml("just text"), /no elements/);
});

test("entities from a doctype are never expanded", () => {
  const root = parseXml('<!DOCTYPE kml [<!ENTITY x "XXXXXXXXXX"><!ENTITY y "&x;&x;&x;&x;">]><kml><n>&y;&unknown;</n></kml>');
  assert.equal(textOf(root.children[0]), "&y;&unknown;");
});

test("placemarks become features with name, plain-text description, folders and extended data", () => {
  const { title, collection, unmapped } = kmlToGeoJSON(kml(`
    <Folder><name>Germany</name>
      <Placemark id="kebabi"><name>N° 1 Kebabi</name><description><![CDATA[Karlsruhe<br>Own <b>bread</b> &amp; sauces]]></description>
        <ExtendedData><Data name="rank"><value>1</value></Data><Data name="name"><value>dup</value></Data></ExtendedData>
        <Point><coordinates> 8.3975441,49.0101218,0 </coordinates></Point></Placemark>
    </Folder>
    <Placemark><name>Route</name><LineString><coordinates>1,2 3,4
      5,6</coordinates></LineString></Placemark>
    <Placemark><name>Park</name><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>.2,.2 .4,.2 .4,.4</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark>
    <Placemark><name>Two stops</name><MultiGeometry><Point><coordinates>1,1</coordinates></Point><Point><coordinates>2,2</coordinates></Point>
      <LineString><coordinates>1,1 2,2</coordinates></LineString></MultiGeometry></Placemark>
    <Placemark><name>Walk</name><gx:Track><when>a</when><gx:coord>10 20 5</gx:coord><gx:coord>11 21 5</gx:coord></gx:Track></Placemark>
    <Placemark><name>Nowhere</name><Point><coordinates>200,95</coordinates></Point></Placemark>`));
  assert.equal(title, "Best & brightest");
  const [kebabi, route, park, stops, stopsLine, walk] = collection.features;
  assert.deepEqual(kebabi, { type: "Feature", id: "kebabi", geometry: { type: "Point", coordinates: [8.3975441, 49.0101218] },
    properties: { name: "N° 1 Kebabi", description: "Karlsruhe\nOwn bread & sauces", folder: "Germany", rank: "1", "data name": "dup" } });
  assert.deepEqual(route.geometry.coordinates, [[1, 2], [3, 4], [5, 6]]);
  assert.deepEqual(park.geometry.coordinates[1], [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.2]], "rings are closed");
  assert.equal(stops.geometry.type, "MultiPoint");
  assert.equal(stopsLine.id, stops.id + "-2");
  assert.deepEqual(walk.geometry, { type: "LineString", coordinates: [[10, 20], [11, 21]] });
  assert.equal(collection.features.length, 6);
  assert.deepEqual(unmapped, [{ id: "placemark-6", name: "Nowhere" }]);
});

test("readSource opens a KML file as a source and keeps placemarks without a location", () => {
  const d = readSource("doner.kml", kml(`<Placemark><name>A</name><Point><coordinates>29.1,41.0</coordinates></Point></Placemark>
    <Placemark><name>B</name></Placemark>`));
  assert.equal(d.title, "Best & brightest");
  assert.equal(d.data.features.length, 1);
  assert.equal(d.layers[0].geometry, "Point");
  assert.deepEqual(d.metadata.unmappedPlacemarks, [{ id: "placemark-2", name: "B" }]);
  assert.equal(readSource("untitled.kml", '<kml><Placemark><Point><coordinates>1,1</coordinates></Point></Placemark></kml>').title, "untitled");
  assert.throws(() => readSource("x.kml", "<html><body>Sign in</body></html>"), /not a KML file/);
  assert.throws(() => readSource("x.kml", kml("")), /no places/);
  assert.throws(() => readSource("x.kml", kml("<Placemark><name>B</name></Placemark>")), /readable location/);
});

test("descriptions lose their markup but keep line breaks", () => {
  assert.equal(plainText("<p>One</p><p>Two &amp; <a href='x'>three</a></p>"), "One\nTwo & three");
});
