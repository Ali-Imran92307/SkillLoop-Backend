import { BadRequestException } from "@nestjs/common";
export function invalid(field: string): never {
  throw new BadRequestException("Invalid " + field);
}
export function text(v: unknown, n: number, field: string) {
  if (
    typeof v !== "string" ||
    !v.trim() ||
    v.trim().length > n ||
    v.includes("\0")
  )
    invalid(field);
  return v.trim();
}
function fields(
  v: unknown,
  allowed: string[],
): asserts v is Record<string, unknown> {
  if (
    !v ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    Object.keys(v).some((k) => !allowed.includes(k))
  )
    invalid("fields");
}
function tags(v: unknown) {
  if (!Array.isArray(v) || v.length > 3) invalid("tags");
  const list = v.map((t) => text(t, 40, "tag").toLowerCase());
  if (new Set(list).size !== list.length || list.some((t) => t.includes(",")))
    invalid("tags");
  return list;
}
function coord(x: unknown, max: number) {
  if (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > max)
    invalid("coordinates");
  return x;
}
function decimal(x: unknown) {
  if (typeof x !== "string" || !/^-?\d+(\.\d+)?$/.test(x)) invalid("number");
  return Number(x);
}
function type(v: unknown) {
  if (v !== "offer" && v !== "want") invalid("type");
  return v;
}
const limits = { title: 120, category: 64, description: 3000 };
export function payload(body: unknown, partial = false) {
  fields(body, ["type", ...Object.keys(limits), "tags", "status", "meetup"]);
  const out: Record<string, unknown> = {};
  if (!partial || "type" in body) out.type = type(body.type);
  for (const [key, max] of Object.entries(limits))
    if (!partial || key in body) out[key] = text(body[key], max, key);
  if ("tags" in body) out.tags = tags(body.tags);
  if ("status" in body) {
    if (body.status !== "published" && body.status !== "draft")
      invalid("status");
    out.status = body.status;
  }
  if ("meetup" in body) {
    const p = body.meetup;
    if (p !== null) fields(p, ["lat", "lon"]);
    out.latitude = p === null ? null : coord(p.lat, 90);
    out.longitude = p === null ? null : coord(p.lon, 180);
  }
  if (!Object.keys(out).length) invalid("empty update");
  return out;
}
export function filters(q: unknown) {
  fields(q, [
    "type",
    "keyword",
    "category",
    "tags",
    "lat",
    "lon",
    "radiusKm",
    "sort",
    "limit",
    "offset",
  ]);
  const near =
    "lat" in q || "lon" in q || "radiusKm" in q || q.sort === "nearest";
  if (q.sort !== undefined && q.sort !== "nearest" && q.sort !== "recent")
    invalid("sort");
  const radius =
    q.radiusKm === undefined ? null : coord(decimal(q.radiusKm), 20016);
  if (radius !== null && radius <= 0) invalid("radiusKm");
  const limit = q.limit === undefined ? 50 : decimal(q.limit),
    offset = q.offset === undefined ? 0 : decimal(q.offset);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    invalid("pagination");
  return {
    type: q.type === undefined ? null : type(q.type),
    keyword: q.keyword === undefined ? null : text(q.keyword, 120, "keyword"),
    category:
      q.category === undefined ? null : text(q.category, 64, "category"),
    tags:
      q.tags === undefined
        ? []
        : tags(typeof q.tags === "string" ? q.tags.split(",") : q.tags),
    lat: near ? coord(decimal(q.lat), 90) : null,
    lon: near ? coord(decimal(q.lon), 180) : null,
    radius,
    nearest: near && q.sort !== "recent",
    limit,
    offset,
  };
}
