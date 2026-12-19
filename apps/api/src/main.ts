import 'reflect-metadata'

import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'
import { useContainer } from 'class-validator'
import { Logger, LoggerErrorInterceptor } from 'nestjs-pino'

import { getAppMode, isRealtimeModeEnabled } from './app-mode'
import { AppModule } from './app.module'
import { exceptionPipe } from './exception.pipe'
import { RedisIoAdapter } from './redis-adapter'
import compression from 'compression'

async function bootstrap(): Promise<void> {
    const appMode = getAppMode()
    const app = await NestFactory.create(AppModule, { bufferLogs: true })

    const configService = app.get(ConfigService)
    if (isRealtimeModeEnabled(appMode)) {
        const redisIoAdapter = new RedisIoAdapter(app, configService)
        await redisIoAdapter.connectToRedis()
        app.useWebSocketAdapter(redisIoAdapter)
    }

    app.useGlobalPipes(exceptionPipe)
    useContainer(app.select(AppModule), { fallbackOnErrors: true })
    const logger = app.get(Logger)
    app.useLogger(logger)
    app.useGlobalInterceptors(new LoggerErrorInterceptor())
    app.use(compression())

    const cors = configService.get<string>('CORS_ALLOW_ORIGIN')
    if (cors === undefined) {
        throw new Error('CORS_ALLOW_ORIGIN not defined')
    }
    app.enableCors({
        origin: new RegExp(cors),
        credentials: true,
        maxAge: 3000,
        exposedHeaders: ['ETag'],
    })

    const port = configService.get<number>('PORT')
    if (port === undefined) {
        throw new Error('PORT not defined')
    }

    app.enableShutdownHooks()
    await app.listen(port)
    logger.log(`Listening on port ${port} (APP_MODE=${appMode})`)
}

void bootstrap()
