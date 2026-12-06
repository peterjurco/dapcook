import { describe, it, expect } from 'vitest'
import { countTiles, planTiles, TILE_HEIGHT, TILE_OVERLAP, TILE_WIDTH } from './prepare-recipe-photos'

describe('planTiles', () => {
  it('keeps a small picture whole and never upscales it', () => {
    expect(planTiles(800, 600)).toEqual([{ sy: 0, sh: 600, width: 800, height: 600 }])
  })

  it('scales a phone screenshot to the tile width as a single tile when it fits', () => {
    const tiles = planTiles(1179, 1500)
    expect(tiles).toHaveLength(1)
    expect(tiles[0].width).toBe(TILE_WIDTH)
    expect(tiles[0].height).toBeLessThanOrEqual(TILE_HEIGHT)
  })

  it('cuts a tall scrolling screenshot into overlapping tiles that cover it all', () => {
    const tiles = planTiles(1100, 4000)

    expect(tiles.length).toBe(3)
    for (const tile of tiles) expect(tile.height).toBeLessThanOrEqual(TILE_HEIGHT)
    for (let i = 1; i < tiles.length; i++) {
      expect(tiles[i].sy).toBe(tiles[i - 1].sy + tiles[i - 1].sh - TILE_OVERLAP)
    }
    const last = tiles.at(-1)!
    expect(last.sy + last.sh).toBe(4000)
  })

  it('maps tile rectangles back to source pixels when scaled down', () => {
    const tiles = planTiles(2200, 4000) // scale 0.5 → 1100 x 2000
    expect(tiles[0]).toEqual({ sy: 0, sh: 3000, width: 1100, height: 1500 })
    expect(tiles[1].sy).toBe((1500 - TILE_OVERLAP) * 2)
    expect(tiles[1].sy + tiles[1].sh).toBe(4000)
  })

  it('returns no tiles for unusable sizes', () => {
    expect(planTiles(0, 100)).toEqual([])
    expect(planTiles(NaN, 100)).toEqual([])
  })
})

describe('countTiles', () => {
  it('adds up the tiles of every picture', () => {
    expect(countTiles([{ width: 800, height: 600 }, { width: 1100, height: 4000 }])).toBe(4)
  })
})
