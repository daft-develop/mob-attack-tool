import { getActivityFromItem, isMobAttackItem } from './core/attack.js'
import { getAverageDamage, getScalingFactor } from './core/damage.js'
import { flattenEnrichedHTML } from './foundry/text.js'
import { getClassLevel } from './system/dnd5e.js'

/**
 * The feature that sets an actor's number of attacks: its Multiattack, else the Extra Attack
 * feature giving the most attacks, whatever the item order. SRD 5.2 fighters get Two Extra
 * Attacks (level 11) and Three Extra Attacks (level 20) next to Extra Attack.
 * @param {Actor5e} actor - the actor
 * @returns {Item5e|undefined} the feature, or undefined if the actor has none
 */
function findAttackFeature(actor) {
  const items = actor.items.contents
  return items.find(i => i.name.startsWith('Multiattack'))
    ?? items.find(i => i.name === 'Three Extra Attacks')
    ?? items.find(i => i.name === 'Two Extra Attacks')
    ?? items.find(i => i.name.startsWith('Extra Attack'))
}

/**
 * Plain-text description of an actor's Multiattack or Extra Attack feature (see
 * findAttackFeature), flattened (see flattenEnrichedHTML) so the multiattack parser can
 * split on spaces.
 * @param {Actor5e} actor - The actor to inspect.
 * @returns {Promise<string>} The description, or '' if the actor has no such feature.
 */
export async function flattenMultiExtraDesc(actor) {
  const feature = findAttackFeature(actor)
  return flattenEnrichedHTML(feature?.system?.description?.value, feature)
}

// number words the parser reads, and digits ("makes 2 pincer attacks", as dnd5e's SRD 5.2
// Chuul has it)
const dictStrNum = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const spelledNumbers = Object.keys(dictStrNum).join('|')
const numberWords = `${spelledNumbers}|\\d+`

/**
 * The number a number word or digits stand for
 * @param {string} [word] - a match of numberWords
 * @returns {number|undefined} the number, or undefined for no word
 */
function toNumber(word) {
  return dictStrNum[word] ?? (/^\d+$/.test(word ?? ``) ? Number(word) : undefined)
}

// Regex patterns for Multiattack text. Named groups (?<weapon>...) are read
// as <match>.groups.weapon

// The opening clause: the first number that leads up to "attack(s)" without a sentence or
// clause break or another number, and the words between them, e.g. "three melee attacks"
// (kind "melee"), "two scimitar attacks" (kind "scimitar") or "one attack" (no kind). The
// kind is optional and lazy, so it ends at the first "attack(s)". With no number in it, a
// distance or spell level earlier in the clause ("moves up to 10 feet and makes two ...")
// isn't the count
const headPattern = new RegExp(`\\b(?<count>${numberWords}) (?:(?<kind>(?:(?!\\b(?:${numberWords})\\b)[^.:;,])*?) )??attacks?\\b`)

// Where a weapon's words end: at a clause break (a dash too: "- one with its snake hair and
// two with its shortsword -"), "and" or "or"
const partEnd = `(?=[,.:;]| [-–—](?: |$)| and | or |$)`

// A weapon part: "two with its claws", "one attack with its bite", "with its glaive",
// "uses its hurl flame twice" or "use hurl flame twice". An optional number, the weapon's
// words, any parenthetical ("claws (hybrid form only)") and an optional "twice"
const partPattern = new RegExp(`(?:\\b(?<count>${numberWords}) (?:attacks? )?)?(?:with )?\\b(?:its|uses?(?: its)?) (?<weapon>[a-z][a-z' -]*?)(?: \\([^)]*\\))?(?<twice> twice)?${partEnd}`, 'g')

