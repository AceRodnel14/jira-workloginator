import { useSyncExternalStore } from 'react'

export const MAX_ICON_BYTES = 32 * 1024
export const CACHE_KEY = 'app.icon'

const DATA_URL_PREFIX = 'data:image/svg+xml;base64,'
const MAX_DATA_URL_LENGTH = 64 * 1024
const SVG_NS = 'http://www.w3.org/2000/svg'
const DISALLOWED_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
])
const NUMERIC_DIM = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/i
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

const encoder = new TextEncoder()

function childElements(el: Element): Element[] {
  const out: Element[] = []
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 1) out.push(node as Element)
  }
  return out
}

function hasParserError(el: Element): boolean {
  if (el.localName.toLowerCase() === 'parsererror') return true
  for (const child of childElements(el)) {
    if (hasParserError(child)) return true
  }
  return false
}

function sanitizeElement(el: Element): void {
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase()
    const local = attr.localName.toLowerCase()
    if (name.startsWith('on') || local.startsWith('on')) {
      el.removeAttributeNode(attr)
      continue
    }
    if (name === 'href' || name === 'xlink:href' || local === 'href') {
      if (!attr.value.trim().startsWith('#')) {
        el.removeAttributeNode(attr)
      }
    }
  }
  for (const child of childElements(el)) {
    if (DISALLOWED_ELEMENTS.has(child.localName.toLowerCase())) {
      child.parentNode?.removeChild(child)
    } else {
      sanitizeElement(child)
    }
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Validate and sanitize raw SVG markup and encode it as a base64 SVG data URL. */
export function sanitizeSvgToDataUrl(svgText: string): string {
  if (svgText.trim() === '') {
    throw new Error('The SVG file is empty.')
  }
  if (encoder.encode(svgText).byteLength > MAX_ICON_BYTES) {
    throw new Error('The SVG file is larger than 32 KB.')
  }

  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || hasParserError(root)) {
    throw new Error('The SVG file could not be parsed.')
  }
  if (root.localName.toLowerCase() !== 'svg') {
    throw new Error('The file is not a valid SVG image.')
  }

  sanitizeElement(root)

  if (root.getAttribute('xmlns') !== SVG_NS) {
    root.setAttribute('xmlns', SVG_NS)
  }

  if (!root.getAttribute('viewBox')) {
    const wMatch = NUMERIC_DIM.exec(root.getAttribute('width') ?? '')
    const hMatch = NUMERIC_DIM.exec(root.getAttribute('height') ?? '')
    if (wMatch && hMatch) {
      const w = Number(wMatch[1])
      const h = Number(hMatch[1])
      if (w > 0 && h > 0) {
        root.setAttribute('viewBox', `0 0 ${w} ${h}`)
      }
    }
  }

  const serialized = new XMLSerializer().serializeToString(root)
  const bytes = encoder.encode(serialized)
  if (bytes.byteLength > MAX_ICON_BYTES) {
    throw new Error('The SVG file is larger than 32 KB.')
  }

  return DATA_URL_PREFIX + bytesToBase64(bytes)
}

export function isValidIconDataUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false
  if (!v.startsWith(DATA_URL_PREFIX)) return false
  if (v.length <= DATA_URL_PREFIX.length || v.length > MAX_DATA_URL_LENGTH) return false
  return BASE64_RE.test(v.slice(DATA_URL_PREFIX.length))
}

type Favicon = { href: string; type: string }

const DEFAULT_FAVICON: Favicon = { href: '/favicon.svg', type: 'image/svg+xml' }

let currentIcon: string | null = null
let defaultFavicon: Favicon = { ...DEFAULT_FAVICON }
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function applyFavicon(): void {
  if (typeof document === 'undefined') return
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) return
  if (currentIcon !== null) {
    link.type = 'image/svg+xml'
    link.href = currentIcon
  } else {
    link.type = defaultFavicon.type
    link.href = defaultFavicon.href
  }
}

export function setDefaultFavicon(href: string, type = 'image/svg+xml'): void {
  defaultFavicon = { href, type }
  applyFavicon()
}

export function subscribeIcon(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getIcon(): string | null {
  return currentIcon
}

export function setIcon(dataUrl: string | null): void {
  if (dataUrl !== null && !isValidIconDataUrl(dataUrl)) {
    throw new Error('Invalid icon data URL.')
  }
  currentIcon = dataUrl
  try {
    if (dataUrl === null) localStorage.removeItem(CACHE_KEY)
    else localStorage.setItem(CACHE_KEY, dataUrl)
  } catch {
    /* storage unavailable: icon applies for this session only */
  }
  applyFavicon()
  notify()
}

export function applyCachedIcon(): void {
  let next: string | null = null
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (isValidIconDataUrl(raw)) next = raw
  } catch {
    /* ignore */
  }
  currentIcon = next
  applyFavicon()
  notify()
}

export function useAppIcon(): string | null {
  return useSyncExternalStore(subscribeIcon, getIcon, getIcon)
}
