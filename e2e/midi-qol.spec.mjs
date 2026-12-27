// midi-qol: damage goes through DamageOnlyWorkflows and the weapon's On Use
// macro runs once per hit. midi-qol is only tested where it is compatible
// (left out of other targets with DISABLE_MODULES).
import { ensureModules, inactiveReason, test, expect } from './fixtures.mjs'
import { clearDice, queueDice } from './dice.mjs'
import { executeMobAttack, openMobDialog, useOnlyWeapons } from './dialog.mjs'
import { deleteTokens, lastMessageId, messagesAfter, placeTokens, selectTokens, setModuleSettings, targetTokens, waitForMessages } from './scene.mjs'

const ON_USE = 'MAT e2e On Use'

test.describe.serial('midi-qol', () => {
  let attackers, target, longswordIds, previousSettings

  test.beforeAll(async ({ gm }) => {
    const active = await ensureModules(gm, { 'midi-qol': true, 'lib-wrapper': true, 'socketlib': true })
    if (!active['midi-qol']) {
      const message = `midi-qol is not active (${await inactiveReason(gm, 'midi-qol')})`
      // the list reporter shows a skipped test without its reason, so log it
      console.log(message)
      test.skip(true, message)
    }
    previousSettings = await setModuleSettings(gm, {
      mobRules: 'individual',
      autoDetectMultiattacks: 0,
      showIndividualDamageRolls: false,
      keepDialogOpen: false,
      enableDiceSoNice: false,
      enableMidi: true,
      enableMidiOnUseMacro: true,
    })
    attackers = await placeTokens(gm, 'Skeleton', 3, { row: 0 })
    ;[target] = await placeTokens(gm, 'Archmage', 1, { row: 2 })
    // an On Use macro that records each call, on every attacker's own Longsword
    longswordIds = await gm.evaluate(async ({ name, ids }) => {
      globalThis.matOnUseCalls = []
      await CONFIG.Macro.documentClass.create({ name, type: 'script', command: 'globalThis.matOnUseCalls.push({ tokenId: args[0].tokenId, advantage: args[0].advantage ?? false, hits: args[0].hitTargets.length, isCritical: args[0].isCritical })' })
      const result = []
      for (const id of ids) {
        const item = canvas.tokens.get(id).actor.items.getName('Longsword')
        await item.setFlag('midi-qol', 'onUseMacroName', name)
        result.push(item.id)
      }
      return result
    }, { name: ON_USE, ids: attackers })
  })

  test.afterAll(async ({ gm }) => {
    if (!attackers) return
    await gm.evaluate(name => game.macros.getName(name)?.delete(), ON_USE)
    await deleteTokens(gm, [...attackers, target])
    await targetTokens(gm, [])
    await setModuleSettings(gm, previousSettings)
    await clearDice(gm)
    await ensureModules(gm, { 'midi-qol': false })
  })

  test('hits go through midi-qol and run the On Use macro once per hit', async ({ gm }) => {
    await selectTokens(gm, attackers)
    await targetTokens(gm, [target])
    const dialog = await openMobDialog(gm)
    await useOnlyWeapons(dialog, [longswordIds[0]])

    const since = await lastMessageId(gm)
    // two hits and a natural 1
    await queueDice(gm, [15, 15, 1])
    await executeMobAttack(dialog)
    await gm.waitForFunction(() => globalThis.matOnUseCalls.length >= 2, null, { timeout: 30_000 })
    await waitForMessages(gm, since, 2)

    const calls = await gm.evaluate(() => globalThis.matOnUseCalls)
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      expect(attackers).toContain(call.tokenId)
      expect(call.hits).toBe(1)
      expect(call.advantage).toBe(false)
    }
    // midi-qol posts its damage card after the attack resolves, so poll for it
    // midi-qol's damage card is a "midi-qol.damage" message on Foundry 14, and a
    // normal message with a midi-qol-damage-card element on Foundry 13
    const isMidiCard = m => m.type.startsWith('midi-qol.') || m.content.includes('midi-qol-damage-card')
    await expect.poll(async () => (await messagesAfter(gm, since)).filter(isMidiCard).length, { timeout: 15_000 }).toBeGreaterThan(0)
  })

  // each hit gets its own damage-only workflow, which midi-qol runs no On Use macro for
  test('individual damage rolls run the On Use macro once per hit, with its crit', async ({ gm }) => {
    const previous = await setModuleSettings(gm, { showIndividualDamageRolls: true })
    // the user flag overrides the setting, so set it too
    const previousFlag = await gm.evaluate(async () => {
      const value = game.user.getFlag('mob-attack-tool', 'showIndividualDamageRolls')
      await game.user.setFlag('mob-attack-tool', 'showIndividualDamageRolls', true)
      globalThis.matOnUseCalls = []
      return value
    })
    try {
      await selectTokens(gm, attackers)
      await targetTokens(gm, [target])
      const dialog = await openMobDialog(gm)
      await useOnlyWeapons(dialog, [longswordIds[0]])

      // a critical hit, a hit and a natural 1
      await queueDice(gm, [20, 15, 1])
      await executeMobAttack(dialog)
      await gm.waitForFunction(() => globalThis.matOnUseCalls.length >= 2, null, { timeout: 30_000 })

      const calls = await gm.evaluate(() => globalThis.matOnUseCalls)
      expect(calls).toHaveLength(2)
      for (const call of calls) {
        expect(attackers).toContain(call.tokenId)
        expect(call.hits).toBe(1)
      }
      expect(calls.map(c => c.isCritical)).toEqual([true, false])
    }
    finally {
      await clearDice(gm)
      await gm.evaluate(async (value) => {
        if (value === undefined) await game.user.unsetFlag('mob-attack-tool', 'showIndividualDamageRolls')
        else await game.user.setFlag('mob-attack-tool', 'showIndividualDamageRolls', value)
      }, previousFlag)
      await setModuleSettings(gm, previous)
    }
  })

  // SRD 5.2 weapons describe themselves with enrichers such as [[/attack extended]].
  // midi-qol swaps the weapon's activities for a single damage activity, so they
  // would show as raw text; the card is given the weapon with its description blanked.
  for (const mobRules of ['individual', 'mob2024']) {
    test(`the damage card leaves out the weapon description (${mobRules})`, async ({ gm }) => {
      const description = '<p>[[/attack extended]] 5 ([[/damage extended]]) Slashing damage. Keen edge.</p>'
      // every attacker's own Longsword, so whichever the dialog uses has it
      const previous = await gm.evaluate(async ({ ids, description }) => {
        const values = []
        for (const id of ids) {
          const item = canvas.tokens.get(id).actor.items.getName('Longsword')
          values.push(item.system.description.value)
          await item.update({ 'system.description.value': description })
        }
        return values
      }, { ids: attackers, description })
      const previousRules = await setModuleSettings(gm, { mobRules })
      const warnings = []
      const onConsole = (msg) => {
        if (msg.text().includes('No formula or linked activity')) warnings.push(msg.text())
      }
      gm.on('console', onConsole)

      try {
        await selectTokens(gm, attackers)
        await targetTokens(gm, [target])
        const dialog = await openMobDialog(gm)
        await useOnlyWeapons(dialog, [longswordIds[0]])

        const since = await lastMessageId(gm)
        // mob rules rolls no attacks, so these d20s stay queued until clearDice
        await queueDice(gm, [15, 15, 15], 20)
        await executeMobAttack(dialog)
        const isMidiCard = m => m.type.startsWith('midi-qol.') || m.content.includes('midi-qol-damage-card')
        await expect.poll(async () => (await messagesAfter(gm, since)).filter(isMidiCard).length, { timeout: 15_000 }).toBeGreaterThan(0)

        // the stored content and the card as rendered in the chat log
        const cards = await gm.evaluate((since) => {
          const messages = game.messages.contents
          const start = since ? messages.findIndex(m => m.id === since) + 1 : 0
          return messages.slice(start).map(m => ({
            id: m.id,
            type: m.type,
            content: m.content ?? '',
            rendered: document.querySelector(`#chat [data-message-id="${m.id}"]`)?.innerHTML ?? '',
            text: document.querySelector(`#chat [data-message-id="${m.id}"]`)?.textContent.replace(/\s+/g, ' ') ?? '',
          }))
        }, since)
        for (const card of cards) {
          expect(card.content, `stored content of ${card.type} ${card.id}`).not.toContain('[[/')
          expect(card.rendered, `rendered ${card.type} ${card.id}`).not.toContain('[[/')
        }
        // no card carries the description, like the module's own cards without midi-qol
        for (const card of cards) expect(card.text, `text of ${card.type} ${card.id}`).not.toContain('Keen edge')
        expect(warnings).toEqual([])
      }
      finally {
        gm.off('console', onConsole)
        await clearDice(gm)
        await setModuleSettings(gm, previousRules)
        await gm.evaluate(async ({ ids, values }) => {
          for (const [i, id] of ids.entries()) {
            await canvas.tokens.get(id).actor.items.getName('Longsword').update({ 'system.description.value': values[i] })
          }
        }, { ids: attackers, values: previous })
      }
    })
  }
})
