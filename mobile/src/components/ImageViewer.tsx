import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon'

interface ImageViewerProps {
  src: string
  onClose: () => void
}

interface Transform {
  scale: number
  x: number
  y: number
}

const IDENTITY: Transform = { scale: 1, x: 0, y: 0 }
const MIN_SCALE = 1
const MAX_SCALE = 5
const DOUBLE_TAP_SCALE = 2.5

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

/**
 * 全屏看图，放大缩小全靠自己算。
 * 页面本身禁用了缩放，所以捏合放大用 Pointer Events 加 CSS transform 实现：
 * 双指捏合缩放，两指中点是焦点；放大后单指拖动；双击在 1 倍和 2.5 倍之间切换；电脑上滚轮也能缩放。
 */
export default function ImageViewer({ src, onClose }: ImageViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const [transform, setTransform] = useState<Transform>(IDENTITY)
  const tRef = useRef(transform)
  tRef.current = transform
  const [gesturing, setGesturing] = useState(false)
  const gesturingRef = useRef(false)

  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef({
    mode: 'none' as 'none' | 'pan' | 'pinch',
    startT: IDENTITY,
    startX: 0,
    startY: 0,
    dist: 0,
    midX: 0,
    midY: 0,
    moved: false,
    downOnButton: false,
  })
  const lastTap = useRef({ time: 0, x: 0, y: 0 })
  const suppressClickTimer = useRef<number | null>(null)

  /**
   * 点背景关掉预览后，浏览器还会补发一次 click。
   * 这时预览层已经没了，这个 click 会落到下面的笔记图片上，又把预览点开。
   * 所以在 document 捕获阶段把紧跟着的那一次 click 吞掉。
   */
  const suppressGhostClick = useCallback(() => {
    const cleanup = () => {
      document.removeEventListener('click', stop, true)
      if (suppressClickTimer.current !== null) {
        window.clearTimeout(suppressClickTimer.current)
        suppressClickTimer.current = null
      }
    }
    const stop = (e: MouseEvent) => {
      e.stopPropagation()
      e.stopImmediatePropagation()
      e.preventDefault()
      cleanup()
    }
    document.addEventListener('click', stop, true)
    suppressClickTimer.current = window.setTimeout(cleanup, 600)
  }, [])

  useEffect(() => {
    return () => {
      if (suppressClickTimer.current !== null) window.clearTimeout(suppressClickTimer.current)
    }
  }, [])

  /** 限制拖动范围，放大后的图片不会被拖出屏幕 */
  const clampTransform = useCallback((t: Transform): Transform => {
    if (t.scale <= 1.001) return IDENTITY
    const img = imgRef.current
    const w = img?.clientWidth || 0
    const h = img?.clientHeight || 0
    const maxX = (w * (t.scale - 1)) / 2
    const maxY = (h * (t.scale - 1)) / 2
    return {
      scale: t.scale,
      x: clamp(t.x, -maxX, maxX),
      y: clamp(t.y, -maxY, maxY),
    }
  }, [])

  /** 围着屏幕上的 (fx, fy) 这个点缩放，让它下面的画面内容不动 */
  const zoomAround = useCallback(
    (t0: Transform, s1: number, fx: number, fy: number): Transform => {
      const cx = window.innerWidth / 2
      const cy = window.innerHeight / 2
      const ratio = s1 / t0.scale
      return clampTransform({
        scale: s1,
        x: fx - cx - (fx - cx - t0.x) * ratio,
        y: fy - cy - (fy - cy - t0.y) * ratio,
      })
    },
    [clampTransform],
  )

  const toggleZoomAt = useCallback(
    (fx: number, fy: number) => {
      const t0 = tRef.current
      if (t0.scale > 1.05) {
        setTransform(IDENTITY)
      } else {
        setTransform(zoomAround(t0, DOUBLE_TAP_SCALE, fx, fy))
      }
    },
    [zoomAround],
  )

  /* 电脑上滚轮缩放 */
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const t0 = tRef.current
      const factor = Math.exp(-e.deltaY * 0.002)
      setTransform(zoomAround(t0, clamp(t0.scale * factor, MIN_SCALE, MAX_SCALE), e.clientX, e.clientY))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAround])

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const target = e.target as HTMLElement
    const g = gesture.current
    if (pointers.current.size === 1) {
      g.mode = 'pan'
      g.startT = tRef.current
      g.startX = e.clientX
      g.startY = e.clientY
      g.moved = false
      // 不能靠 e.target === IMG 判断：浏览器触摸补偿会把图片边缘 8px 外的点按也算到 IMG 头上。
      // 关不关闭、是不是双击，统一等手指抬起时看触点有没有落在图片范围内。
      g.downOnButton = !!target.closest('button')
      if (!gesturingRef.current) {
        gesturingRef.current = true
        setGesturing(true)
      }
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      g.mode = 'pinch'
      g.startT = tRef.current
      g.dist = Math.hypot(a.x - b.x, a.y - b.y)
      g.midX = (a.x + b.x) / 2
      g.midY = (a.y + b.y) / 2
      g.moved = true
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current

    if (g.mode === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      if (g.dist > 0) {
        const s1 = clamp(g.startT.scale * (dist / g.dist), MIN_SCALE, MAX_SCALE)
        const ratio = s1 / g.startT.scale
        const cx = window.innerWidth / 2
        const cy = window.innerHeight / 2
        // 刚开始捏合时两指中点下的内容，跟着现在两指的中点走，也跟着缩放
        setTransform(
          clampTransform({
            scale: s1,
            x: midX - cx - (g.midX - cx - g.startT.x) * ratio,
            y: midY - cy - (g.midY - cy - g.startT.y) * ratio,
          }),
        )
      }
    } else if (g.mode === 'pan' && pointers.current.size === 1) {
      const dx = e.clientX - g.startX
      const dy = e.clientY - g.startY
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 6) g.moved = true
      if (tRef.current.scale > 1.001) {
        setTransform(
          clampTransform({
            scale: tRef.current.scale,
            x: g.startT.x + dx,
            y: g.startT.y + dy,
          }),
        )
      }
    }
  }

  const endPointer = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.delete(e.pointerId)
    const g = gesture.current

    if (pointers.current.size === 1) {
      // 捏合时松开一根手指：用剩下的那根手指接着拖
      const [rest] = [...pointers.current.values()]
      g.mode = 'pan'
      g.startT = tRef.current
      g.startX = rest.x
      g.startY = rest.y
      g.moved = true
    } else if (pointers.current.size === 0) {
      g.mode = 'none'
      if (gesturingRef.current) {
        gesturingRef.current = false
        setGesturing(false)
      }
      if (!g.moved) {
        if (g.downOnButton) return
        const img = imgRef.current
        const rect = img?.getBoundingClientRect()
        const insideImage =
          !!rect &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        if (insideImage) {
          // 双击自己判断，触摸时 dblclick 不可靠
          const now = performance.now()
          const last = lastTap.current
          if (now - last.time < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 32) {
            lastTap.current = { time: 0, x: 0, y: 0 }
            toggleZoomAt(e.clientX, e.clientY)
          } else {
            lastTap.current = { time: now, x: e.clientX, y: e.clientY }
          }
        } else {
          // 点到黑色背景就关闭，顺手拦掉紧跟着的穿透 click
          suppressGhostClick()
          onClose()
        }
      }
    }
  }

  const transformStyle: React.CSSProperties = {
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
    transition: gesturing ? 'none' : 'transform 180ms ease-out',
    cursor: transform.scale > 1.01 ? 'grab' : 'zoom-in',
  }

  return createPortal(
    <div
      ref={rootRef}
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
    >
      <img
        ref={imgRef}
        src={src}
        alt=""
        draggable={false}
        style={transformStyle}
        onDragStart={e => e.preventDefault()}
      />
      <button
        type="button"
        className="icon-btn viewer-close"
        aria-label="关闭图片预览"
        onClick={onClose}
      >
        <Icon name="close" />
      </button>
    </div>,
    document.body,
  )
}
