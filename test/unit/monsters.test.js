import { describe, it, expect } from 'vitest'
import { findWeaponMonster } from '../../scripts/core/monsters.js'

describe('findWeaponMonster', () => {
  const monsters = {
    'goblin': { amount: 3, weapons: { 'goblin-scimitar': {} } },
    'goblin~2': { amount: 1, weapons: { 'goblin~2-scimitar': {}, 'handaxe': {}, 'handaxe (Versatile)': {} } },
  }

  it('finds the token group that lists the weapon key', () => {
    expect(findWeaponMonster(monsters, 'goblin~2-scimitar')).toBe(monsters['goblin~2'])
    expect(findWeaponMonster(monsters, 'handaxe')).toBe(monsters['goblin~2'])
  })

  it('finds monsters keyed by actor id with weapons keyed by item id, as older macros have them', () => {
    const old = { ogre: { amount: 2, weapons: { club: {} } } }
    expect(findWeaponMonster(old, 'club')).toBe(old.ogre)
  })

  it('is undefined for an unknown weapon or missing monster data', () => {
    expect(findWeaponMonster(monsters, 'nope')).toBeUndefined()
    expect(findWeaponMonster(undefined, 'club')).toBeUndefined()
  })
})
