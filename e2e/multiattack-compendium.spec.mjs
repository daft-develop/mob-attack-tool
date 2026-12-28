// Multiattack detection for every monster in dnd5e's SRD compendiums: SRD 5.1 (monsters) and
// SRD 5.2 (actors24, dnd5e 5 and later). Each monster with a Multiattack goes through
// prepareMonsters as the dialog would, and the result is compared with one text snapshot per
// pack, one block per monster: a short hash of its flattened Multiattack description, then each
// weapon's average damage, number of attacks and pre-check (✓).
//
// The snapshot holds a hash, not the description: the compendium text isn't ours to copy
// (it names non-SRD spells such as "Melf's Acid Arrow", and actors24 has monsters that aren't
// in the SRD). The same report with the descriptions is written to multiattack-<pack>.txt in
// the test's folder under test-results/<target>/, which isn't committed, to read alongside a diff.
//
// The snapshot's first line is the dnd5e version it was taken from. A target with an older
// dnd5e only writes its report and skips the comparison; to see what a newer dnd5e changed,
// diff the reports of the two targets. A newer dnd5e fails on that first line, along with
// anything its data changed (a monster's text, so its hash, or its weapons or damage), and so
// does a parser change: review the diff, then accept it with
// `npm run test:e2e -- e2e/multiattack-compendium.spec.mjs --update-snapshots`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { test, expect } from './fixtures.mjs'
import { setModuleSettings } from './scene.mjs'

const packs = ['monsters', 'actors24']

// Whether dotted version a is older than b, e.g. 5.3.3 is older than 6.1.2.
function isOlder(a, b) {
  const [x, y] = [a, b].map(v => v.split('.').map(Number))
  const i = x.findIndex((n, j) => n !== (y[j] ?? 0))
  return i !== -1 && x[i] < (y[i] ?? 0)
}

test.describe.serial('multiattack detection, SRD compendiums', () => {
  let previousSettings, version

  test.beforeAll(async ({ gm }) => {
    previousSettings = await setModuleSettings(gm, { autoDetectMultiattacks: 2, showMultiattackDescription: true })
    version = await gm.evaluate(() => game.system.version)
  })

  test.afterAll(async ({ gm }) => {
    await setModuleSettings(gm, previousSettings)
  })

  for (const pack of packs) {
    test(`dnd5e.${pack}`, async ({ gm }, testInfo) => {
      const monsters = await gm.evaluate(async (packName) => {
        const compendium = game.packs.get(`dnd5e.${packName}`)
        if (!compendium) return undefined
        const { prepareMonsters } = await import('/modules/mob-attack-tool/scripts/ui/dialog/dialog-context.js')
        const actors = (await compendium.getDocuments())
          .filter(a => a.type === 'npc' && a.items.some(i => i.name.startsWith('Multiattack')))
          .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        const out = []
        for (const actor of actors) {
          let prepared
          try {
            [prepared] = await prepareMonsters([actor])
          }
          catch (error) {
            throw new Error(`${actor.name} (${actor.id}): ${error.stack}`, { cause: error })
          }
          const monster = Object.values(prepared)[0]
          const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(monster.multiattackDesc))
          out.push({
            name: actor.name,
            desc: monster.multiattackDesc,
            hash: [...new Uint8Array(digest)].slice(0, 4).map(b => b.toString(16).padStart(2, '0')).join(''),
            weapons: Object.values(monster.weapons)
              .map(w => `  ${w.weaponName} (${w.averageDamage}): ${w.numAttack}${w.useButtonValue === 'checked' ? ' ✓' : ''}`),
          })
        }
        return out
      }, pack)
      test.skip(monsters === undefined, `dnd5e ${version} has no ${pack} compendium`)

      const report = withDesc => [`dnd5e ${version}`, ...monsters
        .map(m => [`## ${m.name} [${m.hash}]`, ...(withDesc ? [m.desc] : []), ...m.weapons].join('\n'))]
        .join('\n\n') + '\n'
      writeFileSync(testInfo.outputPath(`multiattack-${pack}.txt`), report(true))

      const snapshot = testInfo.snapshotPath(`${pack}.txt`)
      const snapshotVersion = existsSync(snapshot) && readFileSync(snapshot, 'utf8').match(/^dnd5e (\S+)/)?.[1]
      test.skip(snapshotVersion && isOlder(version, snapshotVersion),
        `the snapshot is from dnd5e ${snapshotVersion}; the report is in ${testInfo.outputDir}`)
      expect(report(false)).toMatchSnapshot(`${pack}.txt`)
    })
  }
})
