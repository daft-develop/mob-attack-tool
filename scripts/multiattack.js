import { getScalingFactor } from './core/damage.js'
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

/**
 * Number of attacks a weapon gets from the actor's Multiattack, and whether to check it
 * @param {string} weaponName - the weapon's name
 * @param {Actor5e} actorData - the weapon's actor
 * @param {object} weapons - every weapon in the dialog, by item id
 * @param {object} options - checkMaxDamageWeapon / maxDamageWeapon from prepareMonsters
 * @param {string} desc - the actor's flattenMultiExtraDesc, flattened once per actor by the caller
 * @returns {[number, boolean]} the number of attacks and whether the weapon is pre-checked
 */
export function getMultiattackFromActor(weaponName, actorData, weapons, options, desc) {
  // If attacker has only one weapon and no multiattack, autoselect it
  let multiattack = [1, Object.keys(weapons).length === 1]
  let weaponData = actorData.items.getName(weaponName)

  // Otherwise, find out details about multiattack
  let dictStrNum = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
  if (actorData.items.contents.filter(i => i.name.startsWith('Multiattack')).length > 0) {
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

    // Step backwards through multiattack description
    for (let word of remainingWords) {
      // homogenize words to simplify detection
      word = word.toLowerCase()
      let interpunction = [',', '.', ':']
      for (let ip of interpunction) {
        if (word.endsWith(ip)) word = word.slice(0, word.indexOf(ip))
      }

      // check if description ends with 'twice' (a rare exception)
      if (word === 'twice') {
        twiceAtEnd = true
      }

      // detect weapon
      if (weaponName.toLowerCase().split(' ').includes(word) || `${weaponName.toLowerCase()}s`.split(' ').includes(word)) {
        weaponDetected = true
      }

      // detect possibility of choosing what kind of multiattack to use
      const optionKeywordsSingle = [`or`, `alternatively`, `instead`, `while`]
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

  // select this weapon if it deals the most damage and no other weapons or spells are selected
  if (options?.checkMaxDamageWeapon) {
    if (weaponData === options?.maxDamageWeapon) {
      multiattack[1] = true
    }
  }
  return multiattack
}
