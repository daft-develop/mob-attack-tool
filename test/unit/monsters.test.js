import { describe, it, expect, beforeEach } from 'vitest'
import { findMonsterActor, findMonsterActors, findWeaponMonster, getMonsterKeys, getTokensToRelease, getTokensToReselect, isSameMonster } from '../../scripts/core/monsters.js'
import { prepareMonsters } from '../../scripts/ui/dialog/dialog-context.js'
import { actor, feature, installMocks, weapon } from './support/dnd5e-mocks.js'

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

describe('monster groups', () => {
  beforeEach(() => {
    installMocks()
  })

  const goblinA = () => actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
  const goblinB = () => actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6')])

  it('keys actors by id, then by attack items in order of first appearance', () => {
    const [a, b, c, ogre] = [goblinA(), goblinB(), goblinA(), actor('Ogre', [weapon('Club', '2d8')])]
    expect(getMonsterKeys([b, ogre, a, c, b])).toEqual(['goblin', 'ogre', 'goblin~2', 'goblin~2', 'goblin'])
  })

  it('ignores item order and items that are not attacks', () => {
    const a = actor('Goblin', [weapon('Handaxe', '1d6'), feature('Nimble Escape', ''), weapon('Scimitar', '1d6 + 2')])
    expect(getMonsterKeys([goblinB(), a])).toEqual(['goblin', 'goblin'])
  })

  it('finds a group\'s actors, and the actor to add to it', () => {
    const [a, b, c] = [goblinA(), goblinB(), goblinA()]
    expect(findMonsterActors([a, b, c], 'goblin~2')).toEqual([b])
    expect(findMonsterActors([a, b, c], 'goblin')).toEqual([a, c])
    expect(findMonsterActor([a, b, c], 'goblin~2', new Map())).toBe(b)
    expect(findMonsterActor([a], 'goblin~2', new Map())).toBeUndefined()
  })

  it('tells whether two actors are the same monster', () => {
    expect(isSameMonster(goblinA(), goblinA())).toBe(true)
    expect(isSameMonster(goblinA(), goblinB())).toBe(false)
    expect(isSameMonster(goblinA(), actor('Hobgoblin', [weapon('Scimitar', '1d6 + 2')]))).toBe(false)
  })
})

