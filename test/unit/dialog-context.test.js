import { describe, it, expect } from 'vitest'
import { escapeHTML, getMobActors, getUserMobNames, stepMobName } from '../../scripts/ui/dialog/dialog-context.js'

const goblin = { id: 'goblin' }
const ogre = { id: 'ogre' }
const actors = { goblin, ogre }
const getActor = id => actors[id]

describe('getMobActors', () => {
  it('repeats each actor by its amount, in mob order', () => {
    const mob = { monsters: [{ id: 'goblin', amount: 3 }, { id: 'ogre', amount: 1 }] }
    expect(getMobActors(mob, getActor)).toEqual([goblin, goblin, goblin, ogre])
  })

  it('skips actors that no longer exist', () => {
    const mob = { monsters: [{ id: 'deleted', amount: 2 }, { id: 'ogre', amount: 2 }] }
    expect(getMobActors(mob, getActor)).toEqual([ogre, ogre])
  })

  it('returns no actors for a missing or empty mob', () => {
    expect(getMobActors(undefined, getActor)).toEqual([])
    expect(getMobActors({ monsters: [] }, getActor)).toEqual([])
  })

  it('uses the actor of a monster\'s first saved token still on the scene', () => {
    const tokenGoblin = { id: 'goblin', token: true }
    const tokenActors = { t1: tokenGoblin, t2: ogre }
    const mob = { monsters: [
      // the first token is gone, the second is on the scene
      { id: 'goblin~2', actorId: 'goblin', tokenIds: ['gone', 't1'], amount: 2 },
      { id: 'goblin', actorId: 'goblin', tokenIds: ['gone'], amount: 1 },
      // a token whose actor is now another one
      { id: 'goblin', actorId: 'goblin', tokenIds: ['t2'], amount: 1 },
      // world actors have no tokens
      { id: 'goblin', actorId: 'goblin', tokenIds: [], amount: 1 },
    ] }
    expect(getMobActors(mob, getActor, id => tokenActors[id])).toEqual([tokenGoblin, tokenGoblin, goblin, goblin, goblin])
  })

  // a monster grouped by actor id alone can have tokens with different items
  it('uses each saved token\'s actor in turn, then the first for the rest', () => {
    const [first, second] = [{ id: 'goblin', n: 1 }, { id: 'goblin', n: 2 }]
    const tokenActors = { t1: first, t2: second }
    const mob = { monsters: [{ id: 'goblin', actorId: 'goblin', tokenIds: ['t1', 't2'], amount: 3 }] }
    expect(getMobActors(mob, getActor, id => tokenActors[id])).toEqual([first, second, first])
  })

  it('looks actors up in game.actors by default', () => {
    globalThis.game.actors = { get: id => actors[id] }
    expect(getMobActors({ monsters: [{ id: 'ogre', amount: 1 }] })).toEqual([ogre])
  })
})

describe('escapeHTML', () => {
  it('escapes the characters that break HTML text and attribute values', () => {
    expect(escapeHTML('<b>"Tom" & \'Jerry\'</b>')).toBe('&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;')
  })

  it('keeps a quoted macro name intact inside value="..."', () => {
    const name = 'Club "Big Stick" Mob Attack of 3 Ogres'
    const input = document.createElement('div')
    input.innerHTML = `<input name="macroName" value="${escapeHTML(name)}">`
    expect(input.firstElementChild.value).toBe(name)
  })

  it('leaves plain text unchanged', () => {
    expect(escapeHTML('Scimitar Mob Attack of 4 Goblins')).toBe('Scimitar Mob Attack of 4 Goblins')
  })
})

describe('getUserMobNames', () => {
  it('lists only the mobs saved by the given user, in saved order', () => {
    const mobList = {
      Goblins: { userId: 'gm' },
      Wolves: { userId: 'player' },
      Ogres: { userId: 'gm' },
    }
    expect(getUserMobNames(mobList, 'gm')).toEqual(['Goblins', 'Ogres'])
  })
})

describe('stepMobName', () => {
  const names = ['Goblins', 'Ogres', 'Wolves']

  it('steps to the next and previous mob', () => {
    expect(stepMobName(names, 'Ogres', 0, 1)).toBe('Wolves')
    expect(stepMobName(names, 'Ogres', 0, -1)).toBe('Goblins')
  })

  it('wraps around at either end', () => {
    expect(stepMobName(names, 'Wolves', 0, 1)).toBe('Goblins')
    expect(stepMobName(names, 'Goblins', 0, -1)).toBe('Wolves')
  })

  it('steps from the fallback index when the current name is not saved', () => {
    expect(stepMobName(names, 'Unsaved mob', 1, 1)).toBe('Wolves')
    expect(stepMobName(names, 'Unsaved mob', 1, -1)).toBe('Goblins')
  })

  it('returns undefined when there are no saved mobs', () => {
    expect(stepMobName([], 'Unsaved mob', 0, 1)).toBeUndefined()
    expect(stepMobName([], 'Unsaved mob', 0, -1)).toBeUndefined()
  })
})

describe('stepMobName with no saved mobs', () => {
  it('returns undefined, so the dialog loads nothing', () => {
    expect(stepMobName([], 'Unsaved mob', 0, 1)).toBeUndefined()
    expect(stepMobName([], 'Unsaved mob', 0, -1)).toBeUndefined()
  })
})

describe('stepMobName from an unknown position', () => {
  it('steps to the first or last mob when the fallback index is -1', () => {
    expect(stepMobName(['A', 'B', 'C'], 'Unsaved mob', -1, 1)).toBe('A')
    expect(stepMobName(['A', 'B', 'C'], 'Unsaved mob', -1, -1)).toBe('C')
  })
})
