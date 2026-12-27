import { describe, it, expect, beforeEach } from 'vitest'
import { flattenMultiExtraDesc, getMultiattackFromActor, parseMultiattackText } from '../../scripts/multiattack.js'

/**
 * Minimal actor whose items collection supports what multiattack.js uses.
 * @param {object[]} items - Item mocks ({ name, type, system }).
 * @returns {object} Actor mock.
 */
function makeActor(items) {
  return {
    items: {
      contents: items,
      filter: fn => items.filter(fn),
      getName: name => items.find(i => i.name === name),
    },
  }
}

// a dnd5e 4.3+ simple melee weapon: system.type.value and an attack activity's actionType
const greatclub = {
  name: 'Greatclub',
  type: 'weapon',
  system: {
    type: { value: 'simpleM' },
    activities: { getByType: type => (type === 'attack' ? [{ actionType: 'mwak', damage: { parts: [{ formula: '1d8' }] } }] : []) },
  },
}
const multiattack = html => ({ name: 'Multiattack', type: 'feat', system: { description: { value: html } } })

beforeEach(() => {
  // enrichHTML is identity here; the module only relies on it returning HTML
  globalThis.foundry.applications.ux = {
    TextEditor: { implementation: { enrichHTML: async html => html } },
  }
})

describe('flattenMultiExtraDesc', () => {
  it('returns plain text with entities decoded and whitespace collapsed', async () => {
    const actor = makeActor([multiattack('<p>The ogre makes two&nbsp;attacks:\n one with its <b>club</b> &amp; one bite.</p>')])
    expect(await flattenMultiExtraDesc(actor)).toBe('The ogre makes two attacks: one with its club & one bite.')
  })

  it('reads an Extra Attack item', async () => {
    const actor = makeActor([{ name: 'Extra Attack', system: { description: { value: '<p>Attack twice.</p>' } } }])
    expect(await flattenMultiExtraDesc(actor)).toBe('Attack twice.')
  })

  it('returns an empty string when the actor has neither item', async () => {
    expect(await flattenMultiExtraDesc(makeActor([greatclub]))).toBe('')
  })
})

describe('getMultiattackFromActor', () => {
  it('counts attacks when the number is followed by a non-breaking space', async () => {
    const club = { ...greatclub }
    const actor = makeActor([club, multiattack('<p>The ogre makes two&nbsp;attacks with its greatclub.</p>')])
    club.actor = actor
    expect(getMultiattackFromActor(club, await flattenMultiExtraDesc(actor))).toEqual([2, true])
  })
})

describe('parseMultiattackText', () => {
  it('reads the opening clause and the weapon parts after it, in lower case', () => {
    expect(parseMultiattackText('The bear makes three attacks: one with its Bite and two with its claws.')).toEqual({
      main: { total: 3, kind: '', parts: [{ name: 'bite', count: 1, afterOr: false }, { name: 'claws', count: 2, afterOr: false }] },
      alternatives: [],
      substitutes: [],
    })
  })

  it('reads the kind of attacks and a weapon without a count', () => {
    expect(parseMultiattackText('The knight makes two melee attacks with its longsword.').main)
      .toEqual({ total: 2, kind: 'melee', parts: [{ name: 'longsword', count: undefined, afterOr: false }] })
  })

  it('skips a lead-in before the opening clause', () => {
    expect(parseMultiattackText('While in its hybrid form, the shifter makes two attacks with its claws.').main)
      .toEqual({ total: 2, kind: '', parts: [{ name: 'claws', count: undefined, afterOr: false }] })
  })

  it('marks weapons after an "or" and keeps a parenthetical out of the name', () => {
    expect(parseMultiattackText('The ogre makes two attacks, either with its fists (ogre form only) or its club.').main.parts).toEqual([
      { name: 'fists', count: undefined, afterOr: false },
      { name: 'club', count: undefined, afterOr: true },
    ])
  })

  it('splits off an "or uses ... twice" alternative', () => {
    const parsed = parseMultiattackText('The genie makes two sword attacks or uses its Fire Bolt twice.')
    expect(parsed.main).toEqual({ total: 2, kind: 'sword', parts: [] })
    expect(parsed.alternatives).toEqual([{ total: undefined, kind: '', parts: [{ name: 'fire bolt', count: 2, afterOr: false }] }])
  })

  it('splits off an "Or ..." sentence as an alternative', () => {
    const parsed = parseMultiattackText('The scout makes two melee attacks: two with its sword. Or the scout makes two ranged attacks with its bow.')
    expect(parsed.main).toEqual({ total: 2, kind: 'melee', parts: [{ name: 'sword', count: 2, afterOr: false }] })
    expect(parsed.alternatives).toEqual([{ total: 2, kind: 'ranged', parts: [{ name: 'bow', count: undefined, afterOr: false }] }])
  })

  it('reads a weapon that may replace an attack', () => {
    const parsed = parseMultiattackText('The fiend makes two attacks: two with its claws. It can use Fire Bolt in place of any attack.')
    expect(parsed.substitutes).toEqual(['fire bolt'])
    expect(parsed.main.parts).toEqual([{ name: 'claws', count: 2, afterOr: false }])
  })

  it('has no total without a number word before "attacks"', () => {
    expect(parseMultiattackText('The hydra makes as many bite attacks as it has heads.').main.total).toBeUndefined()
  })
})
