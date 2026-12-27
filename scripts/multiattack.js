import { getActivityFromItem, isMobAttackItem } from './core/attack.js'
import { getAverageDamage, getScalingFactor } from './core/damage.js'
import { flattenEnrichedHTML } from './foundry/text.js'

/**
 * Plain-text description of an actor's Multiattack or Extra Attack item,
 * flattened (see flattenEnrichedHTML) so the multiattack parser can split on spaces.
 * @param {Actor5e} actor - The actor to inspect.
 * @returns {Promise<string>} The description, or '' if the actor has neither item.
 */
export async function flattenMultiExtraDesc(actor) {
  // Multiattack first, as the parser reads it, whatever the item order
  const items = actor.items.contents
  const multiAttackItem = items.find(i => i.name.startsWith('Multiattack'))
    ?? items.find(i => i.name.startsWith('Extra Attack'))
  return flattenEnrichedHTML(multiAttackItem?.system?.description?.value, multiAttackItem)
}

// number words the parser reads
const dictStrNum = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const numberWords = Object.keys(dictStrNum).join('|')
// The opening clause: the first number word that leads up to "attack(s)" without a
// sentence or clause break, and the words between them, e.g. "three melee attacks"
// (kind "melee"), "two scimitar attacks" (kind "scimitar") or "one attack" (no kind)
const headPattern = new RegExp(`\\b(${numberWords}) (?:([^.:;]*?) )?attacks?\\b`)
// A weapon part: "two with its claws", "with its glaive" or "its hurl flame twice".
// An optional number, the weapon's words, any parenthetical ("claws (hybrid form only)")
// and an optional "twice", up to a clause break, "and" or "or"
const partPattern = new RegExp(`(?:\\b(${numberWords}) )?(?:with )?\\bits ([a-z][a-z' -]*?)(?: \\([^)]*\\))?( twice)?(?=[,.:;]| and | or |$)`, 'g')
// A sentence that lets a weapon replace an attack: "It can use Hurl Flame in place of any melee attack"
const substitutePattern = /\buse (?:its )?([a-z][a-z' -]*?) in place of\b/
// Where an alternative to the main option starts, inside a sentence: "... or uses its Hurl Flame twice"
const alternativeSplit = / or (?=(?:uses?|makes?) )/

/**
 * Number of attacks a weapon gets from the actor's Multiattack, and whether to check it
 * @param {Item5e} weaponData - the weapon, an item on its actor
 * @param {string} desc - the actor's flattenMultiExtraDesc, flattened once per actor by the caller
 * @returns {[number, boolean]} the number of attacks and whether the weapon is pre-checked
 */
export function getMultiattackFromActor(weaponData, desc) {
  const weaponName = weaponData.name
  const actorData = weaponData.actor
  // If attacker has only one weapon and no multiattack, autoselect it
  let multiattack = [1, actorData.items.contents.filter(isMobAttackItem).length === 1]

  // Eldritch Blast fires one beam per scaling step; a Multiattack that names it may override this
  if (weaponData.type === 'spell' && weaponName === 'Eldritch Blast') {
    multiattack = [getScalingFactor(weaponData), false]
  }

  // Otherwise, find out details about multiattack
  if (actorData.items.contents.some(i => i.name.startsWith('Multiattack'))) {
    multiattack = parseMultiattack(weaponData, desc) ?? multiattack
  }
  // Extra Attack works with the Attack action, and casting a spell is another action (SRD 5.1
  // and 5.2), so spells keep their count; features that swap an attack for a cantrip aren't read
  else if (weaponData.type !== 'spell') {
    // for actors with the Extra Attack item
    if (actorData.items.getName('Extra Attack') !== undefined) {
      multiattack = [2, false]
    }
    // for fighters
    else if (actorData.items.getName('Extra Attack (Fighter)') !== undefined) {
      let actorLevel = actorData.system.details.level
      if (actorLevel < 11) {
        multiattack = [2, false]
      }
      else if (actorLevel < 20) {
        multiattack = [3, false]
      }
      // level 20 and above, e.g. with epic levels
      else if (actorLevel >= 20) {
        multiattack = [4, false]
      }
    }
  }
  return multiattack
}

/**
 * The parts of Multiattack text: its main option, the alternatives to it and the
 * weapons that may replace an attack
 * @param {string} desc - the flattened Multiattack description
 * @returns {{main: MultiattackOption, alternatives: MultiattackOption[], substitutes: string[]}}
 *   the options in text order, with every weapon as the text names it, in lower case
 */
export function parseMultiattackText(desc) {
  const mainSentences = []
  const alternatives = []
  const substitutes = []
  for (const sentence of desc.toLowerCase().split(/\.(?:\s+|$)/)) {
    if (!sentence) continue
    const substitute = sentence.match(substitutePattern)
    // "Or the captain makes two ranged attacks with its daggers."
    if (/^(?:or|alternatively)\b/.test(sentence)) alternatives.push(sentence)
    else if (substitute) substitutes.push(substitute[1])
    else mainSentences.push(sentence)
  }
  const [main, ...inlineAlternatives] = mainSentences.join('. ').split(alternativeSplit)
  return {
    main: parseOption(main),
    alternatives: [...inlineAlternatives, ...alternatives].map(parseOption),
    substitutes,
  }
}

/**
 * @typedef {object} MultiattackOption
 * @property {number} [total] - the number of attacks its opening clause gives, if it has one
 * @property {string} kind - the words between the number and "attacks": melee, ranged, a weapon or ''
 * @property {{name: string, count?: number, afterOr: boolean}[]} parts - the weapons it names,
 *   with the number of attacks given for each and whether an "or" comes before it
 */

/**
 * One option of Multiattack text: its opening clause, then the weapons after it
 * @param {string} text - the option's text, in lower case
 * @returns {MultiattackOption} the option
 */
function parseOption(text) {
  const head = text.match(headPattern)
  // an option without an opening clause, such as "uses its hurl flame twice", is all parts
  const rest = head ? text.slice(head.index + head[0].length) : text
  const parts = [...rest.matchAll(partPattern)].map(part => ({
    name: part[2],
    count: part[3] ? 2 : dictStrNum[part[1]],
    afterOr: /\bor\b/.test(rest.slice(0, part.index)),
  }))
  return { total: dictStrNum[head?.[1]], kind: head?.[2] ?? ``, parts }
}

/**
 * Number of attacks a weapon gets from Multiattack text, and whether to check it
 * @param {Item5e} weaponData - the weapon, an item on its actor
 * @param {string} desc - the flattened Multiattack description
 * @returns {[number, boolean]|undefined} the number of attacks and whether the weapon is pre-checked,
 *   or undefined when the text doesn't count this weapon's attacks
 */
function parseMultiattack(weaponData, desc) {
  const actorData = weaponData.actor
  const { main, alternatives, substitutes } = parseMultiattackText(desc)
  // without a number of attacks there is nothing to count
  if (main.total === undefined) return undefined
  const name = weaponData.name.toLowerCase()
  const isWeapon = text => text === name || text === `${name}s`

  let attackType = ``
  if (main.kind === `melee` || main.kind === `ranged`) {
    // offering the other kind too ("Or the captain makes two ranged attacks") is a choice
    const otherKind = main.kind === `melee` ? `ranged` : `melee`
    attackType = desc.includes(`${otherKind} attacks`) ? `choose` : main.kind
  }
  else if (isWeapon(main.kind)) {
    attackType = `specific`
  }

  // where the text last names the weapon: its count, the count of the option it is in,
  // and whether it is one of a choice
  let named
  for (const [index, option] of [main, ...alternatives].entries()) {
    for (const part of option.parts.filter(p => isWeapon(p.name))) {
      named = { count: part.count ?? option.total ?? main.total, choice: index > 0 || part.afterOr }
    }
  }
  // a weapon that may replace an attack makes one attack
  if (substitutes.some(isWeapon)) named = { count: 1, choice: false }
  if (named?.choice) attackType = `choose`

  let count = named?.count ?? (attackType !== `` ? main.total : undefined)
  if (count === undefined) return undefined

  // "makes two melee attacks." names no weapon: one of the other kind is a 1-attack choice
  if (!named && main.parts.length === 0 && (attackType === `melee` || attackType === `ranged`)) {
    // the attack activity's actionType: mwak, rwak, msak or rsak
    const actionType = getActivityFromItem(weaponData)?.actionType
    const actionTypes = attackType === `melee` ? [`mwak`, `msak`] : [`rwak`, `rsak`]
    if (!actionTypes.includes(actionType)) return [1, false]
  }

  // as many weapons as attacks, each of them making all of them: one attack with each.
  // Weapons of the kind, or all weapons when the text gives no kind, or none for a choice
  // or a named weapon kind
  let numWeaponsInventory = 0
  if (attackType === ``) {
    numWeaponsInventory = actorData.items.filter(w => w.type === 'weapon').length
  }
  else if (attackType === `melee` || attackType === `ranged`) {
    const typeArray = attackType === `melee` ? [`simpleM`, `martialM`] : [`simpleR`, `martialR`]
    // weapon types such as simpleM; dnd5e 4 moved them from system.weaponType
    numWeaponsInventory = actorData.items.filter(w => typeArray.includes(w.system.type?.value)).length
  }
  if (numWeaponsInventory === count && numWeaponsInventory === main.total) count = 1
  return [count, attackType !== `choose`]
}

/**
 * Attack counts and pre-checks for one monster's weapons in the dialog
 * With autoDetect 2, when the Multiattack checks none of them, the weapon with the
 * highest average damage (all damage parts, times its attacks) is checked instead
 * @param {Object<string, Item5e>} actorWeapons - the monster's weapons, by weapon key
 * @param {string} desc - the monster's flattenMultiExtraDesc
 * @param {number} autoDetect - the autoDetectMultiattacks setting: 0 off, 1 counts only, 2 counts and checks
 * @param {Object<string, string[]>} damageFormulas - each weapon's normal damage formulas, by weapon key
 * @returns {Object<string, [number, boolean]>} weapon key → [number of attacks, pre-checked]
 */
export function detectMultiattacks(actorWeapons, desc, autoDetect, damageFormulas) {
  const detected = {}
  for (const [id, weapon] of Object.entries(actorWeapons)) {
    detected[id] = autoDetect > 0 ? getMultiattackFromActor(weapon, desc) : [1, false]
    if (autoDetect !== 2) detected[id][1] = false
  }
  if (autoDetect !== 2 || Object.values(detected).some(([, checked]) => checked)) return detected

  // nothing is checked: check the weapon that deals the most damage
  let highestDamage = 0
  let bestId
  for (const id of Object.keys(actorWeapons)) {
    const damage = getAverageDamage(damageFormulas[id]) * Math.max(detected[id][0], 1)
    if (highestDamage < damage) {
      highestDamage = damage
      bestId = id
    }
  }
  if (bestId !== undefined) detected[bestId][1] = true
  return detected
}
