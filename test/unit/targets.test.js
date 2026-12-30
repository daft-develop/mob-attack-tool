import { describe, it, expect, vi, beforeEach } from 'vitest'
import { findLocatedWeapon, getSelectedTokenIds, getSelectedTokens, getTargetData, isMonsterToken, selectTokens } from '../../scripts/foundry/targets.js'
import { prepareMobAttack, prepareMonsters } from '../../scripts/ui/dialog/dialog-context.js'
import { sumCheckedAttacks } from '../../scripts/core/attack-totals.js'
import { actor, installMocks, weapon } from './support/dnd5e-mocks.js'

const makeToken = (id, actorId) => ({
  id,
  document: { uuid: `Scene.s.Token.${id}` },
  actor: { id: actorId },
  control: vi.fn(),
})

describe('selectTokens', () => {
  let tokens

  beforeEach(() => {
    tokens = { t1: makeToken('t1', 'a1'), t2: makeToken('t2', 'a2') }
    globalThis.canvas = { tokens: { releaseAll: vi.fn(), get: id => tokens[id] } }
  })

  it('releases all tokens, then adds each given token to the selection', () => {
    selectTokens(['t1', 't2'])
    expect(canvas.tokens.releaseAll).toHaveBeenCalledOnce()
    expect(tokens.t1.control).toHaveBeenCalledWith({ releaseOthers: false })
    expect(tokens.t2.control).toHaveBeenCalledWith({ releaseOthers: false })
  })

  it('skips tokens that are no longer on the scene', () => {
    expect(() => selectTokens(['deleted', 't2'])).not.toThrow()
    expect(tokens.t2.control).toHaveBeenCalledOnce()
  })
})

describe('getSelectedTokenIds', () => {
  it('describes each controlled token', () => {
    globalThis.canvas = { tokens: { controlled: [makeToken('t1', 'a1'), makeToken('t2', 'a2')] } }
    expect(getSelectedTokenIds()).toEqual([
      { tokenId: 't1', tokenUuid: 'Scene.s.Token.t1', actorId: 'a1' },
      { tokenId: 't2', tokenUuid: 'Scene.s.Token.t2', actorId: 'a2' },
    ])
  })

  it('returns an empty list when nothing is selected', () => {
    globalThis.canvas = { tokens: { controlled: [] } }
    expect(getSelectedTokenIds()).toEqual([])
  })

  it('leaves out a token whose actor was deleted', () => {
    const orphan = { ...makeToken('t2'), actor: null }
    globalThis.canvas = { tokens: { controlled: [makeToken('t1', 'a1'), orphan] } }
    expect(getSelectedTokenIds()).toEqual([{ tokenId: 't1', tokenUuid: 'Scene.s.Token.t1', actorId: 'a1' }])
  })
})

describe('getSelectedTokens', () => {
  it('returns the selected tokens that have an actor', () => {
    const t1 = makeToken('t1', 'a1')
    globalThis.canvas = { tokens: { controlled: [t1, { ...makeToken('t2'), actor: null }] } }
    expect(getSelectedTokens()).toEqual([t1])
  })
})

