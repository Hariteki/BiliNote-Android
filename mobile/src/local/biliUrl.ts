const BV_RE = /BV[0-9A-Za-z]{10}/i
const AV_RE = /av(\d+)/i

/** 把用户输的各种东西（链接、短链、分享文案、BV 号、av 号）整理成 B 站视频链接，认不出来就原样返回 */
export function normalizeBiliInput(raw: string): string {
  const text = (raw || '').trim()
  if (!text) return ''

  const urlMatch = text.match(/https?:\/\/[^\s，,。；;、"'<>]+/i)
  if (urlMatch) {
    let url = urlMatch[0].replace(/[)\]}】）]+$/g, '')
    const bv = text.match(BV_RE)
    // 分享文案里是短链，但文字里写了 p= 分P号，就把分P号补到短链上
    const p = text.match(/[?&]p=(\d+)/)
    if (!url.includes('bilibili.com/video/') && bv && /b23\.tv/i.test(url)) {
      const extra = p ? `?p=${p[1]}` : ''
      // 短链原样交给安卓端去跳转，自己拼长链接容易丢参数
      return url + (p && !url.includes('p=') ? extra : '')
    }
    if (/bilibili\.com\/video\//i.test(url) && p && !/[?&]p=/.test(url)) {
      url += (url.includes('?') ? '&' : '?') + `p=${p[1]}`
    }
    return url
  }

  const bv = text.match(BV_RE)
  if (bv) {
    const p = text.match(/[?&]p=(\d+)/)
    return `https://www.bilibili.com/video/${bv[0]}${p ? `?p=${p[1]}` : ''}`
  }
  const av = text.match(AV_RE)
  if (av) {
    return `https://www.bilibili.com/video/av${av[1]}`
  }
  return text
}

export function isLikelyBiliInput(raw: string): boolean {
  const text = (raw || '').trim()
  if (!text) return false
  if (BV_RE.test(text) || AV_RE.test(text)) return true
  if (/bilibili\.com|b23\.tv|bili2233\.cn/i.test(text)) return true
  return false
}
