import { ServiceUnavailableException } from "@nestjs/common";
export type LocationLookup = (
  address: string,
) => Promise<{ label: string; lat: number; lon: number }[]>;
export function googleLookup(
  key: string,
  request: typeof fetch = fetch,
): LocationLookup {
  return async (address) => {
    try {
      if (!key) throw Error();
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.search = new URLSearchParams({ address, key }).toString();
      const response = await request(url, {
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (data.status === "ZERO_RESULTS") return [];
      if (data.status !== "OK") throw Error();
      return data.results.slice(0, 5).map((r: any) => {
        const { lat, lng } = r.geometry.location;
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          typeof r.formatted_address !== "string"
        )
          throw Error();
        return { label: r.formatted_address, lat, lon: lng };
      });
    } catch {
      throw new ServiceUnavailableException("Location lookup unavailable");
    }
  };
}
