import { describe, it, expect } from 'vitest'
import { getAttackerForHit, getWeaponAttackers } from '../../scripts/core/attackers.js'

const tokens = [{ tokenId: 'a' }, { tokenId: 'b' }]

describe('getAttackerForHit', () => {
  it('returns the token that made each hit', () => {
    expect(getAttackerForHit(tokens, 0)).toBe(tokens[0])
    expect(getAttackerForHit(tokens, 1)).toBe(tokens[1])
  })

  it('uses the last token for hits beyond the list instead of reading past its end', () => {
    expect(getAttackerForHit(tokens, 2)).toBe(tokens[1])
    expect(getAttackerForHit(tokens, 5)).toBe(tokens[1])
  })

  it('returns undefined when no token was recorded', () => {
    expect(getAttackerForHit([], 0)).toBeUndefined()
  })
})

describe('getWeaponAttackers', () => {
  const selected = [{ tokenId: 'a', actorId: 'goblin' }, { tokenId: 'b', actorId: 'ogre' }, { tokenId: 'c', actorId: 'goblin' }]

  it('keeps the tokens of the weapon\'s monster', () => {
    expect(getWeaponAttackers(selected, t => t.tokenId !== 'b', 'goblin')).toEqual([selected[0], selected[2]])
  })

  // e.g. a macro's weapon found on the world actor, while the goblin tokens have edited items
  it('falls back to the tokens of the weapon\'s actor when none is the monster\'s', () => {
    expect(getWeaponAttackers(selected, () => false, 'goblin')).toEqual([selected[0], selected[2]])
  })

  it('falls back to every selected token when none is the actor\'s either', () => {
    expect(getWeaponAttackers(selected, () => false, 'troll')).toBe(selected)
  })
})
