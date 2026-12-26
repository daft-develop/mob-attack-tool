// Builds the mob attack dialog's template data and reads its form back.
// "Context" as in ApplicationV2's _prepareContext.
import { moduleName } from '../../constants.js'
import { getAttackData, getAttackBonus, isMobAttackItem } from '../../core/attack.js'
import { getAverageDamage, getDamageFormulaAndType } from '../../core/damage.js'
import { getTextFromAttackBonus } from '../../core/roll-math.js'
import { detectMultiattacks, flattenMultiExtraDesc } from '../../multiattack.js'

/**
 * Prepare monster data for the mob attack dialog
 * @param {Actor5e[]} actorList - the dialog's actors, one per token
 * @param {boolean} keepCheckboxes - Whether to preserve existing checkbox states
 * @param {object} oldMonsters - Previous monster data for checkbox preservation
 * @returns {Promise<[object, object, object]>} Tuple of [monsters, weapons, availableAttacks]
 */
export async function prepareMonsters(actorList, keepCheckboxes = false, oldMonsters = {}) {
  const autoDetect = game.settings.get(moduleName, 'autoDetectMultiattacks')
  const showMultiattackDescription = game.settings.get(moduleName, 'showMultiattackDescription')
  const monsters = {}
  // every attack item in the dialog by weapon key, and how many of the actors have it
  const weapons = {}
  const availableAttacks = {}

  actorList ??= []

  // The Multiattack / Extra Attack description, flattened at most once per actor
  // and shared by the dialog and the multiattack parser (enriching is async and
  // may resolve @UUID links)
  const descriptions = new Map()
  const getMultiattackDesc = (actor) => {
    if (!descriptions.has(actor)) descriptions.set(actor, flattenMultiExtraDesc(actor))
    return descriptions.get(actor)
  }

  // one monster per actor id and set of attack items (see getMonsterKeys): its first
  // actor stands for all of them, since they have the same attack items
  const monsterKeys = getMonsterKeys(actorList)
  const groups = new Map()
  actorList.forEach((actor, i) => {
    const group = groups.get(monsterKeys[i]) ?? { actor, amount: 0, tokenIds: new Set() }
    group.amount += 1
    if (actor.isToken) group.tokenIds.add(actor.token.id)
    groups.set(monsterKeys[i], group)
  })

  // An item id on more than one monster, e.g. tokens of one actor with different
  // items, or actors made from the same compendium entry, is keyed by monster and
  // item id; any other weapon by its item id, as before
  const monstersPerItem = {}
  for (const { actor } of groups.values()) {
    for (const item of actor.items.contents.filter(isMobAttackItem)) {
      monstersPerItem[item.id] = (monstersPerItem[item.id] ?? 0) + 1
    }
  }

  for (const [monsterKey, { actor, amount, tokenIds }] of groups) {
    const monster = monsters[monsterKey] = {
      id: monsterKey,
      amount,
      actorId: actor.id,
      // the group's unlinked tokens; none for world actors
      tokenIds: [...tokenIds],
      actorImg: actor.img,
      actorNameImg: actor.name.replace(' ', '-'),
      actorName: actor.name,
      weapons: {},
      optionVisible: true,
      actorAmount: `${amount}x`,
    }
    if (showMultiattackDescription) {
      // '' when the actor doesn't have multi or extra attack; the template hides it when empty
      monster.multiattackDesc = await getMultiattackDesc(actor)
    }
    // The monster's previous entry, for its kept checkboxes: the one with a token of
    // this group, since a group's key changes when an earlier group of its actor id
    // goes (e.g. 'abc~2' becomes 'abc'), else the one with the same key
    const oldMonster = Object.values(oldMonsters)
      .find(old => old.actorId === actor.id && old.tokenIds?.some(id => tokenIds.has(id))) ?? oldMonsters[monsterKey]

    // the monster's weapons by weapon key
    const actorWeapons = {}
    for (const item of actor.items.contents.filter(isMobAttackItem)) {
      const weaponKey = monstersPerItem[item.id] > 1 ? `${monsterKey}-${item.id}` : item.id
      weapons[weaponKey] = item
      availableAttacks[weaponKey] = amount
      actorWeapons[weaponKey] = item
    }
    // each weapon's normal damage, from getDamageFormulaAndType
    const damage = {}
    const averageDamage = {}
    for (const [weaponKey, weaponData] of Object.entries(actorWeapons)) {
      damage[weaponKey] = getDamageFormulaAndType(weaponData, false)
      averageDamage[weaponKey] = getAverageDamage(damage[weaponKey][0])
    }
    // only flatten the description when the parser reads it
    const desc = autoDetect > 0 && Object.keys(actorWeapons).length ? await getMultiattackDesc(actor) : ''
    const formulas = Object.fromEntries(Object.entries(damage).map(([weaponKey, damageData]) => [weaponKey, damageData[0]]))
    const detected = detectMultiattacks(actorWeapons, desc, autoDetect, formulas)

    for (const [weaponKey, weaponData] of Object.entries(actorWeapons)) {
      const attackData = getAttackData(weaponData)
      const weaponRange = getRangeText(attackData.range)
      const weaponAttackBonusText = getTextFromAttackBonus(getAttackBonus(weaponData))
      for (const isVersatile of attackData.damage.versatile != '' ? [false, true] : [false]) {
        const suffix = isVersatile ? ` (${game.i18n.localize('Versatile')})` : ''
        const key = weaponKey + suffix
        const damageData = isVersatile ? getDamageFormulaAndType(weaponData, true) : damage[weaponKey]
        // the versatile entry shares the weapon's count and is never pre-checked
        const [numAttack, preChecked] = detected[weaponKey]
        // the weapon's key can change too ('abc-long' becomes 'long' when the other
        // group with that item goes), so look for its item; a new monster or weapon
        // has no previous checkbox
        const oldCheckbox = (oldMonster?.weapons[key] ?? Object.values(oldMonster?.weapons ?? {})
          .find(old => old.itemId === weaponData.id && old.isVersatile === isVersatile))?.useButtonValue
        monster.weapons[key] = {
          numAttacksName: `numAttacks${key.replace(' ', '-')}`,
          numAttack,
          weaponActorName: weaponData.actor.name,
          weaponId: weaponKey,
          itemId: weaponData.id,
          isVersatile,
          weaponImg: weaponData.img,
          weaponNameImg: weaponData.name.replace(' ', '-'),
          weaponName: weaponData.name + suffix,
          weaponAttackBonusText,
          weaponRange,
          weaponDamageText: getDamageText(damageData),
          useButtonName: `use${key.replace(' ', '-')}`,
          useButtonValue: (keepCheckboxes && oldCheckbox !== undefined) ? oldCheckbox : (preChecked && !isVersatile) ? `checked` : ``,
          averageDamage: isVersatile ? getAverageDamage(damageData[0]) : averageDamage[weaponKey],
        }
      }
    }
  }
  return [monsters, weapons, availableAttacks]
}

