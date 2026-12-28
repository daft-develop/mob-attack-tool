import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prepareMobAttack } from '../../scripts/ui/dialog/dialog-context.js'

// With a saved mob loaded, the attack uses the dialog's actors and the
// saved mob's token count (11.1 / f0a9ea6)
let settings

beforeEach(() => {
  settings = {
    'mob-attack-tool.hiddenChangedMob': true,
    'mob-attack-tool.hiddenMobName': 'Goblins',
    'mob-attack-tool.hiddenMobList': { Goblins: { mobName: 'Goblins', numSelected: 2 } },
    'mob-attack-tool.showMultiattackDescription': false,
    'mob-attack-tool.autoDetectMultiattacks': 0,
    'mob-attack-tool.splitMobsByWeapons': true,
    'mob-attack-tool.askRollType': false,
  }
  game.settings = { get: (scope, key) => settings[`${scope}.${key}`], set: vi.fn() }
  game.mobAttackTool = undefined
})

describe('prepareMobAttack with a saved mob loaded', () => {
  it('uses the actor list it is given and the saved mob\'s token count', async () => {
    const goblin = { id: 'goblin', name: 'Goblin', img: 'goblin.png', items: { contents: [] } }
    const data = await prepareMobAttack([], {}, {}, [], 12, 0, {}, [goblin, goblin])
    expect(data.numSelected).toBe(2)
  })

  // an exported macro assigns targets from these monsters' checkboxes and counts
  it('keeps the dialog\'s monsters, with their checkboxes and counts', async () => {
    const goblin = { id: 'goblin', name: 'Goblin', img: 'goblin.png', items: { contents: [] } }
    const monsters = { goblin: { amount: 2, weapons: { shortbow: { useButtonValue: 'checked', numAttack: 3 } } } }
    const data = await prepareMobAttack([], {}, {}, [], 12, 0, monsters, [goblin, goblin])
    expect(data.monsters).toBe(monsters)
  })
})

