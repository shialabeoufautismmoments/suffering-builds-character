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
