import { describe, it, expect, beforeEach } from 'vitest'
import { parseMultiattackText } from '../../scripts/multiattack.js'
import { prepareMonsters } from '../../scripts/ui/dialog/dialog-context.js'
import { actor, detect, feature, installMocks, monster, weapon } from './support/dnd5e-mocks.js'

// Coverage of the multiattack detection in prepareMonsters for SRD 5.2 Multiattack text,
// one or two monsters per phrasing. The parser was written for SRD 5.1 (see
// multiattack-srd.test.js, whose conventions this file follows).
//
// Descriptions are SRD 5.2.1 Multiattack text (identical to SRD 5.2 for these monsters).
// Weapons are those of each monster in dnd5e 6.1.2's actors24 compendium, with the
// damage formulas getDamageFormulaAndType gives for them in Foundry 14, their weapon type
// and their attack type.
//
// In Foundry the parser reads the compendium's text instead, as flattenEnrichedHTML
// returns it: its [[lookup @name lowercase]] gives the full name ("The adult black dragon"
// where the SRD says "The dragon") and its [[/item ...]] links give the item names. Where
// its Multiattack wording differs otherwise, typos included, dnd5eDesc records it; a spell
// link's label isn't recorded, as it may be a name the SRD leaves out. The row's comment
// says what the parser makes of it, and a test below checks the rows it reads the same; the
// parser doesn't work around the compendium's other one-off typos, which dnd5e is likely to
// fix.
//
// expected is the current output. Where it differs from the plain reading of the text
// (the combination with the highest average damage, as in multiattack-srd.test.js),
// srdReading records that reading; it isn't asserted, and each such row is listed as a
// todo below.
//
// SRD material in this file: monster names, their Multiattack descriptions, attack names,
// damage dice, summoned creatures' Multiattack descriptions, and the fighter's Extra Attack
// features.
//
// This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by
// Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is
// licensed under the Creative Commons Attribution 4.0 International License, available at
// https://creativecommons.org/licenses/by/4.0/legalcode.

let settings

beforeEach(() => {
  settings = installMocks()
})

