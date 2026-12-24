import test from "node:test";
import assert from "node:assert/strict";
import { recommend } from "../src/recommend";
// Fixed synthetic candidates and relevance labels, with a competing offer per subject.
const catalog = [
  ["React interfaces", "Web development", "jsx"],
  ["Responsive layouts", "Web development", "css"],
  ["Camera exposure", "Photography", "shutter"],
  ["Photo editing", "Photography", "lightroom"],
  ["Guitar for beginners", "Music", "acoustic"],
  ["Piano technique", "Music", "keyboard"],
  ["PostgreSQL queries", "Databases", "joins"],
  ["MongoDB fundamentals", "Databases", "documents"],
  ["Python scripts", "Programming", "automation"],
  ["Java objects", "Programming", "classes"],
  ["Figma prototyping", "Design", "wireframes"],
  ["Logo design", "Design", "illustrator"],
  ["Spanish speaking", "Languages", "conversation"],
  ["English for work", "Languages", "grammar"],
  ["Excel dashboards", "Data analysis", "spreadsheet"],
  ["Statistics with R", "Data analysis", "regression"],
  ["Yoga practice", "Fitness", "flexibility"],
  ["Strength training", "Fitness", "weights"],
  ["Watercolor landscapes", "Art", "painting"],
  ["Sketching faces", "Art", "pencil"],
];
const cases: [string, number][] = [
  ["learn react js", 0],
  ["CSS web layout", 1],
  ["DSLR shutter speed", 2],
  ["editing photos in lightroom", 3],
  ["acoustic guitar lessons", 4],
  ["play the keyboard", 5],
  ["postgres joins", 6],
  ["NoSQL document stores", 7],
  ["automate tasks in py", 8],
  ["object oriented Java", 9],
  ["clickable mockups", 10],
  ["branding with illustrator", 11],
  ["Spanish conversation", 12],
  ["English grammar", 13],
  ["MS Excel reports", 14],
  ["linear regression", 15],
  ["practice yoga", 16],
  ["lifting weights", 17],
  ["watercolour painting", 18],
  ["pencil drawing", 19],
  ["frontend with JSX", 0],
  ["camera settings", 2],
  ["SQL queries", 6],
  ["figma wireframe", 10],
  ["reactjs", 0],
  ["python scripting", 8],
  ["spreadsheet formulas", 14],
  ["sketch portraits", 19],
  ["learn to play piano", 5],
  ["build muscle", 17],
  ["web page styling", 1],
  ["retouch pictures", 3],
];
test("fixed recommendation benchmark", () => {
  const rows = catalog.map(([title, category, tag], i) => ({
    title,
    category,
    tags: [tag],
    owner: "partner",
    name: "Teacher",
    trust: 55,
    id: String(i),
    type: "offer",
  }));
  let first = 0,
    three = 0,
    rr = 0;
  for (const [goal, index] of cases) {
    const ranked = recommend(rows, "me", goal);
    const rank = ranked.findIndex((x) => x.id === String(index)) + 1;
    if (rank === 1) first++;
    if (rank && rank <= 3) three++;
    if (rank) rr += 1 / rank;
  }
  console.log({ queries: cases.length, first, three, mrr: rr / cases.length });
  assert.ok(first >= 29);
  assert.ok(three >= 30);
});

test("separate synthetic queries after tuning", () => {
  const check: [string, number][] = [
    ["mobile friendly CSS", 1],
    ["react components", 0],
    ["camera for night shoots", 2],
    ["lightroom colour", 3],
    ["guitar chords", 4],
    ["piano scales", 5],
    ["postgresql tables", 6],
    ["mongodb for apps", 7],
    ["automate with python", 8],
    ["java classes", 9],
    ["figma mobile UI", 10],
    ["design a logo", 11],
    ["speak spanish", 12],
    ["business english", 13],
    ["excel workbook", 14],
    ["statistical regression", 15],
    ["yoga stretches", 16],
    ["strength workouts", 17],
    ["painting scenery", 18],
    ["hand drawn faces", 19],
    ["play keys", 5],
    ["relational data storage", 6],
    ["create a website", 0],
    ["editing snapshots", 3],
  ];
  const rows = catalog.map(([title, category, tag], i) => ({
    title,
    category,
    tags: [tag],
    owner: "partner",
    name: "Teacher",
    trust: 55,
    id: String(i),
    type: "offer",
  }));
  const ranks = check.map(([goal, i]) =>
    recommend(rows, "me", goal).findIndex((x) => x.id === String(i)),
  );
  console.log({
    queries: ranks.length,
    first: ranks.filter((r) => r === 0).length,
    three: ranks.filter((r) => r >= 0 && r < 3).length,
  });
  assert.ok(ranks.filter((r) => r === 0).length >= 16);
});
