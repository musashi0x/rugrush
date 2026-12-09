// Metro resolves an imported image to a numeric asset id, which <Image source> accepts.
declare module '*.png' {
  const assetId: number;
  export default assetId;
}

// Bundled font files, registered with expo-font in App.tsx.
declare module '*.ttf' {
  const assetId: number;
  export default assetId;
}
