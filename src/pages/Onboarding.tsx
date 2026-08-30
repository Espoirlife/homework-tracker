import { useState } from 'react'
import { DEFAULT_NUMBERING, useStore } from '../store'
import ImportWizard from '../components/ImportWizard'
import type { ClassInfo } from '../types'

export default function Onboarding() {
  const { createClass, updateClass, students, reloadStudents, updateSettings } = useStore()
  const [step, setStep] = useState(1)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [prefix, setPrefix] = useState('')
  const [digits, setDigits] = useState(3)
  const [recycle, setRecycle] = useState(false)
  const [created, setCreated] = useState<ClassInfo | null>(null)
  const [wizardOpen, setWizardOpen] = useState(false)

  const doCreate = async () => {
    const klass = await createClass(name, note, {
      ...DEFAULT_NUMBERING,
      prefix: prefix.trim(),
      digits,
      recycle,
    })
    setCreated(klass)
    setStep(2)
  }

  return (
    <div className="content" style={{ maxWidth: 760, margin: '0 auto', paddingTop: 40 }}>
      <h1 className="page-title">欢迎使用作业完成情况统计工具</h1>
      <div className="steps">
        <span className={`step${step === 1 ? ' active' : ''}`}>1 创建班级</span>
        <span className={`step${step === 2 ? ' active' : ''}`}>2 导入名单</span>
        <span className={`step${step === 3 ? ' active' : ''}`}>3 查看自动编号</span>
      </div>

      {step === 1 && (
        <div className="card">
          <div className="info-box small">
            所有数据只保存在这台电脑的浏览器里，不会上传到任何服务器。请在设置页定期备份。
          </div>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>班级名称</span>
              <input
                type="text"
                value={name}
                autoFocus
                placeholder="例如：三年级1班"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>备注（可选）</span>
              <input
                type="text"
                value={note}
                placeholder="例如：语文"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <label className="field">
              <span>编号前缀</span>
              <input
                type="text"
                value={prefix}
                placeholder="留空或 1班-"
                onChange={(e) => setPrefix(e.target.value)}
              />
            </label>
            <label className="field">
              <span>数字位数</span>
              <input
                type="number"
                min={1}
                max={6}
                value={digits}
                onChange={(e) => setDigits(Math.min(6, Math.max(1, Number(e.target.value) || 1)))}
              />
            </label>
            <label className="field">
              <span>删除学生后编号</span>
              <select value={recycle ? '1' : '0'} onChange={(e) => setRecycle(e.target.value === '1')}>
                <option value="0">不回收，继续往后编</option>
                <option value="1">回收，补到空缺号</option>
              </select>
            </label>
            <div className="field">
              <span>编号预览</span>
              <div>
                {`${prefix}${'1'.padStart(digits, '0')}`}、{`${prefix}${'2'.padStart(digits, '0')}`}…
              </div>
            </div>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn primary"
              disabled={!name.trim()}
              onClick={() => void doCreate()}
            >
              创建班级并继续
            </button>
          </div>
        </div>
      )}

      {step === 2 && created && (
        <div className="card">
          <div className="info-box">
            班级「{created.name}」已创建。现在导入学生名单，或先跳过、之后再手动添加学生。
          </div>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => setWizardOpen(true)}>
              导入 Excel 名单
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void updateSettings({ onboarded: true })}
            >
              暂时跳过，直接进入系统
            </button>
          </div>
          {wizardOpen && (
            <ImportWizard
              klass={created}
              students={students}
              onClose={() => {
                setWizardOpen(false)
                setStep(3)
              }}
              onDone={(_count, nextSeq) => {
                void updateClass(created.id, {
                  numbering: { ...created.numbering, nextSeq },
                })
                void reloadStudents()
              }}
            />
          )}
        </div>
      )}

      {step === 3 && created && (
        <div className="card">
          <div className="info-box">
            自动编号已完成，当前班级共 {students.length} 名学生。后续新增学生会自动延续编号规则。
          </div>
          <div className="table-wrap" style={{ maxHeight: 320 }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 160 }}>编号</th>
                  <th>姓名</th>
                  <th>备注</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id}>
                    <td>{s.code}</td>
                    <td>{s.name}</td>
                    <td className="muted">{s.note || '—'}</td>
                  </tr>
                ))}
                {students.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty">
                      尚未导入学生，可稍后在「班级与学生」页添加
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => void updateSettings({ onboarded: true })}
            >
              开始使用
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
