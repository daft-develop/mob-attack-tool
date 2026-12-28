import { moduleName } from '../constants.js'
import { getAttackBonus, getAttackData, getRangeText, isMobAttackItem } from './attack.js'
import { getDamageFormulaAndType } from './damage.js'

/**
 * The monster in the dialog's monster data that lists a weapon
 * Weapon keys are unique across monsters (see prepareMonsters). Macros exported
 * before monsters were split by attack items key monsters by actor id and weapons
 * by item id, which this finds the same way
 * @param {object} monsters - monster data from prepareMonsters, keyed by monster key
 * @param {string} weaponKey - the weapon's key, or a versatile entry's key with the ' (Versatile)' suffix
 * @returns {object|undefined} the monster, or undefined when none lists the weapon
 */
export function findWeaponMonster(monsters, weaponKey) {
  return Object.values(monsters ?? {}).find(monster => weaponKey in monster.weapons)
}

/**
 * The dialog's monster key for each actor
 * Unlinked tokens of one world actor all have its id, even when token-local
 * changes give them different items, so actors are grouped by id and by what
 * the dialog shows of their attack items. The first group of an actor id is
 * keyed by the id; later ones by the id and their number, e.g. 'abc~2'. With
 * the splitMobsByWeapons setting off, actors are grouped by id alone
 * @param {Actor5e[]} actorList - the dialog's actors
 * @returns {string[]} one monster key per actor, in actorList order
 */
export function getMonsterKeys(actorList) {
  if (!splitsMobsByWeapons()) return actorList.map(actor => actor.id)
  const signaturesById = new Map()
  const signatures = new Map()
  return actorList.map((actor) => {
    if (!signatures.has(actor)) signatures.set(actor, getAttackSignature(actor))
    const known = signaturesById.get(actor.id) ?? []
    signaturesById.set(actor.id, known)
    let index = known.indexOf(signatures.get(actor))
    if (index === -1) index = known.push(signatures.get(actor)) - 1
    return index === 0 ? actor.id : `${actor.id}~${index + 1}`
  })
}

/**
 * Whether the dialog splits tokens of one actor by their attack items
 * @returns {boolean} the splitMobsByWeapons setting
 */
function splitsMobsByWeapons() {
  return game.settings.get(moduleName, 'splitMobsByWeapons')
}

/**
 * What the dialog shows of an actor's attack items, to tell apart tokens of one
 * actor whose items were changed on the token
 * @param {Actor5e} actor - an actor in the dialog
 * @returns {string} the attack items' id, name, attack bonus, range and damage
 */
function getAttackSignature(actor) {
  const rows = actor.items.contents.filter(isMobAttackItem).map((item) => {
    const attackData = getAttackData(item)
    return [item.id, item.name, getAttackBonus(item), getRangeText(attackData.range), getDamageFormulaAndType(item, false), attackData.damage.versatile]
  })
  return JSON.stringify(rows.sort(([a], [b]) => a.localeCompare(b)))
}

/**
 * The actor to add when the dialog raises a monster's count: one already in
 * the monster's group (a token's actor, with that token's items), else the
 * world actor
 * @param {Actor5e[]} actorList - the mob's actors
 * @param {string} monsterKey - the monster's key, see getMonsterKeys
 * @param {Collection<Actor5e>} [worldActors] - world actors, game.actors by default
 * @returns {Actor5e|undefined} the actor, or undefined if it no longer exists
 */
export function findMonsterActor(actorList, monsterKey, worldActors = game.actors) {
  return findMonsterActors(actorList, monsterKey)[0] ?? worldActors.get(monsterKey)
}

/**
 * The mob's actors that make up one monster, in actorList order
 * @param {Actor5e[]} actorList - the mob's actors
 * @param {string} monsterKey - the monster's key, see getMonsterKeys
 * @returns {Actor5e[]} the monster's actors
 */
export function findMonsterActors(actorList, monsterKey) {
  const monsterKeys = getMonsterKeys(actorList)
  return actorList.filter((actor, i) => monsterKeys[i] === monsterKey)
}

/**
 * The selected tokens to release when the dialog lowers a monster's count
 * The monster's first `count` actors stay, and each holds on to one token of its
 * own actor. Raising a count past the selected tokens adds copies of the first
 * actor, so one actor can appear more than once: a copy holds no token beyond
 * the first. Tokens no remaining actor holds go first, the last selected first,
 * then held ones from the end, until no more tokens are selected than `count`
 * @param {Token5e[]} tokens - the monster's selected tokens, in selection order
 * @param {Actor5e[]} monsterActors - the monster's actors, see findMonsterActors
 * @param {number} count - the new number of the monster's actors
 * @returns {Token5e[]} the tokens to release, in release order
 */
export function getTokensToRelease(tokens, monsterActors, count) {
  const extra = tokens.length - count
  if (extra <= 0) return []
  const kept = monsterActors.slice(0, count)
  const held = []
  const loose = []
  for (const token of tokens) {
    const i = kept.indexOf(token.actor)
    if (i === -1) {
      loose.push(token)
      continue
    }
    kept.splice(i, 1)
    held.push(token)
  }
  return [...loose.reverse(), ...held.reverse()].slice(0, extra)
}

/**
 * How many released tokens to select back when the dialog raises a monster's count
 * Each reselected token brings its actor into the mob, so it is no more than the
 * actors to add, and no more than the tokens it takes for one selected token per
 * actor. A saved mob may have more actors than selected tokens; then the extra
 * actors are copies, and the tokens beyond them stay released
 * @param {number} tokenCount - how many of the monster's tokens are selected
 * @param {number} actorCount - how many actors the monster has
 * @param {number} count - the new number of the monster's actors
 * @returns {number} the most released tokens to select back
 */
export function getTokensToReselect(tokenCount, actorCount, count) {
  return Math.max(0, Math.min(count - actorCount, count - tokenCount))
}

/**
 * Whether two actors belong to the same monster: the same actor id and, unless
 * the splitMobsByWeapons setting is off, the same attack items, e.g. a saved
 * mob's world actor and an unchanged unlinked token
 * @param {Actor5e} actor - an actor
 * @param {Actor5e} other - another actor
 * @returns {boolean} true when the dialog groups them as one monster
 */
export function isSameMonster(actor, other) {
  return actor.id === other.id && (!splitsMobsByWeapons() || getAttackSignature(actor) === getAttackSignature(other))
}
