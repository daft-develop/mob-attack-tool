import { describe, it, expect, beforeEach } from 'vitest'
import { escapeHTML, getMobActors, getUserMobNames, prepareMonsters, stepMobName } from '../../scripts/ui/dialog/dialog-context.js'
import { actor, detect, feature, installMocks, monster, weapon } from './support/dnd5e-mocks.js'

const goblin = { id: 'goblin' }
const ogre = { id: 'ogre' }
const actors = { goblin, ogre }
const getActor = id => actors[id]

describe('getMobActors', () => {
  it('repeats each actor by its amount, in mob order', () => {
    const mob = { monsters: [{ id: 'goblin', amount: 3 }, { id: 'ogre', amount: 1 }] }
    expect(getMobActors(mob, getActor)).toEqual([goblin, goblin, goblin, ogre])
  })

  it('skips actors that no longer exist', () => {
    const mob = { monsters: [{ id: 'deleted', amount: 2 }, { id: 'ogre', amount: 2 }] }
    expect(getMobActors(mob, getActor)).toEqual([ogre, ogre])
  })

  it('returns no actors for a missing or empty mob', () => {
    expect(getMobActors(undefined, getActor)).toEqual([])
    expect(getMobActors({ monsters: [] }, getActor)).toEqual([])
  })

  it('uses the actor of a monster\'s first saved token still on the scene', () => {
    const tokenGoblin = { id: 'goblin', token: true }
    const tokenActors = { t1: tokenGoblin, t2: ogre }
    const mob = { monsters: [
      // the first token is gone, the second is on the scene
      { id: 'goblin~2', actorId: 'goblin', tokenIds: ['gone', 't1'], amount: 2 },
      { id: 'goblin', actorId: 'goblin', tokenIds: ['gone'], amount: 1 },
      // a token whose actor is now another one
      { id: 'goblin', actorId: 'goblin', tokenIds: ['t2'], amount: 1 },
      // world actors have no tokens
      { id: 'goblin', actorId: 'goblin', tokenIds: [], amount: 1 },
    ] }
    expect(getMobActors(mob, getActor, id => tokenActors[id])).toEqual([tokenGoblin, tokenGoblin, goblin, goblin, goblin])
  })

  // a monster grouped by actor id alone can have tokens with different items
  it('uses each saved token\'s actor in turn, then the first for the rest', () => {
    const [first, second] = [{ id: 'goblin', n: 1 }, { id: 'goblin', n: 2 }]
    const tokenActors = { t1: first, t2: second }
    const mob = { monsters: [{ id: 'goblin', actorId: 'goblin', tokenIds: ['t1', 't2'], amount: 3 }] }
    expect(getMobActors(mob, getActor, id => tokenActors[id])).toEqual([first, second, first])
  })

  it('looks actors up in game.actors by default', () => {
    globalThis.game.actors = { get: id => actors[id] }
    expect(getMobActors({ monsters: [{ id: 'ogre', amount: 1 }] })).toEqual([ogre])
  })
})

describe('escapeHTML', () => {
  it('escapes the characters that break HTML text and attribute values', () => {
    expect(escapeHTML('<b>"Tom" & \'Jerry\'</b>')).toBe('&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;')
  })

  it('keeps a quoted macro name intact inside value="..."', () => {
    const name = 'Club "Big Stick" Mob Attack of 3 Ogres'
    const input = document.createElement('div')
    input.innerHTML = `<input name="macroName" value="${escapeHTML(name)}">`
    expect(input.firstElementChild.value).toBe(name)
  })

  it('leaves plain text unchanged', () => {
    expect(escapeHTML('Scimitar Mob Attack of 4 Goblins')).toBe('Scimitar Mob Attack of 4 Goblins')
  })
})

describe('getUserMobNames', () => {
  it('lists only the mobs saved by the given user, in saved order', () => {
    const mobList = {
      Goblins: { userId: 'gm' },
      Wolves: { userId: 'player' },
      Ogres: { userId: 'gm' },
    }
    expect(getUserMobNames(mobList, 'gm')).toEqual(['Goblins', 'Ogres'])
  })
})

