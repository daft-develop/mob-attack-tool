import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { callMidiMacro, callOnUseMacroForHits, getMidiItemData, isMidiQolEnabled, runDamageOnlyWorkflow, waitForMidiRollComplete } from '../../scripts/integrations/midi-qol.js'

let settings
let moduleActive

beforeEach(() => {
  moduleActive = true
  settings = { enableMidi: true, enableMidiOnUseMacro: true, dontSendItemCardUuid: false }
  game.modules = { get: id => (id === 'midi-qol' && moduleActive !== undefined ? { active: moduleActive } : undefined) }
  game.settings = { get: (scope, key) => settings[key] }
})

describe('isMidiQolEnabled', () => {
  it('needs the module active and the setting on', () => {
    expect(isMidiQolEnabled()).toBe(true)
    settings.enableMidi = false
    expect(isMidiQolEnabled()).toBe(false)
  })

  it('is false when the module is not installed', () => {
    moduleActive = undefined
    expect(isMidiQolEnabled()).toBe(false)
  })
})

describe('midi-qol item data', () => {
  it('blanks the description and keeps the rest of the source data', () => {
    const weapon = { toObject: () => ({
      name: 'Scimitar',
      system: {
        activities: { attack: { type: 'attack' } },
        description: { value: '<p>[[/attack extended]] Hit: 5 slashing</p>', chat: '<p>Slash.</p>' },
      },
    }) }
    const itemData = getMidiItemData(weapon)
    expect(itemData.system.description).toEqual({ value: '', chat: '' })
    // midi-qol replaces the activities itself
    expect(itemData.system.activities).toEqual({ attack: { type: 'attack' } })
  })

  it('handles item data with no description', () => {
    expect(getMidiItemData({ toObject: () => ({ name: 'Claw', system: {} }) })).toEqual({ name: 'Claw', system: {} })
  })
})

describe('runDamageOnlyWorkflow', () => {
  const source = () => ({ name: 'Scimitar', system: { description: { value: '<p>Slash.</p>', chat: '' } } })
  const weapon = { actor: { name: 'Goblin' }, toObject: source }
  const roll = { total: 9 }

  beforeEach(() => {
    globalThis.MidiQOL = { DamageOnlyWorkflow: vi.fn(function (...args) {
      this.args = args
    }) }
  })

  it('applies the roll to the target with the flavor and the weapon\'s item data', async () => {
    const target = { id: 'target' }
    const workflow = await runDamageOnlyWorkflow(weapon, roll, 'slashing', target, 'Scimitar - Damage Roll')
    expect(workflow.args).toEqual([weapon.actor, target, 9, 'slashing', [target], roll, {
      flavor: 'Scimitar - Damage Roll',
      itemData: { name: 'Scimitar', system: { description: { value: '', chat: '' } } },
      itemCardUuid: 'new',
    }])
  })

  it('passes no target when there is none', async () => {
    const workflow = await runDamageOnlyWorkflow(weapon, roll, 'slashing', undefined, 'flavor')
    expect(workflow.args[1]).toBeUndefined()
    expect(workflow.args[4]).toEqual([])
  })
})

