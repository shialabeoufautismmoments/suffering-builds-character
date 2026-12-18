// Shared by the coaching application and HQ. The existing storage field is "heroes".
// https://playvalorant.com/en-us/agents/
// https://support.riotgames.com/en-us/valorant/gameplay/valorant-competitive-mode-faq
const Valorant = {
  isClient: client => String(client?.game || '').trim().toLowerCase() === 'valorant',
  tiers: ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal'],
  divisions: [1, 2, 3],
  topRank: 'Radiant',
  unranked: 'Unranked',
  agents: {
    Controller: ['Astra', 'Brimstone', 'Clove', 'Harbor', 'Miks', 'Omen', 'Viper'],
    Duelist: ['Hush', 'Iso', 'Jett', 'Neon', 'Phoenix', 'Raze', 'Reyna', 'Waylay', 'Yoru'],
    Initiator: ['Breach', 'Fade', 'Gekko', 'KAY/O', 'Skye', 'Sova', 'Tejo'],
    Sentinel: ['Chamber', 'Cypher', 'Deadlock', 'Killjoy', 'Sage', 'Veto', 'Vyse'],
  },
};

Valorant.roles = Object.keys(Valorant.agents);
// All agents share the weapon pool. Use the same rifle-oriented coaching
// baseline for HQ's routine generator regardless of the agent selected.
Valorant.heroes = Valorant.roles.flatMap(role => Valorant.agents[role].map(name => ({
  name, role, aim: 'First-shot precision and target switching', c: 3, t: 1, s: 2, mvt: false,
})));
Valorant.ranks = Valorant.tiers.flatMap(tier => Valorant.divisions.map(div => `${tier} ${div}`))
  .concat(Valorant.topRank);
Valorant.canonicalRank = value => {
  const text = String(value ?? '').trim();
  const key = text.toLowerCase().replace(/\s+/g, '');
  return [Valorant.unranked, ...Valorant.ranks].find(rank => rank.toLowerCase().replace(' ', '') === key) || text;
};
Valorant.rankNumber = value => Valorant.ranks.indexOf(Valorant.canonicalRank(value)) + 1 || null;
