import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// With midi-qol active, a mob attack passes its hits to the weapon's On Use macro.
// The macro data's advantage/disadvantage come from the mob attack data, so the
// damage step must receive that data, not the per-attack record wrapping it.

vi.mock('../../scripts/integrations/midi-qol.js', () => ({
  isMidiQolEnabled: () => true,
  runDamageOnlyWorkflow: vi.fn(async () => ({ attackTotal: 0 })),
  callOnUseMacroForHits: vi.fn(async () => {}),
  waitForMidiRollComplete: vi.fn(async () => {}),
}))
vi.mock('../../scripts/integrations/automated-animations.js', () => ({ playAttackAnimations: vi.fn() }))
vi.mock('../../scripts/integrations/multilevel-tokens.js', () => ({ getTargetToken: t => t, getDamageTargetId: id => id }))
// a token is the weapon's monster's when it holds the weapon's own actor; isMonsterToken's
// own check (isSameMonster) is covered in targets.test.js
vi.mock('../../scripts/foundry/targets.js', () => ({ isMonsterToken: (t, actor) => canvas.tokens.get(t.tokenId)?.actor === actor }))
vi.mock('../../scripts/utils.js', () => ({
  getDamageFormulaAndType: () => [['1d6'], ['slashing'], ['slashing']],
  calcD20Needed: () => 10,
  calcAttackersNeeded: () => 2,
  calcSuccessfulAttacks: () => 2,
  sendChatMessage: vi.fn(),
  getAttackBonus: () => 4,
  getAttackData: () => ({ ability: 'none' }),
  getDamageOptions: vi.fn(),
  getDamageMessageData: vi.fn(),
  getTextFromAttackBonus: () => '+4',
}))

const { rollMobAttack } = await import('../../scripts/mobRules.js')
const { rollMobAttackIndividually } = await import('../../scripts/individualRolls.js')
const { callOnUseMacroForHits, runDamageOnlyWorkflow } = await import('../../scripts/integrations/midi-qol.js')

function mobAttackData(numAttacks) {
  return {
    withAdvantage: true,
    numSelected: 4,
    selectedTokenIds: [{ tokenId: 'tok1' }],
    targets: [{ targetId: 'target1', targetAC: 12 }],
    weapons: { w1: { name: 'Scimitar', type: 'weapon', actor: { id: 'a1', name: 'Goblin', getFlag: () => undefined }, system: { activities: { getByType: () => [{ criticalThreshold: 20 }] } } } },
    attacks: { w1: [{ targetId: 'target1', targetNumAttacks: numAttacks }] },
  }
}

