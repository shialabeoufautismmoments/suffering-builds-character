// Shared by the site and Coach HQ. Class assignments follow EA's class pages.
// https://www.ea.com/games/apex-legends/apex-legends/characters-hub
// https://help.ea.com/en/articles/apex-legends/ranked/
const Apex = {
  isClient: client => /^apex(?: legends)?$/i.test(String(client?.game || '').trim()),
  tiers: ['Rookie', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'],
  divisions: ['IV', 'III', 'II', 'I'],
  standaloneRanks: ['Master', 'Apex Predator'],
  unranked: 'Unranked',
  legends: {
    Assault: ['Ballistic', 'Bangalore', 'Fuse', 'Mad Maggie', 'Revenant'],
    Skirmisher: ['Alter', 'Ash', 'Axle', 'Horizon', 'Octane', 'Pathfinder', 'Wraith'],
    Recon: ['Bloodhound', 'Crypto', 'Seer', 'Sparrow', 'Valkyrie', 'Vantage'],
    Controller: ['Catalyst', 'Caustic', 'Rampart', 'Wattson'],
    Support: ['Conduit', 'Gibraltar', 'Lifeline', 'Loba', 'Mirage', 'Newcastle'],
  },
};

Apex.roles = Object.keys(Apex.legends);
// The routine generator uses a shared tracking and movement baseline for Apex.
Apex.heroes = Apex.roles.flatMap(role => Apex.legends[role].map(name => ({
  name, role, aim: 'Tracking and target switching while strafing', c: 1, t: 3, s: 2, mvt: true,
})));
Apex.ranks = Apex.tiers.flatMap(tier => Apex.divisions.map(div => `${tier} ${div}`))
  .concat(Apex.standaloneRanks);
Apex.canonicalRank = value => {
  const text = String(value ?? '').trim();
  const key = text.toLowerCase().replace(/\s+/g, '').replace(/[1-4]$/, n => ['i', 'ii', 'iii', 'iv'][n - 1]);
  return [Apex.unranked, ...Apex.ranks].find(rank => rank.toLowerCase().replace(' ', '') === key) || text;
};
Apex.rankNumber = value => Apex.ranks.indexOf(Apex.canonicalRank(value)) + 1 || null;
