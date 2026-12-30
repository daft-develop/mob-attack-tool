/**
 * The attacking token that made a given hit
 * tokenAttackList has one entry per hit that had a token available, so it
 * can be shorter than the number of hits; the remaining hits use the last
 * token in the list
 * @param {{tokenId: string, tokenUuid: string}[]} tokenAttackList - attacking tokens, in hit order
 * @param {number} hitIndex - zero-based index of the hit
 * @returns {{tokenId: string, tokenUuid: string}|undefined} the attacker, or undefined when the list is empty
 */
export function getAttackerForHit(tokenAttackList, hitIndex) {
  if (tokenAttackList.length === 0) return undefined
  return tokenAttackList[Math.min(hitIndex, tokenAttackList.length - 1)]
}

/**
 * The selected tokens a weapon's hits can be credited to, for animations and
 * midi-qol: the tokens of the weapon's own monster, so a weapon only one token
 * group has plays from a token of that group. When no selected token is the
 * monster's, the tokens of the weapon's actor, and only when none is that either,
 * every selected token. No token is the monster's when the weapon came from an
 * actor whose items no selected token shares, e.g. an exported macro that found
 * it on the world actor while the selected unlinked tokens have edited items
 * @param {{tokenId: string, actorId?: string}[]} selectedTokenIds - the mob's selected tokens
 * @param {function({tokenId: string}): boolean} isMonsterToken - whether a token is the weapon's monster's
 * @param {string} actorId - the weapon's actor's id
 * @returns {{tokenId: string, actorId?: string}[]} the tokens to pick attackers from
 */
export function getWeaponAttackers(selectedTokenIds, isMonsterToken, actorId) {
  const own = selectedTokenIds.filter(isMonsterToken)
  if (own.length) return own
  const sameActor = selectedTokenIds.filter(t => t.actorId === actorId)
  return sameActor.length ? sameActor : selectedTokenIds
}
