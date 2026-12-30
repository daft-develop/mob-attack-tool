import { describe, it, expect, beforeEach } from 'vitest'
import { flattenMultiExtraDesc, getMultiattackFromActor, parseMultiattackText } from '../../scripts/multiattack.js'
import { actor, detect, feature, installMocks, monster, weapon } from './support/dnd5e-mocks.js'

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

  // the feature names count where a description was edited; the dialog shows that feature's text
  it('counts Three Extra Attacks by name when its description gives no number', async () => {
    const club = { ...greatclub }
    const feat = (name, text) => ({ name, type: 'feat', system: { description: { value: `<p>${text}</p>` } } })
    const actor = makeActor([feat('Extra Attack', 'Attack twice.'), feat('Three Extra Attacks', 'Edited.'), club])
    club.actor = actor
    const desc = await flattenMultiExtraDesc(actor)
    expect(desc).toBe('Edited.')
    expect(getMultiattackFromActor(club, desc)).toEqual([4, false])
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

  it('doesn\'t split an alternative at a range of digits', () => {
    expect(parseMultiattackText('The hound makes two bite attacks against targets within 5 or 10 feet.').alternatives).toEqual([])
  })
})

describe('prepareMonsters multiattack detection, corner cases', () => {
  // made-up text, with dummy weapons as in multiattack-srd.test.js
  beforeEach(() => {
    installMocks()
  })

  it('short ranged attacks: melee weapons become 1-attack choices', async () => {
    const archer = monster('Archer', 'The archer makes two ranged attacks.', [['Shortsword', '1d6', { weaponType: 'martialM' }], ['Longbow', '1d8', { weaponType: 'martialR', attackType: 'ranged' }]])
    expect(await detect(archer)).toEqual({ Shortsword: [1, false], Longbow: [2, true] })
  })

  // the named longbow gets the count; the melee shortsword isn't one of the attacks
  it('ranged attacks with a named weapon count only that weapon', async () => {
    const archer = monster('Archer', 'The archer makes two ranged attacks with its longbow.', [['Shortsword', '1d6', { weaponType: 'martialM' }], ['Longbow', '1d8', { weaponType: 'martialR', attackType: 'ranged' }]])
    expect(await detect(archer)).toEqual({ Shortsword: [1, false], Longbow: [2, true] })
  })

  // all the attacks with the weapon that deals the most, even with one weapon per attack
  it.each([
    ['the better weapon', '1d8', { Mace: [2, false], Shortsword: [2, true] }],
    ['the first of weapons that deal the same', '1d6', { Mace: [2, true], Shortsword: [2, false] }],
  ])('short melee attacks all go to %s', async (_, shortswordDamage, expected) => {
    const duelist = monster('Duelist', 'The duelist makes two melee attacks.', [['Mace', '1d6', { weaponType: 'simpleM' }], ['Shortsword', shortswordDamage, { weaponType: 'martialM' }]])
    expect(await detect(duelist)).toEqual(expected)
  })

  // shapechangers such as were-creatures open with their form; the count starts at the
  // number word, so the lead-in (and its "while") changes nothing
  it.each([
    ['two attacks: one with its bite and one with its claws.', [['Bite', '1d8 + 2'], ['Claws', '2d4 + 2'], ['Spear', '1d6 + 2']]],
    ['two spear attacks.', [['Spear', '1d6 + 2'], ['Bite', '1d8 + 2']]],
    ['two melee attacks.', [['Spear', '1d6 + 2', { weaponType: 'simpleM' }], ['Bite', '1d8 + 2']]],
  ])('ignores a form lead-in before "makes %s"', async (rest, weapons) => {
    const plain = monster('Shifter', `The shifter makes ${rest}`, weapons)
    const leadIn = monster('Shifter', `While in its hybrid form, the shifter makes ${rest}`, weapons)
    expect(await detect(leadIn)).toEqual(await detect(plain))
  })

  // each kind covers its weapon; the option that deals more is checked
  it.each([
    ['the alternative when it deals more', '1d8 + 2', { Mace: [2, false], Longbow: [2, true] }],
    ['the main option when it deals as much or more', '1d6 + 2', { Mace: [2, true], Longbow: [2, false] }],
  ])('checks %s', async (_, longbowDamage, expected) => {
    const scout = monster('Scout', 'The scout makes two melee attacks. Or the scout makes two ranged attacks.', [['Mace', '1d6 + 2', { weaponType: 'simpleM' }], ['Longbow', longbowDamage, { weaponType: 'martialR', attackType: 'ranged' }]])
    expect(await detect(scout)).toEqual(expected)
  })

  // the alternative's daggers deal more than the main option's two attacks with a club
  it('gives an alternative\'s weapons its counts when it is checked', async () => {
    const captain = monster('Captain', 'The captain makes two attacks: one with its club and one with its dagger. Or the captain makes two ranged attacks with its daggers.', [['Club', '1d4'], ['Dagger', '1d4 + 3']])
    expect(await detect(captain)).toEqual({ Club: [1, false], Dagger: [2, true] })
  })

  it('keeps a substitute unchecked when it deals less than every attack', async () => {
    const fiend = monster('Fiend', 'The fiend makes two attacks: two with its claws. It can use Fire Bolt in place of any attack.', [['Claw', '2d6 + 4'], ['Fire Bolt', '1d10', { attackType: 'ranged', classification: 'spell' }]])
    expect(await detect(fiend)).toEqual({ 'Claw': [2, true], 'Fire Bolt': [1, false] })
  })

  // a weapon that replaces two attacks makes both
  it('gives a substitute the attacks of each weapon it replaces', async () => {
    const fiend = monster('Fiend', 'The fiend makes three attacks: two with its claws and one with its bite. It can use Fire Bolt in place of any attack.', [['Claw', '1d4'], ['Bite', '1d6 + 4'], ['Fire Bolt', '4d10', { attackType: 'ranged', classification: 'spell' }]])
    expect(await detect(fiend)).toEqual({ 'Claw': [2, false], 'Bite': [1, false], 'Fire Bolt': [3, true] })
  })

  // the fists' formula doesn't roll to a number, so they count as no damage
  it('compares options when a damage formula doesn\'t roll to a number', async () => {
    const fiend = monster('Fiend', 'The fiend makes four attacks: two with its pincers and two with its fists. Alternatively, it makes two attacks with its pincers.', [['Pincer', '2d10 + 5'], ['Fist', '2d4 + @mod -3']])
    expect(await detect(fiend)).toEqual({ Pincer: [2, true], Fist: [2, true] })
  })

  // Fire Bolt may only replace a longsword attack, though the dagger deals less
  it('lets a substitute replace only the attacks the text names', async () => {
    const knight = monster('Knight', 'The knight makes two attacks: one with its longsword and one with its dagger. It can use Fire Bolt in place of one longsword attack.', [['Longsword', '1d8'], ['Dagger', '1d4'], ['Fire Bolt', '4d10', { attackType: 'ranged', classification: 'spell' }]])
    expect(await detect(knight)).toEqual({ 'Longsword': [1, false], 'Dagger': [1, true], 'Fire Bolt': [1, true] })
  })

  // the javelins are two items, one name in the text: they share its two attacks, so the
  // alternative deals 2 × 6.5, less than three longsword attacks (3 × 7.5)
  it('shares a named weapon\'s attacks among the items it names', async () => {
    const captain = monster('Captain', 'The captain makes three melee attacks. Alternatively, it makes two ranged attacks with its javelins.', [['Longsword', '1d8 + 3', { versatile: 10 }], ['Shield Bash', '1d4 + 3'], ['Javelin (Melee)', '1d6 + 3'], ['Javelin (Ranged)', '1d6 + 3']])
    expect(await detect(captain)).toEqual({ 'Longsword': [3, true], 'Longsword (Versatile)': [3, false], 'Shield Bash': [3, false], 'Javelin (Melee)': [3, false], 'Javelin (Ranged)': [3, false] })
  })

  it('checks a named weapon\'s items with its attacks shared among them', async () => {
    const captain = monster('Captain', 'The captain makes two melee attacks. Alternatively, it makes three ranged attacks with its javelins.', [['Longsword', '1d8 + 3'], ['Javelin (Melee)', '1d6 + 3'], ['Javelin (Ranged)', '1d6 + 3', { attackType: 'ranged' }]])
    expect(await detect(captain)).toEqual({ 'Longsword': [2, false], 'Javelin (Melee)': [3, true], 'Javelin (Ranged)': [3, false] })
  })

  // one attack with each only applies to weapons the text doesn't name
  it('keeps a named weapon\'s count when it makes all the attacks', async () => {
    const guard = monster('Guard', 'The guard makes two attacks: two with its spear.', [['Spear', '1d6'], ['Dagger', '1d4']])
    expect(await detect(guard)).toEqual({ Spear: [2, true], Dagger: [1, false] })
  })

  // nothing else is checked, so the highest-damage weapon is; cantrips are kept below that
  it('counts Eldritch Blast beams by caster level and leaves other cantrips at 1, with Multiattack', async () => {
    const mage = actor('Mage', [
      feature('Multiattack', 'The mage makes two attacks.'),
      weapon('Eldritch Blast', '1d10', { type: 'spell' }),
      weapon('Fire Bolt', '1d4', { type: 'spell' }),
    ], { level: 5 })
    expect(await detect(mage)).toEqual({ 'Eldritch Blast': [2, true], 'Fire Bolt': [1, false] })
  })

  it('gives weapons two attacks with Extra Attack', async () => {
    const warlock = actor('Warlock', [
      feature('Extra Attack', 'Attack twice.'),
      weapon('Longsword', '1d8'),
      weapon('Eldritch Blast', '1d10', { type: 'spell' }),
      weapon('Fire Bolt', '1d4', { type: 'spell' }),
    ], { type: 'character', level: 5 })
    expect(await detect(warlock)).toEqual({ 'Longsword': [2, false], 'Eldritch Blast': [2, true], 'Fire Bolt': [1, false] })
  })

  // Eldritch Blast scales with character level; past level 20 a fighter keeps four attacks
  it.each([[5, 2, 2], [11, 3, 3], [20, 4, 4], [21, 4, 4]])('gives a level %i fighter %i weapon attacks and %i Eldritch Blast beams', async (level, attacks, beams) => {
    const fighter = actor('Fighter', [
      feature('Extra Attack (Fighter)', 'Attack twice.'),
      weapon('Longsword', '1d8'),
      weapon('Eldritch Blast', '1d10', { type: 'spell' }),
      weapon('Fire Bolt', '1d4', { type: 'spell' }),
    ], { type: 'character', level })
    expect(await detect(fighter)).toEqual({ 'Longsword': [attacks, false], 'Eldritch Blast': [beams, true], 'Fire Bolt': [1, false] })
  })

  it('counts Eldritch Blast beams without any multiattack feature', async () => {
    const warlock = actor('Warlock', [
      weapon('Dagger', '1d4'),
      weapon('Eldritch Blast', '1d10', { type: 'spell' }),
      weapon('Fire Bolt', '1d4', { type: 'spell' }),
    ], { type: 'character', level: 11 })
    expect(await detect(warlock)).toEqual({ 'Dagger': [1, false], 'Eldritch Blast': [3, true], 'Fire Bolt': [1, false] })
  })
})
