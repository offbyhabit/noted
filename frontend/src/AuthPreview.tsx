import { FileText, FolderClosed } from 'lucide-react'
import { Surface } from './appearance'
import { Markdown } from './Markdown'
import { defaults } from './model'
import { samples } from './sample'

export function AuthPreview() {
  const sample = samples[0].data
  return <Surface appearance={{ ...defaults, theme: 'dark' }} className="auth-art">
    <div className="auth-art-inner">
      <div className="auth-document">
        <header><FolderClosed size={16} /> Engineering <span>/</span> Architecture</header>
        <section>
          <span className="nav-icon" data-tone="blue"><FileText size={17} /></span>
          <h2>{sample.title}</h2>
          <Markdown value={sample.body.split('\n\nSee')[0]} />
        </section>
      </div>
    </div>
  </Surface>
}
