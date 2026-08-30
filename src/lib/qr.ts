import QRCode from 'qrcode'
import type { QrOptions, Student } from '../types'

export function qrPayload(student: Student): string {
  return `STU|${student.classId.slice(0, 8)}|${student.code}|${student.name}`
}

export interface ParsedPayload {
  classKey: string
  code: string
  name: string
}

export function parsePayload(text: string): ParsedPayload | null {
  const parts = text.trim().split('|')
  if (parts.length < 4 || parts[0] !== 'STU') return null
  return { classKey: parts[1], code: parts[2], name: parts.slice(3).join('|') }
}

export async function qrDataUrl(student: Student, opts: QrOptions): Promise<string> {
  return QRCode.toDataURL(qrPayload(student), {
    width: opts.size,
    margin: opts.margin,
    errorCorrectionLevel: opts.level,
    color: { dark: opts.dark, light: opts.light },
  })
}

export async function qrPngBlob(student: Student, opts: QrOptions): Promise<Blob> {
  const url = await qrDataUrl(student, opts)
  const res = await fetch(url)
  return res.blob()
}

export async function labeledQrBlob(student: Student, opts: QrOptions): Promise<Blob> {
  const url = await qrDataUrl(student, opts)
  const img = new Image()
  img.src = url
  await img.decode()
  const labelHeight = Math.round(opts.size * 0.22)
  const canvas = document.createElement('canvas')
  canvas.width = opts.size
  canvas.height = opts.size + labelHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  ctx.fillStyle = opts.light
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, opts.size, opts.size)
  ctx.fillStyle = opts.dark
  ctx.textAlign = 'center'
  const fontSize = Math.max(12, Math.round(opts.size * 0.09))
  ctx.font = `${fontSize}px "Microsoft YaHei", sans-serif`
  ctx.fillText(student.code, canvas.width / 2, opts.size + fontSize)
  ctx.fillText(student.name, canvas.width / 2, opts.size + fontSize * 2.1)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('二维码生成失败'))
    }, 'image/png')
  })
}
