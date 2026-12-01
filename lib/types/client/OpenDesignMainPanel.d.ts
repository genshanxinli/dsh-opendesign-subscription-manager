import type { ReactNode } from 'react';
import { type OpenDesignSettingsPanelProps } from './OpenDesignSettingsPanel.tsx';
/**
 * Sidebar navigation icon for the OpenDesign Subscriptions panel.
 */
export declare function OpenDesignPanelIcon({ size }: {
    readonly size?: number;
    readonly selected?: boolean;
}): ReactNode;
/**
 * Full-page wrapper for rendering OpenDesign subscription management in the root `main` slot.
 */
export declare function OpenDesignMainPanel(props: OpenDesignSettingsPanelProps): ReactNode;
