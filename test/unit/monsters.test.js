import { describe, it, expect, beforeEach } from 'vitest'
import { findMonsterActor, findWeaponMonster } from '../../scripts/core/monsters.js'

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

describe('findMonsterActor', () => {
  beforeEach(() => {
    globalThis.game.settings = { get: (scope, key) => ({ splitMobsByWeapons: true })[key] }
  })
  // actors without attack items: grouped by id alone
  const noItems = { contents: [] }
  const worldActors = new Map([['goblin', { id: 'goblin', world: true }]])
  const mobOgre = { id: 'ogre', items: noItems }

  it('prefers the actor already in the mob, e.g. an unlinked token actor', () => {
    const tokenGoblin = { id: 'goblin', world: false, items: noItems }
    expect(findMonsterActor([mobOgre, tokenGoblin], 'goblin', worldActors)).toBe(tokenGoblin)
  })

  it('falls back to the world actor', () => {
    expect(findMonsterActor([mobOgre], 'goblin', worldActors)).toEqual({ id: 'goblin', world: true })
  })

  it('is undefined when the actor no longer exists', () => {
    expect(findMonsterActor([mobOgre], 'troll', worldActors)).toBeUndefined()
  })
})
