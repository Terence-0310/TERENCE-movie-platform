// ============================================
// News article body — renders editor HTML as plain text
// ============================================
// Security: posts written in the dashboard's rich-text editor (react-quill-new
// → quill) are stored as HTML. quill 2.0.3 has an unpatched XSS in its HTML
// export (GHSA-v3m3-f69x-jf25), so that HTML must never be rendered as HTML.
// It is reduced to text here and React escapes the text. Do not switch this to
// dangerouslySetInnerHTML without a server-side sanitizer
// (tests/unit/news-article-body.test.ts guards this).

// Turn block tags into blank-line paragraph breaks and drop the rest so readers
// never see raw markup (React still escapes the resulting text).
export function htmlToText(content: string): string {
  if (!/<[a-z][\s\S]*>/i.test(content)) return content
  return content
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

// Render the article body. Paragraphs are split on blank lines so the AI
// writer's 3-4 paragraph layout reads as a proper editorial piece.
export function ArticleBody({ content }: { content: string }) {
  const paragraphs = htmlToText(content)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  return (
    <div className="article-body space-y-5 text-base md:text-[17px] leading-[1.8] text-white/85">
      {paragraphs.map((para, i) => (
        <p key={i} className={i === 0 ? 'first-letter:text-4xl first-letter:font-extrabold first-letter:mr-1 first-letter:float-left first-letter:leading-[1] first-letter:text-primary' : ''}>
          {para}
        </p>
      ))}
    </div>
  )
}
