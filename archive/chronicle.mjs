// Generate a prose chronicle from the derived `events` table. The set of event
// types included is toggleable (opts.types) -- that's how the final output is
// filtered. Run deriveEvents() first so the events table is current.
const ERA_NAMES = ['Ancient', 'Classical', 'Medieval', 'Renaissance', 'Industrial', 'Modern', 'Atomic', 'Information'];
const NARR_ERAS = [['Ancient', -4000], ['Classical', -800], ['Medieval', 500],
  ['Renaissance', 1450], ['Industrial', 1750], ['Modern', 1900], ['Atomic', 1945], ['Information', 1990]];
const fmtYear = (y) => (y == null ? '?' : y < 0 ? `${Math.abs(y)} BCE` : y === 0 ? '1 CE' : `${y} CE`);
const eraOfYear = (y) => { let n = 'Ancient'; for (const [e, s] of NARR_ERAS) if (y >= s) n = e; return n; };

export const ALL_EVENT_TYPES = ['city_founded', 'city_captured', 'city_razed', 'battle',
  'war_declared', 'peace', 'first_contact', 'era_advance', 'tech_unlocked', 'ruins_found',
  'dig_excavated', 'wonder_discovered', 'wonder_built', 'great_person_born', 'great_general_born',
  'religion_founded', 'faith_spread', 'golden_age', 'policy_adopted', 'ideology_adopted',
  'city_milestone'];
const titleize = (s, pfx) => String(s || '').replace(pfx, '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export function buildChronicle(db, gameId, branch = 0, opts = {}) {
  const types = new Set(opts.types || ALL_EVENT_TYPES);
  const techForAll = !!opts.techForAll;                 // default: only human tech unlocks in prose
  const game = db.prepare(`SELECT * FROM games WHERE game_id=?`).get(gameId);
  if (!game) return `# Unknown world\n`;
  const civName = (id) => db.prepare(`SELECT name FROM civs WHERE game_id=? AND player_id=?`).get(gameId, id)?.name || `Power ${id}`;
  const human = db.prepare(`SELECT player_id, name FROM civs WHERE game_id=? AND human=1`).get(gameId);
  const events = db.prepare(`SELECT * FROM events WHERE game_id=? AND branch=? ORDER BY turn, id`).all(gameId, branch)
    .map((e) => ({ ...e, civs: JSON.parse(e.civs || '[]'), data: e.data ? JSON.parse(e.data) : {} }));

  const sentence = (e) => {
    const c = (i) => civName(e.civs[i]);
    switch (e.type) {
      case 'city_founded': return `**${c(0)}** founded **${e.data.name}**.`;
      case 'city_captured': return `**${civName(e.data.to)}** seized **${e.data.name}** from ${civName(e.data.from)}.`;
      case 'city_razed': return `**${e.data.name}** was razed to the ground.`;
      case 'battle': {
        const vic = e.data.victor != null ? civName(e.data.victor) : null;
        const def = e.data.defeated != null ? civName(e.data.defeated) : null;
        if (e.severity === 'major_defeat') return `The host of **${def}** was shattered${vic ? ` by ${vic}` : ''} — ${e.data.total} fell. A **Major Defeat**.`;
        if (e.severity === 'major_battle') return `A **major battle**${vic && def ? ` between ${vic} and ${def}` : ''} left ${e.data.total} dead.`;
        if (e.severity === 'battle') return `A battle${vic && def ? ` between ${vic} and ${def}` : ''} cost ${e.data.total} lives.`;
        return `A skirmish${def ? ` bloodied ${def}` : ''}.`;
      }
      case 'war_declared': return `**${c(0)}** declared war on **${c(1)}**.`;
      case 'peace': return `**${c(0)}** and **${c(1)}** made peace.`;
      case 'era_advance': return `**${c(0)}** entered the **${ERA_NAMES[e.data.era] || 'next'}** age.`;
      case 'tech_unlocked': return `**${c(0)}** mastered *${(e.data.tech || '').replace('TECH_', '').toLowerCase().replace(/_/g, ' ')}*.`;
      case 'ruins_found': return `**${c(0)}** uncovered ancient ruins.`;
      case 'dig_excavated': return `**${c(0)}** excavated an archaeological site, unearthing the past.`;
      case 'wonder_discovered': return `**${c(0)}** beheld **${titleize(e.data.feature, 'FEATURE_')}** for the first time.`;
      case 'wonder_built': return `**${c(0)}** completed the wonder of **${titleize(e.data.wonder, 'BUILDING_')}**.`;
      case 'great_person_born': return `A Great ${titleize(e.data.unit, 'UNIT_GREAT_').replace('Unit ', '')} arose among **${c(0)}**.`;
      case 'great_general_born': return `A Great General rallied the armies of **${c(0)}**.`;
      case 'first_contact': return `**${c(0)}** and **${c(1)}** made first contact.`;
      case 'golden_age': return `**${c(0)}** entered a Golden Age.`;
      case 'religion_founded': return `**${c(0)}** founded a new faith.`;
      case 'faith_spread': return `A faith took hold in a new city.`;
      case 'policy_adopted': return `**${c(0)}** adopted the *${titleize(e.data.policy, 'POLICY_')}* doctrine.`;
      case 'ideology_adopted': return `**${c(0)}** embraced a guiding ideology.`;
      case 'city_milestone': return `**${e.data.name}** swelled to ${e.data.pop} citizens.`;
      default: return null;
    }
  };

  // filter
  // these are per-civ and noisy; default to the human's only in prose (events.json keeps all)
  const HUMAN_ONLY = new Set(['tech_unlocked', 'policy_adopted']);
  const shown = events.filter((e) => {
    if (!types.has(e.type)) return false;
    if (HUMAN_ONLY.has(e.type) && !techForAll && human && e.civs[0] !== human.player_id) return false;
    return true;
  });

  const lines = [`# ${game.name || 'An Unnamed World'}`, ''];
  const span = db.prepare(`SELECT MIN(year) a, MAX(year) z FROM turns WHERE game_id=?`).get(gameId);
  lines.push(`*A chronicle drawn from the recorded history of this world, ${fmtYear(span.a)} to ${fmtYear(span.z)}.*`, '');
  if (human) lines.push(`The people of **${human.name}** rose here — a civilization that prized knowledge and remembrance.`, '');

  // group by narrative era
  let curEra = null;
  for (const e of shown) {
    const era = eraOfYear(e.year);
    if (era !== curEra) { curEra = era; lines.push('', `## The ${era} Age`, ''); }
    const s = sentence(e);
    if (s) lines.push(`- **${fmtYear(e.year)}** — ${s}`);
  }
  if (!shown.length) lines.push('*No events of the selected kinds were recorded.*');
  return lines.join('\n');
}
