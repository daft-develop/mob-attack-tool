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

// number words the parser reads, punctuation it strips from words, and words that
// offer a choice of attacks
const dictStrNum = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const interpunction = [',', '.', ':']
const optionKeywordsSingle = [`or`, `alternatively`, `instead`, `while`]
// The opening clause: the first number word that leads up to "attack(s)" without a
// sentence or clause break, and the words between them, e.g. "three melee attacks"
// (kind "melee"), "two scimitar attacks" (kind "scimitar") or "one attack" (no kind)
const headPattern = new RegExp(`\\b(${Object.keys(dictStrNum).join('|')}) (?:([^.:;]*?) )?attacks?\\b`)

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
 * Number of attacks a weapon gets from Multiattack text, and whether to check it
 * @param {Item5e} weaponData - the weapon, an item on its actor
 * @param {string} desc - the flattened Multiattack description
 * @returns {[number, boolean]|undefined} the number of attacks and whether the weapon is pre-checked,
 *   or undefined when the text doesn't count this weapon's attacks
 */
function parseMultiattack(weaponData, desc) {
  const weaponName = weaponData.name
  const actorData = weaponData.actor
  // The opening clause gives the total and, optionally, the kind of attacks
  const head = desc.match(headPattern)
  // without a number of attacks there is nothing to count
  if (!head) return undefined
  const [, numberWord, kind = ``] = head
  const name = weaponName.toLowerCase()
  let attackType = ``
  if (kind === `melee` || kind === `ranged`) {
    // offering the other kind too ("Or the captain makes two ranged attacks") is a choice
    const otherKind = kind === `melee` ? `ranged` : `melee`
    attackType = desc.includes(`${otherKind} attacks`) ? `choose` : kind
  }
  else if (kind === name || kind === `${name}s`) {
    attackType = `specific`
  }
  const numAttacksTotal = dictStrNum[numberWord]
  // a melee, ranged or weapon head gives its number to this weapon, unless the rest says otherwise
  let numAttacksWeapon = attackType !== `` ? numAttacksTotal : 0

  // Next detect specific number of attacks of this weapon, from the rest of the text
  // (This is the complicated / messy part.)
  let remainingWords = desc.slice(head.index + head[0].length).split(' ').reverse()

  if (remainingWords.length < 3) {
    // the attack activity's actionType: mwak, rwak, msak or rsak
    const actionType = getActivityFromItem(weaponData)?.actionType
    if (attackType === `melee`) {
      if (![`mwak`, `msak`].includes(actionType)) {
        attackType = `choose`
        numAttacksWeapon = 1
      }
    }
    else if (attackType === `ranged`) {
      if (![`rwak`, `rsak`].includes(actionType)) {
        attackType = `choose`
        numAttacksWeapon = 1
      }
    }
  }

  let weaponDetected = false
  let twiceAtEnd = false
  // the weapon's name, and its plural, split into words
  const weaponWords = weaponName.toLowerCase().split(' ')
  const pluralWords = `${weaponName.toLowerCase()}s`.split(' ')

  // Step backwards through multiattack description
  for (let word of remainingWords) {
    // homogenize words to simplify detection
    word = word.toLowerCase()
    for (let ip of interpunction) {
      if (word.endsWith(ip)) word = word.slice(0, word.indexOf(ip))
    }

    // check if description ends with 'twice' (a rare exception)
    if (word === 'twice') {
      twiceAtEnd = true
    }

    // detect weapon
    if (weaponWords.includes(word) || pluralWords.includes(word)) {
      weaponDetected = true
    }

    // detect possibility of choosing what kind of multiattack to use
    if (weaponDetected) {
      if (optionKeywordsSingle.includes(word)) {
        attackType = `choose`
        if (twiceAtEnd) {
          numAttacksWeapon = 2
          break
        }
      }
    }

    // match text number to actual value for number of attacks
    if (weaponDetected && dictStrNum[word]) {
      numAttacksWeapon = dictStrNum[word]
      break
    }
  }

  let typeArray = []
  let numWeaponsInventory = actorData.items.filter(w => w.type === 'weapon').length
  if (attackType !== ``) {
    if (attackType === `melee`) {
      typeArray = [`simpleM`, `martialM`]
    }
    else if (attackType === `ranged`) {
      typeArray = [`simpleR`, `martialR`]
    }
    // weapon types such as simpleM; dnd5e 4 moved them from system.weaponType
    numWeaponsInventory = actorData.items.filter(w => typeArray.includes(w.system.type?.value)).length
  }

  // either return the specific or total number of multiattacks
  if (numAttacksWeapon !== 0) {
    return [(numWeaponsInventory === numAttacksWeapon && numWeaponsInventory === numAttacksTotal) ? 1 : numAttacksWeapon, (attackType !== `choose`) ? true : false]
  }
  if (weaponDetected) {
    return [(numWeaponsInventory === numAttacksTotal) ? 1 : numAttacksTotal, (attackType !== `choose`) ? true : false]
  }
  return undefined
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
