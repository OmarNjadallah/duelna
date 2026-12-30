export function readPlace(text: unknown): { lat: number; lng: number; short?: undefined } | { short: true; lat?: undefined; lng?: undefined } | null
