/**
 * 长笔记的正文还在渲染时先占个位：
 * 标题块 + 几组正文条，让点开笔记的瞬间就进入正文页面，而不是卡在历史列表里没反应。
 */
export default function NoteSkeleton() {
  return (
    <div className="note-skeleton" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">正在打开笔记…</span>
      <div className="note-skel-group" aria-hidden="true">
        <div className="note-skel-line heading" style={{ width: '44%' }} />
        <div className="note-skel-line" style={{ width: '98%' }} />
        <div className="note-skel-line" style={{ width: '100%' }} />
        <div className="note-skel-line" style={{ width: '88%' }} />
        <div className="note-skel-line" style={{ width: '62%' }} />
      </div>
      <div className="note-skel-group" aria-hidden="true">
        <div className="note-skel-line heading" style={{ width: '36%' }} />
        <div className="note-skel-line" style={{ width: '95%' }} />
        <div className="note-skel-line" style={{ width: '99%' }} />
        <div className="note-skel-line" style={{ width: '91%' }} />
        <div className="note-skel-line" style={{ width: '72%' }} />
      </div>
      <div className="note-skel-group" aria-hidden="true">
        <div className="note-skel-line heading" style={{ width: '40%' }} />
        <div className="note-skel-line" style={{ width: '97%' }} />
        <div className="note-skel-line" style={{ width: '84%' }} />
        <div className="note-skel-line" style={{ width: '58%' }} />
      </div>
    </div>
  )
}
