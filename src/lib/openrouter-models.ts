// Picker IDs must distinguish the same upstream slug on different billable platforms.
export function openRouterSlug(id: string): string {
  return id.replace(/^openrouter:/, "");
}

export function openRouterModelId(id: string): string {
  return "openrouter:" + openRouterSlug(id);
}

/** Conservative offline capabilities for the models offered without a live catalog. */
export function openRouterVideoSpec(id: string) {
  const slug = openRouterSlug(id);
  const happywan = /^alibaba\/happywan(?:-prime)?$/.test(slug);
  const seedance26 = /^bytedance\/seedance-2\.6(-fast|-flash)?$/.test(slug);
  const seedance = seedance26 || /^bytedance\/seedance-2\.(0|5)(-fast|-flash)?$/.test(slug);
  const muse = /^meta\/muse-video-2$/.test(slug);
  const wan30 = /^alibaba\/wan-3\.0(-prime)?$/.test(slug);
  const veo = /^google\/veo-3\.1(-fast)?$/.test(slug);
  const grok = slug === "x-ai/grok-imagine-video";
  const isFlash = slug.includes("flash");
  return {
    happywan,
    seedance,
    seedance26,
    muse,
    wan30,
    veo,
    grok,
    lastFrame: happywan || seedance || muse || wan30 || veo,
    minSeconds: wan30 ? 5 : happywan || seedance || muse || veo ? 4 : grok ? 1 : undefined,
    maxSeconds: happywan
      ? 45
      : seedance
        ? (seedance26 || slug.includes("2.5") ? 30 : 15)
        : muse || wan30
          ? 30
          : veo
            ? 8
            : grok
              ? 15
              : undefined,
    maxReferenceImages: happywan
      ? 50
      : seedance26
        ? (isFlash ? 10 : 30)
        : seedance
          ? 9
          : muse
            ? 20
            : wan30
              ? 10
              : 0,
    resolutionOnly720p: grok || muse,
  };
}