describe('findLocatedWeapon', () => {
  // stand-in for an actor's item collection: items.get by id, items.getName by name
  const itemsOf = items => ({ get: id => items.find(i => i.id === id), getName: name => items.find(i => i.name === name) })
  const actorWith = (id, ...names) => ({ id, items: itemsOf(names.map(name => ({ id: `${id}-${name}`, name }))) })
  const worldActors = actors => ({ get: id => actors.find(a => a.id === id) })

  it('finds a weapon renamed on an unlinked token, which the world actor does not have', () => {
    const worldGoblin = actorWith('goblin', 'Club')
    const tokenGoblin = actorWith('goblin', 'Club "Big Stick"')
    const weapon = findLocatedWeapon({ actorID: 'goblin', weaponName: 'Club "Big Stick"' }, [{ actor: tokenGoblin }], worldActors([worldGoblin]))
    expect(weapon).toEqual({ id: 'goblin-Club "Big Stick"', name: 'Club "Big Stick"' })
  })

  it('prefers the selected token’s item over the world actor’s', () => {
    const tokenGoblin = actorWith('goblin', 'Scimitar')
    const weapon = findLocatedWeapon({ actorID: 'goblin', weaponName: 'Scimitar' }, [{ actor: tokenGoblin }], worldActors([actorWith('goblin', 'Scimitar')]))
    expect(weapon).toBe(tokenGoblin.items.getName('Scimitar'))
  })

  it('prefers the selected token the macro was exported from, e.g. a token group with an edited item', () => {
    const goblinA = actorWith('goblin', 'Scimitar')
    const goblinB = { id: 'goblin', items: { get: () => undefined, getName: name => ({ id: 'edited', name }) } }
    const tokens = [{ id: 'a', actor: goblinA }, { id: 'b', actor: goblinB }]
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Scimitar', tokenId: 'b' }, tokens, worldActors([])).id).toBe('edited')
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Scimitar', tokenId: 'gone' }, tokens, worldActors([])).id).toBe('goblin-Scimitar')
  })

  // 16.8.2: group 1 is T1 and T2 with a plain scimitar, group 2 is T3 with it edited; the
  // macro was exported from T1, which is gone, and T3 and T2 are selected
  it('prefers any selected token of the exported token group over another group\'s', () => {
    const plain = actorWith('goblin', 'Scimitar')
    const edited = { id: 'goblin', items: { get: id => (id === 'goblin-Scimitar' ? { id: 'edited', name: 'Scimitar' } : undefined), getName: name => ({ id: 'edited', name }) } }
    const tokens = [{ id: 't3', actor: edited }, { id: 't2', actor: plain }]
    const locator = { actorID: 'goblin', weaponName: 'Scimitar', itemId: 'goblin-Scimitar', tokenId: 't1', tokenIds: ['t1', 't2'] }
    expect(findLocatedWeapon(locator, tokens, worldActors([])).id).toBe('goblin-Scimitar')
    // an older macro, with tokenId alone, still takes the first selected token
    expect(findLocatedWeapon({ ...locator, tokenIds: undefined }, tokens, worldActors([])).id).toBe('edited')
  })

  it('ignores selected tokens of other actors', () => {
    const weapon = findLocatedWeapon({ actorID: 'goblin', weaponName: 'Club' }, [{ actor: actorWith('ogre', 'Club') }], worldActors([actorWith('goblin', 'Club')]))
    expect(weapon.id).toBe('goblin-Club')
  })

  it('falls back to the world actor when no matching token is selected', () => {
    const weapon = findLocatedWeapon({ actorID: 'goblin', weaponName: 'Club' }, [], worldActors([actorWith('goblin', 'Club')]))
    expect(weapon.id).toBe('goblin-Club')
  })

  it('returns undefined when neither the tokens nor the world actor have it', () => {
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Club' }, [{ actor: null }], worldActors([]))).toBeUndefined()
  })

  it('finds a weapon renamed since the export by its item id, on a token or the world actor', () => {
    const renamed = { id: 'w1', name: 'Rusty Scimitar' }
    const goblin = { id: 'goblin', items: itemsOf([renamed]) }
    const locator = { actorID: 'goblin', weaponName: 'Scimitar', weaponID: 'w1', itemId: 'w1' }
    expect(findLocatedWeapon(locator, [{ actor: goblin }], worldActors([]))).toBe(renamed)
    expect(findLocatedWeapon(locator, [], worldActors([goblin]))).toBe(renamed)
  })

  it('prefers an item id match on any selected token to a name match', () => {
    const sameName = { id: 'other', name: 'Scimitar' }
    const exported = { id: 'w1', name: 'Scimitar' }
    const tokens = [{ actor: { id: 'goblin', items: itemsOf([sameName]) } }, { actor: { id: 'goblin', items: itemsOf([exported]) } }]
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Scimitar', itemId: 'w1' }, tokens, worldActors([]))).toBe(exported)
  })

  it('prefers a name match on a selected token to an item id match on the world actor', () => {
    // e.g. a weapon each token got on its own, with its own id
    const tokenItem = { id: 'token-own', name: 'Scimitar' }
    const worldItem = { id: 'w1', name: 'Scimitar' }
    const weapon = findLocatedWeapon({ actorID: 'goblin', weaponName: 'Scimitar', itemId: 'w1' },
      [{ actor: { id: 'goblin', items: itemsOf([tokenItem]) } }], worldActors([{ id: 'goblin', items: itemsOf([worldItem]) }]))
    expect(weapon).toBe(tokenItem)
  })

  it('reads the item id of a 0.19.0 macro from its weaponID, without the versatile suffix', () => {
    const renamed = { id: 'w1', name: 'Rusty Longsword' }
    const goblin = { id: 'goblin', items: itemsOf([renamed]) }
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Longsword', weaponID: 'w1' }, [{ actor: goblin }], worldActors([]))).toBe(renamed)
    // the suffix is in the exporting client's language
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Longsword', weaponID: 'w1 (Polyvalente)' }, [{ actor: goblin }], worldActors([]))).toBe(renamed)
  })

  it('finds a weapon keyed by monster by its name when the locator has no item id', () => {
    const scimitar = { id: 'w1', name: 'Scimitar' }
    const goblin = { id: 'goblin', items: itemsOf([scimitar]) }
    expect(findLocatedWeapon({ actorID: 'goblin', weaponName: 'Scimitar', weaponID: 'goblin~2-w1' }, [{ actor: goblin }], worldActors([]))).toBe(scimitar)
  })
})

