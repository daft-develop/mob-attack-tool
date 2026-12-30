import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flattenEnrichedHTML } from '../../scripts/foundry/text.js'

let enrichHTML

beforeEach(() => {
  enrichHTML = vi.fn(async html => html.replace('@UUID[Item.abc]{club}', '<a class="content-link">club</a>'))
  globalThis.foundry.applications.ux = { TextEditor: { implementation: { enrichHTML } } }
})

describe('flattenEnrichedHTML', () => {
  it('enriches against the given document, then returns the text with entities decoded and whitespace collapsed', async () => {
    const item = { name: 'Multiattack' }
    expect(await flattenEnrichedHTML('<p>Two&nbsp;attacks:\n one with its @UUID[Item.abc]{club} &amp; one bite.</p>', item))
      .toBe('Two attacks: one with its club & one bite.')
    expect(enrichHTML).toHaveBeenCalledWith(expect.any(String), { relativeTo: item, rollData: undefined })
  })

  // enrichHTML evaluates inline rolls with its rollData option, not relativeTo's
  it('gives inline rolls the document\'s roll data', async () => {
    const rollData = { flags: { dnd5e: { summon: { level: 4 } } } }
    const item = { name: 'Multiattack', getRollData: () => rollData }
    await flattenEnrichedHTML('<p>[[floor(@flags.dnd5e.summon.level / 2)]]{Number of attacks}</p>', item)
    expect(enrichHTML).toHaveBeenCalledWith(expect.any(String), { relativeTo: item, rollData })
  })

  it('returns an empty string for no HTML, without enriching', async () => {
    expect(await flattenEnrichedHTML(undefined)).toBe('')
    expect(await flattenEnrichedHTML('')).toBe('')
    expect(enrichHTML).not.toHaveBeenCalled()
  })
})
