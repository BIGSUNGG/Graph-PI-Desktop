import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import stylex from '@stylexjs/unplugin'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const contract = resolve('src/main/contract.ts')

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin(),
      {
        name: 'copy-third-party-notices',
        closeBundle() {
          mkdirSync(resolve('out'), { recursive: true })
          copyFileSync(resolve('resources/THIRD-PARTY-NOTICES'), resolve('out/THIRD-PARTY-NOTICES'))
        }
      }
    ],
    resolve: {
      alias: { '@contract': contract }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@contract': contract }
    }
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [stylex.vite({ useCSSLayers: true })],
    resolve: {
      alias: { '@contract': contract }
    }
  }
})
