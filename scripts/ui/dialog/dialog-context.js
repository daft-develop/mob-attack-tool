// Builds the mob attack dialog's template data and reads its form back.
// "Context" as in ApplicationV2's _prepareContext.
import { moduleName } from '../../constants.js'
import { getAttackData, getAttackBonus, isMobAttackItem } from '../../core/attack.js'
import { getDamageFormulaAndType } from '../../core/damage.js'
import { getTextFromAttackBonus } from '../../core/roll-math.js'
import { getMultiattackFromActor, flattenMultiExtraDesc } from '../../multiattack.js'

/**
 * Prepare monster data for the mob attack dialog
 * @param {Array<Item5e>} actorList - List of actor objects
 * @param {boolean} keepCheckboxes - Whether to preserve existing checkbox states
 * @param {object} oldMonsters - Previous monster data for checkbox preservation
 * @param {object} weapons - Existing weapons map
 * @param {object} availableAttacks - Existing attack counts
 * @returns {Promise<[object, object, object]>} Tuple of [monsters, weapons, availableAttacks]
 */
export async function prepareMonsters(actorList, keepCheckboxes = false, oldMonsters = {}, weapons = {}, availableAttacks = {}) {
  let monsters = {}

  // safety block to set actorList to an empty iterable
  // if it wasn't passed in correctly
  if (actorList == null || actorList == undefined) {
    actorList = []
  }

  for (let actor of actorList) {
    if (monsters[actor.id]) {
      if (monsters[actor.id].id === actor.id) {
        monsters[actor.id].amount += 1
      }
    }
    else {
      monsters[actor.id] = { id: actor.id, amount: 1, optionVisible: false, img: actor.img, name: actor.name }
    }
  }

  for (let actor of actorList) {
    // The Multiattack / Extra Attack description, flattened at most once per actor
    // and shared by the dialog and the multiattack parser (enriching is async and
    // may resolve @UUID links)
    let multiattackDesc
    const getMultiattackDesc = async () => (multiattackDesc ??= await flattenMultiExtraDesc(actor))

    if (monsters[actor.id]) {
      if (!monsters[actor.id].optionVisible) {
        let monsterData = {
          id: monsters[actor.id].id,
          amount: monsters[actor.id].amount,
          actorId: monsters[actor.id].id,
          actorAmount: `${monsters[actor.id].amount}x`,
          actorImg: monsters[actor.id].img,
          actorNameImg: monsters[actor.id].name.replace(' ', '-'),
          actorName: monsters[actor.id].name,
          weapons: {},
        }
        monsters[actor.id] = { ...monsterData }
        monsters[actor.id].optionVisible = true
        if (game.settings.get(moduleName, 'showMultiattackDescription')) {
          // '' when the actor doesn't have multi or extra attack; the template hides it when empty
          monsters[actor.id]['multiattackDesc'] = await getMultiattackDesc()
        }
      }
    }

    let actorWeapons = {}
    let items = actor.items.contents
    for (let item of items) {
      if (isMobAttackItem(item)) {
        if (weapons[item.id]?.id === item.id) {
          availableAttacks[item.id] += 1
        }
        else {
          weapons[item.id] = item
          availableAttacks[item.id] = 1
          actorWeapons[item.id] = item
        }
      }
    }
    let numAttacksTotal, preChecked
    let numCheckedWeapons = 0
    let highestDamageFormula = 0, maxDamage, maxDamageWeapon
    let averageDamageRoll
    let averageDamage = {}
    let options = {}
    let autoDetect = game.settings.get(moduleName, 'autoDetectMultiattacks')
    for (let [weaponID, weaponData] of Object.entries(actorWeapons)) {
      if (autoDetect === 2) {
        [numAttacksTotal, preChecked] = getMultiattackFromActor(weaponData.name, weaponData.actor, weapons, options, await getMultiattackDesc())
        if (preChecked) numCheckedWeapons++
      }
      let damageData = getDamageFormulaAndType(weaponData, false)
      damageData = (typeof damageData[0][0] === 'undefined') ? '0' : damageData[0][0]
      maxDamage = new Roll(damageData).alter(((numAttacksTotal > 1) ? numAttacksTotal : 1), 0, { multiplyNumeric: true })
      maxDamage = await maxDamage.evaluate({ maximize: true })
      maxDamage = maxDamage.total
      damageData = getDamageFormulaAndType(weaponData, false)
      averageDamageRoll = new Roll(damageData[0].join(' + '))
      let averageDamageValue = 0
      for (let dTerm of averageDamageRoll.terms.filter(t => t.number > 0 && t.faces > 0)) {
        averageDamageValue += ((dTerm.faces + 1) / 2) * dTerm.number
      }
      for (let nTerm of averageDamageRoll.terms.filter(t => t.number > 0 && !t.faces)) {
        averageDamageValue += nTerm.number
      }
      averageDamage[weaponID] = Math.ceil(averageDamageValue)
      if (highestDamageFormula < maxDamage) {
        highestDamageFormula = maxDamage
        maxDamageWeapon = weaponData
      }
    }

    if (numCheckedWeapons === 0) {
      options['checkMaxDamageWeapon'] = true
      options['maxDamageWeapon'] = maxDamageWeapon
    }

    for (let [weaponID, weaponData] of Object.entries(actorWeapons)) {
      const attackData = getAttackData(weaponData)
      let checkVersatile = attackData.damage.versatile != ''
      for (let j = 0; j < 1 + ((checkVersatile) ? 1 : 0); j++) {
        let isVersatile = (j < 1) ? false : attackData.damage.versatile != ''
        let damageData = getDamageFormulaAndType(weaponData, isVersatile)
        let weaponDamageText = ``
        for (let i = 0; i < damageData[0].length; i++) {
          ((i > 0) ? weaponDamageText += `<br>${damageData[0][i]} ${damageData[1][i].capitalize()}` : weaponDamageText += `${damageData[0][i]} ${damageData[1][i].capitalize()}`)
        }
        numAttacksTotal = 1, preChecked = false
        autoDetect = game.settings.get(moduleName, 'autoDetectMultiattacks')
        if (autoDetect > 0) [numAttacksTotal, preChecked] = getMultiattackFromActor(weaponData.name, weaponData.actor, weapons, options, await getMultiattackDesc())
        if (autoDetect === 1 || isVersatile) preChecked = false
        let weaponRangeText
        if (attackData.range.long > 0) {
          weaponRangeText = `${attackData.range.value}/${attackData.range.long} ${attackData.range.units}.`
        }
        else if (attackData.range.value > 0) {
          weaponRangeText = `${attackData.range.value} ${attackData.range.units}.`
        }
        else if (attackData.range.units === 'touch') {
          weaponRangeText = 'Touch'
        }
        else if (attackData.range.units === 'self') {
          weaponRangeText = 'Self'
        }
        else {
          weaponRangeText = '-'
        }

        let labelData = {
          numAttacksName: `numAttacks${(weaponData.id + ((isVersatile) ? ` (${game.i18n.localize('Versatile')})` : ``)).replace(' ', '-')}`,
          numAttack: numAttacksTotal,
          weaponActorName: weaponData.actor.name,
          weaponId: weaponData.id,
          weaponImg: weaponData.img,
          weaponNameImg: weaponData.name.replace(' ', '-'),
          weaponName: `${weaponData.name}${((isVersatile) ? ` (${game.i18n.localize('Versatile')})` : ``)}`,
          weaponAttackBonusText: getTextFromAttackBonus(getAttackBonus(weaponData)),
          weaponRange: weaponRangeText,
          weaponDamageText: weaponDamageText,
          useButtonName: `use${(weaponData.id + ((isVersatile) ? ` (${game.i18n.localize('Versatile')})` : ``)).replace(' ', '-')}`,
          useButtonValue: (keepCheckboxes) ? oldMonsters[actor.id]['weapons'][weaponID].useButtonValue : (preChecked) ? `checked` : ``,
          averageDamage: averageDamage[weaponID],
        }
        if (j === 0) {
          monsters[actor.id]['weapons'][weaponID] = { ...labelData }
        }
        else if (j === 1) {
          monsters[actor.id]['weapons'][weaponID + ` (${game.i18n.localize('Versatile')})`] = { ...labelData }
        }
      }
    }
  }
  return [monsters, weapons, availableAttacks]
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
  let numAttacksMultiplier
  let isVersatile
  for (let [weaponID, weaponData] of Object.entries(weapons)) {
    isVersatile = getAttackData(weaponData).damage.versatile != ''
    weaponID += ((isVersatile) ? ` (${game.i18n.localize('Versatile')})` : ``)

    if (html.find(`input[name="use` + weaponData.id.replace(' ', '-') + `"]`)[0].checked) {
      attacks[weaponData.id] = []
      for (let target of targets) {
        if (target.weapons.filter(w => w.weaponId === weaponData.id).length > 0) {
          attacks[weaponData.id].push({ targetId: target.targetId, targetNumAttacks: target.weapons.filter(w => w.weaponId === weaponData.id).length })
        }
      }
      if (targets.length === 0) {
        numAttacksMultiplier = parseInt(html.find(`input[name="numAttacks${weaponData.id.replace(' ', '-')}"]`)[0].value)
        if (Number.isNaN(numAttacksMultiplier)) {
          numAttacksMultiplier = 0
        }
        attacks[weaponData.id].push({ targetId: null, targetNumAttacks: availableAttacks[weaponData.id] * numAttacksMultiplier })
      }
      weaponLocators.push({ actorID: weaponData.actor.id, weaponName: weaponData.name, weaponID: weaponData.id })
    }
    if (html.find(`input[name="use` + weaponID.replace(' ', '-') + `"]`)[0].checked) {
      attacks[weaponID] = []
      for (let target of targets) {
        if (target.weapons.filter(w => w.weaponId === weaponData.id).length > 0) {
          attacks[weaponID].push({ targetId: target.targetId, targetNumAttacks: target.weapons.filter(w => w.weaponId === weaponData.id).length })
        }
      }
      if (targets.length === 0) {
        numAttacksMultiplier = parseInt(html.find(`input[name="numAttacks${weaponID.replace(' ', '-')}"]`)[0].value)
        if (Number.isNaN(numAttacksMultiplier)) {
          numAttacksMultiplier = 0
        }
        attacks[weaponID].push({ targetId: null, targetNumAttacks: availableAttacks[weaponData.id] * numAttacksMultiplier })
      }
      weaponLocators.push({ actorID: weaponData.actor.id, weaponName: weaponData.name, weaponID: weaponID })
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
 * Actors that no longer exist are skipped, so a saved mob containing a
 * deleted actor doesn't break prepareMonsters
 * @param {object} mobData - a saved mob from the hiddenMobList setting
 * @param {function(string): (Actor5e|undefined)} [getActor] - actor lookup by id
 * @returns {Actor5e[]} the mob's actors
 */
export function getMobActors(mobData, getActor = id => game.actors.get(id)) {
  const actors = []
  for (const monster of mobData?.monsters ?? []) {
    const actor = getActor(monster.id)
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
 * Returns the first match in each monster, since the same item id can appear
 * on more than one actor
 * @param {object} monsters - monster data from prepareMonsters, keyed by actor id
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
 * the mob (a token's actor, with that token's items), else the world actor
 * @param {Actor5e[]} actorList - the mob's actors
 * @param {string} actorId - the monster's actor id
 * @param {Collection<Actor5e>} [worldActors] - world actors, game.actors by default
 * @returns {Actor5e|undefined} the actor, or undefined if it no longer exists
 */
export function findMonsterActor(actorList, actorId, worldActors = game.actors) {
  return actorList.find(actor => actor?.id === actorId) ?? worldActors.get(actorId)
}
