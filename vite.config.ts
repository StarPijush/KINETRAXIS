import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        '@babylonjs/core/scene',
        '@babylonjs/core/assetContainer',
        '@babylonjs/core/Cameras/arcRotateCamera',
        '@babylonjs/core/Engines/engine',
        '@babylonjs/core/Engines/webgpuEngine',
        '@babylonjs/core/Events/pointerEvents',
        '@babylonjs/core/Lights/directionalLight',
        '@babylonjs/core/Lights/hemisphericLight',
        '@babylonjs/core/Lights/Shadows/shadowGenerator',
        '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent',
        '@babylonjs/core/Loading/sceneLoader',
        '@babylonjs/core/Materials/PBR/pbrMaterial',
        '@babylonjs/core/Materials/standardMaterial',
        '@babylonjs/core/Materials/Textures/cubeTexture',
        '@babylonjs/core/Materials/Textures/dynamicTexture',
        '@babylonjs/core/Maths/math.color',
        '@babylonjs/core/Maths/math.vector',
        '@babylonjs/core/Meshes/instancedMesh',
        '@babylonjs/core/Meshes/mesh',
        '@babylonjs/core/Meshes/meshBuilder',
        '@babylonjs/core/Meshes/mesh.vertexData',
        '@babylonjs/core/Meshes/transformNode',
        '@babylonjs/loaders/glTF',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
