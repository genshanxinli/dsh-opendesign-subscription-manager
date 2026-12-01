import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type OpenDesignLocaleKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        'settings.opendesign': OpenDesignLocaleKey;
    }
    interface SlotMap {
        'main': {
            kind: 'keyed';
            scope: 'root';
        };
        'sidebar.panellist': {
            kind: 'list';
            scope: 'root';
            owner: {
                readonly size?: number;
                readonly selected?: boolean;
            };
        };
    }
}
export declare const NS = "settings.opendesign";
export declare const SETTINGS_NS = "opendesign-subscriptions";
export declare const PACKAGE_NAME = "dsh-opendesign-subscription-manager";
export declare const PANEL_ID = "opendesign-subscriptions";
export declare const inject: string[];
export declare function apply(ctx: ClientContext): void;
