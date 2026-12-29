// Exported macro data, pinned per release shape. An exported macro stores its mob
// attack as JSON (buildQuickRollCommand) and replays it through quickRoll, so macros
// already in users' worlds keep the shape they were exported with.
//
// If the exporter's output changes, 'the exporter writes the current shape' fails.
// Then decide consciously: add a fixture for the new shape, keep the old one as a
// legacy fixture with its replay test, and only delete a legacy fixture when dropping
// support for macros of that shape.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { actor, installMocks, weapon } from './support/dnd5e-mocks.js'

// macroObject.js imports the dialog class, which can't load outside Foundry
vi.mock('../../scripts/ui/dialog/mobAttackDialogV2.js', () => ({ createAndRenderDialog: vi.fn() }))
vi.mock('../../scripts/mobRules.js', () => ({ rollMobAttack: vi.fn() }))
vi.mock('../../scripts/individualRolls.js', () => ({ rollMobAttackIndividually: vi.fn() }))

const { macroObject } = await import('../../scripts/macroObject.js')
const { rollMobAttack } = await import('../../scripts/mobRules.js')
const { prepareMobAttack, prepareMonsters } = await import('../../scripts/ui/dialog/dialog-context.js')
const { getTargetData } = await import('../../scripts/foundry/targets.js')
const { buildQuickRollCommand } = await import('../../scripts/core/macro-export.js')

// The mob: 10 unlinked tokens of one Goblin actor, splitMobsByWeapons off, so one
// monster. Tokens 1-5 have a Scimitar and a Shortbow; 6-10 had the Shortbow deleted
// on the token. Both weapons checked, one attack each, one target
const goblinTokens = () => Array.from({ length: 10 }, (_, i) => {
  const items = i < 5 ? [weapon('Scimitar', '1d6 + 2'), weapon('Shortbow', '1d6 + 2')] : [weapon('Scimitar', '1d6 + 2')]
  const tokenActor = Object.assign(actor('Goblin', items), { isToken: true, token: { id: `tok${i + 1}` } })
  tokenActor.items.get = id => items.find(item => item.id === id)
  return { id: `tok${i + 1}`, document: { uuid: `Scene.s.Token.tok${i + 1}` }, actor: tokenActor }
})

const tokenIds = Array.from({ length: 10 }, (_, i) => `tok${i + 1}`)
const weaponEntry = (name, numActors) => ({
  key: name.toLowerCase(),
  numAttack: 1,
  numActors,
  weaponActorName: 'Goblin',
  weaponId: name.toLowerCase(),
  itemId: name.toLowerCase(),
  isVersatile: false,
  weaponImg: '',
  weaponNameImg: name,
  weaponName: name,
  weaponAttackBonusText: '+4',
  weaponRange: '5 ft.',
  weaponDamageText: '1d6 + 2 Slashing',
  useButtonValue: 'checked',
  averageDamage: 6,
})

// The current shape (unreleased on `next`, since 242ca51): monsters keyed by monster
// key with their tokenIds, weapon entries with their own key and numActors, and
// locators with itemId and the token group's tokens. Taken from the exporter's output
const MACRO_CURRENT = {
  numSelected: 10,
  weaponLocators: ['Scimitar', 'Shortbow'].map(name => ({
    actorID: 'goblin', weaponName: name, weaponID: name.toLowerCase(), itemId: name.toLowerCase(), tokenId: 'tok1', tokenIds,
  })),
  attacks: {
    scimitar: [{ targetId: 'target', targetNumAttacks: 10 }],
    shortbow: [{ targetId: 'target', targetNumAttacks: 5 }],
  },
  withAdvantage: false,
  withDisadvantage: false,
  rollTypeValue: 0,
  rollTypeMessage: '',
  monsters: {
    goblin: {
      id: 'goblin',
      amount: 10,
      actorId: 'goblin',
      tokenIds,
      actorImg: '',
      actorNameImg: 'Goblin',
      actorName: 'Goblin',
      weapons: { scimitar: weaponEntry('Scimitar', 10), shortbow: weaponEntry('Shortbow', 5) },
      optionVisible: true,
      actorAmount: '10x',
    },
  },
}

