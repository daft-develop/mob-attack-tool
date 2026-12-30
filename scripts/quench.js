import { getAttackBonus, getDamageFormulaAndType, getAttackData, simplifyFormula } from './utils.js'
import { systemEqualOrNewerThan, foundryEqualOrNewerThan } from './versions.js'
import { getAverageDamage } from './core/damage.js'

/**
 * The scene's tokens, without Multilevel Tokens clones, which some test
 * worlds have on purpose
 * @returns {Token5e[]} the tokens
 */
const sceneTokens = () => canvas.tokens.placeables.filter(t => !t.document.flags?.['multilevel-tokens'])

/**
 * The actor of the scene token with this name
 * @param {string} name - the token name
 * @returns {Actor5e|undefined} the actor, if the token exists
 */
const tokenActor = name => sceneTokens().find(t => t.name == name)?.actor

/**
 * The weapons and spells Randal and the Skeleton both carry, as
 * [item name, message when it's missing]
 */
const TEST_EQUIPMENT = [
  ['Longsword', 'missing Longsword'],
  ['Longbow', 'missing Longbow'],
  ['Handaxe (CHA)', 'missing Handaxe (CHA)'],
  ['Handaxe (No Prof)', 'missing Handaxe (No Prof) Not Proficient'],
  ['Handaxe (None)', 'missing Handaxe (None) attribute set to none'],
  ['Handaxe (Bonus ToHit)', 'missing Handaxe (Bonus ToHit) with +10 bonus'],
  ['Handaxe (Flat)', 'missing Handaxe (Flat) with flat +5 bonus'],
  ['Handaxe, No Damage Type', 'missing Handaxe, No Damage Type'],
  ['Handaxe, +1', 'missing Handaxe, +1 with magical enchantment bonus'],
  ['Handaxe, +5', 'missing Handaxe, +5 with magical flat bonus'],
  ['Battleaxe +3', 'missing SRD Battleaxe +3 with details bonus'],
  ['Fire Bolt', 'missing default Fire Bolt'],
  ['Fire Bolt (CON)', 'missing Fire Bolt (CON)'],
]

/**
 * Check an actor's six ability scores
 * @param {Function} expect - Quench's expect
 * @param {Actor5e} actor - the actor
 * @param {number[]} scores - STR, DEX, CON, INT, WIS and CHA, in that order
 */
function expectAbilities(expect, actor, scores) {
  const abilities = ['str', 'dex', 'con', 'int', 'wis', 'cha']
  abilities.forEach((ability, i) => {
    expect(actor.system.abilities[ability].value, ability).to.equal(scores[i])
  })
}

/**
 * Check that the actor has one of each TEST_EQUIPMENT item, and that
 * Battleaxe +3 has no attack ability set
 * @param {Function} expect - Quench's expect
 * @param {Collection} items - the actor's items
 */
function expectTestEquipment(expect, items) {
  for (const [name, message] of TEST_EQUIPMENT) {
    expect(items.filter(i => i.name == name), message).to.have.lengthOf(1)
  }
  const battleaxeActivity = items.find(i => i.name == 'Battleaxe +3').system._source.activities.dnd5eactivity000
  expect(battleaxeActivity.activation.type, 'Battleaxe +3 activation type').to.equal('action')
  expect(battleaxeActivity.attack.ability, 'Battleaxe +3 ability of NULL').to.equal('')
}

/**
 * One test per case, each checking getAttackBonus()
 * @param {object} context - the Quench batch context
 * @param {Collection} items - the actor's items
 * @param {Array[]} cases - [test title, item name, expected bonus]
 */
function attackBonusTests({ it, expect }, items, cases) {
  for (const [title, itemName, bonus] of cases) {
    it(`should handle ${title}`, function () {
      const weapon = items.find(i => i.name == itemName)
      expect(getAttackBonus(weapon)).to.equal(bonus)
    })
  }
}

/**
 * Check getDamageFormulaAndType()'s first damage part for an item
 * @param {Function} expect - Quench's expect
 * @param {Item5e} item - the weapon or spell
 * @param {boolean} versatile - roll the versatile damage
 * @param {string[]} expected - [formula, damage type, damage type label]
 */
function expectDamage(expect, item, versatile, [formula, type, label]) {
  const [damage, types, labels] = getDamageFormulaAndType(item, versatile)
  expect(damage[0]).to.equal(formula)
  expect(types[0]).to.equal(type)
  expect(labels[0]).to.equal(label)
}

