// Only local optional recordings and textures are indexed. External and generated URLs still work.
const available = new Set<string>(JSON.parse(process.env.NEXT_PUBLIC_OPTIONAL_MEDIA ?? "[]"));

export function hasOptionalMedia(url: string) {
  return !url.startsWith("/") || url.startsWith("//") || available.has(url);
}
