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
  const seedance = /^bytedance\/seedance-2\.(0|5)(-fast|-flash)?$/.test(slug);
  const veo = /^google\/veo-3\.1(-fast)?$/.test(slug);
  const grok = slug === "x-ai/grok-imagine-video";
  return {
    seedance, veo, grok,
    lastFrame: seedance || veo,
    maxSeconds: seedance ? (slug.includes("2.5") ? 30 : 15) : veo ? 8 : grok ? 15 : undefined,
    maxReferenceImages: seedance ? 9 : 0,
  };
}
