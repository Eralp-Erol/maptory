// The place card: a record's details laid out by what each field is, recognised from its name and value. A
// restaurant gets its rank, rating, category, photo, description, address and links; a metro station gets its
// name, its lines and a few rows. Fields nobody recognises go to a compact list underneath. Imported data is
// untrusted: everything is shown as text, links are http(s), tel: and mailto: only, and an image is loaded only
// from an http(s) address, without a referrer.
import { prop } from "./dataset.js";

// Field names are compared without case, punctuation or an "addr:" prefix ("Opening hours" = "opening_hours").
export const normalize = key => String(key).toLowerCase().replace(/^addr:/, "addr_").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "");
const names = list => new Set(list);
const ROLES = {
  rank: names(["rank", "ranking", "position", "list_position", "rank_no", "no", "nr", "list_no", "placing"]),
  rating: names(["rating", "stars", "score", "google_rating", "avg_rating", "average_rating", "review_score", "rating_value"]),
  reviews: names(["reviews", "review_count", "reviews_count", "rating_count", "ratings_count", "user_ratings_total", "votes"]),
  category: names(["type", "category", "categories", "kind", "cuisine", "amenity", "class", "genre", "line", "lines", "route", "routes", "tags"]),
  image: names(["image", "images", "photo", "photos", "picture", "pictures", "thumbnail", "thumb", "img", "image_url", "photo_url", "picture_url", "gx_media_links", "media", "cover"]),
  description: names(["description", "desc", "summary", "about", "notes", "note", "comment", "comments", "review", "abstract", "blurb", "info"]),
  address: names(["address", "full_address", "formatted_address", "addr_full", "street_address"]),
  street: names(["street", "addr_street", "road"]),
  housenumber: names(["housenumber", "addr_housenumber", "house_number"]),
  district: names(["district", "neighbourhood", "neighborhood", "suburb", "addr_suburb", "quarter"]),
  city: names(["city", "town", "addr_city", "municipality", "village"]),
  postcode: names(["postcode", "zip", "zipcode", "postal_code", "addr_postcode"]),
  country: names(["country", "addr_country"]),
  website: names(["website", "url", "link", "homepage", "web", "contact_website", "official_website"]),
  phone: names(["phone", "tel", "telephone", "contact_phone", "phone_number", "mobile"]),
  email: names(["email", "mail", "e_mail", "contact_email"]),
  hours: names(["opening_hours", "hours", "opening_times", "open_hours"]),
  price: names(["price", "price_level", "price_range", "prices", "cost"]),
};
const roleOf = field => Object.keys(ROLES).find(role => ROLES[role].has(normalize(field))) ?? null;

export function webUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}
const IMAGE_FILE = /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i;
const text = value => Array.isArray(value) ? value.map(text).filter(Boolean).join(", ") : value == null || typeof value === "object" ? "" : String(value).trim();
const short = value => { const t = text(value); return t && t.length <= 40 ? t : ""; };

