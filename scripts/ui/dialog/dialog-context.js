// Builds the mob attack dialog's template data and reads its form back.
// "Context" as in ApplicationV2's _prepareContext.
// A "weapon" here is any item the dialog can attack with (isMobAttackItem), cantrips
// and attack features included, not only dnd5e's weapon item type.
import { moduleName } from '../../constants.js'
import { getAttackData, getAttackBonus, getRangeText, isMobAttackItem } from '../../core/attack.js'
import { getAverageDamage, getDamageFormulaAndType } from '../../core/damage.js'
import { countTargetAttacks } from '../../core/attack-totals.js'
import { findWeaponMonster, getMonsterKeys } from '../../core/monsters.js'
import { getTextFromAttackBonus } from '../../core/roll-math.js'
import { detectMultiattacks, flattenMultiExtraDesc } from '../../multiattack.js'

/**
 * Prepare monster data for the mob attack dialog
 * @param {Actor5e[]} actorList - the dialog's actors, one per token
 * @param {boolean} keepCheckboxes - Whether to keep the weapons' previous checkboxes and attack counts
 * @param {object} oldMonsters - Previous monster data, for the kept checkboxes and counts
 * @returns {Promise<[object, object, object]>} Tuple of [monsters, weapons, availableAttacks]
 */
