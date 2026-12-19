// Adapt prototype packages at the import boundary. Keep their source metadata and exact GeoJSON.
export function upgrade(p) {
  const style = p.style ?? {},
    geometryTypes = [
      ...new Set(
        p.data.features.map((f) =>
          String(f?.geometry?.type).replace(/^Multi/, ""),
        ),
      ),
    ];
  const base = {
    color: "#1f7a6d",
    colorField: style.colorField ?? style.colorProperty ?? "colour",
    ...(style.colors && { colors: style.colors }),
  };
  const layers = [];
  for (const geometry of geometryTypes) {
    if (geometry !== "LineString" || !style.dashBy) {
      layers.push({ id: geometry, label: geometry, geometry, style: base });
      continue;
    }
    const field = style.dashBy.field,
      key = "maptoryLegacyDash";
    if (p.data.features.some((f) => Object.hasOwn(f.properties ?? {}, key)))
      throw Error("Legacy style field already exists");
    const patterns = ["solid", "dash", "dot"];
    p = {
      ...p,
      data: {
        ...p.data,
        features: p.data.features.map((f) => {
          const value = style.dashBy.values?.[f.properties?.[field]];
          return {
            ...f,
            properties: {
              ...f.properties,
              [key]: patterns.includes(value) ? value : "solid",
            },
          };
        }),
      },
    };
    for (const [pattern, dash] of [
      ["solid", null],
      ["dash", [3, 2]],
      ["dot", [1, 2]],
    ])
      layers.push({
        id: "line-" + pattern,
        label: "Line · " + pattern,
        geometry,
        where: { field: key, values: [pattern] },
        style: { ...base, ...(dash && { dash }) },
      });
  }
  return {
    format: "maptory",
    version: 1,
    id: "imported",
    title: p.title || "Imported map",
    data: p.data,
    ...(p.source?.url && {
      source: { ...p.source, title: p.source.title || p.title || "Source" },
    }),
    layers,
    filters: p.filters ?? [],
    details: {
      titleField: p.labelField || "name",
      fields: p.detailFields ?? [],
    },
  };
}
