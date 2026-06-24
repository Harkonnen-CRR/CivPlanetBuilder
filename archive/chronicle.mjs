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

// deterministic pick from a phrase pool (stable across rebuilds; varies by event)
function pick(pool, e) {
  const seed = (e.turn * 73856093) ^ ((e.x || 0) * 19349663) ^ ((e.y || 0) * 83492791);
  return pool[Math.abs(seed) % pool.length];
}

// combat phrasing: pools by severity, with heroic (fought wounded) + raid (barbarians) flavor
function battlePhrase(e, civName) {
  const d = e.data || {};
  const sufferer = (d.sufferers && d.sufferers.length) ? civName(d.sufferers[0]) : (d.defeated != null ? civName(d.defeated) : 'a warband');
  const hero = d.heroicCiv != null ? civName(d.heroicCiv) : sufferer;
  const vic = d.victor != null ? civName(d.victor) : null;
  const def = d.defeated != null ? civName(d.defeated) : null;
  const n = d.total || 0;
  let s;
  if (e.severity === 'clash') {
    s = d.raid
      ? pick([`Raiders fell upon **${sufferer}**'s outriders.`,
              `A band of marauders harried the patrols of **${sufferer}**.`,
              `**${sufferer}** drove raiders from the frontier.`], e)
      : pick([`Skirmishers of **${sufferer}**${vic ? ` and **${vic}**` : ''} traded blows along the border.`,
              `A brief clash bloodied **${sufferer}**'s scouts.`,
              `**${sufferer}** exchanged arrows with a rival patrol.`], e);
    if (d.heroic) s += ` Though grievously wounded, **${hero}**'s soldiers would not yield — a deed long remembered.`;
  } else if (e.severity === 'skirmish') {
    s = pick([`A skirmish near the marches claimed ${n}.`,
              `Blood was spilled in a frontier clash — ${n} fell.`,
              `${n} died as ${vic && def ? `**${vic}** met **${def}**` : 'warbands met'} in a sharp skirmish.`], e);
    if (d.heroic) s += ` Yet **${hero}** fought on through their wounds, and bards sang of it.`;
  } else if (e.severity === 'battle') {
    s = pick([`**${vic || 'One host'}** met **${def || 'another'}** in open battle; ${n} fell.`,
              `Steel rang as **${vic || 'two powers'}** broke **${def || 'their foe'}** — ${n} dead.`], e);
    if (d.heroic) s += ` Amid the carnage, the wounded of **${hero}** held the line.`;
  } else if (e.severity === 'major_battle') {
    s = pick([`A great battle raged; ${n} lay dead before nightfall.`,
              `The earth drank deep — ${n} perished in a battle of legend${vic && def ? ` between **${vic}** and **${def}**` : ''}.`], e);
    if (d.heroic) s += ` Songs would name the wounded heroes of **${hero}** who refused to fall.`;
  } else { // major_defeat
    s = pick([`The host of **${def}** was shattered${vic ? ` by **${vic}**` : ''} — ${n} lost. A **Major Defeat**.`,
              `**${def}** met ruin in the field; ${n} dead and the day lost. A **Major Defeat**.`], e);
    if (d.heroic) s += ` Only the last stand of **${hero}**'s wounded spared it from annihilation.`;
  }
  return s;
}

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
      case 'battle': return battlePhrase(e, civName);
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
  // The human's own ancient history is what matters; non-human civs' granular,
  // personal-progress events are noise. Show those for the human only (events.json
  // keeps every civ's). World-shaping events stay for all powers.
  const HUMAN_ONLY = new Set(['tech_unlocked', 'policy_adopted', 'ruins_found', 'dig_excavated',
    'city_milestone', 'great_person_born', 'great_general_born', 'wonder_discovered',
    'faith_spread', 'ideology_adopted']);
  const hp = human ? human.player_id : -1;
  const shown = events.filter((e) => {
    if (!types.has(e.type)) return false;
    if (HUMAN_ONLY.has(e.type) && !techForAll && human && e.civs[0] !== hp) return false;
    // hide AI-only minor combat (clashes/skirmishes); keep real battles + anything the human is in
    if (e.type === 'battle') {
      const humanIn = e.civs.includes(hp);
      const big = e.severity === 'battle' || e.severity === 'major_battle' || e.severity === 'major_defeat';
      if (!humanIn && !big) return false;
    }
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
