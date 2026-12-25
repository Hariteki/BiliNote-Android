import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import SelectField from '../../components/SelectField'
import StepperField from '../../components/StepperField'
import FilterChip from '../../components/FilterChip'
import { noteFormats, noteStyles } from '../../constants'
import { useAndroidStore } from '../../store/androidStore'

/** 生成默认设置：模型、笔记风格、格式、视频理解参数 */
export default function GenerationSettingsPage() {
  const navigate = useNavigate()
  const generation = useAndroidStore(s => s.generation)
  const updateGeneration = useAndroidStore(s => s.updateGeneration)

  const toggleFormat = (value: string) => {
    const cur = generation.formats || []
    const next = cur.includes(value) ? cur.filter(v => v !== value) : [...cur, value]
    updateGeneration({ formats: next })
  }

  const clampInt = (raw: string, min: number, max: number, fallback: number) => {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < min || n > max) return fallback
    return n
  }

  return (
    <div className="page">
      <TopAppBar leading="back" title="生成设置" onBack={() => navigate('/settings')} />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="form-card-title">
              <Icon name="style" />
              笔记风格
            </div>
            <SelectField
              label="笔记风格"
              value={generation.style}
              options={noteStyles.map(s => ({ value: s.value, label: s.label }))}
              onChange={v => updateGeneration({ style: v })}
            />
          </section>

          <section className="form-card">
            <div className="form-card-title">
              <Icon name="checklist" />
              笔记格式
            </div>
            <div className="chip-row">
              {noteFormats.map(f => (
                <FilterChip
                  key={f.value}
                  label={f.label}
                  selected={(generation.formats || []).includes(f.value)}
                  onClick={() => toggleFormat(f.value)}
                />
              ))}
            </div>
          </section>

          <section className="form-card">
            <div className="form-card-title">
              <Icon name="visibility" />
              视频理解
            </div>
            <StepperField
              label="采样间隔（秒）"
              icon="timer"
              value={String(generation.videoInterval)}
              min={1}
              max={30}
              fallback={6}
              onChange={v =>
                updateGeneration({
                  videoInterval: clampInt(v, 1, 30, generation.videoInterval || 6),
                })
              }
            />
            <StepperField
              label="拼图列数"
              value={String(generation.gridCols)}
              min={1}
              max={10}
              fallback={2}
              onChange={v =>
                updateGeneration({
                  gridCols: clampInt(v, 1, 10, generation.gridCols || 2),
                })
              }
            />
            <StepperField
              label="拼图行数"
              value={String(generation.gridRows)}
              min={1}
              max={10}
              fallback={2}
              onChange={v =>
                updateGeneration({
                  gridRows: clampInt(v, 1, 10, generation.gridRows || 2),
                })
              }
            />
          </section>
        </div>
      </div>
    </div>
  )
}
