export type Edge = { giver: string; recipient: string; weight: number };

export function pageRank(seeds: string[], edges: Edge[]) {
  const roots = [...new Set(seeds)];
  if (!roots.length)
    throw new Error("Configure at least one active trust seed");
  const totals = new Map<string, number>();
  const ids = new Set(roots);
  for (const e of edges) {
    ids.add(e.giver);
    ids.add(e.recipient);
    totals.set(e.giver, (totals.get(e.giver) ?? 0) + e.weight);
  }
  const damping = 0.85;
  let rank = new Map(roots.map((id) => [id, 1 / roots.length]));
  for (let step = 0; step < 150; step++) {
    // Return dangling mass to seeds so disconnected rings never receive trust.
    let restart = 1 - damping;
    for (const [id, r] of rank) if (!totals.has(id)) restart += damping * r;
    const next = new Map(roots.map((id) => [id, restart / roots.length]));
    for (const { giver, recipient, weight } of edges) {
      const share = ((rank.get(giver) ?? 0) * weight) / totals.get(giver)!;
      next.set(recipient, (next.get(recipient) ?? 0) + damping * share);
    }
    let delta = 0;
    for (const id of ids)
      delta += Math.abs((rank.get(id) ?? 0) - (next.get(id) ?? 0));
    rank = next;
    if (delta < 1e-10) break;
  }
  let max = 0;
  for (const r of rank.values()) max = Math.max(max, r);
  return [...ids].map((member) => ({
    member,
    score: Math.round((100 * (rank.get(member) ?? 0)) / max),
  }));
}

export function shortest(from: string, to: string, edges: Edge[]) {
  const out = new Map<string, string[]>();
  for (const { giver, recipient } of edges) {
    if (!out.has(giver)) out.set(giver, []);
    out.get(giver)!.push(recipient);
  }
  const queue = [from],
    parent = new Map<string, string>([[from, from]]);
  for (const node of queue) {
    if (node === to) {
      const path = [to];
      while (path.at(-1) !== from) path.push(parent.get(path.at(-1)!)!);
      return path.reverse();
    }
    for (const neighbor of out.get(node) ?? []) {
      if (parent.has(neighbor)) continue;
      parent.set(neighbor, node);
      queue.push(neighbor);
    }
  }
  return null;
}
