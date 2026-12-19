import { createApp } from 'vue'
import App from './App.vue'
import './styles.css'
import { initTheme } from './lib/theme'
import { loadAiConfig } from './lib/aiConfig'

initTheme()
loadAiConfig()

createApp(App).mount('#app')