describe('isMonsterToken', () => {
  // two unlinked tokens of one actor: the second has an extra weapon, so it is a token group of its own
  const plain = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
  const armed = actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6 + 2')])
  let settings

  beforeEach(() => {
    settings = installMocks()
    globalThis.canvas = { tokens: { get: id => ({ t1: { actor: plain }, t2: { actor: armed }, t3: { actor: null } })[id] } }
  })

  it('tells a token group\'s tokens from another group\'s of the same actor', () => {
    expect(isMonsterToken({ tokenId: 't2' }, armed)).toBe(true)
    expect(isMonsterToken({ tokenId: 't1' }, armed)).toBe(false)
  })

  it('matches every token of the actor with splitMobsByWeapons off', () => {
    settings.splitMobsByWeapons = false
    expect(isMonsterToken({ tokenId: 't1' }, armed)).toBe(true)
  })

  it('is false for a token that is gone or has no actor', () => {
    expect(isMonsterToken({ tokenId: 'gone' }, plain)).toBe(false)
    expect(isMonsterToken({ tokenId: 't3' }, plain)).toBe(false)
  })
})

describe('getTargetData with splitMobsByWeapons off', () => {
  // 5 goblins with a scimitar and a shortbow, and 5 unlinked tokens of the same actor
  // whose shortbow was removed on the token: one monster of 10 goblins
  const goblins = () => [
    ...Array.from({ length: 5 }, () => actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Shortbow', '1d6 + 2')])),
    ...Array.from({ length: 5 }, () => actor('Goblin', [weapon('Scimitar', '1d6 + 2')])),
  ]
  const checkBoth = (monsters) => {
    monsters.goblin.weapons.scimitar.useButtonValue = 'checked'
    monsters.goblin.weapons.shortbow.useButtonValue = 'checked'
  }

  beforeEach(() => {
    const settings = installMocks()
    settings.splitMobsByWeapons = false
    settings.savedArmorClassMod = 0
    game.user = { isGM: true }
    game.modules = { get: () => undefined }
    globalThis.foundry.helpers = { media: { VideoHelper: { hasVideoExtension: () => false } } }
    const target = { id: 'target', isTargeted: true, name: 'Target', document: { texture: { src: 'target.png' } }, actor: { system: { attributes: { ac: { value: 12 } } } } }
    globalThis.canvas = { tokens: { placeables: [target] } }
  })

  it('gives a target one attack per goblin that has the weapon', async () => {
    const [monsters, weapons, availableAttacks] = await prepareMonsters(goblins())
    expect(monsters.goblin.amount).toBe(10)
    expect(availableAttacks).toEqual({ scimitar: 10, shortbow: 5 })
    checkBoth(monsters)

    const targets = await getTargetData(monsters)
    const count = key => targets[0].weapons.filter(w => w.key === key).length
    expect(count('shortbow')).toBe(5)
    expect(count('scimitar')).toBe(10)

    // and the attacks rolled from it
    const data = await prepareMobAttack([], weapons, availableAttacks, targets, 12, 10, monsters)
    expect(data.attacks).toEqual({
      scimitar: [{ targetId: 'target', targetNumAttacks: 10 }],
      shortbow: [{ targetId: 'target', targetNumAttacks: 5 }],
    })
  })

  it('rolls the same counts without a target', async () => {
    const [monsters, weapons, availableAttacks] = await prepareMonsters(goblins())
    checkBoth(monsters)
    const data = await prepareMobAttack([], weapons, availableAttacks, [], 12, 10, monsters)
    expect(data.attacks).toEqual({
      scimitar: [{ targetId: null, targetNumAttacks: 10 }],
      shortbow: [{ targetId: null, targetNumAttacks: 5 }],
    })
  })

  // the dialog's total attacks line
  it('totals the dialog\'s attacks by the goblins that have each weapon', async () => {
    const [monsters] = await prepareMonsters(goblins())
    checkBoth(monsters)
    expect(sumCheckedAttacks(monsters).numAttacks).toBe(15)
  })
})
