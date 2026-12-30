// Attack and average damage totals shown in the mob attack dialog

/**
 * Total attacks and average damage of the checked weapons across a mob
 * @param {object} monsters - monster data from prepareMonsters, keyed by monster key
 * @returns {{numAttacks: number, averageDamage: number}} the totals
 */
export function sumCheckedAttacks(monsters) {
  let numAttacks = 0
  let averageDamage = 0
  for (const monster of Object.values(monsters)) {
    for (const weapon of Object.values(monster.weapons)) {
      if (weapon.useButtonValue === 'checked') {
        // the actors that have the weapon (see prepareMonsters); every actor for older data
        const numActors = weapon.numActors ?? monster.amount
        numAttacks += weapon.numAttack * numActors
        averageDamage += weapon.numAttack * weapon.averageDamage * numActors
      }
    }
  }
  return { numAttacks, averageDamage }
}

/**
 * Total attacks and average damage assigned to one target
 * Each entry in a target's weapons list is a single attack
 * @param {object[]} weapons - the target's weapons list
 * @returns {{numAttacks: number, averageDamage: number}} the totals
 */
export function sumTargetAttacks(weapons) {
  let averageDamage = 0
  for (const weapon of weapons) {
    averageDamage += weapon.averageDamage
  }
  return { numAttacks: weapons.length, averageDamage }
}

/**
 * How many of a target's attacks are with one weapon entry
 * A versatile weapon has two entries, its normal one and its versatile one, which
 * share a weaponId; each counts only its own attacks. Target entries in macros
 * exported before entries had their own key are told apart by the suffix on their name
 * @param {object[]} weapons - the target's weapons list, one entry per attack
 * @param {string} weaponKey - the weapon's key
 * @param {string} key - the entry's key: the weapon key, or with the versatile suffix
 * @param {string} versatileSuffix - the suffix, e.g. ' (Versatile)'
 * @returns {number} the number of the target's attacks with the entry
 */
export function countTargetAttacks(weapons, weaponKey, key, versatileSuffix) {
  const versatile = key !== weaponKey
  return weapons.filter(w => (w.key !== undefined
    ? w.key === key
    : w.weaponId === weaponKey && Boolean(w.weaponName?.endsWith(versatileSuffix)) === versatile)).length
}