describe('prepareMonsters token groups', () => {
  let settings

  beforeEach(() => {
    settings = installMocks()
  })

  // Unlinked tokens of one world actor each have a synthetic actor with the base
  // actor's id (checked on Foundry 13 and 14), even when their items differ. Tokens
  // with different attack items are separate monsters, each with its own pre-check;
  // the Scimitar both have is keyed by monster
  it('splits same-id actors with different weapons into one monster per set of weapons', async () => {
    const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const goblinB = actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6')])
    const [monsters, weapons, availableAttacks] = await prepareMonsters([goblinA, goblinB, goblinA])
    expect(Object.keys(monsters)).toEqual(['goblin', 'goblin~2'])
    expect(monsters.goblin).toMatchObject({ id: 'goblin', actorId: 'goblin', amount: 2 })
    expect(monsters['goblin~2']).toMatchObject({ id: 'goblin~2', actorId: 'goblin', amount: 1, tokenIds: [] })
    expect(monsters.goblin.weapons['goblin-scimitar'].useButtonValue).toBe('checked')
    expect(monsters['goblin~2'].weapons['goblin~2-scimitar'].useButtonValue).toBe('checked')
    expect(monsters['goblin~2'].weapons.handaxe.useButtonValue).toBe('')
    expect(weapons['goblin~2-scimitar']).toBe(goblinB.items.contents[0])
    expect(availableAttacks).toEqual({ 'goblin-scimitar': 2, 'goblin~2-scimitar': 1, 'handaxe': 1 })
  })

  it('splits same-id actors whose weapon was edited on one of them', async () => {
    const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const goblinB = actor('Goblin', [weapon('Scimitar', '2d6 + 2')])
    const [monsters] = await prepareMonsters([goblinA, goblinB])
    expect(monsters.goblin.weapons['goblin-scimitar'].weaponDamageText).toMatch(/^1d6/)
    expect(monsters['goblin~2'].weapons['goblin~2-scimitar'].weaponDamageText).toMatch(/^2d6/)
  })

  it('keeps same-id actors with the same weapons together', async () => {
    const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const goblinB = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const [monsters, , availableAttacks] = await prepareMonsters([goblinA, goblinB])
    expect(Object.keys(monsters)).toEqual(['goblin'])
    expect(availableAttacks).toEqual({ scimitar: 2 })
  })

  // e.g. actors made from the same compendium entry: before, only the first one listed it
  it('lists an item id that different actors share on each of them', async () => {
    const goblin = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const boss = actor('Goblin Boss', [weapon('Scimitar', '1d6 + 2')])
    const [monsters, , availableAttacks] = await prepareMonsters([goblin, boss])
    expect(Object.keys(monsters.goblin.weapons)).toEqual(['goblin-scimitar'])
    expect(Object.keys(monsters['goblin-boss'].weapons)).toEqual(['goblin-boss-scimitar'])
    expect(availableAttacks).toEqual({ 'goblin-scimitar': 1, 'goblin-boss-scimitar': 1 })
  })

  describe('keeps a token group\'s checkboxes when another group of its actor goes', () => {
    // an unlinked token's actor
    const tokenActor = (tokenId, items) => Object.assign(actor('Goblin', items), { isToken: true, token: { id: tokenId } })
    const goblinA = () => tokenActor('token-a', [weapon('Longsword', '1d8')])
    const goblinB = () => tokenActor('token-b', [weapon('Longsword', '1d8'), weapon('Handaxe', '1d6')])

    it('records the group\'s tokens', async () => {
      const [monsters] = await prepareMonsters([goblinA(), goblinB(), tokenActor('token-c', [weapon('Longsword', '1d8')])])
      expect(monsters.goblin.tokenIds).toEqual(['token-a', 'token-c'])
      expect(monsters['goblin~2'].tokenIds).toEqual(['token-b'])
    })

    // 'goblin-longsword' becomes 'longsword'
    it('when the later group goes', async () => {
      const [a, b] = [goblinA(), goblinB()]
      const [monsters] = await prepareMonsters([a, b])
      monsters.goblin.weapons['goblin-longsword'].useButtonValue = ''
      const [kept] = await prepareMonsters([a], true, monsters)
      expect(kept.goblin.weapons.longsword.useButtonValue).toBe('')
    })

    // 'goblin~2' becomes 'goblin', and its weapons are keyed by item id
    it('when the earlier group goes', async () => {
      const [a, b] = [goblinA(), goblinB()]
      const [monsters] = await prepareMonsters([a, b])
      monsters['goblin~2'].weapons['goblin~2-longsword'].useButtonValue = ''
      monsters['goblin~2'].weapons.handaxe.useButtonValue = 'checked'
      const [kept] = await prepareMonsters([b], true, monsters)
      expect(kept.goblin.weapons.longsword.useButtonValue).toBe('')
      expect(kept.goblin.weapons.handaxe.useButtonValue).toBe('checked')
    })

    // a world actor group, e.g. a saved mob's group whose tokens were deleted, has no
    // tokens to find its previous entry by; the old 'goblin' is the token group's
    it('when an earlier token group goes, for a group without tokens', async () => {
      const [b, world] = [goblinB(), actor('Goblin', [weapon('Longsword', '1d8')])]
      const [monsters] = await prepareMonsters([b, world])
      monsters['goblin~2'].weapons['goblin~2-longsword'].useButtonValue = ''
      const [kept] = await prepareMonsters([world], true, monsters)
      expect(kept.goblin.weapons.longsword.useButtonValue).toBe('')
    })
  })

  describe('with splitMobsByWeapons off', () => {
    beforeEach(() => {
      settings.splitMobsByWeapons = false
    })

    // as before tokens were split: one monster per actor id listing every token's
    // weapons, each counted by the tokens that have it; but only one pre-check
    it('groups same-id actors into one monster with all their weapons', async () => {
      const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
      const goblinB = actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6')])
      const [monsters, weapons, availableAttacks] = await prepareMonsters([goblinA, goblinB, goblinA])
      expect(Object.keys(monsters)).toEqual(['goblin'])
      expect(monsters.goblin.amount).toBe(3)
      expect(availableAttacks).toEqual({ scimitar: 3, handaxe: 1 })
      expect(weapons.scimitar).toBe(goblinA.items.contents[0])
      expect(monsters.goblin.weapons.scimitar.useButtonValue).toBe('checked')
      expect(monsters.goblin.weapons.handaxe.useButtonValue).toBe('')
    })

    it('keys and compares actors by id alone', () => {
      const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
      const goblinB = actor('Goblin', [weapon('Handaxe', '1d6')])
      expect(getMonsterKeys([goblinA, goblinB])).toEqual(['goblin', 'goblin'])
      expect(findMonsterActors([goblinA, goblinB], 'goblin')).toEqual([goblinA, goblinB])
      expect(isSameMonster(goblinA, goblinB)).toBe(true)
      expect(isSameMonster(goblinA, actor('Ogre', [weapon('Scimitar', '1d6 + 2')]))).toBe(false)
    })
  })
})

describe('getTokensToRelease', () => {
  const [a1, a2] = [{ id: 'goblin' }, { id: 'goblin' }]
  const [t1, t2, t3] = [{ id: 't1', actor: a1 }, { id: 't2', actor: a2 }, { id: 't3', actor: { id: 'goblin' } }]

  it('releases the tokens of the removed actors', () => {
    expect(getTokensToRelease([t1, t2, t3], [a1, a2, t3.actor], 1)).toEqual([t3, t2])
  })

  // raising the count past the selected tokens adds copies of the first actor
  it('keeps the first token when a copy of its actor is removed', () => {
    expect(getTokensToRelease([t1, t2], [a1, a2, a1], 1)).toEqual([t2])
  })

  // e.g. world actors added by the count, which have no token
  it('releases the last tokens when the removed actors have none', () => {
    expect(getTokensToRelease([t1, t2], [a1, a2, { id: 'goblin' }, { id: 'goblin' }], 1)).toEqual([t2])
  })

  it('releases nothing while no more tokens are selected than the count', () => {
    expect(getTokensToRelease([t1], [a1, a2, a1], 2)).toEqual([])
    expect(getTokensToRelease([], [a1], 0)).toEqual([])
  })

  it('releases every token at 0', () => {
    expect(getTokensToRelease([t1, t2], [a1, a2], 0)).toEqual([t2, t1])
  })
})

describe('getTokensToReselect', () => {
  it('selects back one token per actor added', () => {
    expect(getTokensToReselect(2, 2, 4)).toBe(2)
  })

  // a saved mob of 5 with 2 tokens selected: raising to 6 adds one actor, so one token at most
  it('selects back no more tokens than the actors added', () => {
    expect(getTokensToReselect(2, 5, 6)).toBe(1)
  })

  it('selects back no more tokens than it takes for one per actor', () => {
    expect(getTokensToReselect(3, 2, 4)).toBe(1)
    expect(getTokensToReselect(4, 2, 4)).toBe(0)
  })

  it('never asks for a negative number', () => {
    expect(getTokensToReselect(5, 2, 3)).toBe(0)
  })
})
