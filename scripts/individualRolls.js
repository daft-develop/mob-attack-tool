import { moduleName, templatePath } from './constants.js'
import { getAttackerForHit, getWeaponAttackers } from './core/attackers.js'
import { findWeaponMonster } from './core/monsters.js'
import { isMonsterToken } from './foundry/targets.js'
import { getDamageTargetId, getTargetToken } from './integrations/multilevel-tokens.js'
import { isPublicRollMode, showDiceSoNiceRoll, withDiceSoNiceSuspended, withHiddenDiceFlag } from './integrations/dice-so-nice.js'
import { playAttackAnimations } from './integrations/automated-animations.js'
import { callOnUseMacroForHits, isMidiQolEnabled, runDamageOnlyWorkflow, waitForMidiRollComplete } from './integrations/midi-qol.js'
import { getDamageFormulaAndType, sendChatMessage, getAttackBonus, getAttackData, getDamageOptions, getDamageMessageData, getTextFromAttackBonus } from './utils.js'

export function rollMobAttackIndividually(data) {
  // midi-qol's damage cards can't be flagged to hide their dice
  return withDiceSoNiceSuspended(() => rollMobAttackIndividuallySuspended(data), { suspend: isMidiQolEnabled() })
}

async function rollMobAttackIndividuallySuspended(data) {
  // Cycle through selected weapons
  let attackData = []
  let messageData = { messages: {} }
  for (const [attackKey, value] of Object.entries(data.attacks)) {
    // a versatile entry's attack key is its weapon key with the suffix, for every target
    const versatileSuffix = ` (${game.i18n.localize('Versatile')})`
    const isVersatile = attackKey.endsWith(versatileSuffix)
    const key = isVersatile ? attackKey.slice(0, -versatileSuffix.length) : attackKey
    for (let j = 0; j < value.length; j++) {
      const weaponData = data.weapons[key]
      const actorName = weaponData.actor.name
      const finalAttackBonus = getAttackBonus(weaponData)

      let attackFormula

      if (data.withAdvantage || (!data.withDisadvantage && data.event?.altKey)) {
        data.withAdvantage = true
        attackFormula = `2d20kh + ${finalAttackBonus}`
      }
      else if (data.withDisadvantage || (!data.withAdvantage && (game.settings.get(moduleName, 'disadvantageKeyBinding') === 0 ? data.event?.metaKey : data.event?.ctrlKey))) {
        data.withDisadvantage = true
        attackFormula = `2d20kl + ${finalAttackBonus}`
      }
      else {
        attackFormula = `1d20 + ${finalAttackBonus}`
      }

      // Check how many attackers have this weapon
      let numHitAttacks = 0
      let numCrits = 0
      let numCritFails = 0
      let availableAttacks = value[j]?.targetNumAttacks

      let targetAC = data.targets.filter(t => t.targetId === value[j].targetId)[0]?.targetAC

      // Evaluate how many individually rolled attacks hit
      let attackRoll, attackRollEvaluated = [], successfulAttackRolls = []
      let atkRollData = []

      // Determine crit threshold
      let critThreshold = 20
      if (weaponData.type === 'weapon' && weaponData.actor.getFlag('dnd5e', 'weaponCriticalThreshold') > 0) {
        critThreshold = weaponData.actor.getFlag('dnd5e', 'weaponCriticalThreshold')
      }
      else if (weaponData.type === 'spell' && weaponData.actor.getFlag('dnd5e', 'spellCriticalThreshold') > 0) {
        critThreshold = weaponData.actor.getFlag('dnd5e', 'spellCriticalThreshold')
      }

      let tokenAttackList = []
      // the weapon's monster's tokens, so a token group's own weapon plays from its tokens
      const attackers = getWeaponAttackers(data.selectedTokenIds, t => isMonsterToken(t, weaponData.actor), weaponData.actor.id)
      let discardedRollTotal
      let discarded = false
      for (let i = 0; i < availableAttacks; i++) {
        attackRoll = new Roll(attackFormula)
        attackRollEvaluated[i] = await attackRoll.evaluate()
        if (attackRollEvaluated[i].dice[0].results.length > 1) {
          discardedRollTotal = attackRollEvaluated[i].dice[0].results.filter(r => r.discarded)[0].result + finalAttackBonus
          discarded = true
        }

        let finalAttackBonusText = getTextFromAttackBonus(finalAttackBonus)

        // Check settings for rolling 3d dice from Dice So Nice
        if (game.user.getFlag(moduleName, 'showIndividualAttackRolls') ?? game.settings.get(moduleName, 'showIndividualAttackRolls')) {
          if (!game.settings.get(moduleName, 'hideDSNAttackRoll') || !game.user.isGM) {
            // don't await on the attack roll animation, otherwise it won't combine and it takes a while
            showDiceSoNiceRoll(attackRoll, { synchronize: isPublicRollMode() })
          }
        }

        // Determine crits and natural 1s
        // Also, make a list of tokens that successfully attacked for (animation) macro purposes.
        // Each token makes up to its share of the attacks, rounded up, so every hit has a token
        let attackToken
        let availableTokens = attackers.filter(t => (!tokenAttackList.includes(t) || tokenAttackList.filter(atkToken => atkToken.tokenId === t.tokenId).length < Math.ceil(availableAttacks / attackers.length)))
        if (attackRollEvaluated[i].total - finalAttackBonus >= critThreshold) {
          numCrits++
          numHitAttacks += 1
          successfulAttackRolls.push(attackRollEvaluated[i])
          atkRollData.push({ roll: attackRollEvaluated[i].total, color: 'max', finalAttackBonusText, discarded, discardedRollTotal })
          attackToken = availableTokens[Math.floor(Math.random() * availableTokens.length)]
        }
        else if (attackRollEvaluated[i].total - finalAttackBonus === 1) {
          numCritFails++
          if (game.user.getFlag(moduleName, 'showAllAttackRolls') ?? game.settings.get(moduleName, 'showAllAttackRolls')) {
            atkRollData.push({ roll: attackRollEvaluated[i].total, color: 'min', finalAttackBonusText, discarded, discardedRollTotal })
          }
        }
        else if (attackRollEvaluated[i].total >= ((targetAC) ? targetAC : 0) && attackRollEvaluated[i].total - finalAttackBonus > 1) {
          numHitAttacks += 1
          successfulAttackRolls.push(attackRollEvaluated[i])
          atkRollData.push({ roll: attackRollEvaluated[i].total, color: '', finalAttackBonusText, discarded, discardedRollTotal })
          attackToken = availableTokens[Math.floor(Math.random() * availableTokens.length)]
        }
        else if (game.user.getFlag(moduleName, 'showAllAttackRolls') ?? game.settings.get(moduleName, 'showAllAttackRolls')) {
          atkRollData.push({ roll: attackRollEvaluated[i].total, color: 'discarded', finalAttackBonusText, discarded, discardedRollTotal })
        }
        if (attackToken) tokenAttackList.push(attackToken)
      }

      const hitTarget = numHitAttacks > 0
      let crits, hitOrMiss
      if (hitTarget) {
        crits = numCrits
        hitOrMiss = game.i18n.localize((crits === 1) ? 'MAT.attackHitSingular' : 'MAT.attackHitPlural')
      }
      else {
        crits = numCritFails
        hitOrMiss = game.i18n.localize((crits === 1) ? 'MAT.attackMissSingular' : 'MAT.attackMissPlural')
      }
      const critMsg = (crits > 0) ? `, ${crits}${hitOrMiss}${game.i18n.localize('MAT.critHitDescription')}` : ``
      const pluralOrNot = ((numHitAttacks === 1) ? ` ${game.i18n.localize((availableAttacks > 1) ? 'MAT.oneAttackPlural' : 'MAT.oneAttackSingular')}` : ` ${game.i18n.localize((availableAttacks > 1) ? 'MAT.multipleAttackPlural' : 'MAT.multipleAttackSingular')}`)

      const actorAmount = findWeaponMonster(data.monsters, key)?.amount || data.numSelected

      if (availableAttacks === undefined) break

      // Mob attack results message
      let msgData = {
        actorAmount: actorAmount,
        weaponName: `${weaponData.name}${(isVersatile) ? ` (${game.i18n.localize('Versatile')})` : ``}`,
        availableAttacks: availableAttacks,
        numHitAttacks: numHitAttacks,
        pluralOrNot: pluralOrNot,
        critMsg: critMsg,
        endOfMsg: `!`,
        withAdvantage: data.withAdvantage,
        withDisadvantage: data.withDisadvantage,
        atkRollData: atkRollData,
        showIndividualAttackRolls: (atkRollData.length === 0) ? false : game.user.getFlag(moduleName, 'showIndividualAttackRolls') ?? game.settings.get(moduleName, 'showIndividualAttackRolls'),
        displayTarget: data.targets.length !== 0,
        targetImg: data.targets.filter(t => t.targetId === value[j].targetId)[0]?.targetImg,
        targetId: value[j]?.targetId,
      }

      // Store message data for later
      if (!messageData.messages[actorName]) {
        messageData.messages[actorName] = [msgData]
      }
      else {
        messageData.messages[actorName].push(msgData)
      }

      if (!messageData['totalHitAttacks']) {
        messageData['totalHitAttacks'] = numHitAttacks
      }
      else {
        messageData['totalHitAttacks'] += numHitAttacks
      }

      attackData.push({
        data,
        weaponData,
        finalAttackBonus,
        availableAttacks,
        successfulAttackRolls,
        numHitAttacks,
        numCrits,
        isVersatile,
        tokenAttackList,
        targetId: value[j]?.targetId ?? undefined,
      })

      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
  if (attackData.length === 0) return

  let totalPluralOrNot = ` ${game.i18n.localize((messageData.totalHitAttacks === 1) ? 'MAT.numTotalHitsSingular' : 'MAT.numTotalHitsPlural')}`
  messageData['totalPluralOrNot'] = totalPluralOrNot

  let messageText
  messageText = await foundry.applications.handlebars.renderTemplate(templatePath('messages/mat-msg-individual-rolls.hbs'), messageData)

  if (!game.settings.get(moduleName, 'noResultsMessage')) {
    await sendChatMessage(messageText)
  }

  // Process damage rolls
  for (let attack of attackData) {
    await processIndividualDamageRolls(attack.data, attack.weaponData, attack.finalAttackBonus, attack.availableAttacks, attack.successfulAttackRolls, attack.numHitAttacks, attack.numCrits, attack.isVersatile, attack.tokenAttackList, attack.targetId)
    await new Promise(resolve => setTimeout(resolve, 500))
  }
}

export async function processIndividualDamageRolls(data, weaponData, finalAttackBonus, availableAttacks, successfulAttackRolls, numHitAttacks, numCrits, isVersatile, tokenAttackList, targetId) {
  // Check for midi-qol
  const midi_QOL_Active = isMidiQolEnabled()

  // Determine crit threshold
  let critThreshold = 20
  if (weaponData.type === 'weapon' && weaponData.actor.getFlag('dnd5e', 'weaponCriticalThreshold') > 0) {
    critThreshold = weaponData.actor.getFlag('dnd5e', 'weaponCriticalThreshold')
  }
  else if (weaponData.type === 'spell' && weaponData.actor.getFlag('dnd5e', 'spellCriticalThreshold') > 0) {
    critThreshold = weaponData.actor.getFlag('dnd5e', 'spellCriticalThreshold')
  }

  // Process attack and damage rolls
  // let showAttackRolls = game.user.getFlag(moduleName, 'showIndividualAttackRolls') ?? game.settings.get(moduleName, 'showIndividualAttackRolls')
  let showDamageRolls = game.user.getFlag(moduleName, 'showIndividualDamageRolls') ?? game.settings.get(moduleName, 'showIndividualDamageRolls')

  // Determine target token
  let targetToken = getTargetToken(canvas.tokens.get(targetId))

  const FoundryDie = foundry.dice.terms.Die
  const attackData = getAttackData(weaponData)

  if (numHitAttacks != 0) {
    // midi active
    if (midi_QOL_Active) {
      // with individual damage rolls
      if (showDamageRolls) {
        for (let i = 0; i < numHitAttacks; i++) {
          let hasCrit = false
          let [diceFormulas, damageTypes, damageTypeLabels] = getDamageFormulaAndType(weaponData, isVersatile)

          let diceFormula = diceFormulas.join(' + ')
          let damageType = damageTypes.join(', ')
          let damageRoll = new CONFIG.Dice.DamageRoll(diceFormula, { mod: attackData.ability == 'none' ? 0 : weaponData.actor.system.abilities[attackData.ability].mod }, { type: damageTypeLabels[0] })

          if (numCrits > 0) {
            hasCrit = true
            // Add critical damage dice on each successful attack, up to the number of crits
            let critDice = [], critDie
            let damageRollDiceTerms = damageRoll.terms.filter(t => t.number > 0 && t.faces > 0)
            for (let term of damageRollDiceTerms) {
              critDie = new FoundryDie({ number: term.number, faces: term.faces })
              critDice.push(critDie)
            }
            for (let i = 0; i < critDice.length; i++) {
              if (damageRollDiceTerms[i].faces === critDice[i].faces) {
                damageRollDiceTerms[i].number += critDice[i].number
              }
              damageRoll._formula = damageRoll.formula
            }
            numCrits--
          }
          damageRoll = await damageRoll.evaluate()

          // midi-qol animates this roll itself when the workflow posts it, so don't animate it twice
          const workflow = await runDamageOnlyWorkflow(weaponData, damageRoll, damageTypeLabels[0], targetToken, `${weaponData.name} - ${game.i18n.localize('Damage Roll')} (${damageType})${(hasCrit) ? ` (${game.i18n.localize('MAT.critIncluded')})` : ``}`)
          // after issuing the workflow, wait until it signals complete, or 4 seconds has passed, whichever is first
          await waitForMidiRollComplete(4000)
          // midi-qol doesn't run On Use macros for a damage-only workflow, so run them
          // for this hit, by the token that made it
          const attacker = getAttackerForHit(tokenAttackList, i)
          await callOnUseMacroForHits(weaponData, workflow, {
            data, targetToken, damageRoll, damageTypes, isVersatile,
            numHitAttacks: 1,
            tokenAttackList: attacker ? [attacker] : [],
            attackRoll: successfulAttackRolls[i],
            attackTotal: successfulAttackRolls[i]?.total,
            isCritical: hasCrit,
          })
        }
      }
      // midi with single condensed damage roll
      else {
        await new Promise(resolve => setTimeout(resolve, 300))
        let [diceFormulas, damageTypes, damageTypeLabels] = getDamageFormulaAndType(weaponData, isVersatile)

        let diceFormula = diceFormulas.join(' + ')
        let damageType = damageTypes.join(', ')
        let damageRoll = new CONFIG.Dice.DamageRoll(diceFormula, { mod: attackData.ability == 'none' ? 0 : weaponData.actor.system.abilities[attackData.ability].mod }, { type: damageTypeLabels[0] })

        // Add critical damage dice
        let critDice = [], critDie
        let damageRollDiceTerms = damageRoll.terms.filter(t => t.number > 0 && t.faces > 0)
        for (let term of damageRollDiceTerms) {
          critDie = new FoundryDie({ number: term.number, faces: term.faces })
          critDice.push(critDie)
        }
        await damageRoll.alter(numHitAttacks, 0, { multiplyNumeric: true })
        if (numCrits > 0) {
          for (let i = 0; i < critDice.length; i++) {
            await critDice[i].alter(numCrits, 0, { multiplyNumeric: false })
            if (damageRollDiceTerms[i].faces === critDice[i].faces) {
              damageRollDiceTerms[i].number += critDice[i].number
            }
            damageRoll._formula = damageRoll.formula
          }
        }
        damageRoll = await damageRoll.evaluate()

        // midi-qol animates this roll itself when the workflow posts it, so don't animate it twice
        let workflow = await runDamageOnlyWorkflow(weaponData, damageRoll, damageTypeLabels[0], targetToken, `${weaponData.name} - ${game.i18n.localize('Damage Roll')} (${damageType})${(numCrits > 0) ? ` (${game.i18n.localize('MAT.critIncluded')})` : ``}`)

        await callOnUseMacroForHits(weaponData, workflow, {
          data, targetToken, damageRoll, damageTypes, isVersatile, numHitAttacks, tokenAttackList,
          attackRoll: successfulAttackRolls[0],
          attackTotal: successfulAttackRolls[0].total,
          isCritical: (numCrits > 0),
        })
      }
      // Midi-QOL not active
    }
    else {
      // no midi, individual damage rolls
      if (showDamageRolls) {
        for (let i = 0; i < numHitAttacks; i++) {
          await new Promise(resolve => setTimeout(resolve, 300))
          let damageOptions
          if (successfulAttackRolls[i].total - finalAttackBonus >= critThreshold && numCrits > 0) {
            // note: critical applied here via passing true to getDamageOptions
            damageOptions = getDamageOptions(true, getDamageTargetId(targetId), isVersatile)
            numCrits--
          }
          else {
            damageOptions = getDamageOptions(false, getDamageTargetId(targetId), isVersatile)
          }
          await attackData.rollDamage(damageOptions.damage, damageOptions.dialog, { ...damageOptions.message, data: withHiddenDiceFlag(damageOptions.message.data) })
        }
      }
      // No midi, single condensed damage roll
      else {
        // Condense the damage rolls.
        let [diceFormulas, damageTypes, damageTypeLabels] = getDamageFormulaAndType(weaponData, isVersatile)
        let diceFormula = diceFormulas.join(' + ')
        let damageType = damageTypes.join(', ')
        let damageRoll = new CONFIG.Dice.DamageRoll(diceFormula, { mod: attackData.ability == 'none' ? 0 : weaponData.actor.system.abilities[attackData.ability].mod }, { type: damageTypeLabels[0] })

        // Add critical damage dice
        let critDice = [], critDie
        let damageRollDiceTerms = damageRoll.terms.filter(t => t.number > 0 && t.faces > 0)
        for (let term of damageRollDiceTerms) {
          critDie = new FoundryDie({ number: term.number, faces: term.faces })
          critDice.push(critDie)
        }
        await damageRoll.alter(numHitAttacks, 0, { multiplyNumeric: true })
        if (numCrits > 0) {
          for (let i = 0; i < critDice.length; i++) {
            await critDice[i].alter(numCrits, 0, { multiplyNumeric: false })
            if (damageRollDiceTerms[i].faces === critDice[i].faces) {
              damageRollDiceTerms[i].number += critDice[i].number
            }
            damageRoll._formula = damageRoll.formula
          }
        }
        if (damageRoll._formula === '') {
          ui.notifications.error(game.i18n.format('MAT.invalidDamageFormula', { weaponDataName: weaponData.name }))
        }
        else {
          damageRoll = await damageRoll.evaluate()
          await damageRoll.toMessage(
            {
              flavor: `${weaponData.name} - ${game.i18n.localize('Damage Roll')} (${damageType})${(numCrits > 0) ? ` (${game.i18n.localize('MAT.critIncluded')})` : ``}`,
              ...withHiddenDiceFlag(getDamageMessageData(getDamageTargetId(targetId))),
            },
          )
        }
      }
    }
    playAttackAnimations(weaponData, tokenAttackList, numHitAttacks, targetId)
  }
}
