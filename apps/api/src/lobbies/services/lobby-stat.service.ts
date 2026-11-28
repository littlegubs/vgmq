import { Injectable, Inject } from '@nestjs/common'
import { RedisClientType } from 'redis'
import { RedisLobbyUser, RedisLobbyUserStats } from '../redis/lobby-redis.types'

@Injectable()
export class LobbyStatService {
    constructor(@Inject('RedisClient') private readonly redisClient: RedisClientType) {}

    async getValue(key: string): Promise<string | null> {
        return this.redisClient.get(key)
    }

    async setValue(key: string, value: string): Promise<void> {
        await this.redisClient.set(key, value)
    }

    async rpush(key: string, value: number) {
        await this.redisClient.rPush(key, value.toString())
    }

    async increment(key: string, field: string, value: number = 1) {
        await this.redisClient.hIncrBy(key, field, value)
    }

    async hget(key: string, field: string): Promise<string | null> {
        return this.redisClient.hGet(key, field)
    }

    async lRange(key: string) {
        return this.redisClient.lRange(key, 0, -1)
    }

    async deleteLobbyStatsKeys(lobbyCode: string) {
        const pattern = `lobby${lobbyCode}:stats:*`
        let cursor = '0'

        do {
            const result = await this.redisClient.scan(cursor, {
                MATCH: pattern,
                COUNT: 100,
            })
            cursor = result.cursor

            if (result.keys.length > 0) {
                await this.redisClient.del(result.keys)
            }
        } while (cursor !== '0')
    }

    async retrieveResultData(lobbyCode: string, lobbyUsers: RedisLobbyUser[]): Promise<void> {
        const average = (array: number[]) => array.reduce((a, b) => a + b, 0) / array.length

        let bestCorrectAnswer: number | undefined
        let worstCorrectAnswer: number | undefined
        let bestWrongAnswer: number | undefined
        let worstWrongAnswer: number | undefined
        let bestTries: number | undefined
        let worstTries: number | undefined
        let bestFirstTries: number | undefined
        let worstFirstTries: number | undefined
        let bestHint: number | undefined
        let worstHint: number | undefined
        let bestShortestTime: number | undefined
        let worstShortestTime: number | undefined
        let bestLongestTime: number | undefined
        let worstLongestTime: number | undefined
        let bestAverageTime: number | undefined
        let worstAverageTime: number | undefined

        for (const lobbyUser of lobbyUsers) {
            const statsKey = `lobby${lobbyCode}:stats:user:${lobbyUser.userId}`
            const correct = await this.hget(statsKey, 'correct')
            const wrong = await this.hget(statsKey, 'wrong')
            const redisTries = await this.hget(statsKey, 'tries')
            const redisFirstTries = await this.hget(statsKey, 'firstTry')
            const redisHint = await this.hget(statsKey, 'hint')
            const redisTimes = await this.lRange(`${statsKey}:time`)
            const times = redisTimes.map((time) => Number(time))

            const correctAnswers = correct ? Number(correct) : 0
            if (bestCorrectAnswer === undefined || bestCorrectAnswer < correctAnswers) {
                bestCorrectAnswer = correctAnswers
            }
            if (worstCorrectAnswer === undefined || worstCorrectAnswer > correctAnswers) {
                worstCorrectAnswer = correctAnswers
            }

            const wrongAnswers = wrong ? Number(wrong) : 0
            if (bestWrongAnswer === undefined || bestWrongAnswer > wrongAnswers) {
                bestWrongAnswer = wrongAnswers
            }
            if (worstWrongAnswer === undefined || worstWrongAnswer < wrongAnswers) {
                worstWrongAnswer = wrongAnswers
            }

            const tries = redisTries ? Number(redisTries) : 0
            if (bestTries === undefined || bestTries > tries) {
                bestTries = tries
            }
            if (worstTries === undefined || worstTries < tries) {
                worstTries = tries
            }

            const firstTries = redisFirstTries ? Number(redisFirstTries) : 0
            if (bestFirstTries === undefined || bestFirstTries < firstTries) {
                bestFirstTries = firstTries
            }
            if (worstFirstTries === undefined || worstFirstTries > firstTries) {
                worstFirstTries = firstTries
            }

            const hint = redisHint ? Number(redisHint) : 0
            if (bestHint === undefined || bestHint > hint) {
                bestHint = hint
            }
            if (worstHint === undefined || worstHint < hint) {
                worstHint = hint
            }

            const longestTime = times.length > 0 ? Math.max(...times) : undefined
            if (longestTime !== undefined) {
                if (bestLongestTime === undefined || bestLongestTime > longestTime) {
                    bestLongestTime = longestTime
                }
                if (worstLongestTime === undefined || worstLongestTime < longestTime) {
                    worstLongestTime = longestTime
                }
            }

            const shortestTime = times.length > 0 ? Math.min(...times) : undefined
            if (shortestTime !== undefined) {
                if (bestShortestTime === undefined || bestShortestTime > shortestTime) {
                    bestShortestTime = shortestTime
                }
                if (worstShortestTime === undefined || worstShortestTime < shortestTime) {
                    worstShortestTime = shortestTime
                }
            }

            const averageTime = times.length > 0 ? average(times) : undefined
            if (averageTime !== undefined) {
                if (bestAverageTime === undefined || bestAverageTime > averageTime) {
                    bestAverageTime = averageTime
                }
                if (worstAverageTime === undefined || worstAverageTime < averageTime) {
                    worstAverageTime = averageTime
                }
            }

            lobbyUser.stats = {
                correctAnswers: { value: correctAnswers },
                wrongAnswers: { value: wrongAnswers },
                tries: { value: tries },
                firstTries: { value: firstTries },
                hint: { value: hint },
                longestTime: { value: longestTime },
                shortestTime: { value: shortestTime },
                averageTime: { value: averageTime },
            }
        }

        const applyColors = (
            stats: RedisLobbyUserStats,
            key: keyof RedisLobbyUserStats,
            best: number | undefined,
            worst: number | undefined,
        ) => {
            const stat = stats[key]
            if (stat.value === best) {
                stat.color = 'best'
            }
            if (stat.value === worst) {
                stat.color = 'worst'
            }
            if (stat.value === best && stat.value === worst) {
                stat.color = undefined
            }
        }

        for (const lobbyUser of lobbyUsers) {
            if (!lobbyUser.stats) {
                continue
            }
            applyColors(lobbyUser.stats, 'correctAnswers', bestCorrectAnswer, worstCorrectAnswer)
            applyColors(lobbyUser.stats, 'wrongAnswers', bestWrongAnswer, worstWrongAnswer)
            applyColors(lobbyUser.stats, 'tries', bestTries, worstTries)
            applyColors(lobbyUser.stats, 'firstTries', bestFirstTries, worstFirstTries)
            applyColors(lobbyUser.stats, 'hint', bestHint, worstHint)
            applyColors(lobbyUser.stats, 'longestTime', bestLongestTime, worstLongestTime)
            applyColors(lobbyUser.stats, 'shortestTime', bestShortestTime, worstShortestTime)
            applyColors(lobbyUser.stats, 'averageTime', bestAverageTime, worstAverageTime)
        }
    }
}
