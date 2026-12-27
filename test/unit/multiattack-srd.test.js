import { describe, it, expect, beforeEach } from 'vitest'
import { prepareMonsters } from '../../scripts/ui/dialog/dialog-context.js'
import { findMonsterActor, findMonsterActors, getMonsterKeys, isSameMonster } from '../../scripts/core/monsters.js'

// Baseline for the multiattack detection in prepareMonsters (its loop over the
// actor's weapons, getMultiattackFromActor and the damage helpers they call).
//
// SRD descriptions are SRD 5.1 Multiattack text as dnd5e's monsters compendium has
// it, after flattenEnrichedHTML (enricher links become their label). Weapons are
// dummies named after the monster's attack items, with their SRD damage: dice plus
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

// Stand-in for Foundry's Roll, for 'NdM + K' formulas: alter() multiplies then adds
// dice (and multiplies numbers, with multiplyNumeric), evaluate() totals the maximum,
// evaluateSync() the minimum or maximum.
// Checked against Foundry 13.351 and 14.371: a multiplier of 0 zeroes the dice before adding
// (cantrip damage relies on this), and multiplyNumeric defaults to false.
class Roll {
  constructor(formula) {
    this.terms = formula.split('+').map(term => term.trim()).map((term) => {
      const dice = term.match(/^(\d+)d(\d+)$/)
      return dice ? { number: Number(dice[1]), faces: Number(dice[2]) } : { number: Number(term) }
    })
  }

  get formula() {
    return this.terms.map(term => (term.faces ? `${term.number}d${term.faces}` : term.number)).join(' + ')
  }

  alter(multiply, add, { multiplyNumeric = false } = {}) {
    for (const term of this.terms) {
      if (term.faces) term.number = term.number * multiply + add
      else if (multiplyNumeric) term.number *= multiply
    }
    return this
  }

  async evaluate() {
    this.total = this.terms.reduce((sum, term) => sum + term.number * (term.faces ?? 1), 0)
    return this
  }

  // minimize rolls 1 on every die, maximize rolls each die's face count
  evaluateSync({ minimize = false } = {}) {
    this.total = this.terms.reduce((sum, term) => sum + term.number * (minimize ? 1 : (term.faces ?? 1)), 0)
    return this
  }
}

let settings

beforeEach(() => {
  settings = { autoDetectMultiattacks: 2, showMultiattackDescription: false, splitMobsByWeapons: true }
  game.settings = { get: (scope, key) => settings[key] }
  game.i18n = { localize: key => key }
  globalThis.Roll = Roll
  // Foundry adds String.prototype.capitalize; the dialog's damage text uses it
  String.prototype.capitalize ??= function () {
    return this.charAt(0).toUpperCase() + this.slice(1)
  }
  globalThis.foundry.applications.ux = {
    TextEditor: { implementation: { enrichHTML: async html => html } },
  }
})

// a dnd5e damage field, for the versatile damage getAttackData builds
function damageField(number, denomination) {
  return {
    number,
    denomination,
    get formula() {
      return `${this.number}d${this.denomination}`
    },
    clone() {
      return damageField(this.number, this.denomination)
    },
    steppedDenomination() {
      return this.denomination + 2
    },
  }
}

/**
 * A dnd5e 4+ weapon or cantrip with one attack activity
 * @param {string} name - item name
 * @param {string|string[]|null} dice - damage formula, one per damage part, or null for no damage
 * @param {object} [options]
 * @param {string} [options.type] - 'weapon' or 'spell'
 * @param {number} [options.versatile] - versatile damage die, e.g. 10 for 1d10
 * @param {number} [options.magicalBonus] - magical bonus added to the first damage part
 * @param {object} [options.range] - attack range, 5 ft. by default
 * @param {string} [options.weaponType] - system.type.value, e.g. 'simpleM'; 'natural' by default
 * @param {string} [options.attackType] - 'melee' (default) or 'ranged'
 * @param {string} [options.classification] - 'weapon', or 'spell' (the default for spells)
 * @returns {object} item mock
 */
