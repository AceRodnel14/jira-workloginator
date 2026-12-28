import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  applyCachedIcon,
  CACHE_KEY,
  getIcon,
  isValidIconDataUrl,
  MAX_ICON_BYTES,
  sanitizeSvgToDataUrl,
  setDefaultFavicon,
  setIcon,
  subscribeIcon,
  useAppIcon,
} from './icon'

type FakeAttr = { name: string; localName: string; value: string; namespaceURI: string | null }
type FakeNode = FakeElement | FakeText
type FakeText = { nodeType: 3; data: string; parentNode: FakeElement | null }

class FakeElement {
  readonly nodeType = 1
  readonly tagName: string
  readonly localName: string
  readonly attributes: FakeAttr[] = []
  readonly childNodes: FakeNode[] = []
  parentNode: FakeElement | null = null

  constructor(tagName: string) {
    this.tagName = tagName
    const colon = tagName.indexOf(':')
    this.localName = colon >= 0 ? tagName.slice(colon + 1) : tagName
  }

  getAttribute(name: string): string | null {
    return this.attributes.find((a) => a.name === name)?.value ?? null
  }

  setAttribute(name: string, value: string): void {
    const existing = this.attributes.find((a) => a.name === name)
    if (existing) {
      existing.value = value
      return
    }
    const colon = name.indexOf(':')
    const localName = colon >= 0 ? name.slice(colon + 1) : name
    this.attributes.push({ name, localName, value, namespaceURI: colon >= 0 ? 'urn:ns' : null })
  }

  removeAttributeNode(attr: FakeAttr): void {
    const idx = this.attributes.indexOf(attr)
    if (idx >= 0) this.attributes.splice(idx, 1)
  }

  appendChild(node: FakeNode): void {
    node.parentNode = this
    this.childNodes.push(node)
  }

  removeChild(node: FakeNode): void {
    const idx = this.childNodes.indexOf(node)
    if (idx >= 0) {
      this.childNodes.splice(idx, 1)
      node.parentNode = null
    }
  }
}

function parserErrorDoc(): { documentElement: FakeElement } {
  const err = new FakeElement('parsererror')
  return { documentElement: err }
}

/** Minimal XML parser sufficient to exercise DOMParser + XMLSerializer sanitization in Node tests. */
function parseXml(input: string): { documentElement: FakeElement | null } {
  let i = 0
  const n = input.length
  const stack: FakeElement[] = []
  let root: FakeElement | null = null

  const skipWs = () => {
    while (i < n && /\s/.test(input[i])) i += 1
  }

  while (i < n) {
    if (input[i] === '<') {
      if (input.startsWith('<?', i)) {
        const end = input.indexOf('?>', i + 2)
        if (end < 0) return parserErrorDoc()
        i = end + 2
      } else if (input.startsWith('<!--', i)) {
        const end = input.indexOf('-->', i + 4)
        if (end < 0) return parserErrorDoc()
        i = end + 3
      } else if (input.startsWith('<!', i)) {
        const end = input.indexOf('>', i + 2)
        if (end < 0) return parserErrorDoc()
        i = end + 1
      } else if (input.startsWith('</', i)) {
        i += 2
        const start = i
        while (i < n && /[^\s>]/.test(input[i])) i += 1
        const closeName = input.slice(start, i)
        skipWs()
        if (input[i] !== '>') return parserErrorDoc()
        i += 1
        const top = stack.pop()
        if (!top || top.tagName !== closeName) return parserErrorDoc()
      } else {
        i += 1
        const nameStart = i
        while (i < n && /[^\s/>]/.test(input[i])) i += 1
        const tagName = input.slice(nameStart, i)
        if (!tagName || !/^[A-Za-z_][\w:.-]*$/.test(tagName)) return parserErrorDoc()
        const el = new FakeElement(tagName)

        while (i < n) {
          skipWs()
          if (input[i] === '>' || input.startsWith('/>', i)) break
          const attrStart = i
          while (i < n && /[^\s=/>]/.test(input[i])) i += 1
          const attrName = input.slice(attrStart, i)
          if (!attrName) return parserErrorDoc()
          skipWs()
          if (input[i] !== '=') return parserErrorDoc()
          i += 1
          skipWs()
          const quote = input[i]
          if (quote !== '"' && quote !== "'") return parserErrorDoc()
          i += 1
          const valStart = i
          while (i < n && input[i] !== quote) i += 1
          if (i >= n) return parserErrorDoc()
          el.setAttribute(attrName, input.slice(valStart, i))
          i += 1
        }

        let selfClosing = false
        if (input.startsWith('/>', i)) {
          selfClosing = true
          i += 2
        } else if (input[i] === '>') {
          i += 1
        } else {
          return parserErrorDoc()
        }

        if (stack.length > 0) {
          stack[stack.length - 1].appendChild(el)
        } else {
          if (root) return parserErrorDoc()
          root = el
        }
        if (!selfClosing) stack.push(el)
      }
    } else {
      const start = i
      while (i < n && input[i] !== '<') i += 1
      const text = input.slice(start, i)
      if (stack.length > 0) {
        stack[stack.length - 1].appendChild({ nodeType: 3, data: text, parentNode: null })
      } else if (text.trim() !== '') {
        return parserErrorDoc()
      }
    }
  }

  if (stack.length > 0 || !root) return parserErrorDoc()
  return { documentElement: root }
}

