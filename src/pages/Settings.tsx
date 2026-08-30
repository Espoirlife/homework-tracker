import { useEffect, useRef, useState } from 'react'
import { saveAs } from 'file-saver'
import ConfirmDialog from '../components/ConfirmDialog'
import { clearAllData, exportBackup, importBackup } from '../db'
import {
  downloadBackup,
  hasLauncher,
  listBackups,
  testConnection,
  uploadBackup,
  type RemoteBackup,
} from '../lib/webdav'
import { useStore } from '../store'
import {
  COMPLETION_LABEL,
  COMPLETION_ORDER,
  CORRECTION_LABEL,
  CORRECTION_ORDER,
  type BackupFile,
  type CompletionStatus,
  type CorrectionStatus,
  type QrOptions,
} from '../types'

function stamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(
    d.getMinutes(),
  )}`
}

function localTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', { hour12: false })
}

function sizeText(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export default function SettingsPage() {
  const { settings, classes, updateSettings, patchWebdav } = useStore()
  const qr = settings.qr
  const dav = settings.webdav
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState('')
  const [tip, setTip] = useState('')
  const [error, setError] = useState('')
  const [askClear, setAskClear] = useState(false)
  const [askRestore, setAskRestore] = useState<BackupFile | null>(null)
  const [launcher, setLauncher] = useState<boolean | null>(null)
  const [remotes, setRemotes] = useState<RemoteBackup[] | null>(null)
  const [davTip, setDavTip] = useState('')
  const [davError, setDavError] = useState('')

  useEffect(() => {
    void hasLauncher().then(setLauncher)
  }, [])

  const patchQr = (patch: Partial<QrOptions>) => {
    void updateSettings({ qr: { ...qr, ...patch } })
  }

  const runDav = async (key: string, job: () => Promise<string>) => {
    setBusy(key)
    setDavTip('')
    setDavError('')
    try {
      setDavTip(await job())
    } catch (e) {
      setDavError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy('')
    }
  }

  const doDavTest = () =>
    runDav('dav-test', async () => {
      const msg = await testConnection(dav)
      patchWebdav({ lastError: '' })
      return msg
    })

  const doDavUpload = () =>
    runDav('dav-upload', async () => {
      const file = await exportBackup()
      const name = await uploadBackup(dav, file)
      patchWebdav({ lastBackupAt: new Date().toISOString(), lastError: '' })
      setRemotes(await listBackups(dav))
      return `已上传到服务器：${name}`
    })

  const doDavList = () =>
    runDav('dav-list', async () => {
      const list = await listBackups(dav)
      setRemotes(list)
      return list.length > 0 ? `共找到 ${list.length} 个备份文件。` : '服务器目录中还没有备份文件。'
    })

  const doDavPick = (item: RemoteBackup) =>
    runDav('dav-pick', async () => {
      const file = await downloadBackup(dav, item)
      if (file?.format !== 'homework-tracker-backup') {
        throw new Error('该文件不是本工具的备份文件')
      }
      setAskRestore(file)
      return `已下载 ${item.name}，请在弹窗中确认恢复。`
    })

  const doBackup = async () => {
    setBusy('backup')
    setError('')
    setTip('')
    try {
      const data = await exportBackup()
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json;charset=utf-8',
      })
      saveAs(blob, `作业统计备份_${stamp()}.json`)
      setTip('备份文件已生成，请妥善保存。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '备份失败')
    } finally {
      setBusy('')
    }
  }

  const pickFile = () => {
    setError('')
    setTip('')
    fileRef.current?.click()
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError('')
    setTip('')
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as BackupFile
      if (parsed?.format !== 'homework-tracker-backup') {
        throw new Error('备份文件格式不正确，请选择本工具导出的 JSON 文件。')
      }
      setAskRestore(parsed)
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取该文件')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const doRestore = async () => {
    if (!askRestore) return
    setBusy('restore')
    try {
      await importBackup(askRestore)
      setAskRestore(null)
      window.location.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : '恢复失败')
      setBusy('')
      setAskRestore(null)
    }
  }

  const doClear = async () => {
    setBusy('clear')
    try {
      await clearAllData()
      setAskClear(false)
      window.location.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : '清空失败')
      setBusy('')
      setAskClear(false)
    }
  }

  const restoreCounts = askRestore
    ? [
        `班级 ${askRestore.data.classes?.length ?? 0} 个`,
        `学生 ${askRestore.data.students?.length ?? 0} 人`,
        `作业 ${askRestore.data.assignments?.length ?? 0} 次`,
        `录入记录 ${askRestore.data.records?.length ?? 0} 条`,
      ]
    : []

  return (
    <div>
      <div className="page-title">设置</div>

      <div className="card">
        <div className="card-head">
          <h3>录入默认值</h3>
          <div className="spacer" />
        </div>
        <div className="muted small" style={{ marginBottom: 10 }}>
          新建作业进入录入页时，未录入的学生会先套用这里的默认值，之后可批量或逐条修改。
        </div>
        <div className="row">
          <label className="field">
            <span>默认完成状态</span>
            <select
              value={settings.defaultCompletion}
              onChange={(e) =>
                void updateSettings({ defaultCompletion: e.target.value as CompletionStatus })
              }
            >
              {COMPLETION_ORDER.map((key) => (
                <option key={key} value={key}>
                  {COMPLETION_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>默认订正情况</span>
            <select
              value={settings.defaultCorrection}
              onChange={(e) =>
                void updateSettings({ defaultCorrection: e.target.value as CorrectionStatus })
              }
            >
              {CORRECTION_ORDER.map((key) => (
                <option key={key} value={key}>
                  {CORRECTION_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>二维码默认参数</h3>
          <div className="spacer" />
        </div>
        <div className="muted small" style={{ marginBottom: 10 }}>
          这里的参数与「二维码」页共用，修改后立即保存。
        </div>
        <div className="row">
          <label className="field">
            <span>尺寸（像素）</span>
            <input
              type="number"
              min={80}
              max={600}
              value={qr.size}
              onChange={(e) => patchQr({ size: Number(e.target.value) || 220 })}
            />
          </label>
          <label className="field">
            <span>白边</span>
            <input
              type="number"
              min={0}
              max={8}
              value={qr.margin}
              onChange={(e) => patchQr({ margin: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="field">
            <span>容错级别</span>
            <select
              value={qr.level}
              onChange={(e) => patchQr({ level: e.target.value as QrOptions['level'] })}
            >
              <option value="L">L（约 7%）</option>
              <option value="M">M（约 15%）</option>
              <option value="Q">Q（约 25%）</option>
              <option value="H">H（约 30%）</option>
            </select>
          </label>
          <label className="field">
            <span>打印每行个数</span>
            <input
              type="number"
              min={1}
              max={8}
              value={qr.perRow}
              onChange={(e) => patchQr({ perRow: Number(e.target.value) || 4 })}
            />
          </label>
          <label className="field">
            <span>前景色</span>
            <input type="color" value={qr.dark} onChange={(e) => patchQr({ dark: e.target.value })} />
          </label>
          <label className="field">
            <span>背景色</span>
            <input
              type="color"
              value={qr.light}
              onChange={(e) => patchQr({ light: e.target.value })}
            />
          </label>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>备份与恢复</h3>
          <div className="spacer" />
        </div>
        <div className="info-box small">
          数据平时只保存在本机浏览器中。建议定期导出备份文件另行保存；更换电脑或浏览器时，用备份文件恢复即可。若在下方开启了 WebDAV 自动备份，数据还会上传到你自己指定的服务器。
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button type="button" className="btn primary" disabled={busy !== ''} onClick={() => void doBackup()}>
            {busy === 'backup' ? '正在导出…' : '导出备份（JSON）'}
          </button>
          <button type="button" className="btn" disabled={busy !== ''} onClick={pickFile}>
            选择备份文件恢复
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </div>
        {tip && (
          <div className="info-box small" style={{ marginTop: 10 }}>
            {tip}
          </div>
        )}
        {error && (
          <div className="warn-box small" style={{ marginTop: 10 }}>
            {error}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>自动备份到 WebDAV</h3>
          <div className="spacer" />
        </div>
        {launcher === false && (
          <div className="warn-box small">
            当前页面不是通过「作业统计工具.exe」打开的，浏览器安全策略不允许直接访问 WebDAV
            服务器，本功能不可用。请双击 exe 启动后再使用。
          </div>
        )}
        <div className="info-box small" style={{ marginTop: launcher === false ? 10 : 0 }}>
          填写你自己的 WebDAV 目录（坚果云、Nextcloud、群晖等均可）。开启后，录入或修改数据几秒后会自动上传一份完整备份，连续操作只上传最后一版。密码会明文保存在本机浏览器数据库中，请勿在公用电脑上使用。
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="field">
            <span>启用自动备份</span>
            <select
              value={dav.enabled ? 'on' : 'off'}
              onChange={(e) => patchWebdav({ enabled: e.target.value === 'on' })}
            >
              <option value="off">关闭</option>
              <option value="on">开启</option>
            </select>
          </label>
          <label className="field" style={{ flex: '1 1 320px', maxWidth: 460 }}>
            <span>目录地址</span>
            <input
              type="url"
              placeholder="https://dav.jianguoyun.com/dav/作业统计备份/"
              value={dav.url}
              onChange={(e) => patchWebdav({ url: e.target.value })}
            />
          </label>
        </div>
        <div className="row">
          <label className="field">
            <span>用户名</span>
            <input
              type="text"
              autoComplete="off"
              value={dav.username}
              onChange={(e) => patchWebdav({ username: e.target.value })}
            />
          </label>
          <label className="field">
            <span>密码 / 应用密码</span>
            <input
              type="password"
              autoComplete="new-password"
              value={dav.password}
              onChange={(e) => patchWebdav({ password: e.target.value })}
            />
          </label>
          <label className="field">
            <span>服务器保留份数</span>
            <input
              type="number"
              min={1}
              max={100}
              value={dav.keep}
              onChange={(e) => patchWebdav({ keep: Number(e.target.value) || 10 })}
            />
          </label>
        </div>
        <div className="row" style={{ marginTop: 4 }}>
          <button
            type="button"
            className="btn"
            disabled={busy !== '' || launcher === false}
            onClick={() => void doDavTest()}
          >
            {busy === 'dav-test' ? '正在测试…' : '测试连接'}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy !== '' || launcher === false}
            onClick={() => void doDavUpload()}
          >
            {busy === 'dav-upload' ? '正在上传…' : '立即上传一份'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== '' || launcher === false}
            onClick={() => void doDavList()}
          >
            {busy === 'dav-list' ? '正在读取…' : '查看服务器备份'}
          </button>
        </div>
        <div className="muted small" style={{ marginTop: 10 }}>
          上次自动备份：{dav.lastBackupAt ? localTime(dav.lastBackupAt) : '尚未备份'}
        </div>
        {dav.lastError && (
          <div className="warn-box small" style={{ marginTop: 10 }}>
            上次自动备份失败：{dav.lastError}
          </div>
        )}
        {davTip && (
          <div className="info-box small" style={{ marginTop: 10 }}>
            {davTip}
          </div>
        )}
        {davError && (
          <div className="warn-box small" style={{ marginTop: 10 }}>
            {davError}
          </div>
        )}
        {remotes !== null && remotes.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th>文件名</th>
                  <th>修改时间</th>
                  <th>大小</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {remotes.map((item) => (
                  <tr key={item.name}>
                    <td>{item.name}</td>
                    <td>{item.modifiedAt ? localTime(item.modifiedAt) : '—'}</td>
                    <td>{sizeText(item.size)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy !== ''}
                        onClick={() => void doDavPick(item)}
                      >
                        下载并恢复
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>危险操作</h3>
          <div className="spacer" />
        </div>
        <div className="warn-box small">
          清空后，当前共 {classes.length} 个班级的全部学生、作业与录入记录都会被删除，且无法撤销。请先导出备份。
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button type="button" className="btn danger" disabled={busy !== ''} onClick={() => setAskClear(true)}>
            清空全部数据
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={askRestore !== null}
        title="用备份文件恢复数据"
        message="恢复会先清空当前全部数据，再写入备份文件中的内容。"
        detail={restoreCounts.length > 0 ? [`备份文件包含：${restoreCounts.join('、')}`] : []}
        confirmWord="恢复"
        confirmText="确认恢复"
        onCancel={() => setAskRestore(null)}
        onConfirm={() => void doRestore()}
      />

      <ConfirmDialog
        open={askClear}
        title="清空全部数据"
        message="此操作会删除本机保存的所有数据，恢复到初始状态。"
        detail={['全部班级', '全部学生与编号', '全部作业', '全部作业录入记录', '全部设置项']}
        confirmWord="清空"
        confirmText="确认清空"
        onCancel={() => setAskClear(false)}
        onConfirm={() => void doClear()}
      />
    </div>
  )
}
