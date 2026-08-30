import { useCallback, useEffect, useMemo, useState } from 'react'
import JSZip from 'jszip'
import { saveAs } from 'file-saver'
import { useStore } from '../store'
import { labeledQrBlob, qrDataUrl } from '../lib/qr'
import type { QrOptions } from '../types'

export default function QRCodes() {
  const { currentClass, students, settings, updateSettings } = useStore()
  const qr = settings.qr
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [keyword, setKeyword] = useState('')

  const patchQr = (patch: Partial<QrOptions>) => {
    void updateSettings({ qr: { ...qr, ...patch } })
  }

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return students
    return students.filter(
      (s) => s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw),
    )
  }, [students, keyword])

  useEffect(() => {
    let alive = true
    void (async () => {
      const entries = await Promise.all(
        students.map(async (s) => [s.id, await qrDataUrl(s, qr)] as const),
      )
      if (alive) setUrls(Object.fromEntries(entries))
    })()
    return () => {
      alive = false
    }
  }, [students, qr])

  const downloadOne = useCallback(
    async (studentId: string) => {
      const student = students.find((s) => s.id === studentId)
      if (!student) return
      const blob = await labeledQrBlob(student, qr)
      saveAs(blob, `${student.code}_${student.name}.png`)
    },
    [students, qr],
  )

  const downloadZip = useCallback(async () => {
    if (!currentClass || students.length === 0) return
    setBusy('正在打包 ZIP…')
    try {
      const zip = new JSZip()
      const folder = zip.folder(currentClass.name) ?? zip
      for (const student of students) {
        const blob = await labeledQrBlob(student, qr)
        folder.file(`${student.code}_${student.name}.png`, blob)
      }
      const out = await zip.generateAsync({ type: 'blob' })
      saveAs(out, `${currentClass.name}_学生二维码.zip`)
    } finally {
      setBusy('')
    }
  }, [currentClass, students, qr])

  if (!currentClass) {
    return (
      <div>
        <div className="page-title">二维码</div>
        <div className="empty">请先在「班级与学生」中创建班级。</div>
      </div>
    )
  }

  return (
    <div>
      <div className="page-title no-print">二维码</div>

      <div className="card no-print">
        <div className="card-head">
          <h2>二维码参数</h2>
          <span className="muted small">参数会自动保存，作用于预览、下载与打印</span>
          <span className="spacer" />
          <button
            type="button"
            className="btn"
            disabled={students.length === 0 || !!busy}
            onClick={() => void downloadZip()}
          >
            {busy || 'ZIP 批量导出'}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={students.length === 0}
            onClick={() => window.print()}
          >
            A4 排版打印
          </button>
        </div>

        <div className="row">
          <label className="field" style={{ minWidth: 150 }}>
            <span>尺寸（像素）</span>
            <input
              type="number"
              min={80}
              max={600}
              step={10}
              value={qr.size}
              onChange={(e) => patchQr({ size: Math.min(600, Math.max(80, Number(e.target.value) || 220)) })}
            />
          </label>
          <label className="field" style={{ minWidth: 120 }}>
            <span>留白</span>
            <input
              type="number"
              min={0}
              max={8}
              value={qr.margin}
              onChange={(e) => patchQr({ margin: Math.min(8, Math.max(0, Number(e.target.value) || 0)) })}
            />
          </label>
          <label className="field" style={{ minWidth: 130 }}>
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
          <label className="field" style={{ minWidth: 110 }}>
            <span>前景色</span>
            <input
              type="color"
              value={qr.dark}
              onChange={(e) => patchQr({ dark: e.target.value })}
            />
          </label>
          <label className="field" style={{ minWidth: 110 }}>
            <span>背景色</span>
            <input
              type="color"
              value={qr.light}
              onChange={(e) => patchQr({ light: e.target.value })}
            />
          </label>
          <label className="field" style={{ minWidth: 130 }}>
            <span>每行个数</span>
            <input
              type="number"
              min={1}
              max={8}
              value={qr.perRow}
              onChange={(e) => patchQr({ perRow: Math.min(8, Math.max(1, Number(e.target.value) || 4)) })}
            />
          </label>
          <label className="field" style={{ minWidth: 180 }}>
            <span>筛选（不影响打印）</span>
            <input
              type="search"
              value={keyword}
              placeholder="搜索编号或姓名"
              onChange={(e) => setKeyword(e.target.value)}
            />
          </label>
        </div>

        <div className="info-box small">
          二维码内容为 <code>STU|班级标识|编号|姓名</code>，扫码即可在录入页匹配到学生。
          打印时浏览器会隐藏侧栏与操作区，按 A4 纵向、每行 {qr.perRow} 个自动分页；
          若排版不理想，可在打印对话框里把缩放设为「默认」并关闭页眉页脚。
        </div>
      </div>

      {students.length === 0 ? (
        <div className="empty no-print">该班级还没有学生，请先导入名单。</div>
      ) : (
        <div className="card">
          <div className="card-head no-print">
            <h2>预览与下载</h2>
            <span className="muted small">
              共 {students.length} 名学生{keyword ? `，筛选出 ${filtered.length} 名` : ''}
            </span>
          </div>
          <div className="print-only" style={{ marginBottom: 8, fontWeight: 600 }}>
            {currentClass.name} 学生二维码
          </div>
          <div
            className="qr-grid"
            style={{ gridTemplateColumns: `repeat(${qr.perRow}, minmax(0, 1fr))` }}
          >
            {filtered.map((student) => (
              <div className="qr-cell" key={student.id}>
                {urls[student.id] ? (
                  <img src={urls[student.id]} alt={`${student.name} 的二维码`} />
                ) : (
                  <div className="muted small">生成中…</div>
                )}
                <div className="code">{student.code}</div>
                <div className="name">{student.name}</div>
                <button
                  type="button"
                  className="btn small no-print"
                  style={{ marginTop: 6 }}
                  onClick={() => void downloadOne(student.id)}
                >
                  下载 PNG
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
