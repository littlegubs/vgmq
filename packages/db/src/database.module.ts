import type { DynamicModule, FactoryProvider, OnApplicationShutdown, Provider } from '@nestjs/common'

import { Global, Inject, Logger, Module } from '@nestjs/common'
import { Kysely, PostgresDialect } from 'kysely'
import { Pool } from 'pg'

import type { Database } from './database.types.js'
import type {
  DatabaseModuleAsyncOptions,
  DatabaseModuleFactory,
  DatabaseModuleOptions,
  DatabaseResolvedModuleOptions,
} from './types.js'

import { DATABASE_MODULE_OPTIONS, KYSELY_DB } from './constants.js'

const resolveModuleOptions = (options: DatabaseModuleOptions): DatabaseResolvedModuleOptions => {
  return {
    // pg-pool applies this to the whole acquire, queue wait included — not just
    // to opening a socket. A value in the low seconds turns a burst that merely
    // saturates the pool into connection errors, so it has to stay well above
    // the slowest query the pool can be waiting behind.
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5000,
    database: options.database,
    host: options.host ?? 'localhost',
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    max: options.max ?? 10,
    password: options.password,
    port: options.port ?? 5432,
    ssl: options.ssl ?? false,
    // A runaway query otherwise holds one of the few pooled connections for as
    // long as the server lets it. Cancelling at 10s keeps the pool circulating.
    statementTimeoutMillis: options.statementTimeoutMillis ?? 10_000,
    user: options.user,
  }
}

const createOptionsProvider = (options: DatabaseModuleOptions): Provider => {
  return {
    provide: DATABASE_MODULE_OPTIONS,
    useValue: resolveModuleOptions(options),
  }
}

const createAsyncOptionsProvider = (
  options: DatabaseModuleAsyncOptions,
): FactoryProvider<DatabaseResolvedModuleOptions> => {
  return {
    inject: options.inject,
    provide: DATABASE_MODULE_OPTIONS,
    useFactory: async (...factoryArguments: Parameters<DatabaseModuleFactory>) => {
      const moduleOptions = await options.useFactory(...factoryArguments)
      return resolveModuleOptions(moduleOptions)
    },
  }
}

const createDatabaseProvider = (): Provider => {
  return {
    inject: [DATABASE_MODULE_OPTIONS],
    provide: KYSELY_DB,
    useFactory: (options: DatabaseResolvedModuleOptions) => {
      const logger = new Logger('DatabaseModule')

      const pool = new Pool({
        connectionTimeoutMillis: options.connectionTimeoutMillis,
        database: options.database,
        host: options.host,
        idleTimeoutMillis: options.idleTimeoutMillis,
        max: options.max,
        password: options.password,
        port: options.port,
        ssl: options.ssl,
        statement_timeout: options.statementTimeoutMillis,
        user: options.user,
      })

      pool.on('error', (error) => {
        logger.error('Postgres pool error', error)
      })

      const dialect = new PostgresDialect({
        pool,
      })

      const database = new Kysely<Database>({
        dialect,
      })

      logger.log('Kysely database client initialized')

      return database
    },
  }
}

@Global()
@Module({})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(KYSELY_DB) private readonly database: Kysely<Database>) {}

  static register(options: DatabaseModuleOptions): DynamicModule {
    return {
      exports: [KYSELY_DB],
      module: DatabaseModule,
      providers: [createOptionsProvider(options), createDatabaseProvider()],
    }
  }

  static registerAsync(options: DatabaseModuleAsyncOptions): DynamicModule {
    return {
      exports: [KYSELY_DB],
      imports: options.imports ?? [],
      module: DatabaseModule,
      providers: [createAsyncOptionsProvider(options), createDatabaseProvider()],
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.database.destroy()
  }
}
