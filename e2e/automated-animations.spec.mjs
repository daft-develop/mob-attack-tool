// Automated Animations: one animation per hit, from the token that hit, at the target.
// playAnimation is replaced with a recorder: tests can't check the visuals.
import { ensureModules, test, expect, inactiveReason } from './fixtures.mjs'
import { clearDice, queueDice } from './dice.mjs'
import { executeMobAttack, openMobDialog, useOnlyWeapons, weaponId } from './dialog.mjs'
import { deleteTokens, lastMessageId, placeTokens, selectTokens, setModuleSettings, targetTokens, waitForMessages } from './scene.mjs'

test.describe.serial('Automated Animations', () => {
  let attackers, target, previousSettings

  test.beforeAll(async ({ gm }) => {
    const active = await ensureModules(gm, { 'autoanimations': true, 'midi-qol': false })
    if (!active.autoanimations) {
      const message = `Automated Animations is not active (${await inactiveReason(gm, 'autoanimations')})`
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
      enableAutoAnimations: true,
    })
    attackers = await placeTokens(gm, 'Skeleton', 3, { row: 0 })
    ;[target] = await placeTokens(gm, 'Archmage', 1, { row: 2 })
    await gm.evaluate(() => {
      globalThis.matAnimations = []
      globalThis.matPlayAnimation = AutomatedAnimations.playAnimation
      AutomatedAnimations.playAnimation = (token, item, options) => {
        globalThis.matAnimations.push({ token: token?.id, item: item?.name, targets: (options.targets ?? []).map(t => t.id) })
      }
    })
  })

  test.afterAll(async ({ gm }) => {
    if (!attackers) return
    await gm.evaluate(() => {
      AutomatedAnimations.playAnimation = globalThis.matPlayAnimation
    })
    await deleteTokens(gm, [...attackers, target])
    await targetTokens(gm, [])
    await setModuleSettings(gm, previousSettings)
    await clearDice(gm)
  })

  test('each hit plays an animation from an attacking token at the target', async ({ gm }) => {
    await selectTokens(gm, attackers)
    await targetTokens(gm, [target])
    const dialog = await openMobDialog(gm)
    await useOnlyWeapons(dialog, [await weaponId(gm, 'Skeleton', 'Longsword')])

    const since = await lastMessageId(gm)
    // two hits and a miss
    await queueDice(gm, [15, 1, 15])
    await executeMobAttack(dialog)
    await waitForMessages(gm, since, 2)
    await gm.waitForFunction(() => globalThis.matAnimations.length >= 2)

    const animations = await gm.evaluate(() => globalThis.matAnimations)
    expect(animations).toHaveLength(2)
    for (const animation of animations) {
      expect(attackers).toContain(animation.token)
      expect(animation.item).toBe('Longsword')
      expect(animation.targets).toEqual([target])
    }
  })

  // a token group's own weapon: the third token has a blade the others don't, so it
  // is a monster of its own, and the blade's hits play from that token only. The blade's
  // +20 makes every attack hit, so one attacker is enough for a hit under mob rules too.
  // Six attacks, so crediting any token of the actor shows here too. With individual rolls
  // the old code let a token make at most two of the six, so it always failed; with mob
  // rules all six landed on the right token by chance about once in 700 runs.
  // onuse-macro-data.test.js pins the random pick, so a regression always fails there
  for (const mobRules of ['individual', 'mob2024']) {
    test(`${mobRules}: a token group's own weapon plays from that group's token`, async ({ gm }) => {
      const blade = await gm.evaluate(async (id) => {
        const actor = canvas.tokens.get(id).actor
        const copy = actor.items.getName('Longsword').toObject()
        copy.name = 'MAT e2e AA Blade'
        delete copy._id
        for (const activity of Object.values(copy.system.activities)) {
          if (activity.type === 'attack') activity.attack.bonus = '20'
        }
        const [created] = await actor.createEmbeddedDocuments('Item', [copy])
        return created.id
      }, attackers[2])
      try {
        await setModuleSettings(gm, { mobRules })
        await selectTokens(gm, attackers)
        await targetTokens(gm, [target])
        const dialog = await openMobDialog(gm)
        await useOnlyWeapons(dialog, [blade])
        // the up arrow re-renders the dialog, so wait for each new count before going on
        const numAttacks = dialog.locator(`input[name="weapons.${blade}.numAttack"]`)
        const increase = dialog.locator(`.mat-num-group:has(input[name="weapons.${blade}.numAttack"]) [data-action="increaseNumAttack"]`)
        for (const count of ['2', '3', '4', '5', '6']) {
          await increase.click()
          await expect(numAttacks).toHaveValue(count)
        }
        await gm.evaluate(() => {
          globalThis.matAnimations = []
        })

        const since = await lastMessageId(gm)
        await queueDice(gm, [15, 15, 15, 15, 15, 15])
        await executeMobAttack(dialog)
        await waitForMessages(gm, since, 2)
        await gm.waitForFunction(() => globalThis.matAnimations.length >= 6)

        const animations = await gm.evaluate(() => globalThis.matAnimations)
        expect(animations).toHaveLength(6)
        for (const animation of animations) {
          expect(animation.token).toBe(attackers[2])
          expect(animation.item).toBe('MAT e2e AA Blade')
        }
      }
      finally {
        await gm.evaluate(async ({ id, itemId }) => canvas.tokens.get(id).actor.items.get(itemId)?.delete(), { id: attackers[2], itemId: blade })
        await setModuleSettings(gm, { mobRules: 'individual' })
      }
    })
  }
})
