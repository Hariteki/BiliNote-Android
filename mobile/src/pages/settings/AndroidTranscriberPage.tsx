import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import SelectField from '../../components/SelectField'
import TextField from '../../components/TextField'
import ProviderLogo from '../../components/ProviderLogo'
import LocalAsrPanel from '../../components/LocalAsrPanel'
import { useSnackbar } from '../../components/Snackbar'
import { androidTranscriberOptions } from '../../constants'
import { useAndroidStore } from '../../store/androidStore'

/** 语音转写引擎设置：内置 TinyASR（默认，免下载）、可选下载 SenseVoice、必剪、OpenAI 或 Groq */
export default function AndroidTranscriberPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const transcriberType = useAndroidStore(s => s.transcriberType)
  const groqApiKey = useAndroidStore(s => s.groqApiKey)
  const providers = useAndroidStore(s => s.providers)
  const setTranscriberType = useAndroidStore(s => s.setTranscriberType)
  const setGroqApiKey = useAndroidStore(s => s.setGroqApiKey)
  const addProvider = useAndroidStore(s => s.addProvider)
  const updateProvider = useAndroidStore(s => s.updateProvider)

  const [selectedType, setSelectedType] = useState(transcriberType || 'tinyasr')
  const [groqKey, setGroqKey] = useState(groqApiKey || '')
  const openaiProvider = providers.find(p => p.presetId === 'openai')
  const [openaiKey, setOpenaiKey] = useState(openaiProvider?.apiKey || '')
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  // null = 还没查过本地模型状态；true/false = 已装 / 没装
  const [localInstalled, setLocalInstalled] = useState<boolean | null>(null)

  const groqProvider = providers.find(p => p.presetId === 'groq' && p.apiKey.trim())

  const handleSave = () => {
    if (selectedType === 'groq' && !groqKey.trim()) {
      show('请填写 Groq API Key')
      return
    }
    if (selectedType === 'openai') {
      const key = openaiKey.trim()
      if (!key) {
        show('请填写 OpenAI API Key')
        return
      }
      if (openaiProvider) {
        if (openaiProvider.apiKey !== key) updateProvider(openaiProvider.id, { apiKey: key })
      } else {
        addProvider({
          presetId: 'openai',
          name: 'OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: key,
          models: [],
        })
      }
    }
    setSaving(true)
    try {
      setTranscriberType(selectedType)
      setGroqApiKey(groqKey.trim())
      if (selectedType === 'local' && localInstalled === false) {
        show('已保存，记得先下载本地模型再使用')
      } else {
        show('已保存')
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title="音频转写"
        onBack={() => navigate('/settings')}
      />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="form-card-title">
              <Icon name="graphic_eq" />
              转写引擎
            </div>
            <SelectField
              label="转写引擎"
              value={selectedType}
              options={androidTranscriberOptions.map(o => ({
                value: o.value,
                label: o.label,
              }))}
              onChange={setSelectedType}
            />


            {selectedType === 'groq' && (
              <>
                <TextField
                  label="Groq API Key"
                  value={groqKey}
                  onChange={setGroqKey}
                  type={showKey ? 'text' : 'password'}
                  leadingIcon="key"
                  autoComplete="off"
                  trailing={
                    <button
                      type="button"
                      className="icon-btn sm"
                      aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                      onClick={() => setShowKey(v => !v)}
                    >
                      <Icon name={showKey ? 'visibility_off' : 'visibility'} />
                    </button>
                  }
                />
                {groqProvider && groqKey.trim() !== groqProvider.apiKey.trim() && (
                  <button
                    type="button"
                    className="btn btn-tonal btn-block"
                    onClick={() => setGroqKey(groqProvider.apiKey.trim())}
                  >
                    <ProviderLogo presetId="groq" size={18} />
                    使用已配置的 Groq Key
                  </button>
                )}
              </>
            )}

            {selectedType === 'openai' && (
              <>
                <TextField
                  label="OpenAI API Key"
                  value={openaiKey}
                  onChange={setOpenaiKey}
                  type={showKey ? 'text' : 'password'}
                  leadingIcon="key"
                  autoComplete="off"
                  trailing={
                    <button
                      type="button"
                      className="icon-btn sm"
                      aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                      onClick={() => setShowKey(v => !v)}
                    >
                      <Icon name={showKey ? 'visibility_off' : 'visibility'} />
                    </button>
                  }
                />
                {openaiProvider && openaiProvider.apiKey.trim() !== openaiKey.trim() && (
                  <button
                    type="button"
                    className="btn btn-tonal btn-block"
                    onClick={() => setOpenaiKey(openaiProvider.apiKey.trim())}
                  >
                    <ProviderLogo presetId="openai" size={18} />
                    使用已配置的 OpenAI Key
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              className="btn btn-filled btn-block"
              disabled={saving}
              onClick={handleSave}
            >
              <Icon name="save" />
              保存
            </button>
          </section>

          {selectedType === 'tinyasr' && (
            <section className="form-card">
              <div className="form-card-title">
                <Icon name="phone_android" />
                本地语音转写
              </div>
              <div
                className="helper-text"
                style={{ color: 'var(--md-sys-color-primary)', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <Icon name="check_circle" size={16} />
                已内置，无需下载
              </div>
            </section>
          )}

          {selectedType === 'local' && (
            <LocalAsrPanel onInstalledChange={setLocalInstalled} />
          )}
        </div>
      </div>
    </div>
  )
}
