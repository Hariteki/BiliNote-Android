/**
 * 分享打包工具：把正文里内嵌的 base64 截图拆成独立图片文件，
 * Markdown 里改成相对路径引用，连同正文一起打成 ZIP。
 * 接收方解压后得到「标题.md + images/截图」的普通目录结构，
 * 任何 Markdown 应用都能直接打开、图片也能正常显示。
 */

// —— 极简 ZIP 写入器（stored，不压缩）——
// 截图本身是 JPEG（已压缩），md 体积小，不压缩反而更快更稳，
// 也省掉引第三方 zip 库。文件名一律按 UTF-8 标记（bit 11）。

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipEntry {
  name: string
  data: Uint8Array
}

export function buildZip(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder()
  const DOS_TIME = 0
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1 // 2026-01-01

  const parts: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0

  for (const e of entries) {
    const nameBytes = enc.encode(e.name)
    const crc = crc32(e.data)

    const lh = new Uint8Array(30 + nameBytes.length)
    const ldv = new DataView(lh.buffer)
    ldv.setUint32(0, 0x04034b50, true)
    ldv.setUint16(4, 20, true)
    ldv.setUint16(6, 0x0800, true) // UTF-8 文件名
    ldv.setUint16(8, 0, true) // stored
    ldv.setUint16(10, DOS_TIME, true)
    ldv.setUint16(12, DOS_DATE, true)
    ldv.setUint32(14, crc, true)
    ldv.setUint32(18, e.data.length, true)
    ldv.setUint32(22, e.data.length, true)
    ldv.setUint16(26, nameBytes.length, true)
    ldv.setUint16(28, 0, true)
    lh.set(nameBytes, 30)
    parts.push(lh, e.data)

    const ch = new Uint8Array(46 + nameBytes.length)
    const cdv = new DataView(ch.buffer)
    cdv.setUint32(0, 0x02014b50, true)
    cdv.setUint16(4, 20, true)
    cdv.setUint16(6, 20, true)
    cdv.setUint16(8, 0x0800, true)
    cdv.setUint16(10, 0, true)
    cdv.setUint16(12, DOS_TIME, true)
    cdv.setUint16(14, DOS_DATE, true)
    cdv.setUint32(16, crc, true)
    cdv.setUint32(20, e.data.length, true)
    cdv.setUint32(24, e.data.length, true)
    cdv.setUint16(28, nameBytes.length, true)
    cdv.setUint32(42, offset, true)
    ch.set(nameBytes, 46)
    centrals.push(ch)

    offset += lh.length + e.data.length
  }

  const centralSize = centrals.reduce((s, c) => s + c.length, 0)
  const eocd = new Uint8Array(22)
  const edv = new DataView(eocd.buffer)
  edv.setUint32(0, 0x06054b50, true)
  edv.setUint16(8, entries.length, true)
  edv.setUint16(10, entries.length, true)
  edv.setUint32(12, centralSize, true)
  edv.setUint32(16, offset, true)

  const total = offset + centralSize + eocd.length
  const out = new Uint8Array(total)
  let p = 0
  for (const part of [...parts, ...centrals, eocd]) {
    out.set(part, p)
    p += part.length
  }
  return out
}

// —— base64 与二进制互转（分块，避免超长字符串调用爆栈）——

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

// —— 笔记打包 ——

const DATA_IMG_RE = /!\[([^\]]*)\]\(data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)\)/gi

export interface PackedNote {
  /** ZIP 完整字节 */
  zip: Uint8Array
  /** 拆出来的截图数量 */
  imageCount: number
}

/**
 * 正文里若含内嵌 base64 图片，则拆图打包成 ZIP（标题.md + images/截图-N.后缀）。
 * 没有内嵌图时返回 null，调用方走普通 .md 分享即可。
 */
export function packNoteWithImages(markdown: string, noteName: string): PackedNote | null {
  const enc = new TextEncoder()
  const entries: ZipEntry[] = []
  let count = 0

  const md = markdown.replace(DATA_IMG_RE, (_full, alt: string, ext: string, b64: string) => {
    count++
    const extName = ext.toLowerCase().replace('jpeg', 'jpg')
    // 路径用纯 ASCII，规避个别阅读器对中文路径的处理差异
    const rel = `images/screenshot-${String(count).padStart(2, '0')}.${extName}`
    entries.push({ name: rel, data: base64ToBytes(b64) })
    return `![${alt || '截图'}](${rel})`
  })

  if (count === 0) return null

  const safe = noteName.replace(/[\\/:*?"<>|#]/g, ' ').trim() || '笔记'
  entries.unshift({ name: `${safe}.md`, data: enc.encode(md) })
  return { zip: buildZip(entries), imageCount: count }
}
