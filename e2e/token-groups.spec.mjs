// Unlinked tokens of one actor whose attack items differ (token-local changes)
// are separate monsters in the dialog: one per set of attack items
import { ensureModules, test, expect } from './fixtures.mjs'
import { clearDice, queueDice } from './dice.mjs'
import { clickExport, closeMobDialog, executeMobAttack, openMobDialog, useOnlyWeapons } from './dialog.mjs'
import { deleteTokens, lastMessageId, messagesAfter, placeTokens, selectTokens, setModuleSettings, targetTokens, waitForMessages } from './scene.mjs'

const MOB = 'MAT e2e token groups'
const MACRO = 'MAT e2e token group blade'
const BLADE = 'MAT e2e Blade'

// the dialog's monsters: key -> amount
const monsterAmounts = page => page.evaluate(() => {
  const mat = foundry.applications.instances.get('mob-attack-tool-dialog').mat
  return Object.fromEntries(Object.entries(mat.monsters).map(([key, m]) => [key, m.amount]))
})
const selectedIds = page => page.evaluate(() => canvas.tokens.controlled.map(t => t.id).sort())
// the arrow next to a monster's count input
const countArrow = (dialog, key, action) => dialog.locator(`input.numMonster[name="${key}"] + label a[data-action="${action}"]`)
// the damage formulas of the messages after `since`, sorted
const damageFormulas = async (page, since) => (await messagesAfter(page, since))
  .filter(m => m.flavor.includes('Damage Roll')).map(m => m.rolls[0].formula).sort()