/**
 * One test per case, each checking getDamageFormulaAndType()
 * @param {object} context - the Quench batch context
 * @param {Collection} items - the actor's items
 * @param {Array[]} cases - [test title, item name, versatile, formula, damage type, damage type label]
 */
function damageTests({ it, expect }, items, cases) {
  for (const [title, itemName, versatile, ...expected] of cases) {
    it(`should handle ${title}`, function () {
      const weapon = items.find(i => i.name == itemName)
      expectDamage(expect, weapon, versatile, expected)
    })
  }
}

/**
 * Register the Quench tests once Quench is ready
 */
export function initQuenchTests() {
  Hooks.on('quenchReady', registerQuenchBatches)
}

/**
 * Register the Mob Attack Tool test batches with Quench
 * Also called by the Playwright tests, after quenchReady has fired
 * @param {object} quench - the Quench instance
 */
export function registerQuenchBatches(quench) {
  quench.registerBatch(
    'mob-attack-tool.preflight',
    (context) => {
      const { describe, it, expect } = context

      describe('Scene setup', function () {
        const activeScene = canvas.scene
        it('should have the correct scene', function () {
          expect(activeScene.name).to.equal('Scene')
          expect(activeScene.active).to.equal(true)
        })
        // the rest of these settings and trying to decrease load time
        // since we're constantly refreshing while testing
        it('should have global lighting enabled', function () {
          expect(activeScene.environment.globalLight.enabled).to.equal(true)
        })
        it('should have token vision disabled', function () {
          expect(activeScene.tokenVision).to.equal(false)
        })
        it('should have fog exploration disabled', function () {
          if (foundryEqualOrNewerThan('14.0.0')) {
            expect(activeScene.fog.mode).to.equal(foundry.CONST.FOG_EXPLORATION_MODES.DISABLED)
          }
          else {
            expect(activeScene.fogExploration).to.equal(false)
          }
        })
        it('should have no background set', function () {
          if (foundryEqualOrNewerThan('14.0.0')) {
            expect(activeScene.levels.contents[0].background.src).to.be.a('null')
          }
          else {
            expect(activeScene.background.src).to.be.a('null')
          }
        })
      })

      describe('Randal setup', function () {
        const randalActor = tokenActor('Randal')
        it('should have one and only one Randal on the Canvas', function () {
          // one and only one Randal to make .find selection repeatable
          expect(sceneTokens().filter(t => t.name == 'Randal')).to.have.lengthOf(1)
        })
        it('should have Randal at level 5', function () {
          expect(randalActor.system.details.level).to.equal(5)
        })
        it('should have Extra Attack', function () {
          expect(randalActor.items.filter(i => i.name == 'Extra Attack')).to.have.lengthOf(1)
        })
        it('should have Abilities set to 18/14/15/9/13/11', function () {
          // level 4 ASI into STR
          expectAbilities(expect, randalActor, [18, 14, 15, 9, 13, 11])
        })
        it('should have all test equipment', function () {
          expectTestEquipment(expect, randalActor.items)
        })
      })

      describe('Sefris setup', function () {
        const sefrisActor = tokenActor('Sefris')
        it('should have one and only one Sefris on the Canvas', function () {
          expect(sceneTokens().filter(t => t.name == 'Sefris')).to.have.lengthOf(1)
        })
        it('should have Sefris at level 5', function () {
          expect(sefrisActor.system.details.level).to.equal(5)
        })
        it('should have Eldritch Blast', function () {
          expect(sefrisActor.items.filter(i => i.name == 'Eldritch Blast')).to.have.lengthOf(1)
        })
        it('should have Abilities set to 12/14/15/10/8/20', function () {
          expectAbilities(expect, sefrisActor, [12, 14, 15, 10, 8, 20])
        })
      })

      describe('Skeleton setup', function () {
        const skeletonActor = tokenActor('Skeleton')
        it('should have one and only one Skeleton on the Canvas', function () {
          expect(sceneTokens().filter(t => t.name == 'Skeleton')).to.have.lengthOf(1)
        })
        it('should have Skeleton CR of 1/4', function () {
          expect(skeletonActor.system.details.cr).to.equal(0.25)
        })
        it('should have Abilities set to 10/14/15/6/8/5', function () {
          expectAbilities(expect, skeletonActor, [10, 14, 15, 6, 8, 5])
        })
        it('should have all test equipment', function () {
          expectTestEquipment(expect, skeletonActor.items)
        })
      })

      describe('Archmage setup', function () {
        const archmageActor = tokenActor('Archmage')
        it('should have all test equipment', function () {
          expect(archmageActor.items.filter(i => i.name == 'Fire Bolt'), 'missing Fire Bolt').to.have.lengthOf(1)
        })
      })
    },
    { displayName: 'MAT: Preflight Checks' },
  )

  quench.registerBatch(
    'mob-attack-tool.player',
    (context) => {
      const { describe, it, expect } = context

      const testItems = tokenActor('Randal')?.items

      describe('Player Attack Bonus', function () {
        attackBonusTests(context, testItems, [
          ['default prof (str for melee)', 'Longsword', 7],
          ['default prof (dex for ranged)', 'Longbow', 5],
          ['default spell prof (int)', 'Fire Bolt', 2],
          ['manually set weapon prof', 'Handaxe (CHA)', 3],
          ['manually set spell prof', 'Fire Bolt (CON)', 5],
          ['not prof', 'Handaxe (No Prof)', 4],
          ['"none" prof', 'Handaxe (None)', 3],
          ['to hit bonus', 'Handaxe (Bonus ToHit)', 17],
          ['a flat to hit bonus', 'Handaxe (Flat)', 5],
          ['magic bonus in details', 'Battleaxe +3', 10],
          ['magical enhancement bonuses', 'Handaxe, +1', 8],
          ['magical enhancement flat attack modified', 'Handaxe, +5', 5],
        ])
      })

      describe('Player getAttackData', function () {
        it('should return attack data with damage parts for Longsword', function () {
          const weapon = testItems.find(i => i.name == 'Longsword')
          const attackData = getAttackData(weapon)
          expect(attackData).to.have.property('damage')
          expect(attackData.damage.parts).to.have.lengthOf.at.least(1)
          expect(attackData.ability).to.equal('str')
          expect(attackData.rollDamage).to.be.a('function')
        })
        it('should return attack data with damage parts for Longbow', function () {
          const weapon = testItems.find(i => i.name == 'Longbow')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.parts).to.have.lengthOf.at.least(1)
          expect(attackData.ability).to.equal('dex')
        })
        it('should return attack data for Fire Bolt spell', function () {
          const weapon = testItems.find(i => i.name == 'Fire Bolt')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.parts).to.have.lengthOf.at.least(1)
          expect(attackData.ability).to.equal('int')
          expect(attackData.scaling?.mode).to.equal('cantrip')
        })
        it('should return versatile damage for Longsword versatile mode', function () {
          const weapon = testItems.find(i => i.name == 'Longsword')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.versatile).to.be.a('string')
          expect(attackData.damage.versatile).to.not.equal('')
        })
        it('should return empty versatile string for non-versatile weapon', function () {
          const weapon = testItems.find(i => i.name == 'Longbow')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.versatile).to.equal('')
        })
        it('should return range data for ranged weapon', function () {
          const weapon = testItems.find(i => i.name == 'Longbow')
          const attackData = getAttackData(weapon)
          expect(attackData.range).to.be.an('object')
          expect(attackData.range.long).to.be.at.least(0)
        })
        it('should return range data for melee weapon', function () {
          const weapon = testItems.find(i => i.name == 'Longsword')
          const attackData = getAttackData(weapon)
          expect(attackData.range).to.be.an('object')
        })
      })

      describe('Player Damage Roll', function () {
        damageTests(context, testItems, [
          ['default melee @mod', 'Longsword', false, '1d8 + 4', 'Slashing', 'slashing'],
          ['versatile melee @mod', 'Longsword', true, '1d10 + 4', 'Slashing', 'slashing'],
          ['default ranged @mod', 'Longbow', false, '1d8 + 2', 'Piercing', 'piercing'],
          ['cantrip spell casting with scaling', 'Fire Bolt', false, '2d10', 'Fire', 'fire'],
        ])
        it('should handle Eldritch Blast scaling', function () {
          const eldritchBlast = tokenActor('Sefris').items.find(i => i.name == 'Eldritch Blast')
          expectDamage(expect, eldritchBlast, false, ['1d10', 'Force', 'force'])
        })
        damageTests(context, testItems, [
          ['manually set weapon ability (CHA)', 'Handaxe (CHA)', false, '1d6', 'Slashing', 'slashing'],
          ['magic bonus in details', 'Battleaxe +3', false, '1d8 + 7', 'Slashing', 'slashing'],
          ['magic bonus in details, versatile', 'Battleaxe +3', true, '1d10 + 7', 'Slashing', 'slashing'],
          ['magical enhancement bonuses', 'Handaxe, +1', false, '1d6 + 5', 'Slashing', 'slashing'],
          ['magical enhancement flat attack modified', 'Handaxe, +5', false, '1d6 + 4', 'Slashing', 'slashing'],
          ['damage without a damage type', 'Handaxe, No Damage Type', false, '1d6 + 4', '', ''],
        ])
      })
    },
    { displayName: 'MAT: Player Character Checks' },
  )

  quench.registerBatch(
    'mob-attack-tool.npc',
    (context) => {
      const { describe, it, expect } = context

      const testItems = tokenActor('Skeleton')?.items

      describe('NPC Attack Bonus', function () {
        attackBonusTests(context, testItems, [
          ['default prof (str for melee)', 'Longsword', 2],
          ['default prof (dex for ranged)', 'Longbow', 4],
          ['default spell prof (int)', 'Fire Bolt', 0],
          ['manually set weapon prof', 'Handaxe (CHA)', -1],
          ['manually set spell prof', 'Fire Bolt (CON)', 4],
          ['not prof', 'Handaxe (No Prof)', 0],
          ['"none" prof', 'Handaxe (None)', 2],
          ['to hit bonus', 'Handaxe (Bonus ToHit)', 12],
          ['a flat to hit bonus', 'Handaxe (Flat)', 5],
          ['magic bonus in details', 'Battleaxe +3', 5],
          ['magical enhancement bonuses', 'Handaxe, +1', 3],
          ['magical enhancement flat attack modified', 'Handaxe, +5', 5],
        ])
      })

      describe('NPC Damage Roll', function () {
        damageTests(context, testItems, [
          ['default melee @mod', 'Longsword', false, '1d8', 'Slashing', 'slashing'],
          ['versatile melee @mod', 'Longsword', true, '1d10', 'Slashing', 'slashing'],
          ['default ranged @mod', 'Longbow', false, '1d8 + 2', 'Piercing', 'piercing'],
        ])
        it('should handle cantrip spell casting with scaling', function () {
          const fireBolt = testItems.find(i => i.name == 'Fire Bolt')
          expectDamage(expect, fireBolt, false, ['1d10', 'Fire', 'fire'])

          const archmageFireBolt = tokenActor('Archmage').items.find(i => i.name == 'Fire Bolt')
          expectDamage(expect, archmageFireBolt, false, ['4d10', 'Fire', 'fire'])
        })
        damageTests(context, testItems, [
          ['manually set weapon ability (CHA)', 'Handaxe (CHA)', false, '1d6 - 3', 'Slashing', 'slashing'],
          ['magic bonus in details', 'Battleaxe +3', false, '1d8 + 3', 'Slashing', 'slashing'],
          ['magic bonus in details, versatile', 'Battleaxe +3', true, '1d10 + 3', 'Slashing', 'slashing'],
          ['magical enhancement bonuses', 'Handaxe, +1', false, '1d6 + 1', 'Slashing', 'slashing'],
          ['magical enhancement flat attack modified', 'Handaxe, +5', false, '1d6', 'Slashing', 'slashing'],
          ['damage without a damage type', 'Handaxe, No Damage Type', false, '1d6', '', ''],
        ])
      })

      describe('NPC getAttackData', function () {
        it('should return attack data with damage parts for Longsword', function () {
          const weapon = testItems.find(i => i.name == 'Longsword')
          const attackData = getAttackData(weapon)
          expect(attackData).to.have.property('damage')
          expect(attackData.damage.parts).to.have.lengthOf.at.least(1)
          expect(attackData.ability).to.equal('str')
          expect(attackData.rollDamage).to.be.a('function')
        })
        it('should return attack data with damage parts for Longbow', function () {
          const weapon = testItems.find(i => i.name == 'Longbow')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.parts).to.have.lengthOf.at.least(1)
          expect(attackData.ability).to.equal('dex')
        })
        it('should return attack data for Fire Bolt spell', function () {
          const weapon = testItems.find(i => i.name == 'Fire Bolt')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.parts).to.have.lengthOf.at.least(1)
          expect(attackData.ability).to.equal('int')
          expect(attackData.scaling?.mode).to.equal('cantrip')
        })
        it('should return empty versatile string for non-versatile weapon', function () {
          const weapon = testItems.find(i => i.name == 'Longbow')
          const attackData = getAttackData(weapon)
          expect(attackData.damage.versatile).to.equal('')
        })
        it('should return range data for ranged weapon', function () {
          const weapon = testItems.find(i => i.name == 'Longbow')
          const attackData = getAttackData(weapon)
          expect(attackData.range).to.be.an('object')
          expect(attackData.range.long).to.be.at.least(0)
        })
        it('should return range data for melee weapon', function () {
          const weapon = testItems.find(i => i.name == 'Longsword')
          const attackData = getAttackData(weapon)
          expect(attackData.range).to.be.an('object')
        })
      })
    },
    { displayName: 'MAT: NPC Checks' },
  )

  quench.registerBatch(
    'mob-attack-tool.misc',
    (context) => {
      const { describe, it, expect } = context

      describe('Version checking', function () {
        it('should return true for identical versions', function () {
          expect(systemEqualOrNewerThan('3.0.0', '3.0.0'), '3.0.0 == 3.0.0').to.equal(true)

          expect(foundryEqualOrNewerThan('11.123', '11.123'), '11.123 == 11.123').to.equal(true)
        })
        it('should return true for newer versions', function () {
          expect(systemEqualOrNewerThan('4.0.0', '4.1.2'), '4.2.1 > 4.0.0').to.equal(true)
          expect(systemEqualOrNewerThan('3', '3.3.1'), '3.3.1 > 3').to.equal(true)

          expect(foundryEqualOrNewerThan('11.0', '11.123'), '11.123 > 11.0').to.equal(true)
        })
        it('should return false for older versions', function () {
          expect(systemEqualOrNewerThan('4', '3.3.1'), '3.3.1 !> 4').to.equal(false)
          expect(systemEqualOrNewerThan('5', '4.0.0'), '4.0.0 !> 5').to.equal(false)

          expect(foundryEqualOrNewerThan('13.0', '12.123'), '12.123 !> 13').to.equal(false)
        })
        it('should return true without overriding system arg', function () {
          expect(systemEqualOrNewerThan('3')).to.equal(true)

          expect(foundryEqualOrNewerThan('11.0')).to.equal(true)
        })
      })

      describe('Formula Simplification', function () {
        it('should simplify formulas correctly', function () {
          expect(simplifyFormula('1d6'), 'no simplification, die').to.equal('1d6')
          expect(simplifyFormula('3'), 'simple simplification, pos const').to.equal('3')
          expect(simplifyFormula('-3'), 'simple simplification, neg const').to.equal(' - 3')
          expect(simplifyFormula('1d6 + 3'), 'simplify + 3').to.equal('1d6 + 3')
          expect(simplifyFormula('1d6+3'), 'simplify + 3').to.equal('1d6 + 3')
          expect(simplifyFormula('1d6 +3'), 'simplify + 3').to.equal('1d6 + 3')
          expect(simplifyFormula('1d6 + 0'), 'simplify + 0').to.equal('1d6')
          expect(simplifyFormula('1 + -1'), 'constants that total 0').to.equal('0')
          expect(simplifyFormula('1d6 + -3'), 'simplify + -3').to.equal('1d6 - 3')
          expect(simplifyFormula('1d6 - -3'), 'simplify - -3').to.equal('1d6 + 3')
          expect(simplifyFormula('1d6 + +3'), 'simplify + +3').to.equal('1d6 + 3')
          expect(simplifyFormula('-3 + 1d6-1d4-3'), 'spacing on leading -').to.equal('1d6 - 1d4 - 6')
          expect(simplifyFormula('1d6 + 4 + 1d4 + -3'), 'simplify + 4 + 1d4 + -3').to.equal('1d6 + 1d4 + 1')
          expect(simplifyFormula('2 + 1d6 + (2 + -3)'), 'simplify with brackets').to.equal('1d6 + 1')
          expect(simplifyFormula('2[ice] + 1d4[fire] + 1d6[ice]'), 'simplify with flavor').to.equal('1d4[fire] + 1d6[ice] + 2[ice]')
        })
      })

      describe('Average Damage', function () {
        it('should apply signs and brackets between terms', function () {
          expect(getAverageDamage(['1d8 + 2']), '1d8 + 2').to.equal(7)
          expect(getAverageDamage(['1d8 - 1']), '1d8 - 1').to.equal(4)
          expect(getAverageDamage(['2d6', '1d4']), 'two formulas').to.equal(10)
          expect(getAverageDamage(['(1d4 + 2) * 2']), 'brackets').to.equal(9)
          expect(getAverageDamage(['1d6[fire] + 3[fire]']), 'flavor').to.equal(7)
          expect(getAverageDamage([]), 'no damage').to.equal(0)
          expect(getAverageDamage(['', '1d6']), 'blank formula').to.equal(4)
        })
      })
    },
    { displayName: 'MAT: Misc Tests' },
  )
}
