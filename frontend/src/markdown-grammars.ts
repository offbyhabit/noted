import { createCssVariablesTheme, createHighlighterCore, getTokenStyleObject } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import type { CodeLanguage } from './markdown-code'

const grammars = {
  go: () => import('@shikijs/langs/go'),
  javascript: () => import('@shikijs/langs/javascript'),
  typescript: () => import('@shikijs/langs/typescript'),
  python: () => import('@shikijs/langs/python'),
  rust: () => import('@shikijs/langs/rust'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  java: () => import('@shikijs/langs/java'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  sql: () => import('@shikijs/langs/sql'),
  html: () => import('@shikijs/langs/html'),
  css: () => import('@shikijs/langs/css'),
  json: () => import('@shikijs/langs/json'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  xml: () => import('@shikijs/langs/xml'),
  docker: () => import('@shikijs/langs/docker'),
  markdown: () => import('@shikijs/langs/markdown'),
} satisfies Record<CodeLanguage, () => Promise<unknown>>

const theme = createCssVariablesTheme({ name: 'noted', variablePrefix: '--syntax-' })
const highlighter = createHighlighterCore({
  langs: [],
  themes: [theme],
  engine: createJavaScriptRegexEngine({ forgiving: true }),
})
const loaded = new Map<CodeLanguage, Promise<void>>()

export interface SyntaxToken {
  content: string
  className?: string
}

export async function tokenize(source: string, language: CodeLanguage): Promise<SyntaxToken[][]> {
  const core = await highlighter
  let loading = loaded.get(language)
  if (!loading) {
    loading = grammars[language]().then(module => core.loadLanguage(module.default))
    loaded.set(language, loading)
  }
  await loading
  return core.codeToTokens(source, { lang: language, theme: 'noted' }).tokens.map(line => line.map(token => {
    const kind = /^var\(--syntax-token-([a-z-]+)\)$/.exec(token.color ?? '')?.[1]
    const styles = getTokenStyleObject(token)
    const classes = [
      kind && 'syntax-' + kind,
      styles['font-weight'] === 'bold' && 'syntax-strong',
      styles['font-style'] === 'italic' && 'syntax-emphasis',
      styles['text-decoration']?.includes('underline') && 'syntax-underline',
      styles['text-decoration']?.includes('line-through') && 'syntax-strike',
    ].filter(Boolean)
    return { content: token.content, className: classes.join(' ') || undefined }
  }))
}