function rankOf(value) {
  const match = /^(?:n[°ºo]\.?\s*|#\s*)?(\d{1,5})(?:st|nd|rd|th)?\.?$/i.exec(text(value));
  const n = match && Number(match[1]);
  return n >= 1 && n <= 99999 ? n : null;
}
// "N° 12 Name", "#12 Name", "12. Name": a rank written into the name.
function rankInTitle(title) {
  const match = /^(?:n[°ºo]\.?\s*|#\s*)(\d{1,4})\s*[-–—:.)]?\s+(\S.*)$/i.exec(title) ?? /^(\d{1,3})[.)]\s+(\S.*)$/.exec(title);
  return match ? { rank: Number(match[1]), title: match[2] } : null;
}
function ratingOf(value) {
  const match = /^[^\d]*(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+))?/.exec(text(value));
  if (!match) return null;
  const score = Number(match[1].replace(",", "."));
  const scale = match[2] ? Number(match[2]) : score <= 5 ? 5 : score <= 10 ? 10 : 100;
  return Number.isFinite(score) && score >= 0 && score <= scale && [5, 10, 100].includes(scale) ? { score, scale } : null;
}
const countOf = value => { const n = Number(text(value).replace(/[,\s]/g, "")); return Number.isInteger(n) && n >= 0 ? n : null; };
const phoneOf = value => { const t = text(value); const digits = t.replace(/[^\d+]/g, ""); return digits.replace(/\D/g, "").length >= 5 ? { label: t, href: "tel:" + digits } : null; };
const emailOf = value => { const t = text(value); return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(t) ? { label: t, href: "mailto:" + t } : null; };
function imageOf(value, byName) {
  const list = Array.isArray(value) ? value : text(value).split(/\s+/);
  for (const item of list) {
    const url = webUrl(item);
    if (url && (byName || IMAGE_FILE.test(new URL(url).pathname))) return url;
  }
  return null;
}

// What the card shows, as plain data: { title, rank, rating, reviews, chips, image, description, address, hours,
// price, links, facts, osm }. `fields` are the dataset's detail fields that may be shown ({ field, label }).
export function placeCard(dataset, feature, fields, layer) {
  const properties = feature.properties ?? {};
  const titleField = dataset.details?.titleField;
  let title = text(prop(properties, titleField)) || String(feature.id ?? "");
  const card = { title, rank: null, rating: null, reviews: null, chips: [], image: null, description: "", address: [], hours: "", price: "", links: [], facts: [], osm: null };
  const used = new Set([titleField]);
  const address = {};
  // The layer's colour field (what the colours on the map mean) leads the chips, in its colour.
  const colorField = layer?.style?.colorField;
  if (colorField && colorField !== titleField && short(prop(properties, colorField))) {
    card.chips.push({ text: short(prop(properties, colorField)), color: prop(layer.style.colors ?? {}, prop(properties, colorField)) ?? null });
    used.add(colorField);
  }
  for (const { field, label } of fields) {
    if (used.has(field)) continue;
    const value = prop(properties, field);
    if (value == null || value === "" || (Array.isArray(value) && !value.length)) continue;
    // A field that only repeats the layer's name (layers split by its value) is already shown under the title.
    if (layer?.label && short(value).toLowerCase() === layer.label.toLowerCase()) { used.add(field); continue; }
    const role = roleOf(field);
    let taken = true;
    if (role === "rank" && card.rank == null && rankOf(value)) card.rank = rankOf(value);
    else if (role === "rating" && !card.rating && ratingOf(value)) card.rating = ratingOf(value);
    else if (role === "reviews" && card.reviews == null && countOf(value) != null) card.reviews = countOf(value);
    else if (role === "category" && (Array.isArray(value) ? value : [value]).every(short) && card.chips.length < 4)
      for (const item of Array.isArray(value) ? value : [value]) { if (card.chips.length < 4 && !card.chips.some(chip => chip.text === short(item))) card.chips.push({ text: short(item), color: null }); }
    else if (role === "image" && !card.image && imageOf(value, true)) card.image = imageOf(value, true);
    else if (role === "description" && !card.description && text(value)) card.description = text(value);
    else if (["address", "street", "housenumber", "district", "city", "postcode", "country"].includes(role) && !address[role] && text(value) && !webUrl(value)) address[role] = text(value);
    else if (role === "website" && webUrl(value)) card.links.push({ kind: "website", label: new URL(webUrl(value)).hostname.replace(/^www\./, ""), href: webUrl(value) });
    else if (role === "phone" && phoneOf(value)) card.links.push({ kind: "phone", ...phoneOf(value) });
    else if (role === "email" && emailOf(value)) card.links.push({ kind: "email", ...emailOf(value) });
    else if (role === "hours" && !card.hours && text(value)) card.hours = text(value);
    else if (role === "price" && !card.price && short(value)) card.price = short(value);
    else if (!card.image && imageOf(value, false)) card.image = imageOf(value, false);
    else if (webUrl(value) && !Array.isArray(value)) card.links.push({ kind: "link", label, href: webUrl(value) });
    else taken = false;
    if (taken) used.add(field);
    else card.facts.push({ field, label, value });
  }
  // A rank written into the name moves into the badge.
  const inTitle = rankInTitle(title);
  if (inTitle && (card.rank == null || card.rank === inTitle.rank)) { card.rank = inTitle.rank; card.title = inTitle.title; }
  // The address in one block: a full address first, then the parts it does not already contain.
  const street = [address.street, address.housenumber].filter(Boolean).join(" ");
  const lines = [address.address ?? street, address.district, [address.postcode, address.city].filter(Boolean).join(" "), address.country].filter(Boolean);
  card.address = lines.filter((line, index) => index === 0 || !lines[0].toLowerCase().includes(line.toLowerCase()));
  if (feature.geometry?.type === "Point") {
    const [lon, lat] = feature.geometry.coordinates;
    if (Number.isFinite(lon) && Number.isFinite(lat))
      card.osm = `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=18/${lat.toFixed(6)}/${lon.toFixed(6)}`;
  }
  return card;
}