describe('prepareMobAttack reads the dialog\'s weapon entries by weapon key', () => {
  // an item with one attack activity, versatile or not
  const item = (id, name, actorId, versatile = false) => ({
    id,
    name,
    actor: { id: actorId },
    system: {
      activities: { getByType: () => [{ damage: { parts: [] }, rollDamage() {} }] },
      properties: new Set(versatile ? ['ver'] : []),
      damage: {
        base: { number: 1, steppedDenomination: () => 10 },
        versatile: { clone() { return { formula: '1d10' } } },
      },
    },
  })
  // a weapon entry as prepareMonsters makes it and the dialog's form updates it
  const entry = (use, numAttack = 1) => ({ useButtonValue: use ? 'checked' : '', numAttack })

  beforeEach(() => {
    settings['mob-attack-tool.hiddenChangedMob'] = false
    game.i18n = { localize: key => key }
  })

  it('keeps the weapons of two token groups with the same item id apart', async () => {
    const weapons = {
      'goblin-scimitar': item('scimitar', 'Scimitar', 'goblin'),
      'goblin~2-scimitar': item('scimitar', 'Scimitar', 'goblin'),
    }
    const monsters = {
      'goblin': { weapons: { 'goblin-scimitar': entry(true, 1) } },
      'goblin~2': { weapons: { 'goblin~2-scimitar': entry(true, 2) } },
    }
    const data = await prepareMobAttack([], weapons, { 'goblin-scimitar': 3, 'goblin~2-scimitar': 1 }, [], 12, 4, monsters)
    expect(data.attacks).toEqual({
      'goblin-scimitar': [{ targetId: null, targetNumAttacks: 3 }],
      'goblin~2-scimitar': [{ targetId: null, targetNumAttacks: 2 }],
    })
    expect(data.weaponLocators.map(l => l.weaponID)).toEqual(['goblin-scimitar', 'goblin~2-scimitar'])
    // the key is the dialog's; the macro finds the item by its own id
    expect(data.weaponLocators.map(l => l.itemId)).toEqual(['scimitar', 'scimitar'])
  })

  it('leaves out unchecked weapons, and counts an emptied number of attacks as none', async () => {
    const weapons = { scimitar: item('scimitar', 'Scimitar', 'goblin'), shortbow: item('shortbow', 'Shortbow', 'goblin'), dagger: item('dagger', 'Dagger', 'goblin') }
    // FormDataExtended reads an empty number input as null; the input's own value is a string
    const monsters = { goblin: { weapons: { scimitar: entry(true, '2'), shortbow: entry(false), dagger: entry(true, null) } } }
    const data = await prepareMobAttack([], weapons, { scimitar: 1, shortbow: 1, dagger: 1 }, [], 12, 1, monsters)
    expect(data.attacks).toEqual({
      scimitar: [{ targetId: null, targetNumAttacks: 2 }],
      dagger: [{ targetId: null, targetNumAttacks: 0 }],
    })
  })

  it('adds the token to a token actor\'s locators', async () => {
    const scimitar = item('scimitar', 'Scimitar', 'goblin')
    Object.assign(scimitar.actor, { isToken: true, token: { id: 'token-b' } })
    const monsters = { goblin: { weapons: { scimitar: entry(true) } } }
    const data = await prepareMobAttack([], { scimitar }, { scimitar: 1 }, [], 12, 1, monsters)
    expect(data.weaponLocators).toEqual([{ actorID: 'goblin', weaponName: 'Scimitar', weaponID: 'scimitar', itemId: 'scimitar', tokenId: 'token-b' }])
  })

  it('adds the token group\'s tokens to its locators', async () => {
    const scimitar = item('scimitar', 'Scimitar', 'goblin')
    Object.assign(scimitar.actor, { isToken: true, token: { id: 'token-a' } })
    const monsters = { goblin: { tokenIds: ['token-a', 'token-b'], weapons: { scimitar: entry(true) } } }
    const data = await prepareMobAttack([], { scimitar }, { scimitar: 1 }, [], 12, 1, monsters)
    expect(data.weaponLocators[0]).toMatchObject({ tokenId: 'token-a', tokenIds: ['token-a', 'token-b'] })
  })

  // a target's entries are copies of the dialog's, one per attack (see getTargetData)
  it('counts a target\'s attacks by entry, and gives each checked entry one locator', async () => {
    const weapons = { longsword: item('longsword', 'Longsword', 'knight', true) }
    const monsters = { knight: { weapons: { 'longsword': entry(true), 'longsword (Versatile)': entry(true) } } }
    const normal = { key: 'longsword', weaponId: 'longsword' }
    const versatile = { key: 'longsword (Versatile)', weaponId: 'longsword' }
    const targets = [{ targetId: 't1', weapons: [normal, normal, versatile, { key: 'other', weaponId: 'other' }] }]
    const data = await prepareMobAttack([], weapons, { longsword: 1 }, targets, 12, 1, monsters)
    expect(data.attacks).toEqual({
      'longsword': [{ targetId: 't1', targetNumAttacks: 2 }],
      'longsword (Versatile)': [{ targetId: 't1', targetNumAttacks: 1 }],
    })
    expect(data.weaponLocators).toEqual([
      { actorID: 'knight', weaponName: 'Longsword', weaponID: 'longsword', itemId: 'longsword' },
      { actorID: 'knight', weaponName: 'Longsword', weaponID: 'longsword (Versatile)', itemId: 'longsword' },
    ])
  })
})

describe('prepareMobAttack with the askRollType setting', () => {
  beforeEach(() => {
    settings['mob-attack-tool.hiddenChangedMob'] = false
    settings['mob-attack-tool.askRollType'] = true
    settings['mob-attack-tool.rollTypeValue'] = 50
  })

  it.each([
    ['advantage', { withAdvantage: true, withDisadvantage: false, rollTypeValue: 50, rollTypeMessage: ' + 50 [adv]' }],
    ['disadvantage', { withAdvantage: false, withDisadvantage: true, rollTypeValue: -50, rollTypeMessage: ' - 50 [disadv]' }],
    ['normal', { withAdvantage: false, withDisadvantage: false, rollTypeValue: 0, rollTypeMessage: '' }],
  ])('uses the %s roll type it is given', async (rollType, expected) => {
    const data = await prepareMobAttack([], {}, {}, [], 12, 1, {}, [], rollType)
    expect(data).toMatchObject(expected)
  })

  it('rolls normally without a roll type', async () => {
    const data = await prepareMobAttack([], {}, {}, [], 12, 1, {})
    expect(data).toMatchObject({ withAdvantage: false, withDisadvantage: false, rollTypeValue: 0 })
  })
})