// The 0.20.0 shape, written from 0.20.0's prepareMonsters and prepareMobAttack:
// monsters keyed by actor id, weapon entries keyed by item id with no key or
// numActors, and locators with only actorID, weaponName and weaponID. 0.20.0 rolled
// every weapon once per goblin when targeted, hence 10 shortbow attacks
const legacyEntry = name => ({
  numAttacksName: `numAttacks${name.toLowerCase()}`,
  numAttack: 1,
  weaponActorName: 'Goblin',
  weaponId: name.toLowerCase(),
  weaponImg: '',
  weaponNameImg: name,
  weaponName: name,
  weaponAttackBonusText: '+4',
  weaponRange: '5 ft.',
  weaponDamageText: '1d6 + 2 Slashing',
  useButtonName: `use${name.toLowerCase()}`,
  useButtonValue: 'checked',
  averageDamage: 6,
})
const MACRO_0_20_0 = {
  numSelected: 10,
  weaponLocators: ['Scimitar', 'Shortbow'].map(name => ({ actorID: 'goblin', weaponName: name, weaponID: name.toLowerCase() })),
  attacks: {
    scimitar: [{ targetId: 'target', targetNumAttacks: 10 }],
    shortbow: [{ targetId: 'target', targetNumAttacks: 10 }],
  },
  withAdvantage: false,
  withDisadvantage: false,
  rollTypeValue: 0,
  rollTypeMessage: '',
  monsters: {
    goblin: {
      id: 'goblin',
      amount: 10,
      actorId: 'goblin',
      actorAmount: '10x',
      actorImg: '',
      actorNameImg: 'Goblin',
      actorName: 'Goblin',
      weapons: { scimitar: legacyEntry('Scimitar'), shortbow: legacyEntry('Shortbow') },
      optionVisible: true,
    },
  },
}

let tokens

beforeEach(() => {
  const settings = installMocks()
  Object.assign(settings, { splitMobsByWeapons: false, savedArmorClassMod: 0, mobRules: 'mob2024' })
  game.user = { id: 'user1', isGM: true }
  game.modules = { get: () => undefined }
  globalThis.foundry.helpers = { media: { VideoHelper: { hasVideoExtension: () => false } } }
  globalThis.ui = { notifications: { warn: vi.fn() } }
  tokens = goblinTokens()
  const target = { id: 'target', isTargeted: true, name: 'Target', document: { texture: { src: 'target.png' } }, actor: { system: { attributes: { ac: { value: 12 } } } } }
  globalThis.canvas = { tokens: { placeables: [target], controlled: tokens } }
  rollMobAttack.mockClear()
})

// Replay macro data through quickRoll, as the exported macro does, and return what
// it passes to the mob rules roll
const replay = async (macroData) => {
  macroObject().quickRoll(structuredClone(macroData))
  await vi.waitFor(() => expect(rollMobAttack).toHaveBeenCalled())
  return rollMobAttack.mock.calls[0][0]
}

describe('exported macro shapes', () => {
  it('the exporter writes the current shape', async () => {
    const [monsters, weapons, availableAttacks] = await prepareMonsters(tokens.map(token => token.actor))
    monsters.goblin.weapons.scimitar.useButtonValue = 'checked'
    monsters.goblin.weapons.shortbow.useButtonValue = 'checked'
    const targets = await getTargetData(monsters)
    const mobAttackData = await prepareMobAttack([], weapons, availableAttacks, targets, 12, 10, monsters)
    // run the macro command the way Foundry runs a script macro
    const MobAttacks = { quickRoll: vi.fn() }
    new Function('MobAttacks', 'event', buildQuickRollCommand(mobAttackData, 0))(MobAttacks, { altKey: false, metaKey: false })
    expect(MobAttacks.quickRoll.mock.calls[0][0]).toEqual(MACRO_CURRENT)
  })

  it('replays a current macro: each weapon once per goblin that has it', async () => {
    const data = await replay(MACRO_CURRENT)
    expect(data.attacks).toEqual({
      scimitar: [{ targetId: 'target', targetNumAttacks: 10 }],
      shortbow: [{ targetId: 'target', targetNumAttacks: 5 }],
    })
    expect(data.weapons.scimitar).toBe(tokens[0].actor.items.get('scimitar'))
    expect(data.weapons.shortbow).toBe(tokens[0].actor.items.get('shortbow'))
  })

  it('replays a 0.20.0 macro with its old counts: each weapon once per goblin', async () => {
    const data = await replay(MACRO_0_20_0)
    expect(data.attacks).toEqual({
      scimitar: [{ targetId: 'target', targetNumAttacks: 10 }],
      shortbow: [{ targetId: 'target', targetNumAttacks: 10 }],
    })
    expect(data.weapons.scimitar).toBe(tokens[0].actor.items.get('scimitar'))
    expect(data.weapons.shortbow).toBe(tokens[0].actor.items.get('shortbow'))
    expect(ui.notifications.warn).not.toHaveBeenCalled()
  })
})
