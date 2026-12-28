export type ActiveGraphicsBackend = 'WebGPU' | 'WebGL2' | 'WebGL1' | 'Unavailable';

export interface GraphicsCapabilities {
  webgpuSupported: boolean;
  webgl2Supported: boolean;
  webgl1Supported: boolean;
  activeBackend: ActiveGraphicsBackend;
  fallbackUsed: boolean;
  crossOriginIsolated: boolean;
  rendererInfo: string;
  vendorInfo: string;
  maxTextureSize: number | null;
  devicePixelRatio: number;
  browserAgent: string;
  platform: string;
}

export async function probeGraphicsCapabilities(): Promise<GraphicsCapabilities> {
  let webgpuSupported = false;
  let webgl2Supported = false;
  let webgl1Supported = false;
  let rendererInfo = 'Unknown GPU';
  let vendorInfo = 'Unknown Vendor';
  let maxTextureSize: number | null = null;

  // Probe WebGPU adapter carefully without throwing in unsupported environments
  const navWithGpu =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          gpu?: {
            requestAdapter: (options?: { powerPreference?: string }) => Promise<{
              info?: { description?: string; vendor?: string; architecture?: string };
            } | null>;
          };
        })
      : undefined;

  if (navWithGpu?.gpu) {
    try {
      const adapter = await navWithGpu.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        webgpuSupported = true;
        if (adapter.info) {
          if (adapter.info.description) rendererInfo = adapter.info.description;
          if (adapter.info.vendor) vendorInfo = adapter.info.vendor;
        }
      }
    } catch {
      webgpuSupported = false;
    }
  }

  // Probe WebGL2 (and WebGL1 fallback accurately) without fabricating support
  const extractGlInfo = (gl: WebGLRenderingContext | WebGL2RenderingContext) => {
    const size = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (typeof size === 'number' && Number.isFinite(size)) {
      maxTextureSize = size;
    }
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      const unmaskedRenderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
      const unmaskedVendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
      if (
        typeof unmaskedRenderer === 'string' &&
        unmaskedRenderer.length > 0 &&
        rendererInfo === 'Unknown GPU'
      ) {
        rendererInfo = unmaskedRenderer;
      }
      if (
        typeof unmaskedVendor === 'string' &&
        unmaskedVendor.length > 0 &&
        vendorInfo === 'Unknown Vendor'
      ) {
        vendorInfo = unmaskedVendor;
      }
    }
    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) {
      loseExt.loseContext();
    }
  };

  if (typeof document !== 'undefined') {
    try {
      const testCanvas = document.createElement('canvas');
      const gl2 = testCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
      if (gl2) {
        webgl2Supported = true;
        extractGlInfo(gl2);
      } else {
        const gl1 =
          testCanvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
          (testCanvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
        if (gl1) {
          webgl1Supported = true;
          extractGlInfo(gl1);
        }
      }
    } catch {
      webgl2Supported = false;
      webgl1Supported = false;
    }
  }

  const activeBackend: ActiveGraphicsBackend = webgpuSupported
    ? 'WebGPU'
    : webgl2Supported
      ? 'WebGL2'
      : webgl1Supported
        ? 'WebGL1'
        : 'Unavailable';

  const crossOriginIsolated =
    typeof globalThis !== 'undefined' &&
    'crossOriginIsolated' in globalThis &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);

  return {
    webgpuSupported,
    webgl2Supported,
    webgl1Supported,
    activeBackend,
    fallbackUsed: false,
    crossOriginIsolated,
    rendererInfo,
    vendorInfo,
    maxTextureSize,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    browserAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown',
    platform: typeof navigator !== 'undefined' ? navigator.platform || 'Desktop' : 'Desktop',
  };
}
