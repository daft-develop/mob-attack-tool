// The roll type select (askRollType setting): the dialog keeps its value in its
// data, so a re-render after another change shows the chosen roll type
import { test, expect } from './fixtures.mjs'
import { closeMobDialog, openMobDialog } from './dialog.mjs'
import { deleteTokens, placeTokens, selectTokens, setModuleSettings } from './scene.mjs'

test.describe.serial('roll type', () => {
  let tokens, previousSettings

  test.beforeAll(async ({ gm }) => {
    previousSettings = await setModuleSettings(gm, { askRollType: true, hiddenMobList: {} })
    tokens = await placeTokens(gm, 'Skeleton', 2, { row: 0 })
  })

  test.afterAll(async ({ gm }) => {
    await closeMobDialog(gm).catch(() => {})
    if (tokens) await deleteTokens(gm, tokens)
    await setModuleSettings(gm, previousSettings)
  })

  test('the chosen roll type survives a weapon change and the options toggle', async ({ gm }) => {
    await selectTokens(gm, tokens)
    const dialog = await openMobDialog(gm)
    await dialog.locator('[data-action="toggleCollapse"]').click()
    const rollType = dialog.locator('select[name="rollType"]')
    await rollType.selectOption('advantage')

    // a weapon checkbox change re-renders the dialog
    await dialog.locator('input.useWeapon').first().click()
    await expect(rollType).toHaveValue('advantage')

    await dialog.locator('[data-action="toggleCollapse"]').click()
    await dialog.locator('[data-action="toggleCollapse"]').click()
    await expect(rollType).toHaveValue('advantage')
    expect(await gm.evaluate(() => foundry.applications.instances.get('mob-attack-tool-dialog').mat.rollType)).toBe('advantage')
  })
})
