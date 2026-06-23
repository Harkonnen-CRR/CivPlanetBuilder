// Generate a basic prose chronicle from a captured world (real events only).
// v0: founding events + the dominant power. Richer eras/wars/landmarks later.
const fmtYear = (y) => (y == null ? '?' : y < 0 ? `${Math.abs(y)} BCE` : y === 0 ? '1 CE' : `${y} CE`);

const ERAS = [['Ancient', -4000], ['Classical', -800], ['Medieval', 500],
  ['Renaissance', 1450], ['Industrial', 1750], ['Modern', 1900], ['Atomic', 1945], ['Information', 1990]];
const eraOf = (y) => { let n = 'Ancient'; for (const [e, s] of ERAS) if (y >= s) n = e; return n; };

export function buildChronicle(tl) {
  const civName = (id) => tl.civs.find((c) => c.id === id)?.name || `Power ${id}`;
  const human = tl.civs.find((c) => c.you);
  const last = tl.frames.at(-1);

  // dominant power by territory at the final captured frame
  const counts = {};
  if (last) for (const o of last.owners) if (o >= 0) counts[o] = (counts[o] || 0) + 1;
  const dominant = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];

  const lines = [];
  lines.push(`# ${tl.name}`, '');
  lines.push(`*A chronicle drawn from ${tl.frames.length} turns of recorded history` +
    (last ? `, ${fmtYear(tl.frames[0].year)} to ${fmtYear(last.year)} (${eraOf(tl.frames[0].year)}–${eraOf(last.year)} era).*` : '.*'), '');
  if (human) lines.push(`The people of **${human.name}** rose upon this world.`, '');

  // founding events from city landmarks, in chronological order
  const foundings = tl.landmarks.filter((m) => m.type === 'city')
    .sort((a, b) => a.turn - b.turn);
  if (foundings.length) {
    lines.push('## Foundations', '');
    for (const c of foundings) {
      const yr = tl.frames.find((f) => f.turn >= c.turn)?.year;
      lines.push(`- **${fmtYear(yr)}** — ${civName(c.civ)} ` +
        `${c.cap ? 'raised their first seat at' : 'founded'} **${c.name}**.`);
    }
    lines.push('');
  }

  if (dominant != null) {
    const pct = Math.round((counts[dominant] / last.owners.filter((o) => o >= 0).length) * 100);
    lines.push('## The age that followed', '',
      `By ${fmtYear(last.year)}, **${civName(+dominant)}** held the greatest dominion, ` +
      `commanding ${pct}% of the settled world.`, '');
  }
  return lines.join('\n');
}
