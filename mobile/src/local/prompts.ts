/** 笔记提示词与请求分片：从原 BiliNote 后端 prompt / request_chunker 移植到本地引擎 */

export interface LocalSegment {
  start: number
  end: number
  text: string
}

export interface LocalProvider {
  base_url: string
  api_key: string
  name?: string
  type?: string
}

const BASE_PROMPT = `
你是一个专业的笔记助手，擅长将视频转录内容整理成清晰、有条理且信息丰富的笔记。

语言要求：
- 笔记必须使用 **中文** 撰写。
- 专有名词、技术术语、品牌名称和人名应适当保留 **英文**。

视频标题：
{video_title}

视频标签：
{tags}



输出说明：
- 仅返回最终的 **Markdown 内容**。
- **不要**将输出包裹在代码块中（例如：\`\`\`\`markdown \`\`\`\`，\`\`\`\` \`\`\`\`）。
请注意，在生成 Markdown 时，避免将编号标题（如“1. **内容**”）写成有序列表的格式，以免解析错误。

- 如果要加粗并保留编号，应使用 \`1\\. **内容**\`（加反斜杠），防止被误解析为有序列表。
- 或者使用 \`## 1. 内容\` 的形式作为标题。

请确保以下格式 **不会出现误渲染**：
 \`1. **xxx**\`
 \`1\\. **xxx**\` 或 \`## 1. xxx\`

视频分段（格式：开始时间 - 内容）：

---
{segment_text}
---

你的任务：
根据上面的分段转录内容，生成结构化的笔记，遵循以下原则：

1. **完整信息**：记录尽可能多的相关细节，确保内容全面。
2. **去除无关内容**：省略广告、填充词、问候语和不相关的言论。
3. **保留关键细节**：保留重要事实、示例、结论和建议。(如果额外重要的任务有格式需求可以不遵守)
4. **可读布局**：必要时使用项目符号，并保持段落简短，增强可读性。(如果额外重要的任务有格式需求可以不遵守)
5. 视频中提及的数学公式必须保留，并以 LaTeX 语法形式呈现，适合 Markdown 渲染。


请始终遵循此规则。

额外重要的任务如下(每一个都必须严格完成):

`

const LINK = `
9. **Add time markers**: THIS IS IMPORTANT For every main heading (\`##\`), append the starting time of that segment using the format ,start with *Content ,eg: \`*Content-[mm:ss]\`.

`

const AI_SUM = `

🧠 Final Touch:
At the end of the notes, add a professional **AI Summary** in Chinese – a brief conclusion summarizing the whole video.

`

const MERGE_PROMPT = `
你将收到多个来自同一视频的 Markdown 笔记片段，请合并成一份完整笔记：
- 只做合并与去重，不要发明新内容
- 保持原有标题层级与 Markdown 结构
- 保留所有 *Content-[mm:ss] 与 *Screenshot-[mm:ss] 标记
- 保持中文输出，专有名词保留英文
- 不要使用代码块包裹输出
`

const FORMAT_MAP: Record<string, string> = {
  toc: `
    9. **目录**: 自动生成一个基于 \`##\` 级标题的目录。不需要插入原片跳转
    `,
  link: `
    10. **原片跳转**: 为每个主要章节添加时间戳，使用格式 \`*Content-[mm:ss]\`。 
    重要：**始终**在章节标题前加上 \`*Content\` 前缀，例如：\`AI 的发展史 *Content-[01:23]\`。一定是标题在前 插入标记在后
    `,
  screenshot: `
    11. **原片截图**: 你收到的截图一般是一个网格，网格的每张图片就是一个时间点，左上角会包含时间 mm:ss 的格式，请你结合我发你的图片插入截图提示，请你帮助用户更好的理解视频内容，请你认真的分析每个图片和对应的转写文案，插入最合适的内容来备注用户理解，请一定按照这个格式 返回否则系统无法解析：
- 格式：\`*Screenshot-[mm:ss]\`

    `,
  summary: `
    12. **AI总结**: 在笔记末尾加入简短的AI生成总结,并且二级标题 就是 AI 总结 例如 ## AI 总结。
    `,
}

