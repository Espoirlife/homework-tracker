import { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import type { IScannerControls } from '@zxing/browser'

interface Props {
  onScan: (text: string) => void
  hint?: string
}

export default function ScanMode({ onScan, hint }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const lastRef = useRef<{ text: string; at: number }>({ text: '', at: 0 })
  const scanRef = useRef(onScan)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState('')

  useEffect(() => {
    scanRef.current = onScan
  }, [onScan])

  useEffect(() => {
    return () => {
      controlsRef.current?.stop()
      controlsRef.current = null
    }
  }, [])

  const stop = () => {
    controlsRef.current?.stop()
    controlsRef.current = null
    setRunning(false)
  }

  const start = async () => {
    setError('')
    try {
      let picked = deviceId
      if (devices.length === 0) {
        const found = await BrowserMultiFormatReader.listVideoInputDevices()
        setDevices(found)
        if (!picked && found[0]) {
          picked = found[0].deviceId
          setDeviceId(picked)
        }
      }
      const target = videoRef.current
      if (!target) return
      const reader = new BrowserMultiFormatReader()
      controlsRef.current = await reader.decodeFromVideoDevice(
        picked || undefined,
        target,
        (result) => {
          if (!result) return
          const text = result.getText()
          const now = Date.now()
          if (text === lastRef.current.text && now - lastRef.current.at < 1500) return
          lastRef.current = { text, at: now }
          scanRef.current(text)
        },
      )
      setRunning(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : '摄像头启动失败')
      setRunning(false)
    }
  }

  return (
    <div className="scan-box">
      <div className="row" style={{ marginBottom: 8 }}>
        {running ? (
          <button type="button" className="btn small danger" onClick={stop}>
            停止扫码
          </button>
        ) : (
          <button type="button" className="btn small primary" onClick={() => void start()}>
            开启摄像头
          </button>
        )}
        {devices.length > 1 && (
          <select
            value={deviceId}
            onChange={(e) => {
              setDeviceId(e.target.value)
              if (running) stop()
            }}
          >
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || '摄像头'}
              </option>
            ))}
          </select>
        )}
      </div>
      <video ref={videoRef} muted playsInline />
      {hint && (
        <div className="small muted" style={{ marginTop: 6 }}>
          {hint}
        </div>
      )}
      {error && (
        <div className="warn-box small">
          无法使用摄像头：{error}
          <br />
          浏览器要求在 localhost 或 https 环境下才允许调用摄像头，请同时确认已授权访问。
        </div>
      )}
    </div>
  )
}
