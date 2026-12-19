function mapsUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" &&
        /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.test(url.hostname) &&
        (/^\/maps(?:\/|$)/.test(url.pathname) || url.hostname.startsWith("maps.")))
      return url;
  } catch {
    // Invalid URLs supply neither a pin nor an identity.
  }
  return null;
}

export function googlePin(value) {
  const pin = mapsUrl(value)?.pathname.match(/^\/maps\/search\/([-+\d.eE]+),([-+\d.eE]+)(?:\/|$)/);
  return pin ? [pin[2], pin[1]] : [];
}

export function googlePlaceKey(value) {
  const url = mapsUrl(value);
  if (!url) return undefined;
  const placeId = url.searchParams.get("query_place_id") ??
    url.searchParams.get("place_id") ?? url.searchParams.get("q")?.match(/^place_id:(.+)$/)?.[1];
  if (/^[A-Za-z0-9_-]{10,256}$/.test(placeId ?? "")) return "place:" + placeId;

  // Takeout feature references can appear percent-encoded in the path or query.
  let decoded = url.pathname + "&" + (url.searchParams.get("data") ?? "");
  try { decoded = decodeURIComponent(decoded); } catch { /* Leave undecodable escapes intact. */ }
  const feature = decoded.match(/!1s(0x[\da-f]{1,16}):(0x[\da-f]{1,16})(?=!|[/&#?]|$)/i) ??
    url.searchParams.get("ftid")?.match(/^(0x[\da-f]{1,16}):(0x[\da-f]{1,16})$/i);
  if (feature)
    return "feature:" + BigInt(feature[1]).toString(16) + ":" + BigInt(feature[2]).toString(16);
  const cid = url.searchParams.get("cid");
  if (/^\d{1,20}$/.test(cid ?? "") && BigInt(cid) > 0n && BigInt(cid) <= 0xffffffffffffffffn)
    return "cid:" + BigInt(cid).toString();
  return undefined;
}