// expected: weapon name -> [number of attacks, pre-checked]
const srd52Multiattacks = [
  {
    // a weapon name of two words
    monster: 'Air Elemental',
    desc: 'The elemental makes two Thunderous Slam attacks.',
    weapons: [['Thunderous Slam', '2d8 + 5']],
    expected: { 'Thunderous Slam': [2, true] },
  },
  {
    // a weapon the Multiattack doesn't name keeps one attack, unchecked
    monster: 'Ape',
    desc: 'The ape makes two Fist attacks.',
    weapons: [['Fist', '1d4 + 3'], ['Rock', '2d6 + 3', { attackType: 'ranged' }]],
    expected: { Fist: [2, true], Rock: [1, false] },
  },
  {
    monster: 'Brown Bear',
    desc: 'The bear makes one Bite attack and one Claw attack.',
    weapons: [['Bite', '1d8 + 3'], ['Claw', '1d4 + 3']],
    expected: { Bite: [1, true], Claw: [1, true] },
  },
  {
    monster: 'Bone Devil',
    desc: 'The devil makes two Claw attacks and one Infernal Sting attack.',
    weapons: [['Claw', '2d8 + 4'], ['Infernal Sting', ['2d10 + 4', '4d8']]],
    expected: { 'Claw': [2, true], 'Infernal Sting': [1, true] },
  },
  {
    // a second "<number> <weapon> attacks" clause
    monster: 'Xorn',
    desc: 'The xorn makes one Bite attack and three Claw attacks.',
    weapons: [['Bite', '4d6 + 3'], ['Claw', '1d10 + 3']],
    expected: { Bite: [1, true], Claw: [3, true] },
  },
  {
    monster: 'Balor',
    desc: 'The balor makes one Flame Whip attack and one Lightning Blade attack.',
    weapons: [['Flame Whip', ['3d6 + 8', '5d6']], ['Lightning Blade', ['3d8 + 8', '4d10']]],
    expected: { 'Flame Whip': [1, true], 'Lightning Blade': [1, true] },
  },
  {
    // "using X or Y in any combination": the higher-damage weapon makes every attack
    monster: 'Assassin',
    desc: 'The assassin makes three attacks, using Shortsword or Light Crossbow in any combination.',
    weapons: [['Shortsword', ['1d6 + 4', '5d6'], { weaponType: 'martialM' }], ['Light Crossbow', ['1d8 + 4', '6d6'], { weaponType: 'simpleR', attackType: 'ranged' }]],
    expected: { 'Shortsword': [3, false], 'Light Crossbow': [3, true] },
  },
  {
    // "and" instead of "or"
    monster: 'Bandit Captain',
    desc: 'The bandit makes two attacks, using Scimitar and Pistol in any combination.',
    weapons: [['Scimitar', '1d6 + 3', { weaponType: 'martialM' }], ['Pistol', '1d10 + 3', { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { Scimitar: [2, false], Pistol: [2, true] },
  },
  {
    // three weapons in the choice
    monster: 'Merrow',
    desc: 'The merrow makes two attacks, using Bite, Claw, or Harpoon in any combination.',
    weapons: [['Bite', '1d4 + 4'], ['Claw', '2d4 + 4'], ['Harpoon', '2d6 + 4']],
    expected: { Bite: [2, false], Claw: [2, false], Harpoon: [2, true] },
  },
  {
    // one attack, a choice of two weapons
    monster: 'Dryad',
    desc: 'The dryad makes one Vine Lash or Thorn Burst attack, and it can use Spellcasting to cast Charm Monster.',
    weapons: [['Vine Lash', '1d8 + 4'], ['Thorn Burst', '1d6 + 4', { attackType: 'ranged' }]],
    expected: { 'Vine Lash': [1, true], 'Thorn Burst': [1, false] },
  },
  {
    // replaced by Spellcasting, which isn't a weapon here
    monster: 'Adult Black Dragon',
    desc: 'The dragon makes three Rend attacks. It can replace one attack with a use of Spellcasting to cast Acid Arrow (level 3 version).',
    weapons: [['Rend', ['2d6 + 6', '1d8']]],
    expected: { Rend: [3, true] },
  },
  {
    // dnd5eDesc typo: no space after the full stop ("attacks.It"); read the same
    monster: 'Young Bronze Dragon',
    desc: 'The dragon makes three Rend attacks. It can replace one attack with a use of Repulsion Breath.',
    dnd5eDesc: 'The young bronze dragon makes three Rend attacks.It can replace one attack with a use of Repulsion Breath.',
    weapons: [['Rend', '2d10 + 5']],
    expected: { Rend: [3, true] },
  },
  {
    // "and uses ..." an action that isn't an attack
    monster: 'Aboleth',
    desc: 'The aboleth makes two Tentacle attacks and uses either Consume Memories or Dominate Mind if available.',
    weapons: [['Tentacle', '2d6 + 5']],
    expected: { Tentacle: [2, true] },
  },
  {
    monster: 'Behir',
    desc: 'The behir makes one Bite attack and uses Constrict.',
    weapons: [['Bite', ['2d12 + 6', '2d10']]],
    expected: { Bite: [1, true] },
  },
  {
    // ", or it makes three Slam attacks if ...": a conditional alternative isn't offered
    monster: 'Clay Golem',
    desc: 'The golem makes two Slam attacks, or it makes three Slam attacks if it used Hasten this turn.',
    weapons: [['Slam', ['1d10 + 5', '1d12']]],
    expected: { Slam: [2, true] },
  },
  {
    // "replace one attack with a Tail attack": the tail deals less than a bite, so it stays
    // unchecked. dnd5eDesc: "with a Tail." without "attack"; read the same
    monster: 'Dragon Turtle',
    desc: 'The dragon makes three Bite attacks. It can replace one attack with a Tail attack.',
    dnd5eDesc: 'The dragon turtle makes three Bite attacks. It can replace one attack with a Tail.',
    weapons: [['Bite', ['3d10 + 7', '2d6']], ['Tail', '2d10 + 7']],
    expected: { Bite: [3, true], Tail: [1, false] },
  },
  {
    // the item name has a form note in parentheses
    monster: 'Vampire',
    desc: 'The vampire makes two Grave Strike attacks and uses Bite.',
    weapons: [['Grave Strike (Vampire Form Only)', ['1d8 + 4', '2d6']]],
    expected: { 'Grave Strike (Vampire Form Only)': [2, true] },
  },
  {
    // "uses Antennae twice": not a weapon
    monster: 'Rust Monster',
    desc: 'The rust monster makes one Bite attack and uses Antennae twice.',
    weapons: [['Bite', '1d8 + 1']],
    expected: { Bite: [1, true] },
  },
  {
    // "or uses Holy Burst twice": not a weapon
    monster: 'Planetar',
    desc: 'The planetar makes three Radiant Sword attacks or uses Holy Burst twice.',
    weapons: [['Radiant Sword', ['2d6 + 7', '4d8'], { weaponType: 'martialM' }]],
    expected: { 'Radiant Sword': [3, true] },
  },
  {
    // the count depends on the hydra's heads, which the text doesn't give
    monster: 'Hydra',
    desc: 'The hydra makes as many Bite attacks as it has heads.',
    weapons: [['Bite', '1d10 + 5']],
    expected: { Bite: [1, true] },
  },
  {
    // dnd5eDesc typo: "Hammer Throwin any combination", so no "using" list is read; with only
    // these two weapons, the any-weapon fallback gives the same result
    monster: 'Fire Giant',
    desc: 'The giant makes two attacks, using Flame Sword or Hammer Throw in any combination.',
    dnd5eDesc: 'The fire giant makes two attacks, using Flame Sword or Hammer Throwin any combination.',
    weapons: [['Flame Sword', ['4d6 + 7', '3d6'], { weaponType: 'martialM' }], ['Hammer Throw', ['3d10 + 7', '1d8'], { attackType: 'ranged' }]],
    expected: { 'Flame Sword': [2, true], 'Hammer Throw': [2, false] },
  },
  {
    // dnd5eDesc typo: "two attack", singular; read the same
    monster: 'Iron Golem',
    desc: 'The golem makes two attacks, using Bladed Arm or Fiery Bolt in any combination.',
    dnd5eDesc: 'The iron golem makes two attack, using Bladed Arm or Fiery Bolt in any combination.',
    weapons: [['Fiery Bolt', '8d8', { attackType: 'ranged' }], ['Bladed Arm', ['3d8 + 7', '3d6']]],
    expected: { 'Fiery Bolt': [2, true], 'Bladed Arm': [2, false] },
  },
  {
    // "replace one attack with a Bite attack": the bite deals more than the longbow, so it
    // replaces one of its attacks.
    // dnd5eDesc typo: "The weretiger two attacks", no "makes"; read the same
    monster: 'Weretiger',
    desc: 'The weretiger makes two attacks, using Scratch or Longbow in any combination. It can replace one attack with a Bite attack.',
    dnd5eDesc: 'The weretiger two attacks, using Scratch or Longbow in any combination. It can replace one attack with a Bite attack.',
    weapons: [['Longbow (Humanoid or Hybrid Form Only)', '2d8 + 2', { weaponType: 'martialR', attackType: 'ranged' }], ['Bite (Tiger or Hybrid Form Only)', '2d8 + 3'], ['Scratch', '2d6 + 3']],
    expected: { 'Longbow (Humanoid or Hybrid Form Only)': [1, true], 'Bite (Tiger or Hybrid Form Only)': [1, true], 'Scratch': [2, false] },
  },
  {
    // a summoned creature (the Giant Insect spell): the count comes from the spell level, so
    // nothing is counted and the highest-damage weapon is checked. dnd5eDesc adds its own
    // "Number of attacks: 0", an inline roll of the summon level; 0 (not summoned) is read
    // the same, and a summoned creature's count is read as its number of attacks
    monster: 'Giant Insect',
    desc: 'The insect makes a number of attacks equal to half this spell\'s level (round down).',
    dnd5eDesc: 'The insect makes a number of attacks equal to half this spell\'s level (round down). Number of attacks: 0',
    weapons: [['Poison Jab', ['1d6 + 3', '1d4'], { weaponType: 'monster' }], ['Web Bolt (Spider Only)', '1d10 + 1', { weaponType: 'monster', attackType: 'ranged' }]],
    expected: { 'Poison Jab': [1, true], 'Web Bolt (Spider Only)': [1, false] },
  },
  {
    // a list of three, "one X, one Y, and one Z". Fire Breath isn't a weapon
    monster: 'Chimera',
    desc: 'The chimera makes one Ram attack, one Bite attack, and one Claw attack. It can replace the Claw attack with a use of Fire Breath if available.',
    weapons: [['Bite', '2d6 + 4'], ['Claw', '1d6 + 4'], ['Ram', '1d12 + 4']],
    expected: { Bite: [1, true], Claw: [1, true], Ram: [1, true] },
  },
  {
    // a list of three, with two of the middle weapon
    monster: 'Pit Fiend',
    desc: 'The pit fiend makes one Bite attack, two Devilish Claw attacks, and one Fiery Mace attack.',
    weapons: [['Bite', '3d6 + 8'], ['Devilish Claw', '4d8 + 8'], ['Fiery Mace', ['4d6 + 8', '6d6'], { weaponType: 'simpleM' }]],
    expected: { 'Bite': [1, true], 'Devilish Claw': [2, true], 'Fiery Mace': [1, true] },
  },
  {
    // dnd5eDesc typo: "2" instead of "two"; digits are read too, so read the same
    monster: 'Chuul',
    desc: 'The chuul makes two Pincer attacks and uses Paralyzing Tentacles.',
    dnd5eDesc: 'The chuul makes 2 Pincer attacks and uses Paralyzing Tentacles.',
    weapons: [['Pincer', '1d10 + 4']],
    expected: { Pincer: [2, true] },
  },
  {
    // dnd5eDesc typo: "makes three Rend." without "attacks"; the count isn't read, so Rend
    // gets 1 attack
    monster: 'Ancient Bronze Dragon',
    desc: 'The dragon makes three Rend attacks. It can replace one attack with a use of (A) Repulsion Breath or (B) Spellcasting to cast Guiding Bolt (level 2 version).',
    dnd5eDesc: 'The ancient bronze dragon makes three Rend. It can replace one attack with a use of (A) Repulsion Breath or (B) Spellcasting to cast Guiding Bolt (level 2 version).',
    weapons: [['Rend', ['2d8 + 9', '2d8']]],
    expected: { Rend: [3, true] },
  },
  {
    // dnd5eDesc is broken (an unfilled "{count}" and the wrong item); nothing is read, so
    // Rend gets 1 attack, checked as the highest-damage weapon
    monster: 'Ancient Gold Dragon',
    desc: 'The dragon makes three Rend attacks. It can replace one attack with a use of (A) Spellcasting to cast Guiding Bolt (level 4 version) or (B) Weakening Breath.',
    dnd5eDesc: 'The ancient gold dragon makes {count} Multiattack attacks and uses Multiattack.',
    weapons: [['Rend', ['2d8 + 10', '2d8']]],
    expected: { Rend: [3, true] },
  },
  {
    // "two X or Y attacks": a choice inside the opening clause; the javelin deals more
    monster: 'Bugbear Stalker',
    desc: 'The bugbear makes two Javelin or Morningstar attacks.',
    weapons: [['Javelin', '3d6 + 3', { weaponType: 'simpleM' }], ['Morningstar', '2d8 + 3', { weaponType: 'martialM' }]],
    expected: { Javelin: [2, true], Morningstar: [2, false] },
  },
  {
    // "two X or Y attacks", a melee and a ranged weapon
    monster: 'Warrior Veteran',
    desc: 'The warrior makes two Greatsword or Heavy Crossbow attacks.',
    weapons: [['Greatsword', '2d6 + 3', { weaponType: 'martialM' }], ['Heavy Crossbow', '2d10 + 1', { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { 'Greatsword': [2, false], 'Heavy Crossbow': [2, true] },
  },
  {
    // ", or it makes two Hurl Flame attacks", an alternative: two Hurl Flames (36) deal more
    // than a claw and a tail (24)
    monster: 'Barbed Devil',
    desc: 'The devil makes one Claws attack and one Tail attack, or it makes two Hurl Flame attacks.',
    weapons: [['Claws', '2d6 + 3'], ['Tail', '2d10 + 3'], ['Hurl Flame', '5d6', { attackType: 'ranged' }]],
    expected: { 'Claws': [1, false], 'Tail': [1, false], 'Hurl Flame': [2, true] },
  },
  {
    // the same alternative shape; the main option deals more (40 vs 33), and the rays keep
    // the alternative's count
    monster: 'Medusa',
    desc: 'The medusa makes two Claw attacks and one Snake Hair attack, or it makes three Poison Ray attacks.',
    weapons: [['Claw', '2d6 + 3'], ['Snake Hair', ['1d4 + 3', '4d6']], ['Poison Ray', '2d8 + 2', { attackType: 'ranged' }]],
    expected: { 'Claw': [2, true], 'Snake Hair': [1, true], 'Poison Ray': [3, false] },
  },
  {
    // "using X or Y in any combination", then "replace one attack with a use of
    // Spellcasting", which isn't a weapon
    monster: 'Cloud Giant',
    desc: 'The giant makes two attacks, using Thunderous Mace or Thundercloud in any combination. It can replace one attack with a use of Spellcasting to cast Fog Cloud.',
    weapons: [['Thunderous Mace', ['3d8 + 8', '2d6'], { weaponType: 'simpleM' }], ['Thundercloud', '3d6 + 8', { attackType: 'ranged' }]],
    expected: { 'Thunderous Mace': [2, true], 'Thundercloud': [2, false] },
  },
  {
    // the same, with "a use of Infernal Tail"
    monster: 'Horned Devil',
    desc: 'The devil makes three attacks, using Searing Fork or Hurl Flame in any combination. It can replace one attack with a use of Infernal Tail.',
    weapons: [['Searing Fork', ['2d8 + 6', '2d8']], ['Hurl Flame', '5d8 + 4', { attackType: 'ranged' }]],
    expected: { 'Searing Fork': [3, false], 'Hurl Flame': [3, true] },
  },
  {
    // the same, with "a use of Life Drain"; the two weapons deal the same, so the first wins
    monster: 'Wight',
    desc: 'The wight makes two attacks, using Necrotic Sword or Necrotic Bow in any combination. It can replace one attack with a use of Life Drain.',
    weapons: [['Necrotic Sword', ['1d8 + 2', '1d8']], ['Necrotic Bow', ['1d8 + 2', '1d8'], { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { 'Necrotic Sword': [2, true], 'Necrotic Bow': [2, false] },
  },
  {
    // "replace one attack with a Tail attack": the tail deals more than a spear, so it
    // replaces one
    monster: 'Ice Devil',
    desc: 'The devil makes three Ice Spear attacks. It can replace one attack with a Tail attack.',
    weapons: [['Tail', ['3d6 + 5', '4d8']], ['Ice Spear', ['2d8 + 5', '3d6']]],
    expected: { 'Tail': [1, true], 'Ice Spear': [2, true] },
  },
  {
    // "replace one attack with a Gore attack": the gore deals less than a javelin, so it stays
    // unchecked
    monster: 'Wereboar',
    desc: 'The wereboar makes two attacks, using Javelin or Tusk in any combination. It can replace one attack with a Gore attack.',
    weapons: [['Javelin (Humanoid or Hybrid Form Only)', '3d6 + 3', { weaponType: 'simpleM' }], ['Gore  (Boar or Hybrid Form Only)', '2d8 + 3'], ['Tusk (Boar or Hybrid Form Only)', '2d6 + 3']],
    expected: { 'Javelin (Humanoid or Hybrid Form Only)': [2, true], 'Gore  (Boar or Hybrid Form Only)': [1, false], 'Tusk (Boar or Hybrid Form Only)': [2, false] },
  },
  {
    // "one Bite attack and three other attacks, using Claw or Tail": the claw deals more, so
    // it makes the three
    monster: 'Tarrasque',
    desc: 'The tarrasque makes one Bite attack and three other attacks, using Claw or Tail in any combination.',
    weapons: [['Bite', '4d12 + 10'], ['Claw', '4d8 + 10'], ['Tail', '3d8 + 10']],
    expected: { Bite: [1, true], Claw: [3, true], Tail: [3, false] },
  },
  {
    // "uses Reel, and makes two Bite attacks", a second clause with its own verb. Tentacle
    // isn't a weapon
    monster: 'Roper',
    desc: 'The roper makes two Tentacle attacks, uses Reel, and makes two Bite attacks.',
    weapons: [['Bite', '3d8 + 4']],
    expected: { Bite: [2, true] },
  },
]

describe('prepareMonsters multiattack detection, SRD 5.2 monsters', () => {
  it.each(srd52Multiattacks)('$monster: $desc', async ({ monster: name, desc, weapons, expected }) => {
    expect(await detect(monster(name, desc, weapons))).toEqual(expected)
  })

  for (const { monster: name, srdReading } of srd52Multiattacks.filter(row => row.srdReading)) {
    it.todo(`${name}: ${JSON.stringify(srdReading)}`)
  }

  // what the rows' comments say of dnd5eDesc: the parser reads it as it reads the SRD text,
  // but for the typos it doesn't work around. E.g. a substitute run into the sentence before
  // it (Young Bronze Dragon's "attacks.It can replace ...") keeps that sentence's attacks
  const notReadTheSame = ['Ancient Bronze Dragon', 'Ancient Gold Dragon']
  it.each(srd52Multiattacks.filter(row => row.dnd5eDesc && !notReadTheSame.includes(row.monster)))('$monster: reads dnd5e\'s text the same: $dnd5eDesc', async ({ monster: name, dnd5eDesc, weapons, expected }) => {
    expect(await detect(monster(name, dnd5eDesc, weapons))).toEqual(expected)
  })
})

// dnd5e's classes24 fighter has Extra Attack (level 5), Two Extra Attacks (11) and Three
// Extra Attacks (20), each saying how many times the fighter attacks; a level 20 fighter
// has all three. The descriptions' &Reference[Attack] flattens to "Attack".
describe('prepareMonsters Extra Attack detection, SRD 5.2 fighter', () => {
  const twice = 'You can attack twice instead of once whenever you take the Attack action on your turn.'
  const threeTimes = 'You can attack three times instead of once whenever you take the Attack action on your turn.'
  const fourTimes = 'You can attack four times instead of once whenever you take the Attack action on your turn.'
  const extraAttack = feature('Extra Attack', twice)
  const twoExtraAttacks = feature('Two Extra Attacks', threeTimes)
  const threeExtraAttacks = feature('Three Extra Attacks', fourTimes)

  // the dialog's description and the Longsword's attack count and pre-check
  async function dialog(fighter) {
    settings.showMultiattackDescription = true
    const [monsters] = await prepareMonsters([fighter])
    const { multiattackDesc, weapons } = monsters[fighter.id]
    const [longsword] = Object.values(weapons)
    return { desc: multiattackDesc, longsword: [longsword.numAttack, longsword.useButtonValue === 'checked'] }
  }

  it.each([
    [5, [extraAttack], twice, 2],
    [11, [extraAttack, twoExtraAttacks], threeTimes, 3],
    [20, [extraAttack, twoExtraAttacks, threeExtraAttacks], fourTimes, 4],
  ])('gives a level %i fighter the attacks and description of its highest feature', async (level, features, desc, attacks) => {
    const fighter = actor('Fighter', [...features, weapon('Longsword', '1d8')], { type: 'character', level, classes: { fighter: level } })
    expect(await dialog(fighter)).toEqual({ desc, longsword: [attacks, true] })
  })

  it('reads Three Extra Attacks listed before Extra Attack', async () => {
    const fighter = actor('Fighter', [threeExtraAttacks, twoExtraAttacks, extraAttack, weapon('Longsword', '1d8')], { type: 'character', level: 20, classes: { fighter: 20 } })
    expect(await dialog(fighter)).toEqual({ desc: fourTimes, longsword: [4, true] })
  })
})

describe('parseMultiattackText, SRD 5.2 summons', () => {
  // the Draconic Spirit (Summon Dragon) and Giant Insect Multiattack text. The trailing
  // "Number of attacks: N" isn't in the SRD: dnd5e adds it, an inline roll of the count
  // ("[[floor(@flags.dnd5e.summon.level / 2)]]{Number of attacks}") that flattens to it
  it('reads a summoned creature\'s "Number of attacks" as its count, but not 0', () => {
    expect(parseMultiattackText('The spirit makes a number of Rend attacks equal to half the spell\'s level (round down), and it uses Breath Weapon. Number of attacks: 2').main)
      .toMatchObject({ total: 2, kind: 'rend' })
    expect(parseMultiattackText('The insect makes a number of attacks equal to half this spell\'s level (round down). Number of attacks: 3').main)
      .toMatchObject({ total: 3, kind: '' })
    expect(parseMultiattackText('The insect makes a number of attacks equal to half this spell\'s level (round down). Number of attacks: 0').main.total)
      .toBeUndefined()
  })
})
