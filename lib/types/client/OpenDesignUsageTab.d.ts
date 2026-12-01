import type { OpenDesignLocaleKey } from './locales.ts';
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
}
export declare function OpenDesignUsageTab(props: OpenDesignUsageTabProps): import("react").JSX.Element;
