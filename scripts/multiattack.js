import { getMaxDamage, getScalingFactor } from './core/damage.js'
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

/**
 * Number of attacks a weapon gets from the actor's Multiattack, and whether to check it
 * @param {string} weaponName - the weapon's name
 * @param {Actor5e} actorData - the weapon's actor
 * @param {object} weapons - every weapon in the dialog, by item id
 * @param {string} desc - the actor's flattenMultiExtraDesc, flattened once per actor by the caller
 * @returns {[number, boolean]} the number of attacks and whether the weapon is pre-checked
 */
export function getMultiattackFromActor(weaponName, actorData, weapons, desc) {
  // If attacker has only one weapon and no multiattack, autoselect it
  let multiattack = [1, Object.keys(weapons).length === 1]
  let weaponData = actorData.items.getName(weaponName)

  // Otherwise, find out details about multiattack
  if (actorData.items.contents.some(i => i.name.startsWith('Multiattack'))) {
    // Check for eldritch blast
    if (weaponData.type === 'spell') {
      if (weaponName === 'Eldritch Blast') {
        multiattack = [getScalingFactor(weaponData), false]
      }
    }

    // First split multiattack description in general and specific parts
    let attackIndex = desc.indexOf(`attack`)
    let attackType = ``
    if (desc.indexOf(`melee attacks`) !== -1) {
      attackIndex = desc.indexOf(`melee attacks`)
      if (desc.indexOf(`ranged attacks`) !== -1) {
        attackType = `choose`
      }
      else {
        attackType = `melee`
      }
    }
    else if (desc.indexOf(`ranged attacks`) !== -1) {
      attackIndex = desc.indexOf(`ranged attacks`)
      attackType = `ranged`
    }
    else if (desc.indexOf(`${weaponName.toLowerCase()} attacks`) !== -1 || desc.indexOf(`${weaponName.toLowerCase()}s attacks`) !== -1) {
      attackIndex = desc.indexOf(`${weaponName.toLowerCase()} attacks`)
      attackType = `specific`
    }

    // Split up description into words for analysis
    let initialWords = desc.slice(0, attackIndex).split(' ')

    // Then detect overall number of multiattack attacks
    let numAttacksTotal = 0
    let numAttacksWeapon = 0
    for (let word of initialWords) {
      if (dictStrNum[word]) {
        if (attackType !== ``) {
          numAttacksWeapon = dictStrNum[word]
        }
        numAttacksTotal = dictStrNum[word]
        break
      }
    }

    // Next detect specific number of attacks of this weapon
    // (This is the complicated / messy part.)
    let remainingWords = desc.slice(attackIndex + attackType.length + 8).split(' ').reverse()

    if (remainingWords.length < 3) {
      if (attackType === `melee`) {
        if (![`mwak`, `msak`].includes(weaponData.system.actionType)) {
          attackType = `choose`
          numAttacksWeapon = 1
        }
      }
      else if (attackType === `ranged`) {
        if (![`rwak`, `rsak`].includes(weaponData.system.actionType)) {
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
      numWeaponsInventory = actorData.items.filter(w => typeArray.includes(w.system.weaponType)).length
    }

    // either return the specific or total number of multiattacks
    if (numAttacksTotal !== 0) {
      if (numAttacksWeapon !== 0) {
        multiattack = [(numWeaponsInventory === numAttacksWeapon && numWeaponsInventory === numAttacksTotal) ? 1 : numAttacksWeapon, (attackType !== `choose`) ? true : false]
      }
      else if (weaponDetected) {
        multiattack = [(numWeaponsInventory === numAttacksTotal) ? 1 : numAttacksTotal, (attackType !== `choose`) ? true : false]
      }
    }

    // for actors with the Extra Attack item
  }
  else if (actorData.items.getName('Extra Attack') !== undefined) {
    if (weaponData.type === 'spell') {
      if (weaponName === 'Eldritch Blast') {
        multiattack = [getScalingFactor(weaponData), false]
      }
    }
    else {
      multiattack = [2, false]
    }

    // for fighters
  }
  else if (actorData.items.getName('Extra Attack (Fighter)') !== undefined) {
    if (weaponData.type === 'spell') {
      if (weaponName === 'Eldritch Blast') {
        multiattack = [getScalingFactor(weaponData), false]
      }
    }
    else {
      let actorLevel = actorData.system.details.level
      if (actorLevel < 11) {
        multiattack = [2, false]
      }
      else if (11 <= actorLevel && actorLevel < 20) {
        multiattack = [3, false]
      }
      else if (actorLevel === 20) {
        multiattack = [4, false]
      }
    }

    // for actors without multiattack
  }
  else {
    if (weaponData.type === 'spell') {
      if (weaponName === 'Eldritch Blast') {
        multiattack = [getScalingFactor(weaponData), false]
      }
    }
  }
  return multiattack
}

/**
 * Attack counts and pre-checks for the weapons one token adds to the dialog
 * With autoDetect 2, when the Multiattack checks none of them, the weapon with the
 * highest maximum damage (first damage part, times its attacks) is checked instead
 * @param {Object<string, Item5e>} actorWeapons - the token's new weapons, by item id
 * @param {object} weapons - every weapon in the dialog so far, by item id
 * @param {string} desc - the token's flattenMultiExtraDesc
 * @param {number} autoDetect - the autoDetectMultiattacks setting: 0 off, 1 counts only, 2 counts and checks
 * @param {Object<string, string[]>} damageFormulas - each weapon's normal damage formulas, by item id
 * @returns {Promise<Object<string, [number, boolean]>>} item id → [number of attacks, pre-checked]
 */
export async function detectMultiattacks(actorWeapons, weapons, desc, autoDetect, damageFormulas) {
  const detected = {}
  for (const [id, weapon] of Object.entries(actorWeapons)) {
    detected[id] = autoDetect > 0 ? getMultiattackFromActor(weapon.name, weapon.actor, weapons, desc) : [1, false]
    if (autoDetect !== 2) detected[id][1] = false
  }
  if (autoDetect !== 2 || Object.values(detected).some(([, checked]) => checked)) return detected

  // nothing is checked: check the weapon that deals the most damage
  let highestDamage = 0
  let maxDamageWeapon
  for (const [id, weapon] of Object.entries(actorWeapons)) {
    const maxDamage = await getMaxDamage(damageFormulas[id][0], detected[id][0])
    if (highestDamage < maxDamage) {
      highestDamage = maxDamage
      maxDamageWeapon = weapon
    }
  }
  for (const [id, weapon] of Object.entries(actorWeapons)) {
    // Known issue: compared by name, like getMultiattackFromActor's lookup
    if (weapon.actor.items.getName(weapon.name) === maxDamageWeapon) detected[id][1] = true
  }
  return detected
}