export async function prepareMonsters(actorList, keepCheckboxes = false, oldMonsters = {}) {
  const autoDetect = game.settings.get(moduleName, 'autoDetectMultiattacks')
  const showMultiattackDescription = game.settings.get(moduleName, 'showMultiattackDescription')
  const monsters = {}
  // every weapon in the dialog by weapon key, and how many of the actors have it
  const weapons = {}
  const availableAttacks = {}

  actorList ??= []

  // The Multiattack / Extra Attack description, cached so it is flattened at most
  // once per actor and shared by the dialog and the multiattack parser (enriching
  // is async and may resolve @UUID links)
  const descriptions = new Map()
  const getMultiattackDesc = (actor) => {
    if (!descriptions.has(actor)) descriptions.set(actor, flattenMultiExtraDesc(actor))
    return descriptions.get(actor)
  }

  // group actors into monsters by actor id and, with splitMobsByWeapons, by what the
  // dialog shows of their weapons (see getMonsterKeys); a group's first actor gives
  // its name, image and description
  const monsterKeys = getMonsterKeys(actorList)
  const groups = new Map()
  actorList.forEach((actor, i) => {
    const group = groups.get(monsterKeys[i]) ?? { actor, amount: 0, tokenIds: new Set(), items: new Map() }
    group.amount += 1
    if (actor.isToken) group.tokenIds.add(actor.token.id)
    // one entry per weapon in the group, shown as the first actor's copy, with how
    // many of its actors have it (fewer than all when groups aren't split by weapons)
    for (const item of actor.items.contents.filter(isMobAttackItem)) {
      const entry = group.items.get(item.id) ?? { item, count: 0 }
      entry.count += 1
      group.items.set(item.id, entry)
    }
    groups.set(monsterKeys[i], group)
  })

  // weapon keys must be unique across all groups: weapons, availableAttacks and the
  // form fields (weapons.<key>.use) are shared by the whole dialog, so two groups with
  // the same item id would select the wrong weapon for various downstream workflows.
  // Generic weapons dropped from the same compendium share their item id (a goblin's
  // and an ogre's dagger), as do token groups of one actor. Further down, an item id
  // on more than one group is keyed `${monsterKey}-${itemId}`; an item id on only one
  // group keeps its bare id for backwards compatibility with legacy macros
  const monstersPerItem = {}
  for (const { items } of groups.values()) {
    for (const itemId of items.keys()) {
      monstersPerItem[itemId] = (monstersPerItem[itemId] ?? 0) + 1
    }
  }

  // each group becomes a monster with its weapons' detected counts and checks;
  // with keepCheckboxes, the previous entry's count and checkbox win
  for (const [monsterKey, { actor, amount, tokenIds, items }] of groups) {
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
    // The monster's previous entry, for its kept checkboxes and counts: the one with a
    // token of this group, or for a group without tokens (world actors) the one of its
    // actor without tokens, since a group's key changes when an earlier group of its
    // actor id goes (e.g. 'abc~2' becomes 'abc'). Else the one with the same key, unless
    // that one has tokens and this group has none: it is another group
    const hasNoTokens = old => !old?.tokenIds?.length
    const oldMonster = Object.values(oldMonsters)
      .find(old => old.actorId === actor.id && (tokenIds.size ? old.tokenIds?.some(id => tokenIds.has(id)) : hasNoTokens(old)))
      ?? (tokenIds.size || hasNoTokens(oldMonsters[monsterKey]) ? oldMonsters[monsterKey] : undefined)

    // the monster's weapons by weapon key
    const actorWeapons = {}
    for (const { item, count } of items.values()) {
      const weaponKey = monstersPerItem[item.id] > 1 ? `${monsterKey}-${item.id}` : item.id
      weapons[weaponKey] = item
      availableAttacks[weaponKey] = count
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
    const formulas = Object.fromEntries(Object.entries(damage).map(([weaponKey, [diceFormulas]]) => [weaponKey, diceFormulas]))
    // parse out weapon counts and pre-select rows
    const detected = detectMultiattacks(actorWeapons, desc, autoDetect, formulas)

    for (const [weaponKey, weaponData] of Object.entries(actorWeapons)) {
      const attackData = getAttackData(weaponData)
      const weaponRange = getRangeText(attackData.range)
      const weaponAttackBonusText = getTextFromAttackBonus(getAttackBonus(weaponData))
      for (const isVersatile of attackData.damage.versatile != '' ? [false, true] : [false]) {
        const suffix = isVersatile ? ` (${game.i18n.localize('Versatile')})` : ''
        const key = weaponKey + suffix
        const damageData = isVersatile ? getDamageFormulaAndType(weaponData, true) : damage[weaponKey]
        // one detection per weapon, so the versatile entry shares its count
        const [numAttack, preChecked] = detected[weaponKey]
        // the weapon's key can change too ('abc-long' becomes 'long' when the other
        // group with that item goes), so look for its item; a new monster or weapon
        // has no previous entry
        const oldEntry = keepCheckboxes
          ? oldMonster?.weapons[key] ?? Object.values(oldMonster?.weapons ?? {})
            .find(old => old.itemId === weaponData.id && old.isVersatile === isVersatile)
          : undefined
        const oldCheckbox = oldEntry?.useButtonValue
        monster.weapons[key] = {
          // the entry's own key: its form fields are weapons.<key>.numAttack and .use
          key,
          // the count the user gave it, else the detected one
          numAttack: oldEntry?.numAttack ?? numAttack,
          // how many of the monster's actors have the weapon: fewer than its amount when
          // grouped by actor id alone (splitMobsByWeapons off) and a token lacks it
          numActors: availableAttacks[weaponKey],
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
          // only the normal (non-versatile) entry is pre-checked, so a weapon isn't rolled twice
          useButtonValue: oldCheckbox !== undefined ? oldCheckbox : (preChecked && !isVersatile) ? `checked` : ``,
          averageDamage: isVersatile ? getAverageDamage(damageData[0]) : averageDamage[weaponKey],
        }
      }
    }
  }
  return [monsters, weapons, availableAttacks]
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
 * Prepare mob attack data from the dialog's data
 * The weapons to use and their number of attacks come from the monsters' weapon
 * entries, which the dialog keeps in step with its form
 * @param {Array<string>} selectedTokenIds - Selected token IDs
 * @param {object} weapons - Weapons map
 * @param {object} availableAttacks - Available attack counts
 * @param {Array<object>} targets - Target data
 * @param {number} targetAC - Target AC
 * @param {number} numSelected - Number of selected tokens
 * @param {object} monsters - the dialog's monster data, from prepareMonsters
 * @param {Actor5e[]} [actorList] - the dialog's actors, used when a saved mob is loaded
 * @param {'advantage'|'normal'|'disadvantage'} [rollType] - the dialog's roll type, used with the askRollType setting
 * @returns {Promise<object>} Mob attack data bundle
 */
export async function prepareMobAttack(selectedTokenIds, weapons, availableAttacks, targets, targetAC, numSelected, monsters, actorList = [], rollType = 'normal') {
  // the dialog's weapon entries by weapon key (keys are unique across monsters)
  const weaponEntries = Object.assign({}, ...Object.values(monsters).map(monster => monster.weapons))
  let mobList = game.settings.get(moduleName, 'hiddenMobList')
  if (game.settings.get(moduleName, 'hiddenChangedMob')) {
    let mobName = game.settings.get(moduleName, 'hiddenMobName')
    let mobData = mobList[mobName]

    numSelected = mobData?.numSelected ?? 0
    // keep the dialog's monsters, which come from the same actors and so have the
    // same keys: an exported macro assigns targets from their checkboxes and counts
    ;[, weapons, availableAttacks] = await prepareMonsters(actorList)
  }

  let attacks = {}
  let weaponLocators = []
  // weapons are keyed by weapon key (see prepareMonsters); a versatile weapon has a
  // second entry, its key with ' (Versatile)', and each entry rolls its own attacks
  for (const [weaponKey, weaponData] of Object.entries(weapons)) {
    const versatileSuffix = ` (${game.i18n.localize('Versatile')})`
    const isVersatile = getAttackData(weaponData).damage.versatile != ''
    const keys = isVersatile ? [weaponKey, weaponKey + versatileSuffix] : [weaponKey]
    for (const key of keys) {
      if (weaponEntries[key]?.useButtonValue !== 'checked') continue
      attacks[key] = []
      for (let target of targets) {
        const targetNumAttacks = countTargetAttacks(target.weapons, weaponKey, key, versatileSuffix)
        if (targetNumAttacks > 0) {
          attacks[key].push({ targetId: target.targetId, targetNumAttacks })
        }
      }
      if (targets.length === 0) {
        let numAttacksMultiplier = parseInt(weaponEntries[key].numAttack)
        if (Number.isNaN(numAttacksMultiplier)) {
          numAttacksMultiplier = 0
        }
        attacks[key].push({ targetId: null, targetNumAttacks: availableAttacks[weaponKey] * numAttacksMultiplier })
      }
      // itemId finds the weapon when the macro runs, even renamed (see findLocatedWeapon);
      // tokenId and the group's tokenIds (left out for world actors) find this token group's
      // weapon on any of its tokens; older macros have tokenId alone
      const tokenIds = findWeaponMonster(monsters, weaponKey)?.tokenIds
      weaponLocators.push({
        actorID: weaponData.actor.id,
        weaponName: weaponData.name,
        weaponID: key,
        itemId: weaponData.id,
        tokenId: weaponData.actor.isToken ? weaponData.actor.token.id : undefined,
        tokenIds: tokenIds?.length ? tokenIds : undefined,
      })
    }
  }
  let withAdvantage = false
  let withDisadvantage = false
  let rollTypeValue = 0
  let rollTypeMessage = ``
  if (game.settings.get(moduleName, 'askRollType')) {
    let rtValue = Math.floor(game.settings.get(moduleName, 'rollTypeValue'))
    if (rollType === 'advantage') {
      rollTypeValue = rtValue
      withAdvantage = true
      rollTypeMessage = ` + ${rtValue} [adv]`
    }
    else if (rollType === 'disadvantage') {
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
 * A monster's saved tokens still on the scene with the monster's actor give
 * its actors, with their token-local items, one per token and then the first
 * again for the rest of its amount. Otherwise the world actor is used. Monsters saved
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
    const tokenActors = (monster.tokenIds ?? []).map(getTokenActor).filter(candidate => candidate?.id === actorId)
    const actor = tokenActors[0] ?? getActor(actorId)
    if (!actor) continue
    // each saved token's actor in turn, so a monster grouped by actor id alone keeps
    // every token's items; the rest of its amount repeats the first
    for (let i = 0; i < monster.amount; i++) {
      actors.push(tokenActors[i] ?? actor)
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
