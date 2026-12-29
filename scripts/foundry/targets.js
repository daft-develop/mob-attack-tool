import { moduleName } from '../constants.js'
import { sumTargetAttacks } from '../core/attack-totals.js'
import { isSameMonster } from '../core/monsters.js'
import { getTargetActor, withoutTargetedClones } from '../integrations/multilevel-tokens.js'

const { duplicate } = foundry.utils

export function checkTarget() {
  let targetToken = canvas.tokens.placeables.find(t => t.isTargeted)
  if (!targetToken && game.settings.get(moduleName, 'mobRules') !== 'individual') {
    ui.notifications.warn(game.i18n.localize('MAT.targetValidACWarning'))
    return false
  }
  return true
}

export async function getTargetData(monsters) {
  let targetTokens = withoutTargetedClones(canvas.tokens.placeables.filter(t => t.isTargeted))
  let weaponsOnTarget = {}
  for (let [, monsterData] of Object.entries(duplicate(monsters))) {
    Object.assign(weaponsOnTarget, monsterData.weapons)
    for (let i = 0; i < monsterData.amount - 1; i++) {
      for (let [weaponID, weaponData] of Object.entries(monsterData.weapons)) {
        // one copy per actor that has the weapon; entries saved before numActors, e.g.
        // in older exported macros, count every actor of the monster
        if (i + 1 < (weaponData.numActors ?? monsterData.amount)) {
          weaponsOnTarget[weaponID + String(i)] = weaponData
        }
      }
    }
  }

  let weaponsOnTargetArray = []
  for (let [weaponID, weaponData] of Object.entries(weaponsOnTarget)) {
    if (weaponData.useButtonValue !== `checked`) {
      delete weaponsOnTarget[weaponID]
    }
    else {
      for (let j = 0; j < weaponData.numAttack; j++) {
        let singleWeaponData = duplicate(weaponData)
        singleWeaponData.numAttack = 1
        weaponsOnTargetArray.push(singleWeaponData)
      }
    }
  }

  let targets = []
  let targetCount = 0
  let arrayStart = 0
  let targetAC
  let arrayLength = Math.floor(weaponsOnTargetArray.length / targetTokens.length)
  let armorClassMod = game.settings.get(moduleName, 'savedArmorClassMod')
  if (arrayLength === 0) arrayLength = 1
  for (let targetToken of targetTokens) {
    targetAC = getTargetActor(targetToken)?.system.attributes.ac.value
    let targetImg = targetToken?.document.texture.src ?? 'icons/svg/mystery-man.svg'
    if (foundry.helpers.media.VideoHelper.hasVideoExtension(targetImg)) {
      targetImg = await game.video.createThumbnail(targetImg, { width: 100, height: 100 })
    }
    targets.push({
      targetId: targetToken?.id,
      targetImg: targetImg,
      targetImgName: targetToken?.name ?? 'Unknown target',
      isGM: game.user.isGM,
      weapons: weaponsOnTargetArray.slice(arrayStart, arrayLength * (1 + targetCount)),
      noWeaponMsg: '',
      targetIndex: targetCount,
      targetAC: targetAC + armorClassMod,
      targetACtext: ((game.user.isGM) ? ` ${game.i18n.localize('MAT.dialogTargetArmorClassMessage')}` : ``),
    })

    const targetTotals = sumTargetAttacks(targets[targets.length - 1].weapons)
    targets[targets.length - 1]['targetTotalNumAttacks'] = targetTotals.numAttacks
    targets[targets.length - 1]['targetTotalAverageDamage'] = targetTotals.averageDamage

    if (targetCount === targetTokens.length - 1) {
      for (let i = 0; i < (weaponsOnTargetArray.length - arrayLength * (1 + targetCount)); i++) {
        targets[i].weapons.push(weaponsOnTargetArray[weaponsOnTargetArray.length - 1 - i])
        targets[i].targetTotalNumAttacks += 1
        targets[i].targetTotalAverageDamage += weaponsOnTargetArray[weaponsOnTargetArray.length - 1 - i].averageDamage
      }
    }
    arrayStart = arrayLength * (1 + targetCount)
    targetCount++
  }

  for (let target of targets) {
    if (target.weapons.length === 0) {
      target.noWeaponMsg = 'None'
    }
  }
  return targets
}

