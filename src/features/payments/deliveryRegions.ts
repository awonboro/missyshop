import { isCountryCode } from '../shipping/countries';

export const DEFAULT_DELIVERY_REGIONS = 'GH:Greater Accra';

export interface DeliveryRegion {
  country: string;
  region: string;
}

export function parseDeliveryRegions(value: string): DeliveryRegion[] | null {
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 50) return null;
  const regions: DeliveryRegion[] = [];
  for (const line of lines) {
    const match = /^([a-z]{2}):\s*([^:]{1,80})$/i.exec(line);
    const country = match?.[1]?.toUpperCase() ?? '';
    if (!match || !isCountryCode(country)) return null;
    regions.push({ country, region: match[2]!.trim() });
  }
  return regions;
}

const normalizeRegion = (region: string) =>
  region.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function canPayOnDelivery(
  regions: DeliveryRegion[],
  country: string,
  region: string,
): boolean {
  const normalized = normalizeRegion(region);
  return regions.some((area) =>
    area.country === country && normalizeRegion(area.region) === normalized,
  );
}
