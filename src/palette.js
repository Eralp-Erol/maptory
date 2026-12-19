// Colours for data, kept apart from the interface accent so a new source never looks like a control.
// Ordered for contrast between neighbours; they read on both the light and the dark basemap.
export const DATA_PALETTE = [
  "#3b6fb6", "#d1733a", "#4f9a5b", "#b84a62", "#8a6bbd", "#c59a2a",
  "#3a9aa6", "#7b5a43", "#d16fa3", "#5f6b7a", "#93a83b", "#2f4f8f",
];
export const paletteColor = index => DATA_PALETTE[index % DATA_PALETTE.length];
