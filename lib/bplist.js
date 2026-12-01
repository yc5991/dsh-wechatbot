/**
 * Minimal binary plist (`bplist00`) reader.
 *
 * The macOS notification store keeps every `record.data` as a binary plist.
 * Reading it used to be delegated to Python's `plistlib`, which made the whole
 * notification source depend on a local Python 3 install. The parser below
 * covers the types that actually appear there — strings, integers, reals,
 * dates, data, booleans, arrays and dictionaries — so the source also works on
 * a machine with no Python at all.
 */

/** Apple epoch (2001-01-01) offset in seconds. */
export const APPLE_EPOCH_OFFSET = 978307200

function readUInt(buffer, offset, size) {
  if (size === 1) return buffer[offset]
  let value = 0
  for (let index = 0; index < size; index += 1) value = value * 256 + buffer[offset + index]
  return value
}

/** Longer payloads use an integer object right after the marker as the count. */
function readCount(buffer, offset, info) {
  if (info !== 0x0f) return { count: info, start: offset + 1 }
  const marker = buffer[offset + 1] ?? 0
  if ((marker >> 4) !== 0x1) throw new Error('plist 长度标记无效')
  const size = 1 << (marker & 0x0f)
  return { count: readUInt(buffer, offset + 2, size), start: offset + 2 + size }
}

/**
 * Parse a binary plist buffer into plain JavaScript values.
 *
 * @param {Buffer|Uint8Array} input
 * @returns {unknown}
 */
export function parseBinaryPlist(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (buffer.length < 40 || buffer.toString('latin1', 0, 8) !== 'bplist00') {
    throw new Error('不是二进制 plist 数据')
  }

  const trailer = buffer.subarray(buffer.length - 32)
  const offsetSize = trailer[6]
  const refSize = trailer[7]
  const objectCount = readUInt(trailer, 8, 8)
  const topObject = readUInt(trailer, 16, 8)
  const offsetTable = readUInt(trailer, 24, 8)
  if (!offsetSize || !refSize || objectCount < 1 || topObject >= objectCount) {
    throw new Error('plist trailer 无效')
  }
  if (offsetTable + objectCount * offsetSize > buffer.length) throw new Error('plist 偏移表越界')

  const offsets = []
  for (let index = 0; index < objectCount; index += 1) {
    offsets.push(readUInt(buffer, offsetTable + index * offsetSize, offsetSize))
  }

  const refsAt = (start, count) => {
    const refs = []
    for (let index = 0; index < count; index += 1) {
      refs.push(readUInt(buffer, start + index * refSize, refSize))
    }
    return refs
  }

  const parseObject = (index, depth) => {
    if (depth > 64) throw new Error('plist 嵌套过深')
    if (index < 0 || index >= offsets.length) throw new Error('plist 对象引用越界')
    const offset = offsets[index]
    const marker = buffer[offset]
    const type = marker >> 4
    const info = marker & 0x0f
    switch (type) {
      case 0x0:
        if (info === 0x08) return false
        if (info === 0x09) return true
        return null
      case 0x1: {
        const size = 1 << info
        if (offset + 1 + size > buffer.length) throw new Error('plist 整数越界')
        return readUInt(buffer, offset + 1, size)
      }
      case 0x2:
        if (info === 2) return buffer.readFloatBE(offset + 1)
        if (info === 3) return buffer.readDoubleBE(offset + 1)
        return null
      case 0x3:
        return new Date(APPLE_EPOCH_OFFSET * 1000 + buffer.readDoubleBE(offset + 1) * 1000)
      case 0x4: {
        const { count, start } = readCount(buffer, offset, info)
        return Buffer.from(buffer.subarray(start, start + count))
      }
      case 0x5: {
        const { count, start } = readCount(buffer, offset, info)
        return buffer.toString('latin1', start, start + count)
      }
      case 0x6: {
        const { count, start } = readCount(buffer, offset, info)
        const bytes = Buffer.from(buffer.subarray(start, start + count * 2))
        if (bytes.length % 2 === 1) throw new Error('plist UTF-16 长度无效')
        bytes.swap16()
        return bytes.toString('utf16le')
      }
      case 0x8:
        return readUInt(buffer, offset + 1, info + 1)
      case 0xa:
      case 0xb:
      case 0xc: {
        const { count, start } = readCount(buffer, offset, info)
        return refsAt(start, count).map((ref) => parseObject(ref, depth + 1))
      }
      case 0xd: {
        const { count, start } = readCount(buffer, offset, info)
        const keys = refsAt(start, count)
        const values = refsAt(start + count * refSize, count)
        const out = {}
        for (let index = 0; index < count; index += 1) {
          const key = parseObject(keys[index], depth + 1)
          out[String(key)] = parseObject(values[index], depth + 1)
        }
        return out
      }
      default:
        return null
    }
  }

  return parseObject(topObject, 0)
}
