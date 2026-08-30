import type { NumberingRule, Student } from '../types'

export function formatCode(rule: NumberingRule, seq: number): string {
  return `${rule.prefix}${String(seq).padStart(Math.max(1, rule.digits), '0')}`
}

export function allocateSeqs(
  rule: NumberingRule,
  students: Student[],
  count: number,
): { seqs: number[]; nextSeq: number } {
  const seqs: number[] = []
  if (rule.recycle) {
    const used = new Set(students.map((s) => s.seq))
    let cursor = 1
    while (seqs.length < count) {
      if (!used.has(cursor)) {
        seqs.push(cursor)
        used.add(cursor)
      }
      cursor += 1
    }
    const maxUsed = seqs.length ? Math.max(...seqs, ...students.map((s) => s.seq), 0) : 0
    return { seqs, nextSeq: Math.max(rule.nextSeq, maxUsed + 1) }
  }
  let next = Math.max(rule.nextSeq, ...students.map((s) => s.seq + 1), 1)
  for (let i = 0; i < count; i += 1) {
    seqs.push(next)
    next += 1
  }
  return { seqs, nextSeq: next }
}

export function renumberAll(rule: NumberingRule, students: Student[]): Student[] {
  const now = Date.now()
  return students
    .slice()
    .sort((a, b) => a.seq - b.seq)
    .map((s, idx) => ({
      ...s,
      seq: idx + 1,
      code: formatCode(rule, idx + 1),
      updatedAt: now,
    }))
}

export function previewCodes(rule: NumberingRule, count: number): string[] {
  const out: string[] = []
  for (let i = 0; i < count; i += 1) {
    out.push(formatCode(rule, rule.nextSeq + i))
  }
  return out
}