// Weapon parts in shapes only a few SRD 5.1 Multiattacks use, which partPattern misses.
// Each names its groups as partPattern does: count and weapon (none has "twice")
const specialPartPatterns = [
  // SRD 5.1 Xorn: "makes three claw attacks and one bite attack", a second
  // "<number> <weapon> attack" clause after the opening one. SRD 5.2 lists more of them
  // ("one ram attack, one bite attack, and one claw attack") and may repeat the verb
  // (Roper: "makes two tentacle attacks, uses reel, and makes two bite attacks"). Not a share
  // of the attacks: "three attacks, two of which can be shield bash attacks"
  new RegExp(`(?:,|\\band)(?: and)?(?: makes)? (?<count>${numberWords}) (?!of\\b)(?<weapon>[a-z][a-z' -]*?) attacks?\\b`, 'g'),
  // SRD 5.1 Behir: "one with its bite and one to constrict", an attack named by its verb
  new RegExp(`\\b(?<count>${numberWords}) to (?<weapon>[a-z][a-z' -]*?)${partEnd}`, 'g'),
  // SRD 5.1 Veteran: "If it has a shortsword drawn, it can also make a shortsword attack",
  // one attack on top of the opening clause's
  /\bcan also make (?<count>an?) (?<weapon>[a-z][a-z' -]*?) attack\b/g,
]

// Names Multiattack text uses for a weapon other than the item's own name, by item
// name in lower case without a parenthetical
const weaponAliases = {
  // SRD 5.1 Purple Worm: "one with its bite and one with its stinger", for its Tail Stinger
  'tail stinger': ['stinger'],
}

// A sentence that starts with a form ("In bear form, the werebear makes two claw attacks.
// In humanoid form, it makes two greataxe attacks."): SRD 5.1 Werebear and Weretiger give
// one option per form, so each such sentence after the first is an alternative
const formSentencePattern = /^in [a-z' -]+ form,/

// A second weapon right after a part, without its own "its": "with its claws or spear"
const bareOrPattern = new RegExp(`^ or (?!(?:its|uses?|makes?|${numberWords})\\b)(?<weapon>[a-z][a-z' -]*?)(?: \\([^)]*\\))?${partEnd}`)

// A limit on one weapon: "only one of which can be with its tusks", "... can be a bite attack"
const limitPattern = /,? only one of which can be (?:with its |an? )?(?<weapon>[a-z][a-z' -]*?)(?: attack)?(?=[,.:;]|$)/

// SRD 5.2: the weapons that make the attacks, in any mix: "makes two attacks, using scimitar
// or shortbow in any combination", "... using bite, claw, or harpoon ...". Tarrasque gives
// those attacks their own count: "one bite attack and three other attacks, using claw or tail"
const usingPattern = new RegExp(`(?: and (?<count>${numberWords}) other attacks)?,? using (?:its )?(?<list>[a-z][a-z' ,-]*?) in any combination`)

// A limit on every weapon: "each one with a different weapon"
const eachDifferentPattern = /\beach (?:one )?with a different weapon\b/

// A sentence that lets a weapon replace an attack: "It can use Hurl Flame in place of any
// melee attack", "... its claws in place of one other attack", "... in place of one longsword
// attack". The weapon, whether it replaces one attack or any, and the attacks it may replace
const substitutePattern = /\buse (?:its )?(?<weapon>[a-z][a-z' -]*?) in place of (?<amount>one|any)(?: other)?(?: (?<of>[a-z][a-z' -]*?))? attack\b/

// The same in SRD 5.2: "It can replace one attack with a Tail attack", "... any attack with a
// use of Poisonous Spittle", "... the Claw attack with a use of Fire Breath if available".
// Whether it replaces one attack or any, the attacks it may replace, and the weapon. It is a
// sentence of its own, so a sentence that only ends with one keeps its attacks
const replacePattern = /^it can replace (?<amount>one|any|the) (?:(?<of>[a-z][a-z' -]*?) )?attack with (?:a use of |an? )?(?<weapon>.+?)(?: attack)?(?: if available)?$/

// Where an alternative to the main option starts, inside a sentence: an "or" before a verb
// ("... or uses its Hurl Flame twice", SRD 5.2 "..., or it makes two Hurl Flame attacks") or
// a number ("... melee attacks or two ranged attacks", "... one with its hooves or two with
// its longbow"). Only a spelled-out number: digits are more often a range ("within 5 or 10
// feet")
const alternativeSplit = new RegExp(` or (?=(?:it )?(?:uses?|makes?|${spelledNumbers}) )`)

// An alternative that depends on something the dialog can't know, such as SRD 5.2 Clay
// Golem's "or it makes three Slam attacks if it used Hasten this turn"; it isn't offered
const conditionalPattern = /\bif\b/

// dnd5e's summoned creatures give their count after the text, as an inline roll of the summon
// level: "The insect makes a number of attacks equal to half this spell's level (round down).
// Number of attacks: 2". It stands in for "a number of"; 0 (not summoned) isn't a count
const summonCountPattern = /\bnumber of attacks: (?<count>\d+)\b/

/**
 * The parts of Multiattack text: its main option, the alternatives to it and the
 * weapons that may replace an attack
 * @param {string} desc - the flattened Multiattack description
 * @returns {{main: MultiattackOption, alternatives: MultiattackOption[], substitutes: MultiattackSubstitute[]}}
 *   the options in text order, with every weapon as the text names it, in lower case
 */
export function parseMultiattackText(desc) {
  const mainSentences = []
  const alternatives = []
  const substitutes = []
  let text = desc.toLowerCase() // lowercase everything for simplicity

  // summons automatically append a "number of" style wording at the end, based on spell level
  // pluck this out first and rewrite the description to follow the more common format:
  // "the summon makes a number of attacks. Number of attacks: 2" becomes "the summon makes 2 attacks".
  const summonCount = text.match(summonCountPattern)
  if (summonCount && Number(summonCount.groups.count) > 0) {
    text = text.replace(summonCountPattern, ``).replace(/\ba number of\b/, summonCount.groups.count)
  }

  // Sort each sentence into the main option, an alternative or a substitute. Order
  // matters: an "Or ..." or form sentence is an alternative whatever else it says
  for (const sentence of text.split(/\.(?:\s+|$)/)) {
    if (!sentence) continue

    // "use its <weapon> in place of <amount>(one|any) [other] <of>(melee|ranged|<weapon>)? attack"
    const substitute = sentence.match(substitutePattern)

    // "it can replace <amount>(one|any|the) <of>(melee|ranged|<weapon>)? attack with a [use of] <weapon> [attack]"
    const replace = sentence.match(replacePattern)

    // "Or the captain makes two ranged attacks with its daggers."
    if (/^(?:or|alternatively)\b/.test(sentence)) alternatives.push(sentence)

    // "in <x> form, ..." (were-creatures): each such sentence after the first is an alternative
    else if (formSentencePattern.test(sentence) && mainSentences.length) alternatives.push(sentence)

    else if (substitute) {
      const { weapon, amount, of = `` } = substitute.groups
      substitutes.push({ name: weapon, one: amount === `one`, of })
    }
    else if (replace) {
      const { weapon, amount, of = `` } = replace.groups
      substitutes.push({ name: weapon, one: amount !== `any`, of })
    }
    // anything else is part of the main option,
    // e.g. "If it has a shortsword drawn, it can also make a shortsword attack."
    else mainSentences.push(sentence)
  }

  const [main, ...inlineAlternatives] = mainSentences.join('. ').split(alternativeSplit)

  return {
    main: parseOption(main),
    // an inline alternative carries the main sentences after it, so only its own is checked
    alternatives: [...inlineAlternatives, ...alternatives].filter(alt => !conditionalPattern.test(alt.split('. ')[0])).map(parseOption),
    substitutes,
  }
}

/**
 * @typedef {object} MultiattackSubstitute
 * @property {string} name - the weapon that may replace an attack
 * @property {boolean} one - whether it replaces only one attack, not any
 * @property {string} of - the attacks it may replace: melee, ranged, a weapon or '' for any
 */

/**
 * @typedef {object} MultiattackOption
 * @property {number} [total] - the number of attacks its opening clause gives, if it has one
 * @property {string} kind - the words between the number and "attacks": melee, ranged, a weapon or ''
 * @property {{name: string, count?: number, choice: boolean}[]} parts - the weapons it names,
 *   with the number of attacks given for each and whether an "or" joins it to the part
 *   before or after it ("either with its claws or its glaive")
 * @property {{name: string, max: number}[]} limits - weapons that may make only some of
 *   its attacks ("only one of which can be with its tusks")
 * @property {number} [maxEach] - the most attacks any one weapon may make, if the text
 *   limits them all ("each one with a different weapon")
 */

/**
 * One option of Multiattack text: its opening clause, then the weapons after it
 * @param {string} text - the option's text, in lower case
 * @returns {MultiattackOption} the option
 */
function parseOption(text) {
  // the opening clause ("makes three melee attacks"): total and kind; parts follow it
  const head = text.match(headPattern)

  // an option without an opening clause, such as "uses its hurl flame twice", is all parts
  let rest = head ? text.slice(head.index + head[0].length) : text

  // a limit names a weapon with "its", so take it out before reading the parts
  const limit = rest.match(limitPattern)
  if (limit) rest = rest.slice(0, limit.index) + rest.slice(limit.index + limit[0].length)

  // so is a "using ... in any combination" list, whose weapons share the option's attacks
  const using = rest.match(usingPattern)
  if (using) rest = rest.slice(0, using.index) + rest.slice(using.index + using[0].length)

  // each part, in text order, and whether an "or" stands between it and the part before it
  const matches = [partPattern, ...specialPartPatterns].flatMap(pattern => [...rest.matchAll(pattern)])
    .sort((a, b) => a.index - b.index)
  const found = []
  for (const part of matches) {
    const end = part.index + part[0].length
    const previous = found.at(-1)
    const { count, weapon, twice } = part.groups
    found.push({
      name: weapon,
      // "a"/"an" in "can also make a shortsword attack" is one attack
      count: twice ? 2 : toNumber(count) ?? (/^an?$/.test(count ?? ``) ? 1 : undefined),
      orBefore: previous !== undefined && /\bor\b/.test(rest.slice(previous.end, part.index)),
      end,
    })
    // "one with its claws or spear": the spear is the other weapon for that attack
    const bare = rest.slice(end).match(bareOrPattern)
    if (bare) found.push({ name: bare.groups.weapon, count: found.at(-1).count, orBefore: true, end: end + bare[0].length })
  }

  // turn found into parts, flagging weapons on either side of an "or" as a choice
  const parts = found.map(({ name, count, orBefore }, i) => ({
    name,
    count,
    choice: orBefore || found[i + 1]?.orBefore === true,
  }))

  // add the "using ... in any combination" weapons, cut from rest so the part patterns
  // wouldn't misread them, as a choice sharing the option's attacks
  if (using) {
    for (const name of splitWeaponList(using.groups.list)) parts.push({ name, count: toNumber(using.groups.count), choice: true })
  }

  return {
    total: toNumber(head?.groups.count),
    kind: head?.groups.kind ?? ``,
    parts,
    limits: limit ? [{ name: limit.groups.weapon, max: 1 }] : [],
    maxEach: eachDifferentPattern.test(rest) ? 1 : undefined,
  }
}

/**
 * The weapons a list in Multiattack text names, SRD 5.2 style: "javelin or morningstar",
 * "bite, claw, or harpoon", "scimitar and pistol"
 * @param {string} list - the list, in lower case
 * @returns {string[]} the weapons as the text names them
 */
function splitWeaponList(list) {
  return list.split(/,? (?:or|and) |, /)
}

/**
 * Number of attacks a weapon gets from the actor's Multiattack, and whether to check it
 * @param {Item5e} weaponData - the weapon, an item on its actor
 * @param {string} desc - the actor's flattenMultiExtraDesc, flattened once per actor by the caller
 * @param {ReturnType<typeof parseMultiattackText>} [parsed] - desc parsed, when the caller
 *   parses it once per actor; parsed here when the actor has a Multiattack otherwise
 * @returns {[number, boolean]} the number of attacks and whether the weapon is pre-checked
 */
export function getMultiattackFromActor(weaponData, desc, parsed) {
  const weaponName = weaponData.name
  const actorData = weaponData.actor
  // If attacker has only one weapon and no multiattack, autoselect it
  let multiattack = [1, actorData.items.contents.filter(isMobAttackItem).length === 1]

  // Eldritch Blast fires one beam per scaling step; a Multiattack that names it may override this
  if (weaponData.type === 'spell' && weaponName === 'Eldritch Blast') {
    multiattack = [getScalingFactor(weaponData), false]
  }

  // Otherwise, find out details about multiattack
  if (hasMultiattack(actorData)) {
    multiattack = parseMultiattack(weaponData, parsed ?? parseMultiattackText(desc)) ?? multiattack
  }

  // Extra Attack works with the Attack action, and casting a spell is another action (SRD 5.1
  // and 5.2), so spells keep their count; features that swap an attack for a cantrip aren't read
  else if (weaponData.type !== 'spell') {
    const extraAttacks = getExtraAttackCount(actorData, desc)
    if (extraAttacks !== undefined) multiattack = [extraAttacks, false]
  }
  return multiattack
}

/**
 * Number of attacks an actor without a Multiattack makes with the Attack action, from its
 * Extra Attack feature (see findAttackFeature). The SRD 5.1 fighter's Extra Attack says
 * the number of attacks increases at levels 11 and 20, which is counted from the actor's
 * fighter levels.
 * @param {Actor5e} actor - the actor
 * @param {string} desc - the actor's flattenMultiExtraDesc: that feature's description
 * @returns {number|undefined} the number of attacks, or undefined with no Extra Attack feature
 */
function getExtraAttackCount(actor, desc) {
  const extraAttack = findAttackFeature(actor)
  if (!extraAttack) return undefined
  // the names count even where a description was edited
  if (extraAttack.name === 'Three Extra Attacks') return 4
  if (extraAttack.name === 'Two Extra Attacks') return 3
  const text = (desc ?? '').toLowerCase()
  if (text.includes('attack four times')) return 4
  if (text.includes('attack three times')) return 3
  // homebrew names such as 'Extra Attack (Fighter)'; dnd5e's fighter features don't name the class
  if (/fighter/i.test(extraAttack.name) || text.includes('number of attacks increases')) {
    // the SRD counts levels in the fighter class
    const level = getClassLevel(actor, 'fighter')
    if (level >= 20) return 4
    if (level >= 11) return 3
  }
  return 2
}

/**
 * Whether an actor has a Multiattack item
 * @param {Actor5e} actor - the actor
 * @returns {boolean} whether one of its items is named Multiattack, or starts so
 */
function hasMultiattack(actor) {
  return actor.items.contents.some(i => i.name.startsWith('Multiattack'))
}

/**
 * Number of attacks a weapon gets from Multiattack text, and whether to check it
 * @param {Item5e} weaponData - the weapon, an item on its actor
 * @param {ReturnType<typeof parseMultiattackText>} parsed - the parsed Multiattack description
 * @returns {[number, boolean]|undefined} the number of attacks and whether the weapon is pre-checked,
 *   or undefined when the text doesn't count this weapon's attacks
 */
function parseMultiattack(weaponData, { main, alternatives, substitutes }) {
  // without a number of attacks there is nothing to count
  if (main.total === undefined) return undefined

  // the first option that has the weapon, the main one before its alternatives. Only the
  // main option is pre-checked here, and of it only weapons that aren't one of a choice;
  // detectMultiattacks checks an alternative instead when it deals more damage
  for (const [index, option] of [main, ...alternatives].entries()) {
    const attacks = attacksInOption(weaponData, option, main)
    if (attacks) return [attacks.count, index === 0 && !attacks.choice]
  }

  // one attack in place of another; detectMultiattacks checks it when it deals more damage
  const isWeapon = weaponNameMatcher(weaponData.name)
  if (substitutes.some(sub => isWeapon(sub.name))) return [1, false]
  return undefined
}

/**
 * The attacks one option of a Multiattack gives a weapon
 * @param {Item5e} weaponData - the weapon, an item on its actor
 * @param {MultiattackOption} option - an option of the weapon's Multiattack
 * @param {MultiattackOption} main - the Multiattack's main option, for a total the option lacks
 * @returns {{count: number, choice: boolean, max?: number, part?: object}|undefined} the
 *   number of attacks, whether the weapon is one of a choice, the most of them it may make and
 *   the part that names it, or undefined when the option doesn't have the weapon
 */
function attacksInOption(weaponData, option, main) {
  const isWeapon = weaponNameMatcher(weaponData.name)
  const part = option.parts.find(p => isWeapon(p.name))

  if (part) return { count: part.count ?? option.total ?? main.total, choice: part.choice, part }

  // "two scimitar attacks"
  if (isWeapon(option.kind)) return { count: option.total, choice: false }

  // SRD 5.2 Bugbear Stalker: "two javelin or morningstar attacks", a choice of the weapons
  // the kind names, which detectMultiattacks fills
  if (splitWeaponList(option.kind).some(isWeapon)) return { count: option.total, choice: true }

  // "makes two melee attacks." or "makes three attacks." names no weapon: any weapon of
  // the kind, or any weapon but a spell, may make them, a choice detectMultiattacks fills
  if (option.parts.length || option.total === undefined) return undefined
  if (option.kind === `melee` || option.kind === `ranged`) {
    if (!isOfKind(weaponData, option.kind)) return undefined
  }
  else if (option.kind !== `` || weaponData.type === `spell`) return undefined

  const limit = option.limits.find(l => isWeapon(l.name))

  return { count: option.total, choice: true, max: limit?.max ?? option.maxEach }
}

/**
 * Whether Multiattack text names a weapon, by its name or an alias (weaponAliases), in the
 * singular or plural
 * @param {string} weaponName - the weapon's name; a parenthetical such as "(Oni Form Only)" is left out
 * @returns {function(string): boolean} tells whether a name from parseMultiattackText is the weapon
 */
function weaponNameMatcher(weaponName) {
  const name = weaponName.toLowerCase().replace(/\s*\([^)]*\)\s*$/, ``)
  const names = [name, ...(weaponAliases[name] ?? [])]
  return text => names.some(n => text === n || text === `${n}s`)
}

/**
 * Whether a weapon makes attacks of a kind
 * @param {Item5e} item - the item
 * @param {string} kind - melee or ranged
 * @returns {boolean} whether its attack activity's actionType (mwak, rwak, msak or rsak) is of the kind
 */
function isOfKind(item, kind) {
  const actionTypes = kind === `melee` ? [`mwak`, `msak`] : [`rwak`, `rsak`]
  return actionTypes.includes(getActivityFromItem(item)?.actionType)
}

/**
 * Checks the option of a Multiattack that deals the most average damage: its weapons get
 * its counts and are checked, and its choice is filled as fillChoice does. The other
 * weapons keep their count, unchecked. On a tie the main option stays
 * @param {Object<string, Item5e>} actorWeapons - the monster's weapons, by weapon key
 * @param {ReturnType<typeof parseMultiattackText>} parsed - the monster's parsed Multiattack
 * @param {Object<string, [number, boolean]>} detected - weapon key → [number of attacks, pre-checked], changed in place
 * @param {function(string): number} averageDamage - a weapon's average damage per attack, by weapon key
 */
function checkBestOption(actorWeapons, { main, alternatives }, detected, averageDamage) {
  // each option's attacks, by weapon key
  const optionAttacks = [main, ...alternatives].map(option => Object.fromEntries(Object.entries(actorWeapons)
    .map(([id, weapon]) => [id, attacksInOption(weapon, option, main)])
    .filter(([, attacks]) => attacks)))

  // a weapon the text names may be more than one item, such as "Javelin (Melee)" and "Javelin
  // (Ranged)" for "two ranged attacks with its javelins": they share the part's attacks, a
  // choice of their own, rather than each making all of them
  for (const attacks of optionAttacks) {
    for (const entry of Object.values(attacks)) {
      if (entry.part && !entry.choice && Object.values(attacks).filter(other => other.part === entry.part).length > 1) {
        entry.choice = true
        entry.group = entry.part
      }
    }
  }

  // each option's choices, each filled, and its damage with them
  const filled = optionAttacks.map((attacks) => {
    const groups = new Map()
    for (const [id, entry] of Object.entries(attacks)) {
      if (entry.choice) groups.set(entry.group, [...(groups.get(entry.group) ?? []), [id, entry]])
    }
    return Object.assign({}, ...[...groups.values()].map(choices => fillChoice(choices, averageDamage)))
  })

  const scores = optionAttacks.map((attacks, i) => Object.entries(attacks)
    .reduce((sum, [id, { count, choice }]) => sum + (choice ? filled[i][id] ?? 0 : count) * averageDamage(id), 0))

  const best = scores.indexOf(Math.max(...scores))

  // parseMultiattack already checked the main option, except its choice
  if (best !== 0) for (const id of Object.keys(detected)) detected[id][1] = false
  for (const [id, { count, choice, max }] of Object.entries(optionAttacks[best])) {
    if (!choice) detected[id] = [count, true]
    else detected[id] = filled[best][id] ? [filled[best][id], true] : [Math.min(count, max ?? count), false]
  }
}

/**
 * Shares out a choice's attacks: the weapon whose attacks deal the most makes as many of
 * them as it may, then the next, until all are made. A damage tie goes to the weapon
 * listed first
 * @param {Array<[string, {count: number, max?: number}]>} choices - the choice's weapons by
 *   weapon key, in item order, each with the choice's number of attacks and its own limit
 * @param {function(string): number} averageDamage - a weapon's average damage per attack, by weapon key
 * @returns {Object<string, number>} weapon key → attacks it makes, for the weapons that make any
 */
function fillChoice(choices, averageDamage) {
  const filled = {}
  let left = Math.max(0, ...choices.map(([, { count }]) => count))

  // sort is stable, so weapons that deal the same keep their order
  for (const [id, { max }] of [...choices].sort(([a], [b]) => averageDamage(b) - averageDamage(a))) {
    if (left === 0) break
    filled[id] = Math.min(left, max ?? left)
    left -= filled[id]
  }
  return filled
}

/**
 * Lets each weapon the Multiattack allows "in place of" an attack replace checked attacks
 * that deal less damage than its own and that it may replace: "in place of any" attack,
 * all of them, and it makes as many attacks as they did; "in place of one", the one that
 * deals least (the weapon listed first on a tie), and it makes one. A weapon whose
 * attacks it all replaces stays, unchecked, with its count
 * @param {Object<string, Item5e>} actorWeapons - the monster's weapons, by weapon key
 * @param {ReturnType<typeof parseMultiattackText>} parsed - the monster's parsed Multiattack
 * @param {Object<string, [number, boolean]>} detected - weapon key → [number of attacks, pre-checked], changed in place
 * @param {function(string): number} averageDamage - a weapon's average damage per attack, by weapon key
 */
function substituteAttacks(actorWeapons, { substitutes }, detected, averageDamage) {
  for (const [id, weapon] of Object.entries(actorWeapons)) {
    const sub = substitutes.find(({ name }) => weaponNameMatcher(weapon.name)(name))
    if (!sub || detected[id][1]) continue

    // attacks of the kind, or of the weapon, it may replace
    const mayReplace = (other) => {
      if (sub.of === ``) return true
      if (sub.of === `melee` || sub.of === `ranged`) return isOfKind(actorWeapons[other], sub.of)
      return weaponNameMatcher(actorWeapons[other].name)(sub.of)
    }

    // sort is stable, so weapons that deal the same keep their order
    const replaced = Object.keys(detected)
      .filter(other => detected[other][1] && mayReplace(other) && averageDamage(other) < averageDamage(id))
      .sort((a, b) => averageDamage(a) - averageDamage(b))
    if (replaced.length === 0) continue
    if (sub.one) {
      const [weakest] = replaced
      detected[id] = [1, true]
      if (detected[weakest][0] > 1) detected[weakest][0] -= 1
      else detected[weakest][1] = false
      continue
    }
    detected[id] = [replaced.reduce((sum, other) => sum + detected[other][0], 0), true]
    for (const other of replaced) detected[other][1] = false
  }
}

/**
 * Attack counts and pre-checks for one monster's weapons in the dialog
 * With autoDetect 2, when the Multiattack checks none of them, the weapon with the
 * highest average damage (all damage parts, times its attacks) is checked instead
 * @param {Object<string, Item5e>} actorWeapons - the monster's weapons, by weapon key
 * @param {string} desc - the monster's flattenMultiExtraDesc
 * @param {number} autoDetect - the autoDetectMultiattacks setting: 0 off, 1 counts only, 2 counts and checks
 * @param {Object<string, string[]>} damageFormulas - each weapon's normal damage formulas, by weapon key
 * @returns {Object<string, [number, boolean]>} weapon key → [number of attacks, pre-checked]
 */
export function detectMultiattacks(actorWeapons, desc, autoDetect, damageFormulas) {
  // the description is parsed once for all the monster's weapons, and only for a Multiattack
  const actor = Object.values(actorWeapons)[0]?.actor
  const parsed = autoDetect > 0 && actor && hasMultiattack(actor) ? parseMultiattackText(desc) : undefined
  const detected = {}
  for (const [id, weapon] of Object.entries(actorWeapons)) {
    detected[id] = autoDetect > 0 ? getMultiattackFromActor(weapon, desc, parsed) : [1, false]
  }

  // a formula that doesn't roll to a number counts as no damage, so it can't spoil a comparison
  const averageDamage = id => getAverageDamage(damageFormulas[id]) || 0

  // the Multiattack's option and substitutes set counts too, so they apply to counts only as well
  if (parsed?.main.total !== undefined) {
    checkBestOption(actorWeapons, parsed, detected, averageDamage)
    substituteAttacks(actorWeapons, parsed, detected, averageDamage)
  }

  // counts only (not auto-selecting): uncheck everything and return
  if (autoDetect !== 2) {
    for (const id of Object.keys(detected)) detected[id][1] = false
    return detected
  }

  if (Object.values(detected).some(([, checked]) => checked)) return detected

  // nothing is checked: check the weapon that deals the most damage
  let highestDamage = 0
  let bestId
  for (const id of Object.keys(actorWeapons)) {
    const damage = averageDamage(id) * Math.max(detected[id][0], 1)
    if (highestDamage < damage) {
      highestDamage = damage
      bestId = id
    }
  }

  if (bestId !== undefined) detected[bestId][1] = true

  return detected
}
