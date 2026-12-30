import { describe, it, expect, beforeEach } from 'vitest'
import { actor, detect, feature, installMocks, monster, weapon } from './support/dnd5e-mocks.js'

// Baseline for the multiattack detection in prepareMonsters (its loop over the
// actor's weapons, getMultiattackFromActor and the damage helpers they call).
//
// SRD descriptions are SRD 5.1 Multiattack text as dnd5e's monsters compendium has
// it, after flattenEnrichedHTML (enricher links become their label). Weapons are
// dummies named after the monster's weapons, with their SRD damage: dice plus
// the ability modifier as a flat bonus, and any extra damage as a second part.
//
// Like dnd5e 4.3+ items, each dummy has a weapon type in system.type.value and an
// attack activity whose actionType (mwak, rwak, msak or rsak) comes from its attack
// type, as dnd5e derives it. By default a dummy is a natural melee weapon attack, like
// most SRD monster attacks. The multiattack parser reads only actionType, for the short
// form with no weapon named after it ("makes two melee attacks."), to tell whether a
// weapon is of that kind. Rows give their weapons the types dnd5e's monsters compendium
// has wherever the description says melee or ranged.
//
// Expectations are the plain reading of the SRD text. Where the text offers a choice of
// attacks, it pre-checks the combination with the highest average damage, modifiers
// included, with the counts it gives; weapons outside it keep the count the text gives
// them, unchecked. Where the output differs from that reading, `srdReading` records the
// reading next to the expected output; it isn't asserted.
//
// SRD material in this file: monster names, their Multiattack descriptions, attack
// names and damage dice, and the Extra Attack feature description.
//
// This work includes material taken from the System Reference Document 5.1 ("SRD 5.1")
// by Wizards of the Coast LLC and available at
// https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed
// under the Creative Commons Attribution 4.0 International License available at
// https://creativecommons.org/licenses/by/4.0/legalcode.

beforeEach(() => {
  installMocks()
})

