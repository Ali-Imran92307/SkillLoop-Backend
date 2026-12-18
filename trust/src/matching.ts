export type Listing = {
  id: string;
  owner: string;
  title: string;
  have: string[];
  want: string[];
  requests: { id: string; tags: string[] }[];
  lat: number | null;
  lon: number | null;
  score: number;
};
function fit(have: string[], want: string[]) {
  const tags = (a: string[]) =>
    new Set(a.map((t) => t.trim().toLowerCase()).filter(Boolean));
  const offered = tags(have),
    wanted = tags(want);
  return (
    [...wanted].filter((tag) => offered.has(tag)).length / (wanted.size || 1)
  );
}
function distance(a: Listing, b: Listing) {
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null)
    return null;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((a.lon - b.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function matches(viewer: string, listings: Listing[]) {
  const own = listings.filter((l) => l.owner === viewer);
  const suggestions = [];
  for (const other of listings) {
    if (other.owner === viewer) continue;
    for (const mine of own) {
      const receive = fit(other.have, mine.want),
        give = fit(mine.have, other.want);
      if (!receive && !give) continue;
      const km = distance(mine, other);
      const rank =
        0.35 * (receive + give) +
        0.002 * other.score +
        (km === null ? 0 : 0.1 / (1 + km / 25));
      // Only the partner's published wants are valid proposal targets.
      const target = other.requests
        .map((w) => ({ id: w.id, coverage: fit(mine.have, w.tags) }))
        .filter((w) => w.coverage > 0)
        .sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id))[0];
      suggestions.push({
        proposal: target ? { offerId: mine.id, wantId: target.id } : null,
        partner: other.owner,
        listing: other.id,
        listingTitle: other.title,
        bestOffer: mine.id,
        bestOfferTitle: mine.title,
        reciprocal: !!(give && receive),
        rank,
        trust: other.score,
        distanceKm: km === null ? null : Math.round(km),
      });
    }
  }
  suggestions.sort(
    (a, b) =>
      Number(b.reciprocal) - Number(a.reciprocal) ||
      b.rank - a.rank ||
      a.listing.localeCompare(b.listing) ||
      a.bestOffer.localeCompare(b.bestOffer),
  );
  const seen = new Set<string>();
  return suggestions.filter((s) => {
    if (seen.has(s.partner)) return false;
    seen.add(s.partner);
    return true;
  });
}
