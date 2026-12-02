import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { OpenDesignSettingsPanel, type PluginConfigDraft, type SessionOpenTarget } from './OpenDesignSettingsPanel.tsx'
import { OpenDesignMainPanel, OpenDesignPanelIcon } from './OpenDesignMainPanel.tsx'
import { en, zh, type OpenDesignLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    'settings.opendesign': OpenDesignLocaleKey
  }
  interface SlotMap {
    'main': {
      kind: 'keyed'
      scope: 'root'
    }
    'sidebar.panellist': {
      kind: 'list'
      scope: 'root'
      owner: {
        readonly size?: number
        readonly selected?: boolean
      }
    }
  }
}

export const NS = 'settings.opendesign'
export const SETTINGS_NS = 'opendesign-subscriptions'
export const PACKAGE_NAME = 'dsh-opendesign-subscription-manager'
export const PANEL_ID = 'opendesign-subscriptions'
const SIDEBAR_ORDER = 30

export const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.credentials']

export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS) as (key: OpenDesignLocaleKey) => string
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en }),
    'opendesign-subscriptions: locale dictionaries',
  )

  const form = ctx.configForms.get<PluginConfigDraft>(SETTINGS_NS)

  const storeCredential = async (ref: string, value: string): Promise<string | undefined> => {
    const response = await ctx.remote.credentials.set(ref, value)
    return response.ok ? undefined : response.error.message
  }

  const removeCredential = async (ref: string): Promise<string | undefined> => {
    const response = await ctx.remote.credentials.unset(ref)
    return response.ok ? undefined : response.error.message
  }

  const getUiWorkspace = () =>
    (ctx as unknown as {
      get(name: 'uiWorkspace'): { openSession?(target: SessionOpenTarget): void } | undefined
    }).get('uiWorkspace')

  const openSession = (target: SessionOpenTarget): void => {
    getUiWorkspace()?.openSession?.(target)
  }

  const injectProps = () => ({
    form,
    storeCredential,
    removeCredential,
    ...(getUiWorkspace()?.openSession ? { onOpenSession: openSession } : {}),
  })

  // 1. Register on Plugins -> Installed -> OpenDesign bundle detail page
  ctx.effect(
    () => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
      name: 'plugins.bundle.config',
      key: PACKAGE_NAME,
      locale: NS,
      inject: injectProps,
    }, OpenDesignSettingsPanel)),
    'opendesign-subscriptions: plugins.bundle.config slot',
  )

  // 2. Also register as a dedicated Settings sidebar section for quick access
  ctx.effect(
    () => ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'opendesign',
      order: 45,
      label: () => t('title'),
      locale: NS,
      inject: injectProps,
    }, OpenDesignSettingsPanel)),
    'opendesign-subscriptions: settings.section slot',
  )

  // 3. Register main panel and left sidebar navigation entry
  ctx.effect(
    () => ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: injectProps,
    }, OpenDesignMainPanel)),
    'opendesign-subscriptions: main slot',
  )

  ctx.effect(
    () => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: SIDEBAR_ORDER,
      label: () => t('sidebarLabel'),
      locale: NS,
    }, OpenDesignPanelIcon)),
    'opendesign-subscriptions: sidebar.panellist slot',
  )
}