/**
 * Control exactly the given tokens on the current scene, releasing all others
 * Tokens that are no longer on the scene are skipped
 * @param {string[]} tokenIds - ids of the tokens to select
 */
export function selectTokens(tokenIds) {
  canvas.tokens.releaseAll()
  for (const tokenId of tokenIds) {
    canvas.tokens.get(tokenId)?.control({ releaseOthers: false })
  }
}

/**
 * Whether a mob's token belongs to a monster: its actor is the same monster as
 * the given actor (isSameMonster), e.g. the actor of the weapon being rolled
 * @param {{tokenId: string}} tokenEntry - a selectedTokenIds entry
 * @param {Actor5e} actor - one of the monster's actors
 * @returns {boolean} false when the token isn't on the scene or has no actor
 */
export function isMonsterToken(tokenEntry, actor) {
  const tokenActor = canvas.tokens.get(tokenEntry.tokenId)?.actor
  return Boolean(tokenActor) && isSameMonster(tokenActor, actor)
}

/**
 * The currently selected (controlled) tokens that can attack
 * Tokens without an actor (e.g. their actor was deleted) are left out
 * @returns {Token5e[]} the selected tokens with an actor
 */
export function getSelectedTokens() {
  return canvas.tokens.controlled.filter(token => token.actor)
}

/**
 * Describe the currently selected (controlled) tokens for a mob attack
 * @returns {{tokenId: string, tokenUuid: string, actorId: string}[]} one entry per selected token with an actor
 */
export function getSelectedTokenIds() {
  return getSelectedTokens().map(token => ({ tokenId: token.id, tokenUuid: token.document.uuid, actorId: token.actor.id }))
}

/**
 * Find the weapon an exported mob attack macro refers to
 * Looks on the selected tokens' actors first, so items added or renamed on
 * an unlinked token are found: the token the macro was exported from, when
 * it's selected, then the other tokens of its token group, then the others.
 * Falls back to the world actor. On each, by
 * item id first, so a weapon renamed since the export is still found, then by
 * name, for an item added to each token on its own (a new id on every token)
 * @param {{actorID: string, weaponName: string, weaponID: string, itemId?: string, tokenId?: string, tokenIds?: string[]}} locator - a weaponLocators entry from the macro
 * @param {Token5e[]} [tokens] - tokens to search, the selected tokens by default
 * @param {Collection<Actor5e>} [worldActors] - world actors, game.actors by default
 * @returns {Item5e|undefined} the weapon, or undefined if no actor has it
 */
export function findLocatedWeapon(locator, tokens = getSelectedTokens(), worldActors = game.actors) {
  // the token the macro was exported from, then its group's other tokens
  const groupIds = [locator.tokenId, ...(locator.tokenIds ?? [])].filter(Boolean)
  const groupTokens = tokens.filter(token => groupIds.includes(token.id))
    .sort((a, b) => groupIds.indexOf(a.id) - groupIds.indexOf(b.id))
  tokens = [...groupTokens, ...tokens]
  const tokenActors = tokens.map(token => token.actor).filter(actor => actor?.id === locator.actorID)
  const itemId = getLocatorItemId(locator)
  const byId = actor => (itemId ? actor.items.get(itemId) : undefined)
  const byName = actor => actor.items.getName(locator.weaponName)
  // on the tokens, an id match on any of them before a name match
  for (const lookup of [byId, byName]) {
    for (const actor of tokenActors) {
      const weapon = lookup(actor)
      if (weapon) return weapon
    }
  }
  const worldActor = worldActors.get(locator.actorID)
  return worldActor && (byId(worldActor) ?? byName(worldActor))
}

/**
 * The item id of the weapon a weaponLocators entry refers to
 * Macros exported now store it as itemId. Older ones (0.20.0 and earlier) only have weaponID: the
 * item id, plus ' (Versatile)' in the exporting client's language for a versatile entry.
 * Item ids have no spaces, so the id is weaponID up to its first space. A weaponID
 * keyed by monster ('<monster key>-<item id>') matches no item, so the name is used
 * @param {{weaponID?: string, itemId?: string}} locator - a weaponLocators entry from the macro
 * @returns {string|undefined} the item id, if the locator has one
 */
function getLocatorItemId(locator) {
  return locator.itemId ?? locator.weaponID?.split(' ')[0]
}
