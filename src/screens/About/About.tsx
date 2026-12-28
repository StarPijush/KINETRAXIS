import { APP_VERSION, BUILD_LABEL } from '../../data/settings';
import type { ScreenId } from '../../app/AppState';
import { InternalPageHeader } from '../../components/navigation/InternalPageHeader';
import { SpecRow } from '../../components/typography/SpecRow';

interface AboutProps {
  onNavigate: (screen: ScreenId) => void;
  onBack: () => void;
}

const TECHNOLOGY_CREDITS = [
  {
    name: 'React',
    role: 'Declarative user interface architecture',
    license: 'MIT License',
  },
  {
    name: 'TypeScript',
    role: 'Static type checking and domain modeling',
    license: 'Apache License 2.0',
  },
  {
    name: 'Vite',
    role: 'Development server and production bundler',
    license: 'MIT License',
  },
  {
    name: 'Babylon.js',
    role: 'Real-time 3D showroom engine (WebGPU / WebGL2)',
    license: 'Apache License 2.0',
  },
  {
    name: 'Tailwind CSS',
    role: 'Utility styling framework',
    license: 'MIT License',
  },
  {
    name: 'Lucide Icons',
    role: 'Minimal functional interface iconography',
    license: 'ISC License',
  },
];

export function About({ onNavigate, onBack }: AboutProps) {
  return (
    <div className="kx-screen-enter flex h-full w-full flex-col bg-[#101214]">
      <InternalPageHeader onBack={onBack} />

      <div className="kx-scroll-y flex-1">
        <div className="mx-auto max-w-4xl p-6 lg:p-10">
          {/* Brand identity header */}
          <div className="border-b border-[var(--kx-border-subtle)] pb-8">
            <div className="flex items-center gap-3">
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6 text-[var(--kx-accent)]"
                fill="none"
                aria-hidden="true"
              >
                <path d="M4 19L10.5 5H13.5L7 19H4Z" fill="currentColor" />
                <path d="M12 19L18.5 5H21L14.5 19H12Z" fill="currentColor" fillOpacity="0.45" />
              </svg>
              <h1 className="kx-wordmark text-3xl text-[var(--kx-text-primary)]">KINETRAXIS</h1>
            </div>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--kx-text-secondary)]">
              KINETRAXIS is a browser-based automotive simulation sandbox focused on vehicle
              inspection, environment staging, and future soft-body and mechanical dynamics
              experimentation using modern web graphics APIs.
            </p>
          </div>

          {/* Release summary */}
          <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-[240px_1fr]">
            <div>
              <p className="kx-label">Build Information</p>
              <div className="mt-3">
                <SpecRow label="Version" value={`v${APP_VERSION}`} />
                <SpecRow label="Milestone" value={BUILD_LABEL} mono={false} />
                <SpecRow label="Graphics API" value="WebGPU / WebGL2" mono={false} />
                <SpecRow label="Physics Engine" value="Not Yet Active" mono={false} />
              </div>
            </div>

            <div>
              <p className="kx-label">Current Scope</p>
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-[var(--kx-text-secondary)]">
                <p>
                  This release establishes the visual identity, navigation architecture, persistent
                  client settings, and Babylon.js showroom pipeline. Vehicle models inside the
                  showroom are temporary parametric placeholder geometries rather than final
                  production meshes.
                </p>
                <p>
                  No WebAssembly physics binaries, vehicle deformation solvers, or playable map
                  environments are active in this milestone. Environment previews depict target
                  visual direction for subsequent engineering phases.
                </p>
              </div>
            </div>
          </div>

          {/* Technology & Open-Source Credits */}
          <div className="mt-10 border-t border-[var(--kx-border-subtle)] pt-8">
            <p className="kx-label">Technology Credits &amp; Open-Source Acknowledgements</p>
            <div className="mt-4 overflow-x-auto border border-[var(--kx-border-subtle)] bg-[#171A1D]">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead className="border-b border-[var(--kx-border-subtle)] text-[10px] tracking-[0.09em] uppercase text-[var(--kx-text-muted)]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Component</th>
                    <th className="px-5 py-3 font-medium">Role</th>
                    <th className="px-5 py-3 font-medium text-right">License</th>
                  </tr>
                </thead>
                <tbody>
                  {TECHNOLOGY_CREDITS.map((item) => (
                    <tr
                      key={item.name}
                      className="border-b border-[var(--kx-border-subtle)] last:border-b-0"
                    >
                      <td className="px-5 py-3 font-medium text-[var(--kx-text-primary)]">
                        {item.name}
                      </td>
                      <td className="px-5 py-3 text-[var(--kx-text-secondary)]">{item.role}</td>
                      <td className="px-5 py-3 text-right text-[var(--kx-text-muted)]">
                        {item.license}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="mt-5 text-[11px] leading-relaxed text-[var(--kx-text-muted)]">
              Typefaces loaded via Google Fonts: Inter (SIL Open Font License 1.1), Barlow
              Condensed (SIL Open Font License 1.1), and IBM Plex Mono (SIL Open Font License 1.1).
              Refer to each upstream repository for full license texts and notices.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
