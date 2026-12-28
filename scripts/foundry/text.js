/**
 * Plain text of an HTML description. Enriches the HTML first, so enrichers
 * such as @UUID links or dnd5e's [[/attack]] become their text, then takes
 * the text content, which decodes entities such as &nbsp; and &amp;, and
 * collapses whitespace.
 * @param {string|undefined} html - the description HTML
 * @param {object} [relativeTo] - the document the enrichers resolve against, usually the item.
 *   Inline rolls use its roll data: enrichHTML takes that from rollData, not relativeTo, so a
 *   summoned creature's "[[floor(@flags.dnd5e.summon.level / 2)]]" would otherwise be 0
 * @returns {Promise<string>} the text, or '' if there is no HTML
 */
export async function flattenEnrichedHTML(html, relativeTo) {
  if (!html) return ''
  const rollData = relativeTo?.getRollData?.()
  const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(html, { relativeTo, rollData })
  const div = document.createElement('div')
  div.innerHTML = enriched
  // textContent runs block elements together ("attacks.</p><p>Or" becomes "attacks.Or"),
  // so end each with a space
  for (const block of div.querySelectorAll('p, div, li, br, h1, h2, h3, h4, h5, h6')) block.after(' ')
  return div.textContent.replace(/\s+/g, ' ').trim()
}
