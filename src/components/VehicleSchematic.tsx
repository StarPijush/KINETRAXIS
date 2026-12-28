import type { VehicleDefinition } from '../data/vehicles';

interface VehicleSchematicProps {
  vehicle: VehicleDefinition;
  active?: boolean;
  className?: string;
}

export function VehicleSchematic({ vehicle, active = false, className = '' }: VehicleSchematicProps) {
  const strokeMain = active ? '#C7A36A' : '#92999F';
  const strokeSub = active ? 'rgba(199,163,106,0.45)' : 'rgba(146,153,159,0.28)';
  const fillBody = active ? 'rgba(199,163,106,0.08)' : 'rgba(241,242,240,0.03)';

  const renderProfile = () => {
    switch (vehicle.dimensions.style) {
      case 'roadster':
        return (
          <>
            {/* Ground baseline */}
            <line x1="16" y1="68" x2="224" y2="68" stroke={strokeSub} strokeWidth="1" />
            {/* Open roadster silhouette */}
            <path
              d="M30 56 L36 44 L76 38 L104 28 L108 38 L156 38 L184 36 L204 42 L212 52 L208 58 L182 58 A14 14 0 0 0 154 58 L84 58 A14 14 0 0 0 56 58 L32 58 Z"
              fill={fillBody}
              stroke={strokeMain}
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Roll hoop */}
            <path d="M136 38 L142 30 L149 38" fill="none" stroke={strokeMain} strokeWidth="1.2" />
            {/* Windshield line */}
            <line x1="88" y1="38" x2="104" y2="28" stroke={strokeMain} strokeWidth="1.2" />
            {/* Wheels */}
            <circle cx="70" cy="58" r="10.5" fill="#101214" stroke={strokeMain} strokeWidth="1.4" />
            <circle cx="70" cy="58" r="4.5" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="168" cy="58" r="10.5" fill="#101214" stroke={strokeMain} strokeWidth="1.4" />
            <circle cx="168" cy="58" r="4.5" fill="none" stroke={strokeSub} strokeWidth="1" />
          </>
        );
      case 'coupe':
        return (
          <>
            <line x1="16" y1="68" x2="224" y2="68" stroke={strokeSub} strokeWidth="1" />
            <path
              d="M26 55 L34 42 L74 37 L106 23 L148 23 L188 36 L210 41 L214 54 L208 58 L184 58 A14.5 14.5 0 0 0 155 58 L83 58 A14.5 14.5 0 0 0 54 58 L28 58 Z"
              fill={fillBody}
              stroke={strokeMain}
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Rear wing */}
            <path d="M204 37 L206 30 L216 30" fill="none" stroke={strokeMain} strokeWidth="1.3" />
            {/* Side glass */}
            <path d="M84 37 L108 26 L146 26 L170 36 Z" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="68.5" cy="58" r="11" fill="#101214" stroke={strokeMain} strokeWidth="1.4" />
            <circle cx="68.5" cy="58" r="4.8" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="169.5" cy="58" r="11" fill="#101214" stroke={strokeMain} strokeWidth="1.4" />
            <circle cx="169.5" cy="58" r="4.8" fill="none" stroke={strokeSub} strokeWidth="1" />
          </>
        );
      case 'utility':
        return (
          <>
            <line x1="16" y1="68" x2="224" y2="68" stroke={strokeSub} strokeWidth="1" />
            <path
              d="M32 50 L36 33 L82 32 L92 16 L186 16 L194 34 L198 50 L182 54 A15 15 0 0 0 152 54 L88 54 A15 15 0 0 0 58 54 L34 54 Z"
              fill={fillBody}
              stroke={strokeMain}
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Roof rack & rear spare */}
            <line x1="112" y1="12.5" x2="180" y2="12.5" stroke={strokeMain} strokeWidth="1.2" />
            <rect x="196" y="29" width="7" height="17" rx="1.5" fill="#101214" stroke={strokeMain} strokeWidth="1.2" />
            {/* Side glass bays */}
            <path d="M90 32 L98 20 L132 20 L132 32 Z M137 20 L180 20 L183 32 L137 32 Z" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="73" cy="55" r="12.5" fill="#101214" stroke={strokeMain} strokeWidth="1.5" />
            <circle cx="73" cy="55" r="5" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="167" cy="55" r="12.5" fill="#101214" stroke={strokeMain} strokeWidth="1.5" />
            <circle cx="167" cy="55" r="5" fill="none" stroke={strokeSub} strokeWidth="1" />
          </>
        );
      case 'sedan':
      default:
        return (
          <>
            <line x1="16" y1="68" x2="224" y2="68" stroke={strokeSub} strokeWidth="1" />
            <path
              d="M24 55 L32 41 L78 36 L102 22 L152 22 L182 35 L208 38 L214 54 L208 58 L184 58 A14 14 0 0 0 156 58 L82 58 A14 14 0 0 0 54 58 L26 58 Z"
              fill={fillBody}
              stroke={strokeMain}
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path d="M84 36 L105 25 L128 25 L128 36 Z M133 25 L151 25 L176 35 L133 35 Z" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="68" cy="58" r="11" fill="#101214" stroke={strokeMain} strokeWidth="1.4" />
            <circle cx="68" cy="58" r="4.8" fill="none" stroke={strokeSub} strokeWidth="1" />
            <circle cx="170" cy="58" r="11" fill="#101214" stroke={strokeMain} strokeWidth="1.4" />
            <circle cx="170" cy="58" r="4.8" fill="none" stroke={strokeSub} strokeWidth="1" />
          </>
        );
    }
  };

  return (
    <svg
      viewBox="0 0 240 80"
      className={`h-auto w-full select-none ${className}`}
      role="img"
      aria-label={`${vehicle.name} orthographic side profile`}
    >
      {renderProfile()}
    </svg>
  );
}
