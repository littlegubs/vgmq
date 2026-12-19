export type AppMode = 'all' | 'http' | 'realtime'

const VALID_APP_MODES = new Set<AppMode>(['all', 'http', 'realtime'])

export function getAppMode(raw = process.env.APP_MODE): AppMode {
    const normalized = raw?.trim()
    if (!normalized) {
        return 'all'
    }
    if (VALID_APP_MODES.has(normalized as AppMode)) {
        return normalized as AppMode
    }
    throw new Error(`Invalid APP_MODE "${raw}". Expected "all", "http", or "realtime".`)
}

export function isHttpModeEnabled(mode: AppMode = getAppMode()): boolean {
    return mode === 'all' || mode === 'http'
}

export function isRealtimeModeEnabled(mode: AppMode = getAppMode()): boolean {
    return mode === 'all' || mode === 'realtime'
}
