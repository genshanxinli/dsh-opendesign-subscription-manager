import type { OpenDesignLocaleKey } from './locales.ts';
export type SessionOpenTarget = string | {
    readonly parentSessionId: string;
    readonly childSessionId: string;
    readonly mode: 'one-shot' | 'continuable' | 'unknown';
};
export interface OpenDesignUsageTabProps {
    readonly t: (key: OpenDesignLocaleKey, params?: Record<string, unknown>) => string;
    readonly subscriptions: ReadonlyArray<{
        id: string;
        name: string;
    }>;
    readonly models: ReadonlyArray<{
        id: string;
        name: string;
    }>;
    readonly onOpenSession?: (target: SessionOpenTarget) => void;
}
export declare function OpenDesignUsageTab(props: OpenDesignUsageTabProps): import("react").JSX.Element;
