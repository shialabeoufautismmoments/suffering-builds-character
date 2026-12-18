// Coach HQ uses the current Deadlock roster and ranked badges.
// https://deadlock.wiki/Heroes  https://deadlock.wiki/Ranked_Mode#Ranks
const Deadlock = {
  isClient: client => String(client?.game || '').trim().toLowerCase() === 'deadlock',
  tiers: [
    'Initiate', 'Seeker', 'Acolyte', 'Sentinel', 'Mystic', 'Ritualist',
    'Emissary', 'Oracle', 'Phantom', 'Ascendant', 'Eternus',
  ],
  divisions: ['I', 'II', 'III', 'IV', 'V', 'VI'],
  unranked: 'Obscurus (Unranked)',
};

// Coaching estimates for the routine generator, based on primary fire cadence.
// https://deadlock.wiki/Fire_Rate#Base_Fire_Rate
Deadlock.heroes = [
  {
    aim: 'Shot timing and precision', c: 3, t: 1, s: 1,
    names: ['Abrams', 'Apollo', 'Celeste', 'Drifter', 'Grey Talon', 'Holliday',
      'Lady Geist', 'Mirage', 'Nurse Harrow', 'Paige', 'Pocket', 'Shiv', 'Silver',
      'Sinclair', 'Solomon', 'The Doorman', 'Violet', 'Yamato'],
  },
  {
    aim: 'Target switching and tracking', c: 2, t: 2, s: 2,
    names: ['Baba', 'Calico', 'Deadman Danny', 'Dynamo', 'Kelvin', 'Lash', 'McGinnis',
      'Mina', 'Mo & Krill', 'Rat King', 'Rem', 'Seven', 'Victor', 'Vindicta', 'Viscous', 'Warden'],
  },
  {
    aim: 'Sustained tracking', c: 1, t: 3, s: 1,
    names: ['Bebop', 'Billy', 'Graves', 'Haze', 'Infernus', 'Ivy', 'Paradox', 'Venator', 'Vyper', 'Wraith'],
  },
].flatMap(({ names, ...weights }) => names.map(name => ({ name, ...weights, mvt: true })))
  .sort((a, b) => a.name.localeCompare(b.name));

Deadlock.ranks = Deadlock.tiers.flatMap(tier => Deadlock.divisions.map(div => `${tier} ${div}`));

// Applications and old match records can use either Arabic or Roman numerals.
// Preserve custom text and retired ranks, without assigning a made-up standing.
Deadlock.canonicalRank = function (value) {
  const text = String(value ?? '').trim();
  if (/^(?:obscurus(?:\s*\(unranked\))?|unranked)$/i.test(text)) return Deadlock.unranked;
  const match = /^([a-z]+?)\s*([1-6]|[iv]+)$/i.exec(text);
  if (!match) return text;
  const tier = Deadlock.tiers.find(name => name.toLowerCase() === match[1].toLowerCase());
  const division = Deadlock.divisions[Number(match[2]) - 1] || match[2].toUpperCase();
  return tier && Deadlock.divisions.includes(division) ? `${tier} ${division}` : text;
};

Deadlock.rankNumber = function (value) {
  const index = Deadlock.ranks.indexOf(Deadlock.canonicalRank(value));
  return index < 0 ? null : index + 1;
};

Deadlock.rankSelect = function (id, value) {
  const rank = Deadlock.canonicalRank(value);
  const option = name => `<option${name === rank ? ' selected' : ''}>${UI.escape(name)}</option>`;
  const custom = rank && rank !== Deadlock.unranked && !Deadlock.ranks.includes(rank);
  return `<select id="${id}">
    <option value="">Select rank</option>
    ${custom ? option(rank) : ''}${option(Deadlock.unranked)}
    ${Deadlock.tiers.map(tier => `<optgroup label="${tier}">${Deadlock.divisions.map(div => option(tier + ' ' + div)).join('')}</optgroup>`).join('')}
  </select>`;
};
