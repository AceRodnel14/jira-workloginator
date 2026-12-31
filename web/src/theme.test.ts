/// <reference types="node" />
import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'vitest'

import {
  applyTheme,
  COLOR_SWATCHES,
  contrastRatio,
  currentDomainMode,
  currentTheme,
  DEFAULT_PALETTE,
  effectiveMode,
  normalizeTheme,
  paletteFromHex,
  refreshDomainMode,
  setDomainMode,
  type PaletteTokens,
} from './theme'

const HEX6 = /^#[0-9a-f]{6}$/

function assertAccessiblePalette(p: PaletteTokens, label: string) {
  for (const [k, v] of Object.entries(p)) {
    expect(v, `${label} ${k} format`).toMatch(HEX6)
  }
  const pairs: [keyof PaletteTokens, keyof PaletteTokens][] = [
    ['--text', '--bg'],
    ['--text', '--surface'],
    ['--text', '--surface-2'],
    ['--muted', '--bg'],
    ['--muted', '--surface'],
    ['--muted', '--surface-2'],
    ['--accent', '--accent-contrast'],
    ['--accent-hover', '--accent-contrast'],
    ['--accent-text', '--surface'],
    ['--accent-text', '--bg'],
    ['--accent-text', '--accent-soft'],
  ]
  for (const [fg, bg] of pairs) {
    expect(contrastRatio(p[fg], p[bg]), `${label} ${fg} (${p[fg]}) on ${bg} (${p[bg]})`).toBeGreaterThanOrEqual(4.5)
  }
  for (const bar of ['--bar-a', '--bar-b'] as const) {
    expect(contrastRatio(p[bar], '#ffffff'), `${label} ${bar} (${p[bar]}) with #ffffff`).toBeGreaterThanOrEqual(4.5)
  }
}

describe('theme', () => {
  test('normalizeTheme defaults to mode default and null color', () => {
    expect(normalizeTheme(null)).toEqual({ mode: 'default', color: null })
    expect(normalizeTheme({ mode: 'bogus' as never, color: '#123' })).toEqual({ mode: 'default', color: null })
    expect(normalizeTheme({ mode: 'dark', color: '#2563EB' })).toEqual({ mode: 'dark', color: '#2563eb' })
    expect(normalizeTheme({ mode: 'auto', color: null })).toEqual({ mode: 'auto', color: null })
  })

  test('default mode follows domain mode while explicit light/dark/auto ignore it', () => {
    setDomainMode('dark')
    expect(effectiveMode('default')).toBe('dark')
    expect(effectiveMode('light')).toBe('light')
    applyTheme({ mode: 'light', color: null })
    expect(currentTheme()).toEqual({ mode: 'light', color: null })
    setDomainMode('auto')
    expect(effectiveMode()).toBe('light')
    applyTheme({ mode: 'default', color: null })
    expect(effectiveMode()).toBe('auto')
    setDomainMode('light')
  })

  test('refreshDomainMode reads /.well-known/theme.json and ignores invalid responses', async () => {
    setDomainMode('light')
    await refreshDomainMode(async () => Response.json({ mode: 'dark' }))
    expect(currentDomainMode()).toBe('dark')
    await refreshDomainMode(async () => Response.json({ mode: 'invalid' }))
    expect(currentDomainMode()).toBe('dark')
    setDomainMode('light')
  })

  test('DEFAULT_PALETTE, curated swatches, and custom hex inputs meet WCAG AA', () => {
    assertAccessiblePalette(DEFAULT_PALETTE.light, 'DEFAULT_PALETTE.light')
    assertAccessiblePalette(DEFAULT_PALETTE.dark, 'DEFAULT_PALETTE.dark')
    for (const hex of [...COLOR_SWATCHES.map((s) => s.hex), '#000000', '#808080', '#ffffff', '#ffff00', '#00ff00']) {
      const derived = paletteFromHex(hex)
      assertAccessiblePalette(derived.light, `${hex} light`)
      assertAccessiblePalette(derived.dark, `${hex} dark`)
    }
  })
})

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')
const wellKnown = JSON.parse(
  readFileSync(new URL('../public/.well-known/theme.json', import.meta.url), 'utf8'),
) as { mode?: unknown }

test('public/.well-known/theme.json provides a valid fallback domain mode', () => {
  expect(['light', 'dark', 'auto']).toContain(wellKnown.mode)
})

test('styles.css defaults match DEFAULT_PALETTE light and dark hex tokens', () => {
  const light = css.slice(0, css.indexOf('@media'))
  const autoDark = css.slice(css.indexOf(":root[data-theme='auto']"), css.indexOf(":root[data-theme='dark']"))
  const dark = css.slice(css.indexOf(":root[data-theme='dark']"), css.indexOf('* { box-sizing'))
  for (const [k, v] of Object.entries(DEFAULT_PALETTE.light)) {
    expect(light, `${k} light`).toContain(`${k}: ${v};`)
  }
  for (const [k, v] of Object.entries(DEFAULT_PALETTE.dark)) {
    expect(autoDark, `${k} auto-dark`).toContain(`${k}: ${v};`)
    expect(dark, `${k} dark`).toContain(`${k}: ${v};`)
  }
})