describe('waitForMidiRollComplete', () => {
  let onComplete

  beforeEach(() => {
    vi.useFakeTimers()
    globalThis.Hooks = {
      once: vi.fn((name, fn) => {
        onComplete = fn
      }),
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves soon after midi-qol signals RollComplete', async () => {
    let done = false
    waitForMidiRollComplete(4000).then(() => {
      done = true
    })
    expect(Hooks.once).toHaveBeenCalledWith('midi-qol.RollComplete', expect.any(Function))
    await vi.advanceTimersByTimeAsync(300)
    expect(done).toBe(false)
    onComplete()
    await vi.advanceTimersByTimeAsync(100)
    expect(done).toBe(true)
  })

  it('gives up after the timeout', async () => {
    let done = false
    waitForMidiRollComplete(1000).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(900)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(done).toBe(true)
  })
})

describe('callOnUseMacroForHits', () => {
  let executed
  const actor = { uuid: 'Actor.goblin', flags: {}, getRollData: () => ({ str: 1 }) }
  const weapon = { id: 'w1', name: 'Scimitar', actor, flags: { 'midi-qol': { onUseMacroName: 'Shove' } }, toObject: () => ({ name: 'Scimitar' }) }
  const workflow = { tokenId: 'wf', tokenUuid: 'wf-uuid', damageRollHTML: '<div>', itemCardUuid: 'card', uuid: 'wf.uuid' }
  const hits = overrides => ({
    data: { withAdvantage: true, withDisadvantage: false },
    targetToken: { id: 'target' },
    damageRoll: { total: 12 },
    damageTypes: ['Slashing'],
    isVersatile: false,
    numHitAttacks: 3,
    tokenAttackList: [{ tokenId: 'a', tokenUuid: 'A' }, { tokenId: 'b', tokenUuid: 'B' }],
    attackRoll: { total: 17 },
    attackTotal: 17,
    isCritical: true,
    ...overrides,
  })

  beforeEach(() => {
    vi.useFakeTimers()
    executed = []
    game.macros = { getName: name => (name === 'Shove' ? { execute: data => executed.push({ ...data }) } : undefined) }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const run = async (overrides, weaponData = weapon) => {
    const promise = callOnUseMacroForHits(weaponData, workflow, hits(overrides))
    await vi.runAllTimersAsync()
    await promise
  }

  it('runs the macro once per hit, from the token that made each hit', async () => {
    await run()
    expect(executed.map(d => d.tokenId)).toEqual(['a', 'b', 'b'])
    expect(executed.map(d => d.tokenUuid)).toEqual(['A', 'B', 'B'])
  })

  it('passes the hit details to the macro', async () => {
    await run()
    expect(executed[0]).toMatchObject({
      actorUuid: 'Actor.goblin',
      targets: [{ id: 'target' }],
      hitTargets: [{ id: 'target' }],
      attackTotal: 17,
      isCritical: true,
      damageTotal: 12,
      itemCardUuid: 'card',
      otherDamageList: [{ damage: 12, type: 'Slashing' }],
      advantage: true,
      disadvantage: false,
      tag: 'OnUse',
    })
  })

  it('withholds the item card uuid when the setting asks to', async () => {
    settings.dontSendItemCardUuid = true
    await run()
    expect(executed[0].itemCardUuid).toBeNull()
  })

  it('does nothing when On Use macros are disabled or the weapon has none', async () => {
    settings.enableMidiOnUseMacro = false
    await run()
    settings.enableMidiOnUseMacro = true
    await run({}, { actor, flags: {} })
    expect(executed).toEqual([])
  })
})

describe('callMidiMacro', () => {
  const actor = { name: 'Goblin', items: { find: () => undefined } }

  function weapon(macroName, flags = {}) {
    return {
      id: 'w1',
      name: 'Scimitar',
      uuid: 'Item.w1',
      flags: { 'midi-qol': { onUseMacroName: macroName }, ...flags },
      toObject: () => ({}),
    }
  }

  beforeEach(() => {
    globalThis.ui = { notifications: { error: vi.fn() } }
    globalThis.canvas = { tokens: { get: () => undefined } }
    game.user = { character: null }
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reports a throwing Item Macro instead of rejecting', async () => {
    const item = weapon('ItemMacro', { itemacro: { macro: { command: 'throw new Error("macro failed")' } } })
    await expect(callMidiMacro(item, { actor })).resolves.toEqual({})
    expect(ui.notifications.error).toHaveBeenCalledTimes(1)
  })

  it('reports a world macro whose execute rejects instead of rejecting', async () => {
    const execute = async () => {
      throw new Error('macro failed')
    }
    game.macros = { getName: () => ({ execute }) }
    await expect(callMidiMacro(weapon('Some Macro'), { actor })).resolves.toEqual({})
    expect(ui.notifications.error).toHaveBeenCalledTimes(1)
  })

  it('passes a world macro the data as args[0], as midi-qol does', async () => {
    const execute = vi.fn(async () => ({}))
    game.macros = { getName: () => ({ execute }) }
    await callMidiMacro(weapon('Some Macro'), { actor, tokenId: 'tok1' })
    const scope = execute.mock.calls[0][0]
    expect(scope.args[0]).toMatchObject({ tokenId: 'tok1', id: 'w1' })
    expect(scope.tokenId).toBe('tok1')
  })

  it('returns what a world macro resolves to', async () => {
    game.macros = { getName: () => ({ execute: async () => ({ haltEffectsApplication: true }) }) }
    await expect(callMidiMacro(weapon('Some Macro'), { actor })).resolves.toEqual({ haltEffectsApplication: true })
  })
})
