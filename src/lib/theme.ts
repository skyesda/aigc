// 浅色 / 深色主题：初始跟随系统偏好，手动切换后记忆到本机
import { ref } from 'vue'

export type ThemeMode = 'light' | 'dark'

const THEME_KEY = 'saig25.theme'

export const theme = ref<ThemeMode>('light')

function applyTheme(mode: ThemeMode) {
  document.documentElement.dataset.theme = mode
  document.documentElement.style.colorScheme = mode
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', mode === 'dark' ? '#141917' : '#f4efe4')
}

export function initTheme() {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(THEME_KEY)
  } catch {
    /* 忽略隐私模式限制 */
  }
  let mode: ThemeMode
  if (saved === 'light' || saved === 'dark') mode = saved
  else mode = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  theme.value = mode
  applyTheme(mode)
}

export function setTheme(mode: ThemeMode) {
  theme.value = mode
  applyTheme(mode)
  try {
    localStorage.setItem(THEME_KEY, mode)
  } catch {
    /* 忽略 */
  }
}

export function toggleTheme() {
  setTheme(theme.value === 'dark' ? 'light' : 'dark')
}