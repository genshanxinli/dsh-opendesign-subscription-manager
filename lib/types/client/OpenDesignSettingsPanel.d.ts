import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client';
import type { OpenDesignLocaleKey } from './locales.ts';
import { type SessionOpenTarget } from './OpenDesignUsageTab.tsx';
export type { SessionOpenTarget };
export type ProtocolKind = 'openai-completions' | 'anthropic-messages' | 'openai-responses';
export interface SubscriptionConfigDraft {
    id: string;
    name: string;
    enabled: boolean;
    apiKeyRef: string;
    baseUrl?: string;
    protocol?: ProtocolKind;
    weight: number;
    maxConcurrency?: number;
    workspaceId?: string;
    sessionTokenRef?: string;
    quotaUrl?: string;
    quotaAuthHeader?: string;
}
export interface PluginConfigDraft {
    providerName: string;
    defaultBaseUrl: string;
    defaultProtocol: ProtocolKind;
    quotaApiBaseUrl: string;
    cacheTtlMs: number;
    cooldownBaseMs: number;
    cooldownMaxMs: number;
    quotaPollIntervalMs: number;
    subagentPriorityDispatch: boolean;
    usageTrackingEnabled: boolean;
    usageLogDir: string;
    usageRetentionDays: number;
    usageMaxRecords: number;
    subscriptions: SubscriptionConfigDraft[];
}
export interface OpenDesignSettingsPanelProps {
    readonly view?: 'summary' | 'page';
    readonly close?: () => void;
    readonly form?: ConfigForm<PluginConfigDraft>;
    readonly t: (key: OpenDesignLocaleKey, params?: Record<string, unknown>) => string;
    readonly storeCredential: (ref: string, value: string) => Promise<string | undefined>;
    readonly removeCredential: (ref: string) => Promise<string | undefined>;
    readonly onOpenSession?: (target: SessionOpenTarget) => void;
}
export declare function OpenDesignSettingsPanel(props: OpenDesignSettingsPanelProps): import("react").JSX.Element;