function weapon(name, dice, { type = 'weapon', versatile, magicalBonus, range = { value: 5, units: 'ft' }, weaponType = 'natural', attackType = 'melee', classification = type === 'spell' ? 'spell' : 'weapon' } = {}) {
  const parts = [dice ?? []].flat()
  const activity = {
    type: 'attack',
    // as dnd5e's AttackActivityData#actionType
    actionType: `${attackType === 'ranged' ? 'r' : 'm'}${classification === 'spell' ? 'sak' : 'wak'}`,
    ability: 'none',
    damage: { parts: parts.map(formula => ({ formula, types: new Set(['slashing']), base: false })) },
    range,
    labels: { modifier: '+4' },
    rollDamage() {},
  }
  return {
    id: name.toLowerCase().replaceAll(' ', '-'),
    name,
    type,
    img: '',
    system: {
      activities: { getByType: activityType => (activityType === 'attack' ? [activity] : []) },
      properties: new Set(versatile ? ['ver'] : []),
      damage: { base: damageField(1, 8), versatile: damageField(versatile ? 1 : 0, versatile ?? 0) },
      level: 0,
      magicAvailable: magicalBonus > 0,
      magicalBonus,
      type: { value: weaponType },
    },
  }
}

/**
 * A feature item, such as Multiattack or Extra Attack
 * @param {string} name - item name
 * @param {string} desc - flattened description, or HTML when it starts with '<' (several paragraphs)
 * @returns {object} item mock
 */
function feature(name, desc) {
  return {
    id: name.toLowerCase().replaceAll(' ', '-'),
    name,
    type: 'feat',
    system: { description: { value: desc.startsWith('<') ? desc : `<p>${desc}</p>` }, activities: { getByType: () => [] } },
  }
}

/**
 * An actor with the given items, in item order
 * @param {string} name - actor name
 * @param {object[]} items - item mocks
 * @param {object} [options]
 * @param {string} [options.type] - 'npc' or 'character'
 * @param {number} [options.level] - caster level for an npc, character level otherwise
 * @returns {object} actor mock
 */
function actor(name, items, { type = 'npc', level = 1 } = {}) {
  const result = {
    id: name.toLowerCase().replaceAll(' ', '-'),
    name,
    img: '',
    type,
    system: { attributes: { spell: { level } }, details: { level } },
    items: {
      contents: items,
      filter: fn => items.filter(fn),
      getName: itemName => items.find(i => i.name === itemName),
    },
  }
  for (const item of items) item.actor = result
  return result
}

/**
 * An NPC with a Multiattack feature and dummy weapons
 * @param {string} name - monster name
 * @param {string} desc - flattened Multiattack description
 * @param {Array<[string, string|string[]|null, object?]>} weapons - [name, damage, options] per weapon, as for weapon()
 * @returns {object} actor mock
 */
function monster(name, desc, weapons) {
  return actor(name, [feature('Multiattack', desc), ...weapons.map(([weaponName, dice, options]) => weapon(weaponName, dice, options))])
}

/**
 * The dialog's attack count and pre-check for each of the actor's weapons
 * @param {object} testActor - actor mock
 * @returns {Promise<Object<string, [number, boolean]>>} weapon name -> [numAttack, checked]
 */
async function detect(testActor) {
  const [monsters] = await prepareMonsters([testActor])
  return Object.fromEntries(Object.values(monsters[testActor.id].weapons)
    .map(w => [w.weaponName, [w.numAttack, w.useButtonValue === 'checked']]))
}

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
    // 'one attack with its bite': the tendrils aren't an attack item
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