// expected: weapon name -> [number of attacks, pre-checked]
const srdMultiattacks = [
  {
    monster: 'Air Elemental',
    desc: 'The elemental makes two slam attacks.',
    weapons: [['Slam', '2d8 + 5']],
    expected: { Slam: [2, true] },
  },
  {
    monster: 'Hill Giant',
    desc: 'The giant makes two greatclub attacks.',
    weapons: [['Greatclub', '3d8 + 5'], ['Rock', '3d10 + 5']],
    expected: { Greatclub: [2, true], Rock: [1, false] },
  },
  {
    monster: 'Aboleth',
    desc: 'The aboleth makes three tentacle attacks.',
    weapons: [['Tentacle', '2d6 + 5'], ['Tail', '3d6 + 5']],
    expected: { Tentacle: [3, true], Tail: [1, false] },
  },
  {
    monster: 'Owlbear',
    desc: 'The owlbear makes two attacks: one with its beak and one with its claws.',
    weapons: [['Beak', '1d10 + 5'], ['Claws', '2d8 + 5']],
    expected: { Beak: [1, true], Claws: [1, true] },
  },
  {
    monster: 'Ettin',
    desc: 'The ettin makes two attacks: one with its battleaxe and one with its morningstar.',
    weapons: [['Battleaxe', '2d8 + 5'], ['Morningstar', '2d8 + 5']],
    expected: { Battleaxe: [1, true], Morningstar: [1, true] },
  },
  {
    monster: 'Troll',
    desc: 'The troll makes three attacks: one with its bite and two with its claws.',
    weapons: [['Bite', '1d6 + 4'], ['Claw', '2d6 + 4']],
    expected: { Bite: [1, true], Claw: [2, true] },
  },
  {
    monster: 'Giant Scorpion',
    desc: 'The scorpion makes three attacks: two with its claws and one with its sting.',
    weapons: [['Claw', '1d8 + 2'], ['Sting', '1d10 + 2']],
    expected: { Claw: [2, true], Sting: [1, true] },
  },
  {
    // short 'melee attacks.': the ranged crossbow becomes a 1-attack choice, and the
    // mace, the only simple or martial melee weapon, gets both attacks
    monster: 'Thug',
    desc: 'The thug makes two melee attacks.',
    weapons: [['Heavy Crossbow', '1d10', { weaponType: 'martialR', attackType: 'ranged' }], ['Mace', '1d6 + 2', { weaponType: 'simpleM' }]],
    expected: { 'Heavy Crossbow': [1, false], 'Mace': [2, true] },
  },
  {
    // the main option is pre-checked; the dagger takes its count from it, not from
    // the 'Or ... ranged attacks' alternative
    monster: 'Bandit Captain',
    desc: 'The captain makes three melee attacks: two with its scimitar and one with its dagger. Or the captain makes two ranged attacks with its daggers.',
    weapons: [['Scimitar', '1d6 + 3', { weaponType: 'martialM' }], ['Dagger', '1d4 + 3', { weaponType: 'simpleM' }]],
    expected: { Scimitar: [2, true], Dagger: [1, true] },
  },
  {
    // long 'melee attacks: ...' stays melee. Hurl Flame (4d6) replaces the attacks that
    // deal less, the tail's (1d8 + 6) but not the forks' (2d8 + 6)
    monster: 'Horned Devil',
    desc: 'The devil makes three melee attacks: two with its fork and one with its tail. It can use Hurl Flame in place of any melee attack.',
    weapons: [['Fork', '2d8 + 6', { weaponType: 'simpleM' }], ['Tail', '1d8 + 6'], ['Hurl Flame', '4d6', { attackType: 'ranged', classification: 'spell' }]],
    expected: { 'Fork': [2, true], 'Tail': [1, false], 'Hurl Flame': [1, true] },
  },
  {
    // 'or ... twice' after the weapon
    monster: 'Efreeti',
    desc: 'The efreeti makes two scimitar attacks or uses its Hurl Flame twice.',
    weapons: [['Scimitar', ['2d6 + 6', '2d6']], ['Hurl Flame', '5d6']],
    expected: { 'Scimitar': [2, true], 'Hurl Flame': [2, false] },
  },
  {
    // weapon named, with no number after it
    monster: 'Mummy',
    desc: 'The mummy can use its Dreadful Glare and makes one attack with its rotting fist.',
    weapons: [['Rotting Fist', ['2d6 + 3', '3d6']]],
    expected: { 'Rotting Fist': [1, true] },
  },
  {
    // plural weapon name, with no number after it
    monster: 'Chain Devil',
    desc: 'The devil makes two attacks with its chains.',
    weapons: [['Chain', '2d6 + 4']],
    expected: { Chain: [2, true] },
  },
  {
    // 'either ... or': a choice, so both get the total and the glaive is checked as the
    // highest-damage weapon. 'Claw (Oni Form Only)' is found without its parenthetical
    monster: 'Oni',
    desc: 'The oni makes two attacks, either with its claws or its glaive.',
    weapons: [['Glaive', '2d10 + 4'], ['Claw (Oni Form Only)', '1d8 + 4']],
    expected: { 'Glaive': [2, true], 'Claw (Oni Form Only)': [2, false] },
  },
  {
    // no number word: the single weapon is checked with 1 attack
    monster: 'Hydra',
    desc: 'The hydra makes as many bite attacks as it has heads.',
    weapons: [['Bite', '1d10 + 5']],
    expected: { Bite: [1, true] },
  },
  {
    // 'or two ranged attacks': the longbow's 2 × 7 beat the shortsword's 2 × 6
    monster: 'Scout',
    desc: 'The scout makes two melee attacks or two ranged attacks.',
    weapons: [['Shortsword', '1d6 + 2', { weaponType: 'martialM' }], ['Longbow', '1d8 + 2', { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { Shortsword: [2, false], Longbow: [2, true] },
  },
  {
    // a tie keeps the main option; Life Drain may only replace a longsword attack, and deals less
    monster: 'Wight',
    desc: 'The wight makes two longsword attacks or two longbow attacks. It can use its Life Drain in place of one longsword attack.',
    weapons: [['Longbow', '1d8 + 2', { weaponType: 'martialR', attackType: 'ranged' }], ['Longsword', '1d8 + 2', { weaponType: 'martialM' }], ['Life Drain', '1d6 + 2']],
    expected: { 'Longbow': [2, false], 'Longsword': [2, true], 'Life Drain': [1, false] },
  },
  {
    // two paragraphs; the hybrid form's two claws deal the most. The bite isn't in the Multiattack
    monster: 'Weretiger',
    desc: '<p>In humanoid form, the weretiger makes two scimitar attacks or two longbow attacks.</p><p>In hybrid form, it can attack like a humanoid or make two claw attacks.</p>',
    weapons: [['Bite (Tiger or Hybrid Form Only)', '1d10 + 3'], ['Claw (Tiger or Hybrid Form Only)', '1d8 + 3'], ['Scimitar (Humanoid or Hybrid Form Only)', '1d6 + 3', { weaponType: 'martialM' }], ['Longbow (Humanoid or Hybrid Form Only)', '1d8 + 2', { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { 'Bite (Tiger or Hybrid Form Only)': [1, false], 'Claw (Tiger or Hybrid Form Only)': [2, true], 'Scimitar (Humanoid or Hybrid Form Only)': [2, false], 'Longbow (Humanoid or Hybrid Form Only)': [2, false] },
  },
  {
    // 'or two with its longbow' is an alternative to both melee attacks
    monster: 'Centaur',
    desc: 'The centaur makes two attacks: one with its pike and one with its hooves or two with its longbow.',
    weapons: [['Pike', '1d10 + 4', { weaponType: 'martialM' }], ['Hooves', '2d6 + 4'], ['Longbow', '1d8 + 2', { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { Pike: [1, true], Hooves: [1, true], Longbow: [2, false] },
  },
  {
    // 'or three with its tail spikes': 3 × 8 beat a bite (8) and two claws (2 × 7)
    monster: 'Manticore',
    desc: 'The manticore makes three attacks: one with its bite and two with its claws or three with its tail spikes.',
    weapons: [['Bite', '1d8 + 3'], ['Claw', '1d6 + 3'], ['Tail Spike', '1d8 + 3', { attackType: 'ranged' }]],
    expected: { 'Bite': [1, false], 'Claw': [2, false], 'Tail Spike': [3, true] },
  },
  {
    // dashes set off the melee parts; the melee option deals more
    monster: 'Medusa',
    desc: 'The medusa makes either three melee attacks - one with its snake hair and two with its shortsword - or two ranged attacks with its longbow.',
    weapons: [['Snake Hair', ['1d4 + 2', '4d6']], ['Shortsword', '1d6 + 2', { weaponType: 'martialM' }], ['Longbow', ['1d8 + 2', '2d6'], { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { 'Snake Hair': [1, true], 'Shortsword': [2, true], 'Longbow': [2, false] },
  },
  {
    // two melee attacks with any melee weapon: both with the sword, which deals more
    monster: 'Iron Golem',
    desc: 'The golem makes two melee attacks.',
    weapons: [['Slam', '3d8 + 7'], ['Sword', '3d10 + 7', { weaponType: 'martialM' }]],
    expected: { Slam: [2, false], Sword: [2, true] },
  },
  {
    // three paragraphs; the spear is a melee weapon, so the ranged option has none
    monster: 'Gladiator',
    desc: '<p>The gladiator makes three melee attacks or two ranged attacks.</p><p>Melee: Spear, Shield Bash</p><p>Ranged: Spear</p>',
    weapons: [['Spear', '2d6 + 4', { weaponType: 'simpleM' }], ['Shield Bash', '2d4 + 4']],
    expected: { 'Spear': [3, true], 'Shield Bash': [3, false] },
  },
  {
    // one attack with each of two weapons; all deal the same, so the first two in item order
    monster: 'Lizardfolk',
    desc: 'The lizardfolk makes two melee attacks, each one with a different weapon.',
    weapons: [['Bite', '1d6 + 2'], ['Heavy Club', '1d6 + 2', { weaponType: 'martialM' }], ['Javelin', '1d6 + 2', { weaponType: 'simpleM' }], ['Spiked Shield', '1d6 + 2', { weaponType: 'martialM' }]],
    expected: { 'Bite': [1, true], 'Heavy Club': [1, true], 'Javelin': [1, false], 'Spiked Shield': [1, false] },
  },
  {
    // at most one tusks attack; tusks and maul deal the same, so one with each
    monster: 'Wereboar',
    desc: 'The wereboar makes two attacks, only one of which can be with its tusks.',
    weapons: [['Tusks (Boar or Hybrid Form Only)', '2d6 + 3'], ['Maul (Humanoid or Hybrid Form Only)', '2d6 + 3', { weaponType: 'martialM' }]],
    expected: { 'Tusks (Boar or Hybrid Form Only)': [1, true], 'Maul (Humanoid or Hybrid Form Only)': [1, true] },
  },
  {
    // at most one bite, which deals the most: a bite and a claws attack
    monster: 'Vampire Spawn',
    desc: 'The vampire makes two attacks, only one of which can be a bite attack.',
    weapons: [['Bite', ['1d6 + 3', '2d6']], ['Claws', '2d4 + 3']],
    expected: { Bite: [1, true], Claws: [1, true] },
  },
  {
    // three attacks with any weapon: all with the longsword, which deals more
    monster: 'Erinyes',
    desc: 'The erinyes makes three attacks.',
    weapons: [['Longsword', ['1d8 + 4', '3d8'], { weaponType: 'martialM' }], ['Longbow', ['1d8 + 3', '3d8'], { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { Longsword: [3, true], Longbow: [3, false] },
  },
  {
    // 'one attack with its bite': the tendrils aren't a weapon
    monster: 'Roper',
    desc: 'The roper makes four attacks with its tendrils, uses Reel, and makes one attack with its bite.',
    weapons: [['Bite', '4d8 + 4']],
    expected: { Bite: [1, true] },
  },
  {
    // the claws (13) replace one other attack; bite and stinger deal the same, so the first
    monster: 'Wyvern',
    desc: 'The wyvern makes two attacks: one with its bite and one with its stinger. While flying, it can use its claws in place of one other attack.',
    weapons: [['Bite', '2d6 + 4'], ['Claws', '2d8 + 4'], ['Stinger', '2d6 + 4']],
    expected: { Bite: [1, false], Claws: [1, true], Stinger: [1, true] },
  },
  {
    // 'claws or spear' without a second 'its': the spear deals more
    monster: 'Sahuagin',
    desc: 'The sahuagin makes two melee attacks: one with its bite and one with its claws or spear.',
    weapons: [['Spear', '1d6 + 1', { weaponType: 'simpleM' }], ['Bite', '1d4 + 1'], ['Claws', '1d4 + 1']],
    expected: { Spear: [1, true], Bite: [1, true], Claws: [1, false] },
  },
  {
    // 'use Hurl Flame twice' without 'its'; the melee attacks deal more
    monster: 'Barbed Devil',
    desc: 'The devil makes three melee attacks: one with its tail and two with its claws. Alternatively, it can use Hurl Flame twice.',
    weapons: [['Claw', '1d6 + 3'], ['Tail', '2d6 + 3'], ['Hurl Flame', '3d6', { attackType: 'ranged', classification: 'spell' }]],
    expected: { 'Claw': [2, true], 'Tail': [1, true], 'Hurl Flame': [2, false] },
  },
  {
    // a second 'N <weapon> attack' clause
    monster: 'Xorn',
    desc: 'The xorn makes three claw attacks and one bite attack.',
    weapons: [['Bite', '3d6 + 3'], ['Claw', '1d6 + 3']],
    expected: { Bite: [1, true], Claw: [3, true] },
  },
  {
    // 'one to constrict'
    monster: 'Behir',
    desc: 'The behir makes two attacks: one with its bite and one to constrict.',
    weapons: [['Bite', '3d10 + 6'], ['Constrict', ['2d10 + 6', '2d10']]],
    expected: { Bite: [1, true], Constrict: [1, true] },
  },
  {
    // the text says 'stinger', the item is 'Tail Stinger'
    monster: 'Purple Worm',
    desc: 'The worm makes two attacks: one with its bite and one with its stinger.',
    weapons: [['Bite', '3d8 + 9'], ['Tail Stinger', '3d6 + 9']],
    expected: { 'Bite': [1, true], 'Tail Stinger': [1, true] },
  },
  {
    // one option per form; the bear's two claws deal more. The bite isn't in the Multiattack
    monster: 'Werebear',
    desc: 'In bear form, the werebear makes two claw attacks. In humanoid form, it makes two greataxe attacks. In hybrid form, it can attack like a bear or a humanoid.',
    weapons: [['Bite (Bear or Hybrid Form Only)', '2d10 + 4'], ['Claw (Bear or Hybrid Form Only)', '2d8 + 4'], ['Greataxe (Humanoid or Hybrid Form Only)', '1d12 + 4', { weaponType: 'martialM' }]],
    expected: { 'Bite (Bear or Hybrid Form Only)': [1, false], 'Claw (Bear or Hybrid Form Only)': [2, true], 'Greataxe (Humanoid or Hybrid Form Only)': [2, false] },
  },
  {
    // 'can also make a shortsword attack' adds one
    monster: 'Veteran',
    desc: 'The veteran makes two longsword attacks. If it has a shortsword drawn, it can also make a shortsword attack.',
    weapons: [['Longsword', '1d8 + 3', { weaponType: 'martialM' }], ['Shortsword', '1d6 + 3', { weaponType: 'simpleM' }], ['Heavy Crossbow', '1d10 + 1', { weaponType: 'martialR', attackType: 'ranged' }]],
    expected: { 'Longsword': [2, true], 'Shortsword': [1, true], 'Heavy Crossbow': [1, false] },
  },
]

describe('prepareMonsters multiattack detection, SRD 5.1 monsters', () => {
  it.each(srdMultiattacks)('$monster: $desc', async ({ monster: name, desc, weapons, expected }) => {
    expect(await detect(monster(name, desc, weapons))).toEqual(expected)
  })
})

describe('prepareMonsters Extra Attack detection, SRD 5.1 fighter', () => {
  // dnd5e's SRD 5.1 fighter has Extra Attack, not 'Extra Attack (Fighter)'
  const fighterExtraAttack = '<p>You can attack twice, instead of once, whenever you take the Attack action on your turn.</p><p>The number of attacks increases to three when you reach 11th level in this class and to four when you reach 20th level in this class.</p>'

  it.each([[5, 2], [11, 3], [20, 4]])('gives a level %i SRD 5.1 fighter %i attacks from its Extra Attack text', async (level, attacks) => {
    const fighter = actor('Fighter', [feature('Extra Attack', fighterExtraAttack), weapon('Longsword', '1d8')], { type: 'character', level, classes: { fighter: level } })
    expect(await detect(fighter)).toEqual({ Longsword: [attacks, true] })
  })

  // the SRD counts levels in the fighter class, not character level
  it('counts a multiclass fighter\'s attacks from its fighter levels', async () => {
    const fighter = actor('Fighter', [feature('Extra Attack', fighterExtraAttack), weapon('Longsword', '1d8')], { type: 'character', level: 11, classes: { fighter: 5, rogue: 6 } })
    expect(await detect(fighter)).toEqual({ Longsword: [2, true] })
  })
})
