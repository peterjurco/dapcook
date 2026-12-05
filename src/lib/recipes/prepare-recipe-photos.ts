/**
 * Turns picked screenshots/photos into the images a photo import uploads.
 *
 * Claude scales any image down to about 1568px on its longest edge, so a tall
 * scrolling screenshot (say 1179x9000) sent whole would shrink to ~200px wide and
 * its text would be unreadable. Instead each picture is scaled to a readable width
 * and cut into overlapping tiles that each stay under that limit. Re-encoding also
 * keeps the upload small (Vercel caps request bodies at 4.5 MB) and drops EXIF data.
 */

/** Tiles per import, across all pictures; the import route enforces the same cap. */
export const MAX_PHOTOS = 12

/** Wide enough for body text on a phone screenshot to stay crisp. */
export const TILE_WIDTH = 1100
/** Keeps a tile under the ~1568px edge Claude downscales past. */
export const TILE_HEIGHT = 1500
/** Repeated between tiles so a line cut by a tile edge is whole in one of them. */
export const TILE_OVERLAP = 120

const ENCODE_TYPE = 'image/jpeg'
const ENCODE_QUALITY = 0.85

export interface Tile {
  /** Source rectangle, in the original picture's pixels. */
  sy: number
  sh: number
  /** Output size of the tile. */
  width: number
  height: number
}

/**
 * Splits a `width` x `height` picture into tiles {@link TILE_WIDTH} wide (never
 * upscaled) and at most {@link TILE_HEIGHT} tall, overlapping by {@link TILE_OVERLAP}.
 */
export function planTiles(width: number, height: number): Tile[] {
  if (!(width > 0) || !(height > 0)) return []
  const scale = Math.min(1, TILE_WIDTH / width)
  const outWidth = Math.max(1, Math.round(width * scale))
  const outHeight = Math.max(1, Math.round(height * scale))

  const tiles: Tile[] = []
  let top = 0
  while (true) {
    const bottom = Math.min(outHeight, top + TILE_HEIGHT)
    tiles.push({
      sy: top / scale,
      sh: (bottom - top) / scale,
      width: outWidth,
      height: bottom - top,
    })
    if (bottom >= outHeight) return tiles
    top = bottom - TILE_OVERLAP
  }
}

/** How many tiles a set of pictures will produce, to warn before uploading too many. */
export function countTiles(sizes: Array<{ width: number; height: number }>): number {
  return sizes.reduce((sum, size) => sum + Math.max(1, planTiles(size.width, size.height).length), 0)
}

function encode(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, ENCODE_TYPE, ENCODE_QUALITY))
}

/** Reads a picture's size, honouring the EXIF orientation phones write. */
export async function readImageSize(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch {
    return null
  }
}

/**
 * Returns the tiles to upload for `files`, in order. A picture the browser cannot
 * decode is passed through untouched for the server to accept or reject.
 */
export async function prepareRecipePhotos(files: File[]): Promise<Blob[]> {
  const out: Blob[] = []
  for (const file of files) {
    let bitmap: ImageBitmap
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      out.push(file)
      continue
    }
    try {
      for (const tile of planTiles(bitmap.width, bitmap.height)) {
        const canvas = document.createElement('canvas')
        canvas.width = tile.width
        canvas.height = tile.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('No 2d context')
        context.fillStyle = '#fff' // transparent PNG areas would turn black in a JPEG
        context.fillRect(0, 0, tile.width, tile.height)
        context.drawImage(bitmap, 0, tile.sy, bitmap.width, tile.sh, 0, 0, tile.width, tile.height)
        const blob = await encode(canvas)
        if (!blob) throw new Error('Encoding failed')
        out.push(blob)
      }
    } catch {
      out.push(file)
    } finally {
      bitmap.close()
    }
  }
  return out
}