describe('prepareMonsters multiattack detection, corner cases', () => {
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
      feature('Extra Attack', 'You can attack twice, instead of once, whenever you take the Attack action on your turn.'),
      weapon('Longsword', '1d8'),
      weapon('Eldritch Blast', '1d10', { type: 'spell' }),
      weapon('Fire Bolt', '1d4', { type: 'spell' }),
    ], { type: 'character', level: 5 })
    expect(await detect(warlock)).toEqual({ 'Longsword': [2, false], 'Eldritch Blast': [2, true], 'Fire Bolt': [1, false] })
  })

  // Eldritch Blast scales with character level; past level 20 a fighter keeps four attacks
  it.each([[5, 2, 2], [11, 3, 3], [20, 4, 4], [21, 4, 4]])('gives a level %i fighter %i weapon attacks and %i Eldritch Blast beams', async (level, attacks, beams) => {
    const fighter = actor('Fighter', [
      feature('Extra Attack (Fighter)', 'You can attack twice, instead of once, whenever you take the Attack action on your turn.'),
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

describe('prepareMonsters around multiattack detection', () => {
  const troll = () => monster('Troll', 'The troll makes three attacks: one with its bite and two with its claws.', [['Bite', '1d6'], ['Claw', '2d6']])

  it('treats a missing actor list as empty', async () => {
    expect(await prepareMonsters(null)).toEqual([{}, {}, {}])
  })

  it('counts repeated actors once, adding up their weapons', async () => {
    const actorTroll = troll()
    const [monsters, weapons, availableAttacks] = await prepareMonsters([actorTroll, actorTroll])
    expect(monsters.troll.amount).toBe(2)
    expect(Object.keys(weapons)).toEqual(['bite', 'claw'])
    expect(availableAttacks).toEqual({ bite: 2, claw: 2 })
  })

  // Unlinked tokens of one world actor each have a synthetic actor with the base
  // actor's id (checked on Foundry 13 and 14), even when their items differ. Tokens
  // with different attack items are separate monsters, each with its own pre-check;
  // the Scimitar both have is keyed by monster
  it('splits same-id actors with different weapons into one monster per set of weapons', async () => {
    const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const goblinB = actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6')])
    const [monsters, weapons, availableAttacks] = await prepareMonsters([goblinA, goblinB, goblinA])
    expect(Object.keys(monsters)).toEqual(['goblin', 'goblin~2'])
    expect(monsters.goblin).toMatchObject({ id: 'goblin', actorId: 'goblin', amount: 2 })
    expect(monsters['goblin~2']).toMatchObject({ id: 'goblin~2', actorId: 'goblin', amount: 1, tokenIds: [] })
    expect(monsters.goblin.weapons['goblin-scimitar'].useButtonValue).toBe('checked')
    expect(monsters['goblin~2'].weapons['goblin~2-scimitar'].useButtonValue).toBe('checked')
    expect(monsters['goblin~2'].weapons.handaxe.useButtonValue).toBe('')
    expect(weapons['goblin~2-scimitar']).toBe(goblinB.items.contents[0])
    expect(availableAttacks).toEqual({ 'goblin-scimitar': 2, 'goblin~2-scimitar': 1, 'handaxe': 1 })
  })

  it('splits same-id actors whose weapon was edited on one of them', async () => {
    const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const goblinB = actor('Goblin', [weapon('Scimitar', '2d6 + 2')])
    const [monsters] = await prepareMonsters([goblinA, goblinB])
    expect(monsters.goblin.weapons['goblin-scimitar'].weaponDamageText).toMatch(/^1d6/)
    expect(monsters['goblin~2'].weapons['goblin~2-scimitar'].weaponDamageText).toMatch(/^2d6/)
  })

  it('keeps same-id actors with the same weapons together', async () => {
    const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const goblinB = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const [monsters, , availableAttacks] = await prepareMonsters([goblinA, goblinB])
    expect(Object.keys(monsters)).toEqual(['goblin'])
    expect(availableAttacks).toEqual({ scimitar: 2 })
  })

  // e.g. actors made from the same compendium entry: before, only the first one listed it
  it('lists an item id that different actors share on each of them', async () => {
    const goblin = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
    const boss = actor('Goblin Boss', [weapon('Scimitar', '1d6 + 2')])
    const [monsters, , availableAttacks] = await prepareMonsters([goblin, boss])
    expect(Object.keys(monsters.goblin.weapons)).toEqual(['goblin-scimitar'])
    expect(Object.keys(monsters['goblin-boss'].weapons)).toEqual(['goblin-boss-scimitar'])
    expect(availableAttacks).toEqual({ 'goblin-scimitar': 1, 'goblin-boss-scimitar': 1 })
  })

  describe('keeps a token group\'s checkboxes when another group of its actor goes', () => {
    // an unlinked token's actor
    const tokenActor = (tokenId, items) => Object.assign(actor('Goblin', items), { isToken: true, token: { id: tokenId } })
    const goblinA = () => tokenActor('token-a', [weapon('Longsword', '1d8')])
    const goblinB = () => tokenActor('token-b', [weapon('Longsword', '1d8'), weapon('Handaxe', '1d6')])

    it('records the group\'s tokens', async () => {
      const [monsters] = await prepareMonsters([goblinA(), goblinB(), tokenActor('token-c', [weapon('Longsword', '1d8')])])
      expect(monsters.goblin.tokenIds).toEqual(['token-a', 'token-c'])
      expect(monsters['goblin~2'].tokenIds).toEqual(['token-b'])
    })

    // 'goblin-longsword' becomes 'longsword'
    it('when the later group goes', async () => {
      const [a, b] = [goblinA(), goblinB()]
      const [monsters] = await prepareMonsters([a, b])
      monsters.goblin.weapons['goblin-longsword'].useButtonValue = ''
      const [kept] = await prepareMonsters([a], true, monsters)
      expect(kept.goblin.weapons.longsword.useButtonValue).toBe('')
    })

    // 'goblin~2' becomes 'goblin', and its weapons are keyed by item id
    it('when the earlier group goes', async () => {
      const [a, b] = [goblinA(), goblinB()]
      const [monsters] = await prepareMonsters([a, b])
      monsters['goblin~2'].weapons['goblin~2-longsword'].useButtonValue = ''
      monsters['goblin~2'].weapons.handaxe.useButtonValue = 'checked'
      const [kept] = await prepareMonsters([b], true, monsters)
      expect(kept.goblin.weapons.longsword.useButtonValue).toBe('')
      expect(kept.goblin.weapons.handaxe.useButtonValue).toBe('checked')
    })
  })

  describe('with splitMobsByWeapons off', () => {
    beforeEach(() => {
      settings.splitMobsByWeapons = false
    })

    // as before tokens were split: one monster per actor id listing every token's
    // weapons, each counted by the tokens that have it; but only one pre-check
    it('groups same-id actors into one monster with all their weapons', async () => {
      const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
      const goblinB = actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6')])
      const [monsters, weapons, availableAttacks] = await prepareMonsters([goblinA, goblinB, goblinA])
      expect(Object.keys(monsters)).toEqual(['goblin'])
      expect(monsters.goblin.amount).toBe(3)
      expect(availableAttacks).toEqual({ scimitar: 3, handaxe: 1 })
      expect(weapons.scimitar).toBe(goblinA.items.contents[0])
      expect(monsters.goblin.weapons.scimitar.useButtonValue).toBe('checked')
      expect(monsters.goblin.weapons.handaxe.useButtonValue).toBe('')
    })

    it('keys and compares actors by id alone', () => {
      const goblinA = actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
      const goblinB = actor('Goblin', [weapon('Handaxe', '1d6')])
      expect(getMonsterKeys([goblinA, goblinB])).toEqual(['goblin', 'goblin'])
      expect(findMonsterActors([goblinA, goblinB], 'goblin')).toEqual([goblinA, goblinB])
      expect(isSameMonster(goblinA, goblinB)).toBe(true)
      expect(isSameMonster(goblinA, actor('Ogre', [weapon('Scimitar', '1d6 + 2')]))).toBe(false)
    })
  })

  it('pre-checks a weapon whose monster or key is gone from the previous checkboxes', async () => {
    const [monsters] = await prepareMonsters([troll()], true, { ogre: { weapons: {} } })
    expect(monsters.troll.weapons.bite.useButtonValue).toBe('checked')
  })

  // with nothing checked, the weapon with the highest average damage over all its damage
  // parts is: the dagger's poison (1d4 + 3d6, average 13) beats the greatsword (2d6, 7)
  it('pre-checks the weapon with the highest average damage, extra damage included', async () => {
    const assassin = actor('Assassin', [weapon('Greatsword', '2d6'), weapon('Dagger', ['1d4', '3d6'])])
    expect(await detect(assassin)).toEqual({ Greatsword: [1, false], Dagger: [1, true] })
  })

  // the "only weapon" check counts the actor's own attack items, whatever other actors
  // the dialog has; a weapon with no damage dice can't be picked by the damage fallback
  it('checks an actor\'s only weapon after other actors\' weapons', async () => {
    const commoner = actor('Commoner', [weapon('Club', '0')])
    const [monsters] = await prepareMonsters([troll(), commoner])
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
    const [monsters] = await prepareMonsters([troll()])
    expect(monsters.troll.multiattackDesc).toBe('The troll makes three attacks: one with its bite and two with its claws.')
  })

  it('uses 1 attack and checks nothing with auto-detect off', async () => {
    settings.autoDetectMultiattacks = 0
    expect(await detect(troll())).toEqual({ Bite: [1, false], Claw: [1, false] })
  })

  it('counts attacks but checks nothing with auto-detect set to counts only', async () => {
    settings.autoDetectMultiattacks = 1
    expect(await detect(troll())).toEqual({ Bite: [1, false], Claw: [2, false] })
  })

  it('keeps the previous checkboxes when asked to', async () => {
    const oldMonsters = { troll: { weapons: { bite: { useButtonValue: '' }, claw: { useButtonValue: 'checked' } } } }
    const [monsters] = await prepareMonsters([troll()], true, oldMonsters)
    expect(monsters.troll.weapons.bite.useButtonValue).toBe('')
    expect(monsters.troll.weapons.claw.useButtonValue).toBe('checked')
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

describe('monster groups', () => {
  const goblinA = () => actor('Goblin', [weapon('Scimitar', '1d6 + 2')])
  const goblinB = () => actor('Goblin', [weapon('Scimitar', '1d6 + 2'), weapon('Handaxe', '1d6')])

  it('keys actors by id, then by attack items in order of first appearance', () => {
    const [a, b, c, ogre] = [goblinA(), goblinB(), goblinA(), actor('Ogre', [weapon('Club', '2d8')])]
    expect(getMonsterKeys([b, ogre, a, c, b])).toEqual(['goblin', 'ogre', 'goblin~2', 'goblin~2', 'goblin'])
  })

  it('ignores item order and items that are not attacks', () => {
    const a = actor('Goblin', [weapon('Handaxe', '1d6'), feature('Nimble Escape', ''), weapon('Scimitar', '1d6 + 2')])
    expect(getMonsterKeys([goblinB(), a])).toEqual(['goblin', 'goblin'])
  })

  it('finds a group\'s actors, and the actor to add to it', () => {
    const [a, b, c] = [goblinA(), goblinB(), goblinA()]
    expect(findMonsterActors([a, b, c], 'goblin~2')).toEqual([b])
    expect(findMonsterActors([a, b, c], 'goblin')).toEqual([a, c])
    expect(findMonsterActor([a, b, c], 'goblin~2', new Map())).toBe(b)
    expect(findMonsterActor([a], 'goblin~2', new Map())).toBeUndefined()
  })

  it('tells whether two actors are the same monster', () => {
    expect(isSameMonster(goblinA(), goblinA())).toBe(true)
    expect(isSameMonster(goblinA(), goblinB())).toBe(false)
    expect(isSameMonster(goblinA(), actor('Hobgoblin', [weapon('Scimitar', '1d6 + 2')]))).toBe(false)
  })
})
