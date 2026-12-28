import { useEffect, useMemo, useRef, useState } from 'react'
import { Markmap } from 'markmap-view'
import { Transformer } from 'markmap-lib'
import JSZip from 'jszip'
import Icon from './Icon'
import BottomSheet from './BottomSheet'
import { useSnackbar } from './Snackbar'
import { useThemeStore, resolveTheme } from '../store/themeStore'
import { saveBlob, shareBinaryFileViaAndroid } from '../utils/android'

const transformer = new Transformer()

const MIN_EXPORT_FONT_PX = 256
const MIN_EXPORT_WIDTH = 12800
const WEB_EXPORT_SCALE_FACTOR = 0.34
const MAX_EXPORT_SCALE = 24
const MAX_CANVAS_SIDE = 32767
const MAX_CANVAS_PIXELS = 268000000

function stripMindmapImages(markdown: string) {
  return (markdown || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img\b[^>]*>/gi, '')
}

function transformMindmap(markdown: string) {
  return transformer.transform(stripMindmapImages(markdown))
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('无法创建 PNG 图片'))
    }, 'image/png')
  })
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS('http://www.w3.org/2000/svg', tag)
}

function sanitizeSvgForCanvas(svg: SVGSVGElement): SVGSVGElement {
  const cloned = svg.cloneNode(true) as SVGSVGElement
  cloned.querySelector(':scope > g')?.removeAttribute('transform')
  cloned.querySelectorAll('image').forEach(el => el.remove())
  cloned.querySelectorAll('foreignObject').forEach(foreignObject => {
    const textContent = foreignObject.textContent?.replace(/\s+/g, ' ').trim()
    if (!textContent) {
      foreignObject.remove()
      return
    }
    const x = Number(foreignObject.getAttribute('x') || 0)
    const y = Number(foreignObject.getAttribute('y') || 0)
    const height = Number(foreignObject.getAttribute('height') || 20)
    const text = createSvgElement('text')
    text.setAttribute('x', String(x))
    text.setAttribute('y', String(y + height / 2))
    text.setAttribute('dominant-baseline', 'middle')
    text.setAttribute('font-size', '14')
    text.setAttribute('font-family', 'Arial, "Microsoft YaHei", sans-serif')
    text.setAttribute('fill', '#333')
    text.textContent = textContent
    foreignObject.replaceWith(text)
  })
  return cloned
}

function getExportFontSize(svg: SVGSVGElement): number {
  const text = svg.querySelector('text, foreignObject')
  if (!text) return 14
  const fontSize = Number.parseFloat(getComputedStyle(text).fontSize || '')
  if (Number.isFinite(fontSize) && fontSize > 0) return fontSize
  const attrSize = Number.parseFloat(text.getAttribute('font-size') || '')
  return Number.isFinite(attrSize) && attrSize > 0 ? attrSize : 14
}

function getMindmapBounds(svg: SVGSVGElement) {
  const target = (svg.querySelector('g') as SVGGElement) || svg
  const bbox = target.getBBox()
  const padding = 50
  return {
    x: Math.floor(bbox.x - padding),
    y: Math.floor(bbox.y - padding),
    width: Math.max(Math.ceil(bbox.width + padding * 2), 1),
    height: Math.max(Math.ceil(bbox.height + padding * 2), 1),
  }
}