function serializeXml(node: FakeNode): string {
  if (node.nodeType === 3) return node.data
  const attrs = node.attributes.map((a) => ` ${a.name}="${a.value.replace(/"/g, '&quot;')}"`).join('')
  if (node.childNodes.length === 0) return `<${node.tagName}${attrs}/>`
  return `<${node.tagName}${attrs}>${node.childNodes.map(serializeXml).join('')}</${node.tagName}>`
}

function decodeDataUrl(url: string): string {
  const b64 = url.slice('data:image/svg+xml;base64,'.length)
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function fakeStorage(init: Record<string, string> = {}) {
  const data = { ...init }
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void delete data[k],
  })
  return data
}

function fakeDocument() {
  const link = { type: 'image/svg+xml', href: '/favicon.svg' }
  vi.stubGlobal('document', {
    querySelector: (sel: string) => (sel === 'link[rel="icon"]' ? link : null),
  })
  return link
}

beforeEach(() => {
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString(str: string) {
        return parseXml(str)
      }
    },
  )
  vi.stubGlobal(
    'XMLSerializer',
    class {
      serializeToString(node: FakeNode) {
        return serializeXml(node)
      }
    },
  )
  fakeStorage()
  fakeDocument()
  setDefaultFavicon('/favicon.svg', 'image/svg+xml')
  setIcon(null)
})

afterEach(() => {
  setIcon(null)
  setDefaultFavicon('/favicon.svg', 'image/svg+xml')
  vi.unstubAllGlobals()
})

describe('sanitizeSvgToDataUrl', () => {
  test('sanitizes valid SVG, ensures xmlns, and preserves Unicode', () => {
    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 24 24"><title>🚀 café</title><circle cx="12" cy="12" r="10"/></svg>')
    expect(isValidIconDataUrl(url)).toBe(true)
    const xml = decodeDataUrl(url)
    expect(xml).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(xml).toContain('viewBox="0 0 24 24"')
    expect(xml).toContain('<title>🚀 café</title>')
  })

  test('adds viewBox from numeric width and height when missing', () => {
    const xml = decodeDataUrl(sanitizeSvgToDataUrl('<svg width="48px" height="32"><rect width="48" height="32"/></svg>'))
    expect(xml).toContain('viewBox="0 0 48 32"')
  })

  test('does not add viewBox for non-numeric width or height', () => {
    const xml = decodeDataUrl(sanitizeSvgToDataUrl('<svg width="100%" height="100%"><rect width="10" height="10"/></svg>'))
    expect(xml).not.toContain('viewBox=')
  })

  test('strips disallowed elements anywhere in the tree', () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">',
      '<script>alert(1)</script>',
      '<g><foreignObject><div>hi</div></foreignObject><iframe src="https://evil.example"/></g>',
      '<object data="x"/><embed src="y"/><applet code="z"/><base href="https://evil.example"/>',
      '<rect width="24" height="24"/>',
      '</svg>',
    ].join('')
    const xml = decodeDataUrl(sanitizeSvgToDataUrl(dirty))
    for (const tag of ['script', 'foreignObject', 'iframe', 'object', 'embed', 'applet', 'base']) {
      expect(xml).not.toContain(`<${tag}`)
    }
    expect(xml).toContain('<rect width="24" height="24"/>')
  })

  test('strips event handlers and non-fragment href / xlink:href while keeping internal refs', () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24" onload="alert(1)">',
      '<defs><linearGradient id="grad"/></defs>',
      '<rect ONCLICK="bad()" fill="url(#grad)"/>',
      '<use href="#grad" xlink:href=" #clip "/>',
      '<a href="javascript:alert(1)" xlink:href="https://evil.example/a.svg"><circle r="4"/></a>',
      '</svg>',
    ].join('')
    const xml = decodeDataUrl(sanitizeSvgToDataUrl(dirty))
    expect(xml).not.toContain('onload')
    expect(xml).not.toContain('ONCLICK')
    expect(xml).not.toContain('javascript:')
    expect(xml).not.toContain('https://evil.example')
    expect(xml).toContain('href="#grad"')
    expect(xml).toContain('xlink:href=" #clip "')
  })

  test('rejects empty, oversized, malformed, and non-SVG inputs', () => {
    expect(() => sanitizeSvgToDataUrl('   ')).toThrow(/empty/i)
    expect(() => sanitizeSvgToDataUrl('<svg>' + 'a'.repeat(MAX_ICON_BYTES) + '</svg>')).toThrow(/32 KB/i)
    expect(() => sanitizeSvgToDataUrl('<svg><unclosed></svg>')).toThrow(/parsed/i)
    expect(() => sanitizeSvgToDataUrl('<html><body>hi</body></html>')).toThrow(/valid SVG/i)
  })

  test('rejects when serialized output exceeds 32 KB after adding xmlns/viewBox', () => {
    // Raw input fits within MAX_ICON_BYTES, but adding xmlns + viewBox pushes it over.
    const prefix = '<svg width="24" height="24">'
    const suffix = '</svg>'
    const pad = MAX_ICON_BYTES - prefix.length - suffix.length
    expect(() => sanitizeSvgToDataUrl(prefix + 'a'.repeat(pad) + suffix)).toThrow(/32 KB/i)
  })
})

