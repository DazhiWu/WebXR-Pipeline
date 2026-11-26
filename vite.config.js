import { defineConfig } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

function emitStaticDirectory(output, directory) {
  for (const entry of readdirSync(resolve(__dirname, directory), { withFileTypes: true })) {
    const fileName = `${directory}/${entry.name}`
    if (entry.isDirectory()) {
      emitStaticDirectory(output, fileName)
    } else if (entry.isFile()) {
      output.emitFile({ type: 'asset', fileName, source: readFileSync(resolve(__dirname, fileName)) })
    }
  }
}

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets'
  },
  plugins: [
    {
      name: 'copy-static',
      generateBundle() {
        // Keep both branch-root Pages publishing and dist publishing self-contained.
        emitStaticDirectory(this, 'field')
        this.emitFile({
          type: 'asset',
          fileName: 'libs/gaussian-splats-3d.umd.cjs',
          source: require('fs').readFileSync(resolve(__dirname, 'libs/gaussian-splats-3d.umd.cjs'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/oblique.glb',
          source: require('fs').readFileSync(resolve(__dirname, 'models/oblique.glb'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/Merged_modified.glb',
          source: require('fs').readFileSync(resolve(__dirname, 'models/Merged_modified.glb'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/splat.ply',
          source: require('fs').readFileSync(resolve(__dirname, 'models/splat.ply'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/splat2.ply',
          source: require('fs').readFileSync(resolve(__dirname, 'models/splat2.ply'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/flowerpat.ply',
          source: require('fs').readFileSync(resolve(__dirname, 'models/flowerpat.ply'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/test_model.mobile.compressed.ply',
          source: require('fs').readFileSync(resolve(__dirname, 'models/test_model.mobile.compressed.ply'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'models/point_cloud_2999.ply',
          source: require('fs').readFileSync(resolve(__dirname, 'models/point_cloud_2999.ply'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'highway.geojsonl.json',
          source: require('fs').readFileSync(resolve(__dirname, 'highway.geojsonl.json'))
        })
        this.emitFile({
          type: 'asset',
          fileName: 'rtk-config.js',
          source: require('fs').readFileSync(resolve(__dirname, 'rtk-config.js'))
        })
      }
    }
  ]
})
