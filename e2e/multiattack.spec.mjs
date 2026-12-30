// Multiattack detection: the dialog reads the actor's Multiattack description,
// flattened from its enriched HTML once per monster, to pre-set and pre-check weapons
import { test, expect } from './fixtures.mjs'
import { closeMobDialog, openMobDialog } from './dialog.mjs'
import { deleteTokens, placeTokens, selectTokens, setModuleSettings } from './scene.mjs'

test.describe.serial('multiattack detection', () => {
  let tokens, longswordId, previousSettings

  test.beforeAll(async ({ gm }) => {
    previousSettings = await setModuleSettings(gm, { autoDetectMultiattacks: 2, showMultiattackDescription: true, hiddenMobList: {} })
    tokens = await placeTokens(gm, 'Skeleton', 2, { row: 0 })
    // a Multiattack on each token's own (unlinked) actor, with a link to enrich
    longswordId = await gm.evaluate(async (ids) => {
      for (const id of ids) {
        const actor = canvas.tokens.get(id).actor
        await actor.createEmbeddedDocuments('Item', [{
          name: 'Multiattack',
          type: 'feat',
          system: { description: { value: `<p>The @UUID[${actor.uuid}]{skeleton} makes two&nbsp;longsword attacks.</p>` } },
        }])
      }
      return canvas.tokens.get(ids[0]).actor.items.getName('Longsword').id
    }, tokens)
  })

  test.afterAll(async ({ gm }) => {
    await closeMobDialog(gm).catch(() => {})
    if (tokens) await deleteTokens(gm, tokens)
    await setModuleSettings(gm, previousSettings)
  })

  test('the Multiattack sets and checks the weapon, enriching the description once per monster', async ({ gm }) => {
    // count enrichments of the Multiattack description
    await gm.evaluate(() => {
      const editor = foundry.applications.ux.TextEditor.implementation
      globalThis.matEnrichCalls = 0
      globalThis.matEnrichOriginal = editor.enrichHTML
      editor.enrichHTML = function (html, ...rest) {
        if (typeof html === 'string' && html.includes('longsword attacks')) globalThis.matEnrichCalls++
        return globalThis.matEnrichOriginal.call(this, html, ...rest)
      }
    })

    try {
      await selectTokens(gm, tokens)
      const dialog = await openMobDialog(gm)

      await expect(dialog.locator(`input[name="weapons.${longswordId}.numAttack"]`)).toHaveValue('2')
      await expect(dialog.locator(`input[name="weapons.${longswordId}.use"]`)).toBeChecked()
      // the link became its label, and &nbsp; a space
      await expect(dialog.locator('.hint p').first()).toHaveText('The skeleton makes two longsword attacks.')
      // both tokens share the actor id, so they are one monster: one enrichment, for
      // the dialog's description and every weapon's detection
      expect(await gm.evaluate(() => globalThis.matEnrichCalls)).toBe(1)
    }
    finally {
      await gm.evaluate(() => {
        foundry.applications.ux.TextEditor.implementation.enrichHTML = globalThis.matEnrichOriginal
      })
    }
  })
})
