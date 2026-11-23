// ============================================
// Unit Tests — news article body never renders editor HTML as HTML
// ============================================
// quill 2.0.3 (via react-quill-new) has an unpatched XSS in its HTML export
// (GHSA-v3m3-f69x-jf25). TERENCE is not exposed because the public article page
// reduces stored HTML to text and React escapes it. These tests pin that down:
// if someone switches ArticleBody to dangerouslySetInnerHTML (or similar), the
// payloads below would reach the page as live markup and these tests fail.

import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ArticleBody, htmlToText } from '@/src/fe/features/news/ArticleBody'

const render = (content: string) => renderToStaticMarkup(createElement(ArticleBody, { content }))

// Only these tags may appear in the output: ArticleBody's own wrapper and paragraphs.
const tagsIn = (html: string) => [...html.matchAll(/<\/?([a-z][a-z0-9]*)\b/gi)].map((m) => m[1].toLowerCase())

const PAYLOADS = [
  '<p>Tin hay</p><script>alert(1)</script>',
  '<p><img src=x onerror="alert(1)">ảnh</p>',
  '<p><a href="javascript:alert(1)">bấm</a></p>',
  '<p><svg onload=alert(1)></svg></p>',
  '<iframe src="https://evil.example"></iframe>',
  // Entity-encoded markup decodes to "<script>" text — must still be inert.
  '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
  '<p>&lt;img src=x onerror=alert(1)&gt;</p>',
]

describe('ArticleBody (news page) — editor HTML is rendered as text', () => {
  for (const payload of PAYLOADS) {
    it(`renders no live markup for: ${payload}`, () => {
      const html = render(payload)
      // A payload with no text leaves an empty wrapper — also fine.
      for (const tag of tagsIn(html)) expect(['div', 'p']).toContain(tag)
      // Event handlers / URL schemes may only appear as escaped text, never as attributes.
      expect(html).not.toMatch(/<[^>]*\son[a-z]+\s*=/i)
      expect(html).not.toMatch(/<[^>]*(href|src)\s*=\s*["']?\s*javascript:/i)
    })
  }

  it('shows decoded entities to the reader as escaped text', () => {
    const html = render('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('keeps the normal editorial layout: one <p> per editor block', () => {
    const html = render('<p>Đoạn một.</p><p>Đoạn <strong>hai</strong>.</p><p>Dòng 1<br>Dòng 2</p>')
    expect(tagsIn(html).filter((t) => t === 'p').length / 2).toBe(3)
    expect(html).toContain('Đoạn hai.')
    expect(html).not.toContain('<strong')
  })

  it('leaves plain text (AI-written posts) untouched', () => {
    expect(htmlToText('Đoạn một.\n\nĐoạn hai & ba.')).toBe('Đoạn một.\n\nĐoạn hai & ba.')
  })
})
