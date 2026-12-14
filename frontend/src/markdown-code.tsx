import { Fragment, memo, useEffect, useRef, useState } from 'react'
import { Check, Copy, ListOrdered } from 'lucide-react'
import type { SyntaxToken } from './markdown-grammars'

export const codeLanguages = [
  ['go', 'Go'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'],
  ['python', 'Python'], ['rust', 'Rust'], ['c', 'C'], ['cpp', 'C++'], ['java', 'Java'],
  ['shellscript', 'Bash'], ['sql', 'SQL'], ['html', 'HTML'], ['css', 'CSS'],
  ['json', 'JSON'], ['yaml', 'YAML'], ['toml', 'TOML'], ['xml', 'XML'],
  ['docker', 'Dockerfile'], ['markdown', 'Markdown'],
] as const

export type CodeLanguage = (typeof codeLanguages)[number][0]

const aliases = new Map([
  ['js', 'javascript'], ['ts', 'typescript'], ['py', 'python'], ['rs', 'rust'],
  ['c++', 'cpp'], ['h', 'c'], ['bash', 'shellscript'], ['sh', 'shellscript'],
  ['shell', 'shellscript'], ['zsh', 'shellscript'], ['yml', 'yaml'],
  ['dockerfile', 'docker'], ['md', 'markdown'],
])

function languageFor(info: string) {
  const id = info.toLowerCase()
  return codeLanguages.find(([language]) => language === (aliases.get(id) ?? id))
}

export const CodeBlock = memo(function CodeBlock({ source, info }: { source: string; info: string }) {
  const [highlighted, setHighlighted] = useState<{ source: string; info: string; lines: SyntaxToken[][] }>()
  const [lineNumbers, setLineNumbers] = useState(false)
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle')
  const block = useRef<HTMLDivElement>(null)
  const language = languageFor(info)

  useEffect(() => {
    const id = language?.[0]
    if (!id || source.length > 32_768 || !block.current) return
    let active = true
    function load() {
      if (!id) return
      void import('./markdown-grammars').then(module => module.tokenize(source, id))
        .then(lines => { if (active) setHighlighted({ source, info, lines }) })
        .catch(() => {})
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        load()
      }
    }, { rootMargin: '240px' })
    observer.observe(block.current)
    return () => { active = false; observer.disconnect() }
  }, [source, info, language])

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(source)
      setCopy('done')
    } catch {
      setCopy('failed')
    }
  }

  const tokens = highlighted?.source === source && highlighted.info === info ? highlighted.lines : null
  const lines: SyntaxToken[][] | null = tokens ?? (lineNumbers ? source.split('\n').map(content => [{ content }]) : null)
  return <div className="code-block" ref={block}>
    <header className="code-bar">
      <span>{language?.[1] ?? (info || 'Plain text')}</span>
      <div>
        <button type="button" className="icon-btn" aria-pressed={lineNumbers} aria-label="Line numbers" title="Line numbers" onClick={() => setLineNumbers(!lineNumbers)}>
          <ListOrdered size={15} />
        </button>
        <button type="button" className="icon-btn" aria-label="Copy code" title="Copy code" onClick={() => void copyCode()}>
          {copy === 'done' ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>
    </header>
    {copy !== 'idle' && <span className="sr-only" role="status">{copy === 'done' ? 'Code copied.' : 'Clipboard unavailable. Select and copy the code.'}</span>}
    <pre tabIndex={0}><code className={lineNumbers ? 'numbered-code' : undefined}>
      {lines ? lines.map((line, index) => <Fragment key={index}>{index > 0 && '\n'}<span className="code-line">{line.map((token, tokenIndex) =>
        token.className ? <span key={tokenIndex} className={token.className}>{token.content}</span> : token.content
      )}</span></Fragment>) : source}
    </code></pre>
  </div>
})