beforeEach(() => {
  const settings = { 'mob-attack-tool.noResultsMessage': true }
  game.settings = { get: (scope, key) => settings[`${scope}.${key}`], set: vi.fn() }
  game.user = { isGM: false, getFlag: () => undefined }
  game.modules = { get: () => undefined }
  game.i18n = { localize: key => key, format: key => key }
  globalThis.canvas = { tokens: { get: id => ({ id, actor: { id: 'a1' } }) } }
  // Every attack roll is a natural 16 + 4
  globalThis.Roll = class {
    async evaluate() {
      return { total: 20, dice: [{ results: [{ result: 16 }] }] }
    }
  }
  globalThis.CONFIG = {
    Dice: {
      DamageRoll: class {
        terms = []
        formula = '1d6'

        alter() {
          return this
        }

        async roll() {
          return this
        }

        async evaluate() {
          return this
        }
      },
    },
  }
  foundry.applications.handlebars = { renderTemplate: async () => '' }
  foundry.dice = { terms: { Die: class {} } }
  callOnUseMacroForHits.mockClear()
  // skip the pauses between chat cards and damage rolls
  vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn) => {
    fn()
    return 0
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('On Use macro data', () => {
  it('mob rules passes the mob attack data, with its advantage flag', async () => {
    const data = mobAttackData(4)
    await rollMobAttack(data, 'mob2024')

    expect(callOnUseMacroForHits).toHaveBeenCalledTimes(1)
    const hit = callOnUseMacroForHits.mock.calls[0][2]
    expect(hit.data).toBe(data)
    expect(hit.data.withAdvantage).toBe(true)
  })

  it('individual rolls passes the mob attack data, with its advantage flag', async () => {
    const data = mobAttackData(2)
    await rollMobAttackIndividually(data)

    expect(callOnUseMacroForHits).toHaveBeenCalledTimes(1)
    const hit = callOnUseMacroForHits.mock.calls[0][2]
    expect(hit.data).toBe(data)
    expect(hit.data.withAdvantage).toBe(true)
  })
})

// three unlinked tokens of one actor; the third is a token group of its own, with a
// weapon the others don't have. Math.random is pinned to 0, so picking from every token of
// the actor would credit the first token, every time
describe('a token group\'s own weapon', () => {
  const groupActor = { id: 'a1', name: 'Goblin', getFlag: () => undefined }
  function groupData(numAttacks) {
    const data = mobAttackData(numAttacks)
    data.numSelected = 3
    data.selectedTokenIds = [{ tokenId: 'tok1' }, { tokenId: 'tok2' }, { tokenId: 'tok3' }]
    data.weapons.w1.actor = groupActor
    return data
  }
  const creditedTokens = () => callOnUseMacroForHits.mock.calls.flatMap(([, , hit]) => hit.tokenAttackList.map(t => t.tokenId))

  beforeEach(() => {
    const otherGroup = { id: 'a1', name: 'Goblin', getFlag: () => undefined }
    const actors = { tok1: otherGroup, tok2: otherGroup, tok3: groupActor }
    globalThis.canvas = { tokens: { get: id => ({ id, actor: actors[id] }) } }
    vi.spyOn(Math, 'random').mockReturnValue(0)
  })

  it('mob rules credits its hits to that group\'s token', async () => {
    await rollMobAttack(groupData(4), 'mob2024')
    expect(creditedTokens().length).toBeGreaterThan(0)
    expect(new Set(creditedTokens())).toEqual(new Set(['tok3']))
  })

  it('individual rolls credit its hits to that group\'s token', async () => {
    await rollMobAttackIndividually(groupData(2))
    expect(creditedTokens().length).toBeGreaterThan(0)
    expect(new Set(creditedTokens())).toEqual(new Set(['tok3']))
  })

  // a token's share of the attacks is rounded up: 3 attacks over 2 tokens is 2 each, so
  // every hit has a token of its own (rounded down, the third hit had none)
  it('individual rolls give every hit a token when the attacks don\'t share out evenly', async () => {
    const data = groupData(3)
    const otherGroup = canvas.tokens.get('tok1').actor
    data.weapons.w1.actor = otherGroup
    await rollMobAttackIndividually(data)
    expect(creditedTokens()).toHaveLength(3)
  })
})

describe('versatile attacks on several targets', () => {
  // the dialog's attack key for a versatile entry, with two targets
  function versatileData() {
    const data = mobAttackData(1)
    data.targets.push({ targetId: 'target2', targetAC: 12 })
    data.attacks = { 'w1 (Versatile)': [{ targetId: 'target1', targetNumAttacks: 4 }, { targetId: 'target2', targetNumAttacks: 4 }] }
    return data
  }
  const versatilePerTarget = () => callOnUseMacroForHits.mock.calls.map(([, , hit]) => [hit.targetToken.id, hit.isVersatile])

  it('mob rules rolls versatile damage on every target', async () => {
    await rollMobAttack(versatileData(), 'mob2024')
    expect(versatilePerTarget()).toEqual([['target1', true], ['target2', true]])
  })

  it('individual rolls rolls versatile damage on every target', async () => {
    await rollMobAttackIndividually(versatileData())
    expect(versatilePerTarget()).toEqual([['target1', true], ['target2', true]])
  })
})

describe('midi-qol with individual damage rolls', () => {
  // natural rolls in order: two 20s, then 16s
  let naturals
  beforeEach(() => {
    game.user.getFlag = (scope, key) => (key === 'showIndividualDamageRolls' ? true : undefined)
    naturals = [20, 20, 16]
    globalThis.Roll = class {
      async evaluate() {
        const natural = naturals.shift() ?? 16
        return { total: natural + 4, dice: [{ results: [{ result: natural }] }] }
      }
    }
    runDamageOnlyWorkflow.mockClear()
  })

  it('labels the crits\' damage cards and not the normal hit\'s', async () => {
    await rollMobAttackIndividually(mobAttackData(3))
    const flavors = runDamageOnlyWorkflow.mock.calls.map(call => call[4])
    expect(flavors.map(flavor => flavor.includes('MAT.critIncluded'))).toEqual([true, true, false])
  })

  // crit damage goes on the hits that crit, not on the first ones
  it('puts the crit damage on the hits that crit, in attack order', async () => {
    naturals = [20, 16, 20]
    await rollMobAttackIndividually(mobAttackData(3))
    const flavors = runDamageOnlyWorkflow.mock.calls.map(call => call[4])
    expect(flavors.map(flavor => flavor.includes('MAT.critIncluded'))).toEqual([true, false, true])
    const hits = callOnUseMacroForHits.mock.calls.slice(-3).map(([, , hit]) => [hit.attackTotal, hit.isCritical])
    expect(hits).toEqual([[24, true], [20, false], [24, true]])
  })

  // the damage step uses the attack rolls' crit threshold, here the activity's 19
  it('puts the crit damage on the hits that crit with a custom crit threshold', async () => {
    naturals = [19, 16, 20]
    const data = mobAttackData(3)
    data.weapons.w1.system.activities.getByType = () => [{ criticalThreshold: 19 }]
    await rollMobAttackIndividually(data)
    const flavors = runDamageOnlyWorkflow.mock.calls.map(call => call[4])
    expect(flavors.map(flavor => flavor.includes('MAT.critIncluded'))).toEqual([true, false, true])
  })

  // midi-qol doesn't run them for a damage-only workflow
  it('runs the On Use macro once per hit, with that hit\'s roll and crit', async () => {
    const data = mobAttackData(3)
    await rollMobAttackIndividually(data)
    expect(callOnUseMacroForHits).toHaveBeenCalledTimes(3)
    const hits = callOnUseMacroForHits.mock.calls.map(([, , hit]) => hit)
    expect(hits.map(hit => [hit.numHitAttacks, hit.attackTotal, hit.isCritical])).toEqual([[1, 24, true], [1, 24, true], [1, 20, false]])
    expect(hits[0].data).toBe(data)
  })
})
