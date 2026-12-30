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

  it('separates paragraphs and line breaks with a space', async () => {
    const actor = makeActor([multiattack('<p>The ogre makes two attacks.</p><p>Or it makes one<br>bite.</p>')])
    expect(await flattenMultiExtraDesc(actor)).toBe('The ogre makes two attacks. Or it makes one bite.')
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

  // a homebrew Extra Attack naming the fighter, in any case, scales by fighter levels
  it.each(['Extra Attack (Fighter)', 'Extra Attack (fighter)', 'Extra Attack - FIGHTER'])('counts %s from a multiclass fighter\'s fighter levels', async (name) => {
    const club = { ...greatclub }
    const actor = {
      ...makeActor([{ name, type: 'feat', system: { description: { value: '<p>Attack twice.</p>' } } }, club]),
      classes: { fighter: { system: { levels: 11 } }, rogue: { system: { levels: 5 } } },
      system: { details: { level: 16 } },
    }
    club.actor = actor
    expect(getMultiattackFromActor(club, await flattenMultiExtraDesc(actor))).toEqual([3, false])
  })
})

describe('parseMultiattackText', () => {
  it('reads the opening clause and the weapon parts after it, in lower case', () => {
    expect(parseMultiattackText('The bear makes three attacks: one with its Bite and two with its claws.')).toEqual({
      main: { total: 3, kind: '', parts: [{ name: 'bite', count: 1, choice: false }, { name: 'claws', count: 2, choice: false }], limits: [] },
      alternatives: [],
      substitutes: [],
    })
  })

  it('reads the kind of attacks and a weapon without a count', () => {
    expect(parseMultiattackText('The knight makes two melee attacks with its longsword.').main)
      .toEqual({ total: 2, kind: 'melee', parts: [{ name: 'longsword', count: undefined, choice: false }], limits: [] })
  })

  it('skips a lead-in before the opening clause', () => {
    expect(parseMultiattackText('While in its hybrid form, the shifter makes two attacks with its claws.').main)
      .toEqual({ total: 2, kind: '', parts: [{ name: 'claws', count: undefined, choice: false }], limits: [] })
  })

  it('marks the weapons an "or" joins as a choice and keeps a parenthetical out of the name', () => {
    expect(parseMultiattackText('The ogre makes two attacks, either with its fists (ogre form only) or its club.').main.parts).toEqual([
      { name: 'fists', count: undefined, choice: true },
      { name: 'club', count: undefined, choice: true },
    ])
  })

  it('splits off an "or uses ... twice" alternative', () => {
    const parsed = parseMultiattackText('The genie makes two sword attacks or uses its Fire Bolt twice.')
    expect(parsed.main).toEqual({ total: 2, kind: 'sword', parts: [], limits: [] })
    expect(parsed.alternatives).toEqual([{ total: undefined, kind: '', parts: [{ name: 'fire bolt', count: 2, choice: false }], limits: [] }])
  })

  it('splits off an "Or ..." sentence as an alternative', () => {
    const parsed = parseMultiattackText('The scout makes two melee attacks: two with its sword. Or the scout makes two ranged attacks with its bow.')
    expect(parsed.main).toEqual({ total: 2, kind: 'melee', parts: [{ name: 'sword', count: 2, choice: false }], limits: [] })
    expect(parsed.alternatives).toEqual([{ total: 2, kind: 'ranged', parts: [{ name: 'bow', count: undefined, choice: false }], limits: [] }])
  })

  it('reads a weapon that may replace an attack', () => {
    const parsed = parseMultiattackText('The fiend makes two attacks: two with its claws. It can use Fire Bolt in place of any attack.')
    expect(parsed.substitutes).toEqual([{ name: 'fire bolt', one: false, of: '' }])
    expect(parsed.main.parts).toEqual([{ name: 'claws', count: 2, choice: false }])
  })

  it('reads which attacks a substitute may replace, and whether only one', () => {
    expect(parseMultiattackText('The wight makes two attacks: two with its sword. It can use its Life Drain in place of one sword attack.').substitutes)
      .toEqual([{ name: 'life drain', one: true, of: 'sword' }])
    expect(parseMultiattackText('The wyvern makes two attacks: two with its bite. It can use its claws in place of one other attack.').substitutes)
      .toEqual([{ name: 'claws', one: true, of: '' }])
  })

  it('reads a limit on one weapon, without making it a part', () => {
    expect(parseMultiattackText('The boar makes two attacks, only one of which can be with its tusks.').main)
      .toEqual({ total: 2, kind: '', parts: [], limits: [{ name: 'tusks', max: 1 }] })
  })

  it('reads a limit on every weapon', () => {
    expect(parseMultiattackText('The scout makes two melee attacks, each one with a different weapon.').main.maxEach).toBe(1)
  })

  it('has no total without a number word before "attacks"', () => {
    expect(parseMultiattackText('The hydra makes as many bite attacks as it has heads.').main.total).toBeUndefined()
  })

  it('reads digits as a count, but not a number earlier in the clause', () => {
    expect(parseMultiattackText('The chuul makes 2 pincer attacks.').main).toMatchObject({ total: 2, kind: 'pincer' })
    expect(parseMultiattackText('The knight moves up to 10 feet and makes two longsword attacks.').main)
      .toMatchObject({ total: 2, kind: 'longsword' })
  })

  it('reads the weapons of a "using ... in any combination" list as a choice, with or without "its"', () => {
    const choice = names => names.map(name => ({ name, count: undefined, choice: true }))
    expect(parseMultiattackText('The merrow makes two attacks, using bite, claw, or harpoon in any combination.').main)
      .toMatchObject({ total: 2, parts: choice(['bite', 'claw', 'harpoon']) })
    expect(parseMultiattackText('The beast makes two attacks, using its claw or bite in any combination.').main.parts)
      .toEqual(choice(['claw', 'bite']))
  })

  it('reads a list of "<number> <weapon> attack" clauses, but not a share of the attacks', () => {
    expect(parseMultiattackText('The chimera makes one ram attack, one bite attack, and one claw attack.').main.parts)
      .toEqual([{ name: 'bite', count: 1, choice: false }, { name: 'claw', count: 1, choice: false }])
    expect(parseMultiattackText('The knight makes three attacks, two of which can be shield bash attacks.').main.parts).toEqual([])
  })

  it('leaves out an alternative with a condition, but not for a condition in a later sentence', () => {
    expect(parseMultiattackText('The golem makes two slam attacks, or it makes three slam attacks if it used hasten.').alternatives).toEqual([])
    expect(parseMultiattackText('The ogre makes two greatclub attacks or two javelin attacks. If it has a shortsword drawn, it can also make a shortsword attack.').alternatives)
      .toMatchObject([{ total: 2, kind: 'javelin' }])
  })

  it('reads a summoned creature\'s "Number of attacks" as its count, but not 0', () => {
    expect(parseMultiattackText('The spirit makes a number of Rend attacks equal to half the spell\'s level (round down), and it uses Breath Weapon. Number of attacks: 2').main)
      .toMatchObject({ total: 2, kind: 'rend' })
    expect(parseMultiattackText('The insect makes a number of attacks equal to half this spell\'s level (round down). Number of attacks: 3').main)
      .toMatchObject({ total: 3, kind: '' })
    expect(parseMultiattackText('The insect makes a number of attacks equal to half this spell\'s level (round down). Number of attacks: 0').main.total)
      .toBeUndefined()
  })

  it('doesn\'t split an alternative at a range of digits', () => {
    expect(parseMultiattackText('The hound makes two bite attacks against targets within 5 or 10 feet.').alternatives).toEqual([])
  })
})
