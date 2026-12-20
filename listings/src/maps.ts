import { ServiceUnavailableException } from "@nestjs/common";
export type LocationLookup = (
  address: string,
) => Promise<{ label: string; lat: number; lon: number }[]>;

type Feature = {
  geometry?: { type?: string; coordinates?: unknown[] };
  properties?: { full_address?: unknown; name?: unknown };
};

function candidate(feature: Feature) {
  const [lon, lat] = feature.geometry?.coordinates ?? [];
  const label = feature.properties?.full_address || feature.properties?.name;
  if (
    feature.geometry?.type !== "Point" ||
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90 ||
    typeof lon !== "number" ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180 ||
    typeof label !== "string" ||
    !label.trim()
  )
    throw Error();
  return { label: label.trim(), lat, lon };
}

export function mapboxLookup(
  token: string,
  request: typeof fetch = fetch,
): LocationLookup {
  return async (address) => {
    try {
      if (!token.trim()) throw Error();
      const url = new URL("https://api.mapbox.com/search/geocode/v6/forward");
      url.search = new URLSearchParams({
        q: address,
        limit: "5",
        autocomplete: "false",
        access_token: token.trim(),
      }).toString();
      const response = await request(url, {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.features)) throw Error();
      return data.features.slice(0, 5).map(candidate);
    } catch {
      // Upstream errors can contain the address and token in the URL.
      throw new ServiceUnavailableException("Location lookup unavailable");
    }
  };
}
