import test from "node:test";
import assert from "node:assert/strict";
import { pageRank, shortest } from "../src/graph";
import { matches, Listing } from "../src/matching";
const edge = (giver: string, recipient: string, weight = 1) => ({
  giver,
  recipient,
  weight,
});
test("only seed-reachable accounts earn rank and outgoing weight is proportional", () => {
  const scores = pageRank(
    ["a"],
    [edge("a", "b", 2), edge("a", "c"), edge("x", "y"), edge("y", "x")],
  );
  const score = (id: string) => scores.find((s) => s.member === id)!.score;
  assert.equal(score("x"), 0);
  assert.equal(score("y"), 0);
  assert.ok(score("b") > score("c") && score("c") > 0);
  assert.equal(score("a"), 100);
  assert.throws(() => pageRank([], []));
});
test("directed breadth-first path, cycles and missing path", () => {
  const edges = [
    edge("a", "b"),
    edge("b", "c"),
    edge("c", "a"),
    edge("c", "d"),
    edge("a", "e"),
    edge("e", "d"),
  ];
  assert.deepEqual(shortest("a", "d", edges), ["a", "e", "d"]);
  assert.equal(shortest("d", "a", edges), null);
  assert.deepEqual(shortest("a", "a", edges), ["a"]);
});
test("reciprocity first, then fit, trust, distance and best own offer", () => {
  const own: Listing = {
    id: "mine",
    title: "JavaScript",
    owner: "a",
    have: ["JS"],
    want: ["art"],
    requests: [{ id: "art-request", tags: ["art"] }],
    lat: 0,
    lon: 0,
    score: 0,
  };
  const partner = (
    id: string,
    score: number,
    lon: number | null,
    want = ["js"],
  ) => ({
    ...own,
    owner: id,
    id,
    have: [" Art "],
    want,
    requests: [
      { id: "partial", tags: [...want, "extra"] },
      { id: "specific", tags: want },
    ],
    score,
    lon,
  });
  const result = matches("a", [
    { ...own, id: "alt", have: ["sql"] },
    own,
    partner("one", 100, 0, ["python"]),
    partner("far", 50, 10),
    partner("near", 50, 0),
    partner("high", 100, 0),
    partner("partial", 100, null, ["js", "sql"]),
  ]);
  assert.deepEqual(
    result.map((r) => r.partner),
    ["high", "near", "far", "partial", "one"],
  );
  assert.equal(result[0].bestOffer, "mine");
  assert.deepEqual(result[0].proposal, { offerId: "mine", wantId: "specific" });
  assert.equal(result.at(-1)?.proposal, null);
  assert.equal(result.at(-1)?.reciprocal, false);
});
