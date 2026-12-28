import { MAPS, SHOWROOM_FALLBACK_IMAGE } from '../data/maps';

export interface AssetPreloadResult {
  loadedCount: number;
  failedCount: number;
  totalCount: number;
}

function preloadImage(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

export async function preloadInterfaceAssets(
  onProgress?: (loaded: number, total: number, currentLabel: string) => void,
): Promise<AssetPreloadResult> {
  const urls = [
    { url: SHOWROOM_FALLBACK_IMAGE, label: 'Showroom environment backdrop' },
    ...MAPS.map((m) => ({ url: m.previewImage, label: `${m.name} preview` })),
  ];

  let loadedCount = 0;
  let failedCount = 0;
  const totalCount = urls.length;

  await Promise.all(
    urls.map(async (item) => {
      const ok = await preloadImage(item.url);
      if (ok) {
        loadedCount += 1;
      } else {
        failedCount += 1;
      }
      onProgress?.(loadedCount + failedCount, totalCount, item.label);
    }),
  );

  // Wait for declared web fonts if supported
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Fonts fallback safely to system metrics
    }
  }

  return { loadedCount, failedCount, totalCount };
}
