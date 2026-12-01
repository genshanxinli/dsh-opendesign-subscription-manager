import { type PluginOptions } from './config.ts';
export declare const CONFIG_EXPORT_FORMAT: "dsh-opendesign-config";
export declare const CONFIG_EXPORT_VERSION: 1;
export interface ExportedConfigBundle {
    format: typeof CONFIG_EXPORT_FORMAT;
    version: number;
    exportedAt: string;
    config: PluginOptions;
    credentials: Record<string, string>;
}
export interface ParsedConfigImport {
    config: PluginOptions;
    credentials: Record<string, string>;
}
export declare function buildConfigExportBundle(options: PluginOptions, resolveSecret: (ref: string) => Promise<string | undefined>): Promise<ExportedConfigBundle>;
export declare function parseConfigImportBundle(input: unknown, fallbackDefaults?: Partial<PluginOptions>): ParsedConfigImport;
