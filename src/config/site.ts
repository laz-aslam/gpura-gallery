export const siteConfig = {
  name: "gpura gallery",
  tagline: "Explore Kerala's digital archive",
  description: "Search through thousands of digitised books, periodicals, and artefacts from Granthappura.",
  organizationName: "Indic Digital Archive Foundation",
  links: {
    classicSite: "https://gpura.org",
    github: "https://github.com/laz-aslam/gpura-gallery",
  },
};

export const canvasConfig = {
  CARD_WIDTH: 160,
  CARD_HEIGHT: 200,
  CARD_GAP: 24, // Gap between cards
  CULL_MARGIN: 300,
  ITEMS_PER_TILE: 25, // 5x5 grid per tile
  COLS_PER_TILE: 5,
  ROWS_PER_TILE: 5,
  // Each visit picks one of these canvas arrangements. Few enough that visitors share
  // server-cached tiles; more variants mean more variety but fewer cache hits.
  TILE_SEED_VARIANTS: 8,
};
