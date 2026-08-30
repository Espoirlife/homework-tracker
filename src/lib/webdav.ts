import type { BackupFile, WebdavConfig } from '../types'

const RELAY_PATH = '/api/webdav'
const HEALTH_PATH = '/api/launcher'
const FILE_PREFIX = 'homework-backup-'
const FILE_SUFFIX = '.json'

export interface RemoteBackup {
  name: string
  url: string
  size: number
  modifiedAt: string
}

interface DavResult {
  status: number
  statusText: string
  text: string
}

interface DavOptions {
  body?: string
  depth?: string
  contentType?: string
}

function toBase64(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let bin = ''
  bytes.forEach((b) => {
    bin += String.fromCharCode(b)
  })
  return btoa(bin)
}

export function backupFileName(at: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(
    at.getHours(),
  )}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return `${FILE_PREFIX}${stamp}${FILE_SUFFIX}`
}

export function dirUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('请先填写 WebDAV 目录地址')
  if (!/^https?:\/\//i.test(trimmed)) throw new Error('目录地址必须以 http:// 或 https:// 开头')
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

let launcherReady: boolean | null = null

export async function hasLauncher(): Promise<boolean> {
  if (launcherReady !== null) return launcherReady
  try {
    const res = await fetch(HEALTH_PATH, { method: 'GET', cache: 'no-store' })
    if (!res.ok) {
      launcherReady = false
      return false
    }
    const info = (await res.json()) as { webdav?: boolean }
    launcherReady = info.webdav === true
  } catch {
    launcherReady = false
  }
  return launcherReady
}

async function dav(
  cfg: WebdavConfig,
  method: string,
  url: string,
  opts: DavOptions = {},
): Promise<DavResult> {
  const headers: Record<string, string> = {
    'X-Dav-Method': method,
    'X-Dav-Url': toBase64(url),
    'X-Dav-Content-Type': opts.contentType ?? 'application/octet-stream',
  }
  if (cfg.username || cfg.password) {
    headers['X-Dav-Auth'] = toBase64(`${cfg.username}:${cfg.password}`)
  }
  if (opts.depth) headers['X-Dav-Depth'] = opts.depth

  let res: Response
  try {
    res = await fetch(RELAY_PATH, { method: 'POST', headers, body: opts.body ?? '' })
  } catch {
    throw new Error('无法连接本地转发服务，请确认是通过 exe 启动的程序')
  }

  const text = await res.text()
  const raw = res.headers.get('X-Dav-Status')
  const status = raw ? Number(raw) : 0
  if (!status) {
    throw new Error(text || '转发失败')
  }
  return { status, statusText: res.headers.get('X-Dav-Status-Text') ?? '', text }
}

function ensureOk(r: DavResult, action: string): void {
  if (r.status >= 200 && r.status < 300) return
  if (r.status === 401) throw new Error(`${action}失败：用户名或密码不正确`)
  if (r.status === 403) throw new Error(`${action}失败：服务器拒绝访问，请检查目录权限`)
  if (r.status === 404) throw new Error(`${action}失败：目录或文件不存在`)
  if (r.status === 409) throw new Error(`${action}失败：上级目录不存在`)
  throw new Error(`${action}失败：服务器返回 ${r.status} ${r.statusText}`)
}

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop>' +
  '<d:displayname/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/>' +
  '</d:prop></d:propfind>'

function parseListing(xml: string, base: string): RemoteBackup[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('无法解析服务器返回的目录列表')
  }
  const nodes = Array.from(doc.getElementsByTagNameNS('DAV:', 'response'))
  const items: RemoteBackup[] = []
  for (const node of nodes) {
    const href = node.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent?.trim()
    if (!href) continue
    const name = decodeURIComponent(href.replace(/\/+$/, '').split('/').pop() ?? '')
    if (!name.startsWith(FILE_PREFIX) || !name.endsWith(FILE_SUFFIX)) continue
    const sizeText = node.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent
    const modified = node.getElementsByTagNameNS('DAV:', 'getlastmodified')[0]?.textContent ?? ''
    items.push({
      name,
      url: base + encodeURIComponent(name),
      size: sizeText ? Number(sizeText) : 0,
      modifiedAt: modified,
    })
  }
  return items.sort((a, b) => (a.name < b.name ? 1 : -1))
}

export async function ensureDir(cfg: WebdavConfig): Promise<void> {
  const base = dirUrl(cfg.url)
  const probe = await dav(cfg, 'PROPFIND', base, { body: PROPFIND_BODY, depth: '0', contentType: 'application/xml; charset=utf-8' })
  if (probe.status >= 200 && probe.status < 300) return
  if (probe.status === 404 || probe.status === 409) {
    const made = await dav(cfg, 'MKCOL', base)
    ensureOk(made, '创建目录')
    return
  }
  ensureOk(probe, '检查目录')
}

export async function testConnection(cfg: WebdavConfig): Promise<string> {
  if (!(await hasLauncher())) {
    throw new Error('未检测到本地转发服务，WebDAV 功能只能在通过 exe 启动时使用')
  }
  await ensureDir(cfg)
  const list = await listBackups(cfg)
  return `连接成功，目录中已有 ${list.length} 个备份文件。`
}

export async function listBackups(cfg: WebdavConfig): Promise<RemoteBackup[]> {
  const base = dirUrl(cfg.url)
  const r = await dav(cfg, 'PROPFIND', base, {
    body: PROPFIND_BODY,
    depth: '1',
    contentType: 'application/xml; charset=utf-8',
  })
  ensureOk(r, '读取备份列表')
  return parseListing(r.text, base)
}

export async function uploadBackup(cfg: WebdavConfig, file: BackupFile): Promise<string> {
  if (!(await hasLauncher())) {
    throw new Error('未检测到本地转发服务，WebDAV 功能只能在通过 exe 启动时使用')
  }
  const base = dirUrl(cfg.url)
  const name = backupFileName()
  const r = await dav(cfg, 'PUT', base + encodeURIComponent(name), {
    body: JSON.stringify(file),
    contentType: 'application/json; charset=utf-8',
  })
  if (r.status === 404 || r.status === 409) {
    await ensureDir(cfg)
    const retry = await dav(cfg, 'PUT', base + encodeURIComponent(name), {
      body: JSON.stringify(file),
      contentType: 'application/json; charset=utf-8',
    })
    ensureOk(retry, '上传备份')
  } else {
    ensureOk(r, '上传备份')
  }
  await pruneOld(cfg)
  return name
}

export async function downloadBackup(cfg: WebdavConfig, item: RemoteBackup): Promise<BackupFile> {
  const r = await dav(cfg, 'GET', item.url)
  ensureOk(r, '下载备份')
  let parsed: unknown
  try {
    parsed = JSON.parse(r.text)
  } catch {
    throw new Error('备份文件内容已损坏，无法解析')
  }
  return parsed as BackupFile
}

export async function pruneOld(cfg: WebdavConfig): Promise<number> {
  const keep = Math.max(1, Math.floor(cfg.keep))
  let list: RemoteBackup[]
  try {
    list = await listBackups(cfg)
  } catch {
    return 0
  }
  const stale = list.slice(keep)
  let removed = 0
  for (const item of stale) {
    try {
      const r = await dav(cfg, 'DELETE', item.url)
      if (r.status >= 200 && r.status < 300) removed += 1
    } catch {
      break
    }
  }
  return removed
}


