/**
 * The monster in the dialog's monster data that lists a weapon
 * Weapon keys are unique across monsters (see prepareMonsters). Macros exported
 * before monsters were split by attack items key monsters by actor id and weapons
 * by item id, which this finds the same way
 * @param {object} monsters - monster data from prepareMonsters, keyed by monster key
 * @param {string} weaponKey - the weapon's key, without the ' (Versatile)' suffix
 * @returns {object|undefined} the monster, or undefined when none lists the weapon
 */
export function findWeaponMonster(monsters, weaponKey) {
  return Object.values(monsters ?? {}).find(monster => weaponKey in monster.weapons)
}