/**
 * The dialog's monster key for each actor
 * Unlinked tokens of one world actor all have its id, even when token-local
 * changes give them different items, so actors are grouped by id and by what
 * the dialog shows of their attack items. The first group of an actor id is
 * keyed by the id; later ones by the id and their number, e.g. 'abc~2'
 * @param {Actor5e[]} actorList - the dialog's actors
 * @returns {string[]} one monster key per actor, in actorList order
 */
export function getMonsterKeys(actorList) {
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
 * A weapon's range as the dialog shows it, e.g. '20/60 ft.', 'Touch' or '-'
 * @param {object} range - the attack activity's range
 * @returns {string} the range text
 */
function getRangeText(range) {
  if (range.long > 0) return `${range.value}/${range.long} ${range.units}.`
  if (range.value > 0) return `${range.value} ${range.units}.`
  if (range.units === 'touch') return 'Touch'
  if (range.units === 'self') return 'Self'
  return '-'
}

/**
 * A weapon's damage as the dialog shows it: each formula and its type, one per line
 * @param {[string[], string[]]} damageData - formulas and types, from getDamageFormulaAndType
 * @returns {string} the damage text (HTML)
 */
function getDamageText([formulas, types]) {
  return formulas.map((formula, i) => `${formula} ${types[i].capitalize()}`).join('<br>')
}

/**
 * Prepare mob attack data from the dialog HTML
 * @param {JQuery<HTMLElement>} html - The dialog HTML element
 * @param {Array<string>} selectedTokenIds - Selected token IDs
 * @param {object} weapons - Weapons map
 * @param {object} availableAttacks - Available attack counts
 * @param {Array<object>} targets - Target data
 * @param {number} targetAC - Target AC
 * @param {number} numSelected - Number of selected tokens
 * @param {object} monsters - Monster data
 * @param {Actor5e[]} [actorList] - the dialog's actors, used when a saved mob is loaded
 * @returns {Promise<object>} Mob attack data bundle
 */
export async function prepareMobAttack(html, selectedTokenIds, weapons, availableAttacks, targets, targetAC, numSelected, monsters, actorList = []) {
  let mobList = game.settings.get(moduleName, 'hiddenMobList')
  if (game.settings.get(moduleName, 'hiddenChangedMob')) {
    let mobName = game.settings.get(moduleName, 'hiddenMobName')
    let mobData = mobList[mobName]

    numSelected = mobData?.numSelected ?? 0;
    [monsters, weapons, availableAttacks] = await prepareMonsters(actorList)
  }

  let attacks = {}
  let weaponLocators = []
  // weapons are keyed by weapon key (see prepareMonsters); a versatile weapon has a
  // second entry, its key with ' (Versatile)', and the targets' entries use the weapon key
  for (const [weaponKey, weaponData] of Object.entries(weapons)) {
    const isVersatile = getAttackData(weaponData).damage.versatile != ''
    const keys = isVersatile ? [weaponKey, `${weaponKey} (${game.i18n.localize('Versatile')})`] : [weaponKey]
    for (const key of keys) {
      if (!html.find(`input[name="use${key.replace(' ', '-')}"]`)[0].checked) continue
      attacks[key] = []
      for (let target of targets) {
        const targetNumAttacks = target.weapons.filter(w => w.weaponId === weaponKey).length
        if (targetNumAttacks > 0) {
          attacks[key].push({ targetId: target.targetId, targetNumAttacks })
        }
      }
      if (targets.length === 0) {
        let numAttacksMultiplier = parseInt(html.find(`input[name="numAttacks${key.replace(' ', '-')}"]`)[0].value)
        if (Number.isNaN(numAttacksMultiplier)) {
          numAttacksMultiplier = 0
        }
        attacks[key].push({ targetId: null, targetNumAttacks: availableAttacks[weaponKey] * numAttacksMultiplier })
      }
      // tokenId (left out for world actors) finds this token group's weapon when the macro runs
      weaponLocators.push({ actorID: weaponData.actor.id, weaponName: weaponData.name, weaponID: key, tokenId: weaponData.actor.isToken ? weaponData.actor.token.id : undefined })
    }
  }
  let withAdvantage = false
  let withDisadvantage = false
  let rollTypeValue = 0
  let rollTypeMessage = ``
  if (game.settings.get(moduleName, 'askRollType')) {
    let rtValue = Math.floor(game.settings.get(moduleName, 'rollTypeValue'))
    if (html.find('[name=rollType]')[0].value === 'advantage') {
      rollTypeValue = rtValue
      withAdvantage = true
      rollTypeMessage = ` + ${rtValue} [adv]`
    }
    else if (html.find('[name=rollType]')[0].value === 'disadvantage') {
      rollTypeValue = -1 * rtValue
      withDisadvantage = true
      rollTypeMessage = ` - ${rtValue} [disadv]`
    }
  }

  // Bundle data together
  let mobAttackData = {
    targets,
    targetAC,
    numSelected,
    selectedTokenIds,
    weapons,
    attacks,
    withAdvantage,
    withDisadvantage,
    rollTypeValue,
    rollTypeMessage,
    monsters,
    weaponLocators,
  }

  return mobAttackData
}

/**
 * Expand a saved mob into its list of actors, one entry per monster
 * A monster's saved tokens give its actor, with their token-local items: the
 * first one still on the scene with the monster's actor. Otherwise the world
 * actor is used. Monsters saved
 * before tokens were recorded are keyed by actor id. Actors that no longer
 * exist are skipped, so a saved mob containing a deleted actor doesn't break
 * prepareMonsters
 * @param {object} mobData - a saved mob from the hiddenMobList setting
 * @param {function(string): (Actor5e|undefined)} [getActor] - actor lookup by id
 * @param {function(string): (Actor5e|undefined)} [getTokenActor] - actor lookup by token id
 * @returns {Actor5e[]} the mob's actors
 */
export function getMobActors(mobData, getActor = id => game.actors.get(id), getTokenActor = id => canvas.tokens?.get(id)?.actor) {
  const actors = []
  for (const monster of mobData?.monsters ?? []) {
    const actorId = monster.actorId ?? monster.id
    const tokenActor = (monster.tokenIds ?? []).map(getTokenActor).find(candidate => candidate?.id === actorId)
    const actor = tokenActor ?? getActor(actorId)
    if (!actor) continue
    for (let i = 0; i < monster.amount; i++) {
      actors.push(actor)
    }
  }
  return actors
}

/**
 * Escape text for use inside HTML, including attribute values
 * @param {string} text - text that may contain HTML special characters
 * @returns {string} the escaped text
 */
export function escapeHTML(text) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }
  return String(text).replace(/[&<>"']/g, character => entities[character])
}

/**
 * Find the weapon entries in the dialog's monster data that a form field refers to
 * Form field names use the weapon key with its first space replaced by '-'.
 * Returns the first match in each monster
 * @param {object} monsters - monster data from prepareMonsters, keyed by monster key
 * @param {string} weaponId - weapon key as used in the form field name
 * @returns {object[]} the matching weapon entries, to read or update in place
 */
export function findWeaponEntries(monsters, weaponId) {
  const entries = []
  for (const monster of Object.values(monsters)) {
    const weaponKey = Object.keys(monster.weapons).find(key => key.replace(' ', '-') === weaponId)
    if (weaponKey !== undefined) {
      entries.push(monster.weapons[weaponKey])
    }
  }
  return entries
}

/**
 * Names of the saved mobs that belong to a user, in saved order
 * @param {object} mobList - the hiddenMobList setting, keyed by mob name
 * @param {string} userId - the user whose mobs to list
 * @returns {string[]} the user's mob names
 */
export function getUserMobNames(mobList, userId) {
  return Object.keys(mobList).filter(mobName => mobList[mobName].userId === userId)
}

/**
 * The mob name before or after the current one, wrapping around at either end
 * @param {string[]} mobNames - the names to step through
 * @param {string} currentName - the name shown in the dialog
 * @param {number} fallbackIndex - index in mobNames to step from when currentName isn't in mobNames;
 *   -1 when neither is known, so the next mob is the first and the previous the last
 * @param {number} direction - -1 for the previous mob, 1 for the next
 * @returns {string|undefined} the mob name to load, undefined when mobNames is empty
 */
export function stepMobName(mobNames, currentName, fallbackIndex, direction) {
  const currentIndex = mobNames.indexOf(currentName)
  let index = (currentIndex === -1 ? fallbackIndex : currentIndex) + direction
  if (index < 0) {
    index = mobNames.length - 1
  }
  else if (index > mobNames.length - 1) {
    index = 0
  }
  return mobNames[index]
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
 * Whether two actors belong to the same monster: the same actor id and the same
 * attack items, e.g. a saved mob's world actor and an unchanged unlinked token
 * @param {Actor5e} actor - an actor
 * @param {Actor5e} other - another actor
 * @returns {boolean} true when the dialog groups them as one monster
 */
export function isSameMonster(actor, other) {
  return actor.id === other.id && getAttackSignature(actor) === getAttackSignature(other)
}
