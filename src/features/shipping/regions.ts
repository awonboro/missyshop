export function normalizeRegion(region: string): string {
  return region.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}
