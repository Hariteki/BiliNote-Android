import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import gfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeSlug from 'rehype-slug'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { atomDark } from 'react-syntax-highlighter/dist/esm/styles/prism'
import 'katex/dist/katex.min.css'
import Icon from './Icon'
import { useSnackbar } from './Snackbar'

const remarkPlugins = [gfm, remarkMath]
const rehypePlugins = [rehypeKatex, rehypeSlug]

const DATA_IMAGE_RE = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g

/**
 * 笔记里的原片截图以 base64 data URI 内嵌，单篇可达数 MB～十几 MB。
 * 直接交给 Markdown 解析器会阻塞主线程数秒（历史笔记点开卡住）。
 * 这里先把 data URI 替换为短路径占位符，渲染 img 时再还原真实地址，
 * 让解析器只处理很小的文本。
 */
function extractDataImages(markdown: string): {
  short: string
  images: Map<string, string>
} {
  if (!markdown || !markdown.includes('data:image/')) {
    return { short: markdown, images: new Map() }
  }
  const images = new Map<string, string>()
  let index = 0
  const short = markdown.replace(DATA_IMAGE_RE, match => {
    const token = `/local-img/${index++}`
    images.set(token, match)
    return token
  })
  return { short, images }
}

interface MarkdownContentProps {
  content: string
  compact?: boolean
}

function scrollToAnchor(href: string) {
  const id = decodeURIComponent(href.slice(1))
  let target = document.getElementById(id)

  if (!target) {
    const normalize = (s: string) => s.replace(/[-：:\s*\[\]]/g, '').toLowerCase()
    const search = normalize(id)
    const headings = document.querySelectorAll('h1, h2, h3, h4, h5, h6')
    for (const h of Array.from(headings)) {
      const text = h.textContent || ''
      if (normalize(text).includes(search) || search.includes(normalize(text))) {
        target = h as HTMLElement
        break
      }
    }
  }

  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return true
  }
  return false
}

function MarkdownContent({ content, compact }: MarkdownContentProps) {
  const [zoomSrc, setZoomSrc] = useState<string | null>(null)
  const { show } = useSnackbar()
  const { short: shortContent, images } = useMemo(() => extractDataImages(content), [content])
  const imageMapRef = useRef(images)
  imageMapRef.current = images

  useEffect(() => {
    if (!zoomSrc) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomSrc(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [zoomSrc])

  const components = useMemo(
    () => ({
      a: ({ href, children, ...props }: any) => {
        const firstChild = Array.isArray(children) ? children[0] : children
        const isOriginLink = typeof firstChild === 'string' && firstChild.startsWith('原片 @')

        if (isOriginLink) {
          const timeMatch = (firstChild as string).match(/原片 @ (\d{2}:\d{2})/)
          const timeText = timeMatch ? timeMatch[1] : '原片'
          return (
            <span className="origin-link">
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="origin-pill"
                {...props}
              >
                <Icon name="play_circle" filled />
                <span>原片（{timeText}）</span>
              </a>
            </span>
          )
        }

        if (href?.startsWith('#')) {
          return (
            <a
              href={href}
              onClick={(e: React.MouseEvent) => {
                e.preventDefault()
                if (!scrollToAnchor(href)) {
                  show('未找到对应章节')
                }
              }}
              {...props}
            >
              {children}
            </a>
          )
        }

        return (
          <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
            {children}
            {href?.startsWith('http') && (
              <Icon name="open_in_new" size={14} className="md-external-icon" />
            )}
          </a>
        )
      },
      img: ({ src, alt, ...props }: any) => {
        if (!src) return null
        const resolved = imageMapRef.current.get(src) || src
        return (
          <span className="md-image-wrap">
            <img
              {...props}
              src={resolved}
              alt={alt || ''}
              loading="lazy"
              onClick={() => setZoomSrc(resolved)}
            />
          </span>
        )
      },
      pre: ({ children }: any) => <>{children}</>,
      code: ({ inline, className, children, ...props }: any) => {
        const match = /language-(\w+)/.exec(className || '')
        const raw = String(children).replace(/\n$/, '')

        if (!inline) {
          const language = match?.[1] || 'text'
          const codeContent = raw
          return (
            <div className="code-block">
              <div className="code-block-head">
                <span>{match?.[1]?.toUpperCase() || 'CODE'}</span>
                <button
                  type="button"
                  className="code-copy-btn"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(codeContent)
                      show('代码已复制')
                    } catch {
                      show('复制失败')
                    }
                  }}
                >
                  <Icon name="content_copy" />
                  复制
                </button>
              </div>
              <SyntaxHighlighter
                style={atomDark as any}
                language={language}
                PreTag="div"
                customStyle={{
                  margin: 0,
                  padding: '12px 14px',
                  background: 'transparent',
                  fontSize: '12.5px',
                  lineHeight: '20px',
                  overflowX: 'auto',
                }}
                {...props}
              >
                {codeContent}
              </SyntaxHighlighter>
            </div>
          )
        }

        return (
          <code className={className} {...props}>
            {children}
          </code>
        )
      },
      li: ({ children, ...props }: any) => {
        const childArray = Array.isArray(children) ? children : [children]
        const isFakeHeading =
          childArray.length === 1 &&
          childArray[0] &&
          typeof childArray[0] === 'object' &&
          (childArray[0] as any).type === 'strong'
        if (isFakeHeading) {
          return <div className="fake-heading">{children}</div>
        }
        return <li {...props}>{children}</li>
      },
      table: ({ children, ...props }: any) => (
        <div className="table-wrap">
          <table {...props}>{children}</table>
        </div>
      ),
    }),
    [show],
  )

  return (
    <>
      <div className={`markdown-body${compact ? ' compact' : ''}`}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={components}
        >
          {shortContent || ''}
        </ReactMarkdown>
      </div>
      {zoomSrc &&
        createPortal(
          <div
            className="image-viewer"
            onClick={() => setZoomSrc(null)}
            role="dialog"
            aria-modal="true"
            aria-label="图片预览"
          >
            <img src={zoomSrc} alt="" onClick={e => e.stopPropagation()} />
            <button
              type="button"
              className="icon-btn viewer-close"
              aria-label="关闭图片预览"
              onClick={() => setZoomSrc(null)}
            >
              <Icon name="close" />
            </button>
          </div>,
          document.body,
        )}
    </>
  )
}

export default memo(MarkdownContent)