test.describe.serial('token groups', () => {
  let tokens, target, previousSettings, skeleton, longsword, blade

  test.beforeAll(async ({ gm }) => {
    await ensureModules(gm, { 'midi-qol': false })
    previousSettings = await setModuleSettings(gm, {
      mobRules: 'individual',
      autoDetectMultiattacks: 0,
      showIndividualDamageRolls: false,
      keepDialogOpen: true,
      enableDiceSoNice: false,
      hiddenMobList: {},
      hiddenChangedMob: false,
      hiddenMobName: '',
      splitMobsByWeapons: true,
    })
    tokens = (await placeTokens(gm, 'Skeleton', 3, { row: 0 })).sort()
    ;[target] = await placeTokens(gm, 'Archmage', 1, { row: 2 })
    // the third token gets a weapon of its own: a copy of its longsword
    ;({ skeleton, longsword, blade } = await gm.evaluate(async ({ id, name }) => {
      const actor = canvas.tokens.get(id).actor
      const copy = actor.items.getName('Longsword').toObject()
      delete copy._id
      copy.name = name
      const [created] = await actor.createEmbeddedDocuments('Item', [copy])
      return { skeleton: actor.id, longsword: actor.items.getName('Longsword').id, blade: created.id }
    }, { id: tokens[2], name: BLADE }))
  })

  test.afterAll(async ({ gm }) => {
    await closeMobDialog(gm).catch(() => {})
    await gm.evaluate(async name => game.macros.getName(name)?.delete(), MACRO)
    await deleteTokens(gm, [...tokens, target])
    await targetTokens(gm, [])
    await setModuleSettings(gm, previousSettings)
    await clearDice(gm)
  })

  test.afterEach(async ({ gm }) => {
    await closeMobDialog(gm).catch(() => {})
    await clearDice(gm)
  })

  test('the token with an extra weapon is a monster of its own', async ({ gm }) => {
    await selectTokens(gm, tokens)
    const dialog = await openMobDialog(gm)
    expect(await monsterAmounts(gm)).toEqual({ [skeleton]: 2, [`${skeleton}~2`]: 1 })
    // the longsword both groups have is keyed by monster; every field name is unique
    await expect(dialog.locator(`input[name="weapons.${skeleton}-${longsword}.use"]`)).toHaveCount(1)
    await expect(dialog.locator(`input[name="weapons.${skeleton}~2-${longsword}.use"]`)).toHaveCount(1)
    await expect(dialog.locator(`input[name="weapons.${blade}.use"]`)).toHaveCount(1)
    const names = await dialog.locator('input.useWeapon, input.numAttack').evaluateAll(inputs => inputs.map(i => i.name))
    expect(new Set(names).size).toBe(names.length)
  })

  test('with splitMobsByWeapons off, the tokens are one monster with every weapon', async ({ gm }) => {
    await setModuleSettings(gm, { splitMobsByWeapons: false })
    try {
      await selectTokens(gm, tokens)
      const dialog = await openMobDialog(gm)
      expect(await monsterAmounts(gm)).toEqual({ [skeleton]: 3 })
      await expect(dialog.locator(`input[name="weapons.${longsword}.use"]`)).toHaveCount(1)
      await expect(dialog.locator(`input[name="weapons.${blade}.use"]`)).toHaveCount(1)
      expect(await gm.evaluate(({ longsword, blade }) => {
        const { availableAttacks } = foundry.applications.instances.get('mob-attack-tool-dialog').mat
        return [availableAttacks[longsword], availableAttacks[blade]]
      }, { longsword, blade })).toEqual([3, 1])
    }
    finally {
      await setModuleSettings(gm, { splitMobsByWeapons: true })
    }
  })

  test('a group\'s sheet link opens its token\'s actor', async ({ gm }) => {
    await selectTokens(gm, tokens)
    const dialog = await openMobDialog(gm)
    // record which actor's sheet the link renders, instead of rendering it: a real
    // dnd5e 6 sheet logs a ResizeObserver warning, which fails the test as a browser error
    const tokenActorUuid = await gm.evaluate((ids) => {
      globalThis.matRenderedSheets = []
      for (const actor of [...ids.map(id => canvas.tokens.get(id).actor), game.actors.getName('Skeleton')]) {
        Object.defineProperty(actor, 'sheet', { configurable: true, value: { render: () => globalThis.matRenderedSheets.push(actor.uuid) } })
      }
      return canvas.tokens.get(ids[2]).actor.uuid
    }, tokens)
    try {
      await dialog.locator(`img[data-action="displayMonster"][data-item-id="${skeleton}~2"]`).click()
      await gm.waitForFunction(() => globalThis.matRenderedSheets.length > 0)
      expect(await gm.evaluate(() => globalThis.matRenderedSheets)).toEqual([tokenActorUuid])
    }
    finally {
      await gm.evaluate((ids) => {
        for (const actor of [...ids.map(id => canvas.tokens.get(id).actor), game.actors.getName('Skeleton')]) delete actor.sheet
      }, tokens)
    }
  })

  test('each group\'s count changes on its own', async ({ gm }) => {
    await selectTokens(gm, tokens)
    const dialog = await openMobDialog(gm)
    await countArrow(dialog, `${skeleton}~2`, 'increaseNumMonster').click()
    await expect(dialog.locator(`input.numMonster[name="${skeleton}~2"]`)).toHaveValue('2')
    await expect(dialog.locator(`input.numMonster[name="${skeleton}"]`)).toHaveValue('2')

    await countArrow(dialog, `${skeleton}~2`, 'decreaseNumMonster').click()
    await expect(dialog.locator(`input.numMonster[name="${skeleton}~2"]`)).toHaveValue('1')
    // down to none: the group's token is released, and the longsword is keyed by item id again
    await countArrow(dialog, `${skeleton}~2`, 'decreaseNumMonster').click()
    await expect(dialog.locator(`input.numMonster[name="${skeleton}~2"]`)).toHaveCount(0)
    await expect(dialog.locator(`input[name="weapons.${longsword}.use"]`)).toHaveCount(1)
    expect(await monsterAmounts(gm)).toEqual({ [skeleton]: 2 })
    expect(await selectedIds(gm)).toEqual(tokens.slice(0, 2))
  })

  test('with splitMobsByWeapons off, a count change releases and selects back the token whose actor it changes', async ({ gm }) => {
    await setModuleSettings(gm, { splitMobsByWeapons: false })
    try {
      await selectTokens(gm, tokens)
      const dialog = await openMobDialog(gm)
      // the last actor is the blade token's: lowering the count drops its blade and releases it
      await countArrow(dialog, skeleton, 'decreaseNumMonster').click()
      await expect(dialog.locator(`input.numMonster[name="${skeleton}"]`)).toHaveValue('2')
      await expect(dialog.locator(`input[name="weapons.${blade}.use"]`)).toHaveCount(0)
      expect(await selectedIds(gm)).toEqual(tokens.slice(0, 2))

      // raising it selects the blade token back, with its blade
      await countArrow(dialog, skeleton, 'increaseNumMonster').click()
      await expect(dialog.locator(`input.numMonster[name="${skeleton}"]`)).toHaveValue('3')
      await expect(dialog.locator(`input[name="weapons.${blade}.use"]`)).toHaveCount(1)
      expect(await selectedIds(gm)).toEqual(tokens)
    }
    finally {
      await setModuleSettings(gm, { splitMobsByWeapons: true })
    }
  })

  test('each group rolls its own weapons and token count', async ({ gm }) => {
    await selectTokens(gm, tokens)
    await targetTokens(gm, [target])
    const dialog = await openMobDialog(gm)
    await useOnlyWeapons(dialog, [`${skeleton}-${longsword}`, blade])
    const since = await lastMessageId(gm)
    await queueDice(gm, [17, 17, 17])
    await executeMobAttack(dialog)
    // one results message, and a damage message per weapon
    await waitForMessages(gm, since, 3)
    // two longswords from the first group, one blade from the second
    const formulas = await damageFormulas(gm, since)
    expect(formulas).toHaveLength(2)
    expect(formulas[0]).toMatch(/^1d8\b/)
    expect(formulas[1]).toMatch(/^2d8\b/)
  })

  test('a saved mob loads its groups back, with the token\'s own weapon', async ({ gm }) => {
    await gm.evaluate(async ({ name, ids }) => {
      await globalThis.MobAttacks.saveMob(name, ids.map(id => canvas.tokens.get(id).actor), ids, ids.length)
    }, { name: MOB, ids: tokens })
    await selectTokens(gm, tokens)
    const dialog = await openMobDialog(gm)
    await gm.evaluate(async (name) => {
      const app = foundry.applications.instances.get('mob-attack-tool-dialog')
      await app._loadMob(app, name)
    }, MOB)
    await expect(dialog.locator(`input[name="weapons.${blade}.use"]`)).toHaveCount(1)
    expect(await monsterAmounts(gm)).toEqual({ [skeleton]: 2, [`${skeleton}~2`]: 1 })
  })

  test('an exported macro rolls the blade from its token', async ({ gm }) => {
    await setModuleSettings(gm, { hiddenChangedMob: false })
    await selectTokens(gm, tokens)
    await targetTokens(gm, [target])
    const dialog = await openMobDialog(gm)
    await useOnlyWeapons(dialog, [blade])
    await clickExport(dialog)
    const input = gm.locator('input[name="macroName"]')
    await input.fill(MACRO)
    await gm.locator('dialog, .application').filter({ has: input }).locator('button[data-action="ok"]').click()
    await gm.waitForFunction(name => game.macros.getName(name), MACRO)
    expect(await gm.evaluate(name => game.macros.getName(name).command, MACRO)).toContain(`"tokenId":"${tokens[2]}"`)

    const since = await lastMessageId(gm)
    await queueDice(gm, [17])
    // from the hotbar, as macros.spec does: the macro reads the click event
    await gm.evaluate(name => game.user.assignHotbarMacro(game.macros.getName(name), 10), MACRO)
    await gm.locator('#hotbar [data-slot="10"]').click()
    await waitForMessages(gm, since, 2)
    const formulas = await damageFormulas(gm, since)
    expect(formulas).toHaveLength(1)
    expect(formulas[0]).toMatch(/^1d8\b/)
  })
})
