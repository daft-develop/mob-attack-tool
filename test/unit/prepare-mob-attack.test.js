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
    'mob-attack-tool.askRollType': false,
  }
  game.settings = { get: (scope, key) => settings[`${scope}.${key}`], set: vi.fn() }
  game.mobAttackTool = undefined
})

describe('prepareMobAttack with a saved mob loaded', () => {
  it('uses the actor list it is given and the saved mob\'s token count', async () => {
    const goblin = { id: 'goblin', name: 'Goblin', img: 'goblin.png', items: { contents: [] } }
    const html = { find: () => [] }
    const data = await prepareMobAttack(html, [], {}, {}, [], 12, 0, {}, [goblin, goblin])
    expect(data.numSelected).toBe(2)
    expect(data.monsters.goblin.amount).toBe(2)
  })
})

describe('prepareMobAttack reads the form by weapon key', () => {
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
  // the dialog's form: field name -> { checked, value }
  const form = fields => ({ find: selector => [fields[selector.match(/name="(.*)"/)[1]] ?? { checked: false, value: '' }] })

  beforeEach(() => {
    settings['mob-attack-tool.hiddenChangedMob'] = false
    game.i18n = { localize: key => key }
  })

  it('keeps the weapons of two token groups with the same item id apart', async () => {
    const weapons = {
      'goblin-scimitar': item('scimitar', 'Scimitar', 'goblin'),
      'goblin~2-scimitar': item('scimitar', 'Scimitar', 'goblin'),
    }
    const html = form({
      'weapons.goblin-scimitar.use': { checked: true },
      'weapons.goblin-scimitar.numAttack': { value: '1' },
      'weapons.goblin~2-scimitar.use': { checked: true },
      'weapons.goblin~2-scimitar.numAttack': { value: '2' },
    })
    const data = await prepareMobAttack(html, [], weapons, { 'goblin-scimitar': 3, 'goblin~2-scimitar': 1 }, [], 12, 4, {})
    expect(data.attacks).toEqual({
      'goblin-scimitar': [{ targetId: null, targetNumAttacks: 3 }],
      'goblin~2-scimitar': [{ targetId: null, targetNumAttacks: 2 }],
    })
    expect(data.weaponLocators.map(l => l.weaponID)).toEqual(['goblin-scimitar', 'goblin~2-scimitar'])
  })

  it('adds the token to a token actor\'s locators', async () => {
    const scimitar = item('scimitar', 'Scimitar', 'goblin')
    Object.assign(scimitar.actor, { isToken: true, token: { id: 'token-b' } })
    const html = form({ 'weapons.scimitar.use': { checked: true }, 'weapons.scimitar.numAttack': { value: '1' } })
    const data = await prepareMobAttack(html, [], { scimitar }, { scimitar: 1 }, [], 12, 1, {})
    expect(data.weaponLocators).toEqual([{ actorID: 'goblin', weaponName: 'Scimitar', weaponID: 'scimitar', tokenId: 'token-b' }])
  })

  it('counts a target\'s attacks by weapon key, and gives each checked entry one locator', async () => {
    const weapons = { longsword: item('longsword', 'Longsword', 'knight', true) }
    const html = form({ 'weapons.longsword.use': { checked: true }, 'weapons.longsword (Versatile).use': { checked: true } })
    const targets = [{ targetId: 't1', weapons: [{ weaponId: 'longsword' }, { weaponId: 'longsword' }, { weaponId: 'other' }] }]
    const data = await prepareMobAttack(html, [], weapons, { longsword: 1 }, targets, 12, 1, {})
    expect(data.attacks).toEqual({
      'longsword': [{ targetId: 't1', targetNumAttacks: 2 }],
      'longsword (Versatile)': [{ targetId: 't1', targetNumAttacks: 2 }],
    })
    expect(data.weaponLocators).toEqual([
      { actorID: 'knight', weaponName: 'Longsword', weaponID: 'longsword' },
      { actorID: 'knight', weaponName: 'Longsword', weaponID: 'longsword (Versatile)' },
    ])
  })
})