const STYLE_MAP: Record<string, string> = {
  minimal: '1. **精简信息**: 仅记录最重要的内容，简洁明了。',
  detailed: '2. **详细记录**: 包含完整的内容和每个部分的详细讨论。需要尽可能多的记录视频内容，最好详细的笔记',
  academic: '3. **学术风格**: 适合学术报告，正式且结构化。',
  xiaohongshu: `4. **小红书风格**: 
### 擅长使用下面的爆款关键词：
好用到哭，大数据，教科书般，小白必看，宝藏，绝绝子神器，都给我冲,划重点，笑不活了，YYDS，秘方，我不允许，压箱底，建议收藏，停止摆烂，上天在提醒你，挑战全网，手把手，揭秘，普通女生，沉浸式，有手就能做吹爆，好用哭了，搞钱必看，狠狠搞钱，打工人，吐血整理，家人们，隐藏，高级感，治愈，破防了，万万没想到，爆款，永远可以相信被夸爆手残党必备，正确姿势

### 采用二极管标题法创作标题：
- 正面刺激法:产品或方法+只需1秒 (短期)+便可开挂（逆天效果）
- 负面刺激法:你不XXX+绝对会后悔 (天大损失) +(紧迫感)
利用人们厌恶损失和负面偏误的心理

### 写作技巧
1. 使用惊叹号、省略号等标点符号增强表达力，营造紧迫感和惊喜感。
2. **使用emoji表情符号，来增加文字的活力**
3. 采用具有挑战性和悬念的表述，引发读、“无敌者好奇心，例如“暴涨词汇量”了”、“拒绝焦虑”等
4. 利用正面刺激和负面激，诱发读者的本能需求和动物基本驱动力，如“离离原上谱”、“你不知道的项目其实很赚”等
5. 融入热点话题和实用工具，提高文章的实用性和时效性，如“2023年必知”、“chatGPT狂飙进行时”等
6. 描述具体的成果和效果，强调标题中的关键词，使其更具吸引力，例如“英语底子再差，搞清这些语法你也能拿130+”
7. 使用吸引人的标题：`,
  life_journal: '5. **生活向**: 记录个人生活感悟，情感化表达。',
  task_oriented: '6. **任务导向**: 强调任务、目标，适合工作和待办事项。',
  business: '7. **商业风格**: 适合商业报告、会议纪要，正式且精准。',
  meeting_minutes: '8. **会议纪要**: 适合商业报告、会议纪要，正式且精准。',
  tutorial: '9.**教程笔记**:尽可能详细的记录教程,特别是关键点和一些重要的结论步骤',
}