describe('stepMobName', () => {
  const names = ['Goblins', 'Ogres', 'Wolves']

  it('steps to the next and previous mob', () => {
    expect(stepMobName(names, 'Ogres', 0, 1)).toBe('Wolves')
    expect(stepMobName(names, 'Ogres', 0, -1)).toBe('Goblins')
  })

  it('wraps around at either end', () => {
    expect(stepMobName(names, 'Wolves', 0, 1)).toBe('Goblins')
    expect(stepMobName(names, 'Goblins', 0, -1)).toBe('Wolves')
  })

  it('steps from the fallback index when the current name is not saved', () => {
    expect(stepMobName(names, 'Unsaved mob', 1, 1)).toBe('Wolves')
    expect(stepMobName(names, 'Unsaved mob', 1, -1)).toBe('Goblins')
  })

  it('returns undefined when there are no saved mobs', () => {
    expect(stepMobName([], 'Unsaved mob', 0, 1)).toBeUndefined()
    expect(stepMobName([], 'Unsaved mob', 0, -1)).toBeUndefined()
  })
})

describe('stepMobName with no saved mobs', () => {
  it('returns undefined, so the dialog loads nothing', () => {
    expect(stepMobName([], 'Unsaved mob', 0, 1)).toBeUndefined()
    expect(stepMobName([], 'Unsaved mob', 0, -1)).toBeUndefined()
  })
})

describe('stepMobName from an unknown position', () => {
  it('steps to the first or last mob when the fallback index is -1', () => {
    expect(stepMobName(['A', 'B', 'C'], 'Unsaved mob', -1, 1)).toBe('A')
    expect(stepMobName(['A', 'B', 'C'], 'Unsaved mob', -1, -1)).toBe('C')
  })
})

