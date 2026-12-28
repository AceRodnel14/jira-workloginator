import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test } from 'vitest'

import { setIcon } from '../icon'
import { Logo } from './Logo'

afterEach(() => setIcon(null))

test('logo is a decorative 48x48 svg sized by height', () => {
  const html = renderToStaticMarkup(<Logo height={28} />)
  expect(html).toContain('<svg')
  expect(html).toContain('viewBox="0 0 48 48"')
  expect(html).toContain('aria-hidden="true"')
  expect(html).toContain('height="28"')
  expect(html).toContain('width="28"')
})

test('logo renders custom icon image when set', () => {
  const custom = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='
  setIcon(custom)
  const html = renderToStaticMarkup(<Logo height={28} />)
  expect(html).toContain('<img')
  expect(html).toContain('class="logo custom-logo"')
  expect(html).toContain(`src="${custom}"`)
  expect(html).toContain('height="28"')
  expect(html).toContain('width="28"')
  expect(html).toContain('alt=""')
  expect(html).toContain('aria-hidden="true"')
  expect(html).not.toContain('<svg')
})