function createExportSvg(svgEl: SVGSVGElement) {
  const bounds = getMindmapBounds(svgEl)
  const clonedSvg = sanitizeSvgForCanvas(svgEl)
  clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clonedSvg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
  clonedSvg.setAttribute('width', String(bounds.width))
  clonedSvg.setAttribute('height', String(bounds.height))
  clonedSvg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`)
  clonedSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet')

  const bgRect = createSvgElement('rect')
  bgRect.setAttribute('x', String(bounds.x))
  bgRect.setAttribute('y', String(bounds.y))
  bgRect.setAttribute('width', String(bounds.width))
  bgRect.setAttribute('height', String(bounds.height))
  bgRect.setAttribute('fill', 'white')
  const firstG = clonedSvg.querySelector('g')
  clonedSvg.insertBefore(bgRect, firstG || clonedSvg.firstChild)
  return { clonedSvg, ...bounds }
}

async function exportSvgToPngBlob(svgEl: SVGSVGElement): Promise<Blob> {
  const { clonedSvg, width, height } = createExportSvg(svgEl)
  const svgData = new XMLSerializer().serializeToString(clonedSvg)
  const svgUrl = URL.createObjectURL(new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = svgUrl
    await img.decode()
    const fontScale = MIN_EXPORT_FONT_PX / getExportFontSize(svgEl)
    const widthScale = MIN_EXPORT_WIDTH / width
    const rawScale = Math.max(window.devicePixelRatio || 1, fontScale, widthScale)
    const sideLimitScale = Math.min(MAX_CANVAS_SIDE / width, MAX_CANVAS_SIDE / height)
    const pixelLimitScale = Math.sqrt(MAX_CANVAS_PIXELS / (width * height))
    const baseScale = Math.min(rawScale, MAX_EXPORT_SCALE, sideLimitScale, pixelLimitScale)
    const scale = Math.max(1, baseScale * WEB_EXPORT_SCALE_FACTOR)

    let currentScale = scale
    let lastError: unknown
    while (currentScale >= 1) {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(width * currentScale)
        canvas.height = Math.ceil(height * currentScale)
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('无法获取 Canvas 上下文')
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.setTransform(currentScale, 0, 0, currentScale, 0, 0)
        ctx.drawImage(img, 0, 0, width, height)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        return await canvasToBlob(canvas)
      } catch (err) {
        lastError = err
        currentScale = Math.floor(currentScale / 2)
      }
    }
    throw lastError || new Error('导出 PNG 失败')
  } finally {
    URL.revokeObjectURL(svgUrl)
  }
}

async function downloadBlob(blob: Blob, filename: string): Promise<'native' | 'browser'> {
  return saveBlob(blob, filename)
}

function decodeHtmlEntities(text: string): string {
  if (!text) return text
  let decoded = text.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
    String.fromCodePoint(parseInt(hex, 16)),
  )
  decoded = decoded.replace(/&#(\d+);/g, (_, dec) =>
    String.fromCodePoint(parseInt(dec, 10)),
  )
  const textarea = document.createElement('textarea')
  textarea.innerHTML = decoded
  return textarea.value
}

function stripHtml(html: string): string {
  if (!html) return html
  const text = decodeHtmlEntities(html)
  const div = document.createElement('div')
  div.innerHTML = text
  return div.textContent || div.innerText || text
}

/** 把 markmap 节点树整理成 XMind（2020+ 格式）压缩包里的三个 JSON 条目 */
async function buildXmindZip(root: any, title: string): Promise<JSZip> {
  const generateId = () => Math.random().toString(36).substring(2, 15)
  const convert = (node: any): any => {
    const rawTitle = node.content || node.payload?.content || '未命名'
    const xmindNode: any = {
      id: generateId(),
      class: 'topic',
      title: stripHtml(rawTitle),
    }
    if (node.children && node.children.length > 0) {
      xmindNode.children = {
        attached: node.children.map((child: any) => convert(child)),
      }
    }
    return xmindNode
  }
  const content = [
    {
      id: generateId(),
      class: 'sheet',
      title: stripHtml(title) || '思维导图',
      rootTopic: convert(root),
      topicPositioning: 'fixed',
    },
  ]
  const metadata = { creator: { name: '哔哩笔记', version: '1.0.0' } }
  const manifest = {
    'file-entries': { 'content.json': {}, 'metadata.json': {} },
  }
  const zip = new JSZip()
  zip.file('content.json', JSON.stringify(content, null, 2))
  zip.file('metadata.json', JSON.stringify(metadata, null, 2))
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  return zip
}

interface MarkmapViewProps {
  value: string
  title: string
}

export default function MarkmapView({ value, title }: MarkmapViewProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const mmRef = useRef<Markmap | undefined>(undefined)
  const [fullscreen, setFullscreen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [busy, setBusy] = useState<string>('')
  const { show } = useSnackbar()
  const themeMode = useThemeStore(state => state.mode)
  const [isDark, setIsDark] = useState(() => resolveTheme(themeMode) === 'dark')

  useEffect(() => {
    const update = () => setIsDark(resolveTheme(themeMode) === 'dark')
    update()
    if (themeMode === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      if (mq.addEventListener) mq.addEventListener('change', update)
      else mq.addListener(update)
      return () => {
        if (mq.removeEventListener) mq.removeEventListener('change', update)
        else mq.removeListener(update)
      }
    }
  }, [themeMode])

  const mindmap = useMemo(() => {
    try {
      return transformMindmap(value)
    } catch {
      return { root: null as any }
    }
  }, [value])

  useEffect(() => {
    if (!svgRef.current || mmRef.current) return
    const mm = Markmap.create(svgRef.current, {
      duration: 260,
      maxWidth: 240,
      spacingHorizontal: 64,
      spacingVertical: 10,
      paddingX: 10,
      autoFit: true,
      initialExpandLevel: 2,
    })
    mmRef.current = mm
    return () => {
      try {
        mm.destroy()
      } catch {
        /* 销毁出错也不用管 */
      }
      mmRef.current = undefined
    }
  }, [])

  useEffect(() => {
    const mm = mmRef.current
    if (!mm || !mindmap.root) return
    let cancelled = false
    mm.setData(mindmap.root).then(() => {
      if (!cancelled) mm.fit()
    })
    return () => {
      cancelled = true
    }
  }, [mindmap, fullscreen])

  const handleExportPng = async () => {
    if (!svgRef.current || !mmRef.current) return
    setBusy('png')
    show('正在生成高清 PNG…')
    try {
      const blob = await exportSvgToPngBlob(svgRef.current)
      const target = await downloadBlob(blob, `${title || 'mindmap'}.png`)
      show(target === 'native' ? 'PNG 已保存到系统「下载」目录' : 'PNG 已开始下载')
    } catch {
      show('导出 PNG 失败')
    } finally {
      setBusy('')
    }
  }

  const handleCopyPng = async () => {
    if (!svgRef.current || !mmRef.current) return
    setBusy('copy')
    try {
      const blob = await exportSvgToPngBlob(svgRef.current)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      show('PNG 已复制到剪贴板')
    } catch {
      show('当前浏览器不支持复制图片，请使用导出 PNG')
    } finally {
      setBusy('')
    }
  }

  const handleExportSvg = async () => {
    if (!svgRef.current || !mmRef.current) return
    try {
      await mmRef.current.fit()
      await new Promise(resolve => setTimeout(resolve, 80))
      const { clonedSvg } = createExportSvg(svgRef.current)
      clonedSvg.setAttribute('width', '100%')
      clonedSvg.setAttribute('height', '100%')
      const svgData = new XMLSerializer().serializeToString(clonedSvg)
      const target = await downloadBlob(
        new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' }),
        `${title || 'mindmap'}.svg`,
      )
      show(target === 'native' ? 'SVG 已保存到系统「下载」目录' : 'SVG 已开始下载')
    } catch {
      show('导出 SVG 失败')
    }
  }

  const handleExportHtml = async () => {
    try {
      const { root } = transformMindmap(value)
      const data = JSON.stringify(root)
      const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title || '哔哩笔记思维导图'}</title>
<style>body{margin:0;font-family:sans-serif}#mindmap{display:block;width:100%;height:100vh}</style>
<script src="https://cdn.jsdelivr.net/npm/d3@7"><\/script>
<script src="https://cdn.jsdelivr.net/npm/markmap-view@0.18.13"><\/script>
</head>
<body>
<svg id="mindmap"></svg>
<script>
(async () => {
  const { markmap } = window;
  const { Markmap } = markmap;
  const mm = Markmap.create(document.getElementById('mindmap'));
  mm.setData(${data});
  mm.fit();
})();
<\/script>
</body>
</html>`
      const target = await downloadBlob(
        new Blob([html], { type: 'text/html;charset=utf-8' }),
        `${title || 'mindmap'}.html`,
      )
      show(target === 'native' ? 'HTML 已保存到系统「下载」目录' : 'HTML 已开始下载')
    } catch {
      show('导出 HTML 失败')
    }
  }

  const handleExportXMind = async () => {
    try {
      const { root } = transformMindmap(value)
      const zip = await buildXmindZip(root, title)
      const blob = await zip.generateAsync({ type: 'blob' })
      const target = await downloadBlob(blob, `${title || 'mindmap'}.xmind`)
      show(target === 'native' ? 'XMind 已保存到系统「下载」目录' : 'XMind 已开始下载')
    } catch {
      show('导出 XMind 失败')
    }
  }

  /** 「在其它应用中打开」：生成 .xmind 思维导图文件，直接交给系统「打开方式」 */
  const handleShareXmind = async () => {
    if (busy) return
    setBusy('share')
    try {
      const { root } = transformMindmap(value)
      const zip = await buildXmindZip(root, title)
      const bytes = await zip.generateAsync({ type: 'uint8array' })
      const name = `${title || 'mindmap'}.xmind`
      if (shareBinaryFileViaAndroid(name, bytes) === 'ok') return
      // 不在 App 里（比如开发时的普通浏览器）：先试浏览器分享文件，再退成下载
      const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' })
      try {
        const file = new File([blob], name, { type: 'application/octet-stream' })
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ title: title || '思维导图', files: [file] })
          return
        }
      } catch {
        /* 用户取消或不支持，走下载 */
      }
      await saveBlob(blob, name)
      show('已导出 XMind 文件，请在文件管理里选应用打开')
    } catch {
      show('分享思维导图失败')
    } finally {
      setBusy('')
    }
  }

  const exportOptions = [
    { key: 'png', icon: 'image', label: '导出 PNG 图片', action: handleExportPng },
    { key: 'svg', icon: 'polyline', label: '导出 SVG 矢量图', action: handleExportSvg },
    { key: 'xmind', icon: 'account_tree', label: '导出 XMind', action: handleExportXMind },
    { key: 'html', icon: 'language', label: '导出 HTML', action: handleExportHtml },
    { key: 'copy', icon: 'content_copy', label: '复制 PNG 到剪贴板', action: handleCopyPng },
  ]

  if (!mindmap.root) {
    return (
      <div className="markmap-empty">
        <Icon name="account_tree" size={40} />
        <div className="empty-state-title">暂无可生成的思维导图</div>
      </div>
    )
  }

  return (
    <div className={`markmap-wrap${fullscreen ? ' fullscreen' : ''}${isDark ? ' markmap-dark' : ''}`}>
      <div className="markmap-actions">
        <button
          type="button"
          className="icon-btn"
          aria-label={fullscreen ? '退出全屏' : '全屏查看'}
          onClick={() => setFullscreen(f => !f)}
        >
          <Icon name={fullscreen ? 'fullscreen_exit' : 'fullscreen'} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="在其它应用中打开思维导图"
          title="在其它应用中打开（思维导图格式）"
          disabled={!!busy}
          onClick={handleShareXmind}
        >
          <Icon name="ios_share" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="导出思维导图"
          onClick={() => setExportOpen(true)}
        >
          <Icon name="download" />
        </button>
      </div>

      <svg ref={svgRef} className="markmap-svg" />

      <div className="markmap-zoom">
        <button
          type="button"
          className="icon-btn"
          aria-label="放大"
          onClick={() => mmRef.current?.rescale(1.25)}
        >
          <Icon name="zoom_in" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="缩小"
          onClick={() => mmRef.current?.rescale(0.8)}
        >
          <Icon name="zoom_out" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="适应屏幕"
          onClick={() => mmRef.current?.fit()}
        >
          <Icon name="fit_screen" />
        </button>
      </div>

      <BottomSheet open={exportOpen} title="导出思维导图" onClose={() => setExportOpen(false)}>
        <div>
          {exportOptions.map(opt => (
            <button
              key={opt.key}
              type="button"
              className="sheet-option"
              disabled={!!busy}
              onClick={() => {
                setExportOpen(false)
                opt.action()
              }}
            >
              <Icon name={opt.icon} />
              <span className="option-body">
                <span className="option-title" style={{ display: 'block' }}>
                  {opt.label}
                </span>
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>
    </div>
  )
}
