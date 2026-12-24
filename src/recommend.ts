// Multinomial Naive Bayes. Short labelled samples bootstrap new installations.
// Published offers with known subject labels extend their class vocabulary.
const topics: Record<string, string> = {
  "Web development":
    "react javascript js typescript css html bootstrap vue frontend website nextjs component web coding",
  Programming:
    "coding programming python scripting scripts automate automation java algorithm software csv pandas",
  Design:
    "figma design prototype prototyping wireframe ui ux interfaces typography layout canva illustrator sketch",
  Photography:
    "camera portraits portrait photos photo photography framing lighting exposure lightroom composition",
  Databases:
    "database databases sql postgresql mysql queries joins relational postgres database",
  Music: "music guitar piano drums chords singing bass classical violin",
  Languages:
    "language english spanish grammar french conversation speaking spoken urdu vocabulary",
  Art: "art draw drawing painting watercolor sketching illustration acrylic paint",
  "Data analysis":
    "reporting data analysis statistics spreadsheet dashboards excel powerbi visualization analytics",
  Fitness: "training fitness yoga strength cardio exercise gym running",
};
// Normalize common technical names and regional spellings before training and inference.
const aliases: Record<string, string> = {
  js: "javascript",
  py: "python",
  postgres: "postgresql",
  reactjs: "react",
  ts: "typescript",
  nodejs: "node",
  watercolour: "watercolor",
  colour: "color",
  photos: "photo",
  pictures: "photo",
  mockups: "prototype",
  mockup: "prototype",
  styling: "css",
  nosql: "mongodb",
  retouch: "editing",
  retouching: "editing",
  muscle: "strength",
  wireframing: "wireframe",
  dslr: "camera",
  guitars: "guitar",
  spreadsheets: "spreadsheet",
  scripting: "scripts",
  sketch: "sketching",
};
function words(text: string) {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter(
      (w) =>
        w.length > 1 &&
        !"the and with for your how learn from help want my first in to of"
          .split(" ")
          .includes(w),
    )
    .map((w) => (Object.hasOwn(aliases, w) ? aliases[w] : w))
    .map((w) =>
      w.length > 3 && !/(ss|js|is|cs)$/.test(w) ? w.replace(/s$/, "") : w,
    );
}
type Item = {
  id: string;
  owner: string;
  title: string;
  tags: string[];
  category: string;
  trust: number;
  name: string;
  type: string;
};
export function recommend(rows: Item[], me: string, interests: string) {
  const vocab = new Set<string>();
  const classes = Object.entries(topics).map(([label, text]) => {
    const counts = new Map<string, number>();
    let n = 0;
    function train(text: string, weight: number) {
      for (const w of words(text)) {
        vocab.add(w);
        counts.set(w, (counts.get(w) || 0) + weight);
        n += weight;
      }
    }
    train(text, 4);
    for (const r of rows)
      if (
        r.type === "offer" &&
        label.toLowerCase() === r.category.toLowerCase()
      )
        train([r.title, ...r.tags].join(" "), 1);
    return { label, counts, n };
  });
  function infer(text: string) {
    const tokens = words(text);
    const scores = classes
      .map(({ counts, n, label }) => ({
        label,
        score: tokens
          .filter((w) => vocab.has(w))
          .reduce(
            (sum, w) =>
              sum + Math.log((1 + (counts.get(w) || 0)) / (vocab.size + n)),
            0,
          ),
      }))
      .sort((a, b) => b.score - a.score);
    return {
      tokens,
      topic: scores[0].score > scores[1].score ? scores[0].label : "",
    };
  }
  const describe = (r: Item) => [r.title, r.category, ...r.tags].join(" ");
  const goals = rows
    .filter((r) => r.owner === me && r.type === "want")
    .map((r) => ({ goal: r.title, ...infer(describe(r)) }));
  for (const term of interests
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean))
    goals.push({ goal: term, ...infer(term) });
  const frequency = new Map<string, number>();
  const offers = rows.filter((r) => r.type === "offer");
  for (const row of offers)
    for (const w of new Set(words(describe(row))))
      frequency.set(w, (frequency.get(w) || 0) + 1);
  const weight = (w: string) =>
    1 + Math.log((offers.length + 1) / ((frequency.get(w) || 0) + 1));
  return rows
    .filter((r) => r.owner !== me && r.type === "offer")
    .flatMap((r) => {
      const item = infer(describe(r));
      const best = goals
        .map((g) => {
          const common = g.tokens.filter((w) => item.tokens.includes(w));
          const topic = item.topic === g.topic ? item.topic : "";
          return {
            goal: g.goal,
            reason: topic || common.join(", "),
            rank:
              (topic ? 0.3 : 0) +
              (0.65 * common.reduce((n, w) => n + weight(w), 0)) /
                Math.max(
                  1,
                  g.tokens.reduce((n, w) => n + weight(w), 0),
                ) +
              (0.05 * r.trust) / 100,
          };
        })
        .filter((g) => g.reason)
        .sort((a, b) => b.rank - a.rank)[0];
      return best ? [{ ...r, ...best }] : [];
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 12);
}
