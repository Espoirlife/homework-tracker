import { useEffect, useState } from 'react'

interface Props {
  open: boolean
  title: string
  message: string
  detail?: string[]
  confirmWord?: string
  confirmText?: string
  onCancel: () => void
  onConfirm: () => void
}

export default function ConfirmDialog({
  open,
  title,
  message,
  detail = [],
  confirmWord,
  confirmText = '确认删除',
  onCancel,
  onConfirm,
}: Props) {
  const [typed, setTyped] = useState('')
  const [stage, setStage] = useState(1)

  useEffect(() => {
    if (open) {
      setTyped('')
      setStage(1)
    }
  }, [open])

  if (!open) return null

  const ready = !confirmWord || typed.trim() === confirmWord

  return (
    <div className="modal-mask" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal">
        <h3>{title}</h3>
        <p style={{ margin: '0 0 6px' }}>{message}</p>
        {detail.length > 0 && (
          <div className="warn-box">
            <div style={{ fontWeight: 600, marginBottom: 4 }}>以下关联数据会被一并删除，且不可恢复：</div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {detail.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        {stage === 1 ? (
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onCancel}>
              取消
            </button>
            <button type="button" className="btn danger" onClick={() => setStage(2)}>
              我已了解，继续
            </button>
          </div>
        ) : (
          <>
            <div className="info-box small">
              这是第二次确认。{confirmWord ? `请输入「${confirmWord}」以确认操作。` : '确认后立即执行删除。'}
            </div>
            {confirmWord && (
              <input
                type="text"
                value={typed}
                autoFocus
                placeholder={confirmWord}
                onChange={(e) => setTyped(e.target.value)}
                style={{ width: '100%' }}
              />
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onCancel}>
                取消
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={!ready}
                onClick={() => {
                  onConfirm()
                }}
              >
                {confirmText}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
