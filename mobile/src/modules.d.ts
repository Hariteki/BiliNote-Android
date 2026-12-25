declare global {
  namespace JSX {
    type Element = import('react').ReactElement
    interface IntrinsicElements {
      [elemName: string]: any
    }
  }
}

declare module 'remark-gfm' {
  const plugin: any
  export default plugin
}

declare module 'remark-math' {
  const plugin: any
  export default plugin
}

declare module 'rehype-katex' {
  const plugin: any
  export default plugin
}

declare module 'rehype-slug' {
  const plugin: any
  export default plugin
}

declare module 'pinyin-match' {
  const PinyinMatch: {
    match: (text: string, keyword: string) => any
  }
  export default PinyinMatch
}

declare module 'react-syntax-highlighter/dist/esm/styles/prism' {
  export const atomDark: any
}

declare module 'react-syntax-highlighter' {
  export const Prism: any
}
