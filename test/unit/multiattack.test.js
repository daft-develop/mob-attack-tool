import { describe, it, expect, beforeEach } from 'vitest'
import { flattenMultiExtraDesc, getMultiattackFromActor } from '../../scripts/multiattack.js'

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
