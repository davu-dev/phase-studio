import { registerStudioWorker } from './platform/install.js'
import React from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import App from './App'
import './style.css'
import './lab.css'
import './responsive.css'
import './workspace/studio.css'
createRoot(document.getElementById('root')).render(<App />)

if (import.meta.env.PROD) registerStudioWorker()
