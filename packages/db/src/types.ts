import type { Abstract, ModuleMetadata, Type } from '@nestjs/common'

export type DatabaseInjectionToken = Abstract<unknown> | string | symbol | Type<unknown>

export type DatabaseModuleAsyncOptions = Pick<ModuleMetadata, 'imports'> & {
  inject?: DatabaseInjectionToken[]
  useFactory: DatabaseModuleFactory
}

export type DatabaseModuleFactory = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches NestJS's own useFactory(...args: any[]) convention
  ...factoryArguments: any[]
) => DatabaseModuleOptions | Promise<DatabaseModuleOptions>

export type DatabaseModuleOptions = {
  connectionTimeoutMillis?: number
  database: string
  host?: string
  idleTimeoutMillis?: number
  max?: number
  password?: string
  port?: number
  ssl?: boolean
  statementTimeoutMillis?: number
  user?: string
}

export type DatabaseResolvedModuleOptions = {
  connectionTimeoutMillis: number
  database: string
  host: string
  idleTimeoutMillis: number
  max: number
  password?: string
  port: number
  ssl: boolean
  statementTimeoutMillis: number
  user?: string
}
