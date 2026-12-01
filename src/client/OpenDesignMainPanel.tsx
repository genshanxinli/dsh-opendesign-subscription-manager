import type { ReactNode } from 'react'
import { OpenDesignSettingsPanel, type OpenDesignSettingsPanelProps } from './OpenDesignSettingsPanel.tsx'

/**
 * Sidebar navigation icon for the OpenDesign Subscriptions panel.
 */
export function OpenDesignPanelIcon({ size = 16 }: {
  readonly size?: number
  readonly selected?: boolean
}): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2.2 13.5 5 8 7.8 2.5 5 8 2.2Z" />
      <path d="M2.5 8 8 10.8 13.5 8" />
      <path d="M2.5 11 8 13.8 13.5 11" />
    </svg>
  )
}

/**
 * Full-page wrapper for rendering OpenDesign subscription management in the root `main` slot.
 */
export function OpenDesignMainPanel(props: OpenDesignSettingsPanelProps): ReactNode {
  return (
    <div
      style={{
        height: '100%',
        width: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box',
        padding: '28px clamp(20px, 4vw, 48px) 48px',
        color: 'var(--dsw-alias-label-primary, var(--dsw-color-text-primary, inherit))',
      }}
    >
      <div
        style={{
          maxWidth: '960px',
          width: '100%',
          margin: '0 auto',
        }}
      >
        <OpenDesignSettingsPanel {...props} view="page" />
      </div>
    </div>
  )
}