describe('prepareMonsters around multiattack detection', () => {
  let settings

  beforeEach(() => {
    settings = installMocks()
  })

  const brute = () => monster('Brute', 'The brute makes three attacks: one with its bite and two with its claws.', [['Bite', '1d6'], ['Claw', '2d6']])

  it('treats a missing actor list as empty', async () => {
    expect(await prepareMonsters(null)).toEqual([{}, {}, {}])
  })

  it('counts repeated actors once, adding up their weapons', async () => {
    const actorBrute = brute()
    const [monsters, weapons, availableAttacks] = await prepareMonsters([actorBrute, actorBrute])
    expect(monsters.brute.amount).toBe(2)
    expect(Object.keys(weapons)).toEqual(['bite', 'claw'])
    expect(availableAttacks).toEqual({ bite: 2, claw: 2 })
  })

  it('pre-checks a weapon whose monster or key is gone from the previous checkboxes', async () => {
    const [monsters] = await prepareMonsters([brute()], true, { ogre: { weapons: {} } })
    expect(monsters.brute.weapons.bite.useButtonValue).toBe('checked')
  })

  // with nothing checked, the weapon with the highest average damage over all its damage
  // parts is: the dagger's poison (1d4 + 3d6, average 13) beats the greatsword (2d6, 7)
  it('pre-checks the weapon with the highest average damage, extra damage included', async () => {
    const assassin = actor('Assassin', [weapon('Greatsword', '2d6'), weapon('Dagger', ['1d4', '3d6'])])
    expect(await detect(assassin)).toEqual({ Greatsword: [1, false], Dagger: [1, true] })
  })

  // the "only weapon" check counts the actor's own weapons, whatever other actors
  // the dialog has; a weapon with no damage dice can't be picked by the damage fallback
  it('checks an actor\'s only weapon after other actors\' weapons', async () => {
    const commoner = actor('Commoner', [weapon('Club', '0')])
    const [monsters] = await prepareMonsters([brute(), commoner])
    expect(monsters.commoner.weapons.club.useButtonValue).toBe('checked')
  })

  // the parser and the fallback take the item itself, so same-name weapons stay apart
  it('pre-checks the highest-damage weapon among weapons with the same name', async () => {
    const small = weapon('Handaxe', '1d6')
    const large = weapon('Handaxe', '1d12')
    large.id = 'handaxe-2'
    const [monsters] = await prepareMonsters([actor('Berserker', [small, large])])
    expect(monsters.berserker.weapons['handaxe'].useButtonValue).toBe('')
    expect(monsters.berserker.weapons['handaxe-2'].useButtonValue).toBe('checked')
  })

  it('adds the flattened description when showMultiattackDescription is on', async () => {
    settings.showMultiattackDescription = true
    const [monsters] = await prepareMonsters([brute()])
    expect(monsters.brute.multiattackDesc).toBe('The brute makes three attacks: one with its bite and two with its claws.')
  })

  it('uses 1 attack and checks nothing with auto-detect off', async () => {
    settings.autoDetectMultiattacks = 0
    expect(await detect(brute())).toEqual({ Bite: [1, false], Claw: [1, false] })
  })

  it('counts attacks but checks nothing with auto-detect set to counts only', async () => {
    settings.autoDetectMultiattacks = 1
    expect(await detect(brute())).toEqual({ Bite: [1, false], Claw: [2, false] })
  })

  it('keeps the previous checkboxes when asked to', async () => {
    const oldMonsters = { brute: { weapons: { bite: { useButtonValue: '' }, claw: { useButtonValue: 'checked' } } } }
    const [monsters] = await prepareMonsters([brute()], true, oldMonsters)
    expect(monsters.brute.weapons.bite.useButtonValue).toBe('')
    expect(monsters.brute.weapons.claw.useButtonValue).toBe('checked')
  })

  // e.g. when a monster's count changes; an emptied count goes back to the detected one
  it('keeps the previous attack counts when asked to', async () => {
    const oldMonsters = { brute: { weapons: { bite: { useButtonValue: 'checked', numAttack: 3 }, claw: { useButtonValue: '', numAttack: null } } } }
    expect((await prepareMonsters([brute()], true, oldMonsters))[0].brute.weapons.bite.numAttack).toBe(3)
    expect((await prepareMonsters([brute()], true, oldMonsters))[0].brute.weapons.claw.numAttack).toBe(2)
    expect((await prepareMonsters([brute()], false, oldMonsters))[0].brute.weapons.bite.numAttack).toBe(1)
  })

  it('adds an unchecked versatile entry, and averages extra damage parts and flat bonuses', async () => {
    const knight = actor('Knight', [
      feature('Multiattack', 'The knight makes two longsword attacks.'),
      weapon('Longsword', ['1d8 + 2', '1d6'], { versatile: 10, magicalBonus: 1 }),
    ])
    const [monsters] = await prepareMonsters([knight])
    expect(await detect(knight)).toEqual({ 'Longsword': [2, true], 'Longsword (Versatile)': [2, false] })
    expect(monsters.knight.weapons.longsword.averageDamage).toBe(11)
  })

  // a versatile entry is never pre-checked, even when its weapon is the highest-damage one
  it('checks only the normal entry when the highest-damage weapon is versatile', async () => {
    const sentry = actor('Sentry', [weapon('Spear', '1d6', { versatile: 8 }), weapon('Dagger', '1d4')])
    expect(await detect(sentry)).toEqual({ 'Spear': [1, true], 'Spear (Versatile)': [1, false], 'Dagger': [1, false] })
  })

  it('keeps the versatile entry\'s own checkbox', async () => {
    const knight = actor('Knight', [
      feature('Multiattack', 'The knight makes two longsword attacks.'),
      weapon('Longsword', '1d8 + 2', { versatile: 10 }),
    ])
    const oldMonsters = { knight: { weapons: { 'longsword': { useButtonValue: 'checked' }, 'longsword (Versatile)': { useButtonValue: '' } } } }
    const [monsters] = await prepareMonsters([knight], true, oldMonsters)
    expect(monsters.knight.weapons['longsword'].useButtonValue).toBe('checked')
    expect(monsters.knight.weapons['longsword (Versatile)'].useButtonValue).toBe('')
  })

  // 1d10 + 1 and 1d6 average 10 (test/setup.js stubs dnd5e's simplifyRollFormula, so
  // the text's formulas aren't simplified)
  it('shows the versatile entry\'s own damage text and average damage', async () => {
    const knight = actor('Knight', [
      feature('Multiattack', 'The knight makes two longsword attacks.'),
      weapon('Longsword', ['1d8 + 2', '1d6'], { versatile: 10, magicalBonus: 1 }),
    ])
    const [monsters] = await prepareMonsters([knight])
    const versatile = monsters.knight.weapons['longsword (Versatile)']
    expect(versatile.weaponDamageText).toMatch(/^1d10 .* Slashing<br>1d6 Slashing$/)
    expect(versatile.averageDamage).toBe(10)
  })

  it.each([
    [{ value: 20, long: 60, units: 'ft' }, '20/60 ft.'],
    [{ value: 10, units: 'ft' }, '10 ft.'],
    [{ units: 'touch' }, 'Touch'],
    [{ units: 'self' }, 'Self'],
    [{ units: 'spec' }, '-'],
  ])('shows range %o as %s', async (range, text) => {
    const hunter = actor('Hunter', [weapon('Net', '1d4', { range })])
    const [monsters] = await prepareMonsters([hunter])
    expect(monsters.hunter.weapons.net.weaponRange).toBe(text)
  })
})
