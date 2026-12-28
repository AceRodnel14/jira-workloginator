import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'
import { applyCachedIcon } from './icon'
import './styles.css'
import { applyCachedTheme } from './theme'

applyCachedTheme()
applyCachedIcon()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
