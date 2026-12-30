// dnd5e 4+ actor and item mocks, and the Foundry globals they need, for tests of
// prepareMonsters, the multiattack parser and monster grouping
import { prepareMonsters } from '../../../scripts/ui/dialog/dialog-context.js'

// Stand-in for Foundry's Roll, for 'NdM + K' formulas: alter() multiplies then adds
// dice (and multiplies numbers, with multiplyNumeric), evaluate() totals the maximum,
// evaluateSync() the minimum or maximum.
// Checked against Foundry 13.351 and 14.371: a multiplier of 0 zeroes the dice before adding
// (cantrip damage relies on this), and multiplyNumeric defaults to false.
export class Roll {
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

/**
 * Stub the Foundry globals prepareMonsters and the multiattack parser use, reading
 * settings from the given object, so a test can change one by changing the object
 * @returns {object} the module settings, with the defaults these tests assume
 */
export function installMocks() {
  const settings = { autoDetectMultiattacks: 2, showMultiattackDescription: false, splitMobsByWeapons: true }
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
  return settings
}

// a dnd5e damage field, for the versatile damage getAttackData builds
export function damageField(number, denomination) {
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
export function weapon(name, dice, { type = 'weapon', versatile, magicalBonus, range = { value: 5, units: 'ft' }, weaponType = 'natural', attackType = 'melee', classification = type === 'spell' ? 'spell' : 'weapon' } = {}) {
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
export function feature(name, desc) {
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
 * @param {Object<string, number>} [options.classes] - levels per class identifier, as Actor5e#classes
 *   gives them; left out, the actor has no classes property
 * @returns {object} actor mock
 */
export function actor(name, items, { type = 'npc', level = 1, classes } = {}) {
  const result = {
    id: name.toLowerCase().replaceAll(' ', '-'),
    name,
    img: '',
    type,
    system: { attributes: { spell: { level } }, details: { level } },
    ...(classes && { classes: Object.fromEntries(Object.entries(classes).map(([id, levels]) => [id, { system: { levels } }])) }),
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
export function monster(name, desc, weapons) {
  return actor(name, [feature('Multiattack', desc), ...weapons.map(([weaponName, dice, options]) => weapon(weaponName, dice, options))])
}

/**
 * The dialog's attack count and pre-check for each of the actor's weapons
 * @param {object} testActor - actor mock
 * @returns {Promise<Object<string, [number, boolean]>>} weapon name -> [numAttack, checked]
 */
export async function detect(testActor) {
  const [monsters] = await prepareMonsters([testActor])
  return Object.fromEntries(Object.values(monsters[testActor.id].weapons)
    .map(w => [w.weaponName, [w.numAttack, w.useButtonValue === 'checked']]))
}