describe('isValidIconDataUrl', () => {
  test('accepts valid base64 SVG data URLs and rejects bad values', () => {
    const valid = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='
    expect(isValidIconDataUrl(valid)).toBe(true)
    expect(isValidIconDataUrl(null)).toBe(false)
    expect(isValidIconDataUrl(42)).toBe(false)
    expect(isValidIconDataUrl('data:image/png;base64,AAAA')).toBe(false)
    expect(isValidIconDataUrl('data:image/svg+xml;base64,')).toBe(false)
    expect(isValidIconDataUrl('data:image/svg+xml;base64,not valid!')).toBe(false)
    expect(isValidIconDataUrl('data:image/svg+xml;base64,' + 'A'.repeat(65 * 1024))).toBe(false)
  })
})

describe('icon store and favicon sync', () => {
  test('setIcon persists, notifies subscribers, and updates favicon; reset restores default', () => {
    const store = fakeStorage()
    const link = fakeDocument()
    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 10 10"><circle r="5"/></svg>')
    const onChange = vi.fn()
    const unsub = subscribeIcon(onChange)

    setIcon(url)
    expect(getIcon()).toBe(url)
    expect(store[CACHE_KEY]).toBe(url)
    expect(link).toEqual({ type: 'image/svg+xml', href: url })
    expect(onChange).toHaveBeenCalledTimes(1)

    setIcon(null)
    expect(getIcon()).toBeNull()
    expect(store[CACHE_KEY]).toBeUndefined()
    expect(link).toEqual({ type: 'image/svg+xml', href: '/favicon.svg' })
    expect(onChange).toHaveBeenCalledTimes(2)
    unsub()
  })

  test('setDefaultFavicon does not overwrite an active custom icon and is restored on reset', () => {
    const link = fakeDocument()
    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>')

    setIcon(url)
    setDefaultFavicon('/favicon.ico', 'image/x-icon')
    expect(link).toEqual({ type: 'image/svg+xml', href: url })

    setIcon(null)
    expect(link).toEqual({ type: 'image/x-icon', href: '/favicon.ico' })
  })

  test('applyCachedIcon loads valid storage, ignores corrupt values, and handles throwing storage', () => {
    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>')
    const link = fakeDocument()
    fakeStorage({ [CACHE_KEY]: url })

    applyCachedIcon()
    expect(getIcon()).toBe(url)
    expect(link.href).toBe(url)

    fakeStorage({ [CACHE_KEY]: 'javascript:alert(1)' })
    applyCachedIcon()
    expect(getIcon()).toBeNull()
    expect(link.href).toBe('/favicon.svg')

    const boom = () => {
      throw new Error('denied')
    }
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom })
    expect(() => applyCachedIcon()).not.toThrow()
    expect(() => setIcon(url)).not.toThrow()
    expect(getIcon()).toBe(url)
  })

  test('useAppIcon returns current icon in SSR', () => {
    function Probe() {
      return createElement('span', null, useAppIcon() ?? 'default')
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>default</span>')
    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 10 10"/>')
    setIcon(url)
    expect(renderToStaticMarkup(createElement(Probe))).toBe(`<span>${url}</span>`)
  })
})