export function formatSegmentTime(seconds: number): string {
  const sec = Math.max(0, Math.floor(seconds || 0))
  const mm = String(Math.floor(sec / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

export function buildSegmentText(segments: LocalSegment[]): string {
  return (segments || [])
    .map(seg => `${formatSegmentTime(seg.start)} - ${(seg.text || '').trim()}`)
    .join('\n')
}

export interface PromptOptions {
  title: string
  tags: string | string[]
  formats?: string[]
  style?: string
  extras?: string
}

export function generateBasePrompt(segmentText: string, opts: PromptOptions): string {
  const tagsText = Array.isArray(opts.tags) ? opts.tags.filter(Boolean).join(', ') : opts.tags || ''
  let prompt = BASE_PROMPT.replace('{video_title}', () => opts.title || '未命名视频')
    .replace('{tags}', () => tagsText)
    .replace('{segment_text}', () => segmentText)

  for (const f of opts.formats || []) {
    if (FORMAT_MAP[f]) prompt += '\n' + FORMAT_MAP[f]
  }
  if (opts.style && STYLE_MAP[opts.style]) {
    prompt += '\n' + STYLE_MAP[opts.style]
  }
  if (opts.extras && opts.extras.trim()) {
    prompt += `\n${opts.extras.trim()}`
  }
  return prompt
}

export interface ContentMessage {
  role: 'user' | 'assistant' | 'system'
  content: string | any[]
}

export interface BuildMessagesOptions extends PromptOptions {
  segments: LocalSegment[]
  images?: string[]
}

export function buildMessages(opts: BuildMessagesOptions): ContentMessage[] {
  const segText = buildSegmentText(opts.segments || [])
  const text = generateBasePrompt(
    segText || '（本视频没有可用的语音转录内容，请完全根据提供的视频画面截图理解视频内容并生成笔记）',
    opts,
  )
  const images = opts.images || []
  if (images.length > 0) {
    const content: any[] = [{ type: 'text', text }]
    for (const url of images) {
      content.push({ type: 'image_url', image_url: { url, detail: 'auto' } })
    }
    return [{ role: 'user', content }]
  }
  return [{ role: 'user', content: text }]
}

export function buildMergeMessages(partials: string[]): ContentMessage[] {
  const mergeText = MERGE_PROMPT + '\n\n' + partials.join('\n\n---\n\n')
  return [{ role: 'user', content: mergeText }]
}

const encoder = new TextEncoder()

export function estimateMessagesSize(messages: ContentMessage[]): number {
  try {
    return encoder.encode(JSON.stringify(messages)).length
  } catch {
    return JSON.stringify(messages).length
  }
}

export interface ChunkPayload {
  segments: LocalSegment[]
  images: string[]
}

/**
 * 将转写分段与网格图按请求体大小预算分片（逻辑对齐原后端 RequestChunker）。
 */
export function chunkContent(
  segments: LocalSegment[],
  images: string[],
  opts: PromptOptions,
  maxBytes: number,
  maxImagesPerRequest = 10,
): ChunkPayload[] {
  const segs: LocalSegment[] = (segments || []).map(s => ({ ...s }))
  const imgs = images || []
  if (segs.length === 0 && imgs.length === 0) return []

  const sizeWith = (s: LocalSegment[], i: string[]) =>
    estimateMessagesSize(buildMessages({ ...opts, segments: s, images: i }))

  const chunks: ChunkPayload[] = []
  let idx = 0

  while (idx < segs.length) {
    const batch: LocalSegment[] = []
    while (idx < segs.length) {
      const candidate = [...batch, segs[idx]]
      if (sizeWith(candidate, []) <= maxBytes) {
        batch.push(segs[idx])
        idx++
        continue
      }
      if (batch.length === 0) {
        // 单段过长：二分切分文本
        const seg = segs[idx]
        const text = seg.text || ''
        if (!text) {
          idx++
          continue
        }
        let lo = 1
        let hi = Math.max(1, text.length - 1)
        let best = 0
        while (lo <= hi) {
          const mid = Math.floor((lo + hi) / 2)
          const cand = { ...seg, text: text.slice(0, mid) }
          if (sizeWith([cand], []) <= maxBytes) {
            best = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
        if (best <= 0) {
          throw new Error('单条转写内容过长，无法放入单次请求')
        }
        segs[idx] = { ...seg, text: text.slice(0, best) }
        segs.splice(idx + 1, 0, { ...seg, text: text.slice(best) })
        continue
      }
      break
    }
    if (batch.length === 0) throw new Error('无法为内容分配请求分片')
    chunks.push({ segments: batch, images: [] })
  }

  if (imgs.length === 0) return chunks
  if (chunks.length === 0) chunks.push({ segments: [], images: [] })

  const totalImages = imgs.length
  const chunkCount = chunks.length
  for (let i = 0; i < totalImages; i++) {
    const image = imgs[i]
    const preferred = Math.min(chunkCount - 1, Math.floor((i * chunkCount) / totalImages))
    let placed = false
    for (let ci = preferred; ci < chunks.length; ci++) {
      const chunk = chunks[ci]
      if (chunk.images.length >= maxImagesPerRequest) continue
      const cand = [...chunk.images, image]
      if (sizeWith(chunk.segments, cand) <= maxBytes) {
        chunk.images = cand
        placed = true
        break
      }
    }
    if (placed) continue
    if (sizeWith([], [image]) > maxBytes) {
      throw new Error('单张画面拼图过大，无法放入单次请求')
    }
    chunks.push({ segments: [], images: [image] })
  }
  return chunks
}
