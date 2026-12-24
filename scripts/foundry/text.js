/**
 * Plain text of an HTML description. Enriches the HTML first, so enrichers
 * such as @UUID links or dnd5e's [[/attack]] become their text, then takes
 * the text content, which decodes entities such as &nbsp; and &amp;, and
 * collapses whitespace.
 * @param {string|undefined} html - the description HTML
 * @param {object} [relativeTo] - the document the enrichers resolve against, usually the item
 * @returns {Promise<string>} the text, or '' if there is no HTML
 */
export async function flattenEnrichedHTML(html, relativeTo) {
  if (!html) return ''
  const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(html, { relativeTo })
  const div = document.createElement('div')
  div.innerHTML = enriched
  return div.textContent.replace(/\s+/g, ' ').trim()
}
