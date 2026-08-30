import * as XLSX from 'xlsx'

export interface SheetTable {
  headers: string[]
  rows: string[][]
}

const NAME_HINTS = [
  '学生姓名',
  '姓名',
  '名字',
  '学生',
  'name',
  'student',
  'studentname',
  'fullname',
]

const NOTE_HINTS = ['备注', '说明', '注释', 'note', 'remark', 'comment']

function normalize(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .toLowerCase()
}

export async function readSheet(file: File): Promise<SheetTable> {
  const buffer = await file.arrayBuffer()
  const book = XLSX.read(buffer, { type: 'array', codepage: 65001 })
  const first = book.SheetNames[0]
  if (!first) throw new Error('文件中没有工作表')
  const sheet = book.Sheets[first]
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    blankrows: false,
    defval: '',
    raw: false,
  })
  if (!matrix.length) throw new Error('文件内容为空')
  const headerRow = matrix[0].map((cell, idx) => {
    const text = String(cell ?? '').trim()
    return text || `第${idx + 1}列`
  })
  const rows = matrix
    .slice(1)
    .map((row) => headerRow.map((_, idx) => String(row[idx] ?? '').trim()))
    .filter((row) => row.some((cell) => cell !== ''))
  return { headers: headerRow, rows }
}

export function guessColumn(headers: string[], kind: 'name' | 'note'): number {
  const hints = kind === 'name' ? NAME_HINTS : NOTE_HINTS
  for (const hint of hints) {
    const hit = headers.findIndex((h) => normalize(h) === hint)
    if (hit >= 0) return hit
  }
  for (const hint of hints) {
    const hit = headers.findIndex((h) => normalize(h).includes(hint))
    if (hit >= 0) return hit
  }
  if (kind === 'name') {
    const hit = headers.findIndex((_, idx) => idx === 0)
    return hit
  }
  return -1
}

export function exportSheet(
  filename: string,
  sheetName: string,
  rows: (string | number)[][],
): void {
  const book = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  const widths = (rows[0] ?? []).map((_, col) => {
    const max = rows.reduce((acc, row) => {
      const text = String(row[col] ?? '')
      const width = text.replace(/[^\x00-\xff]/g, '**').length
      return Math.max(acc, width)
    }, 6)
    return { wch: Math.min(40, max + 2) }
  })
  sheet['!cols'] = widths
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 30) || 'Sheet1')
  XLSX.writeFile(book, filename)
}
