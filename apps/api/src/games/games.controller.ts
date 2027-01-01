import {
    BadRequestException,
    Controller,
    Get,
    HttpCode,
    InternalServerErrorException,
    NotFoundException,
    Param,
    Query,
    Req,
    Res,
    UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../users/roles.guard'
import type { User } from '../users/user.types'
import { CollectionsSearchDto } from './dto/collections-search.dto'
import { GamesImportDto } from './dto/games-import.dto'
import { GamesSearchDto } from './dto/games-search.dto'
import { GenresSearchDto } from './dto/genres-search.dto'
import { ThemesSearchDto } from './dto/themes-search.dto'
import type { Collection, GameDetail, GameListItem, Genre, Theme } from './game.types'
import { IgdbHttpService } from './http/igdb.http.service'
import { GamesRepository } from './repositories/games.repository'
import { TaxonomiesRepository } from './repositories/taxonomies.repository'
import { GamesService } from './services/games.service'
import { IgdbService } from './services/igdb.service'

const parseQueryBoolean = (value: boolean | string | undefined): boolean =>
    value === true || value === 'true'

@Controller('games')
@UseGuards(JwtAuthGuard, RolesGuard)
export class GamesController {
    constructor(
        private readonly gamesService: GamesService,
        private readonly igdbService: IgdbService,
        private readonly gamesRepository: GamesRepository,
        private readonly taxonomiesRepository: TaxonomiesRepository,
        private readonly igdbHttpService: IgdbHttpService,
    ) {}

    @Get('')
    async getAll(
        @Query() query: GamesSearchDto,
        @Req() request: Request,
    ): Promise<{ data: GameListItem[]; count: number }> {
        const user = request.user as User
        const [games, count] = await this.gamesService.findByName(query.query, {
            limit: query.limit,
            skip: query.skip,
            ...(parseQueryBoolean(query.filterByUser) && { filterByUser: user }),
            currentUserId: user.id,
            showDisabled: parseQueryBoolean(query.showDisabled),
            onlyShowWithoutMusics: parseQueryBoolean(query.onlyShowWithoutMusics),
            sortBy: query.sortBy,
            nsfw: parseQueryBoolean(query.nsfw),
        })

        return {
            data: games,
            count,
        }
    }

    @Get('import')
    @HttpCode(201)
    async importFromIgdb(
        @Query() query: GamesImportDto,
        @Req() request: Request,
    ): Promise<string[]> {
        let [igdbGame] = await this.igdbHttpService.getDataFromUrl(query.url)

        if (!igdbGame) throw new NotFoundException('the game was not found')
        if (igdbGame.game_type.id !== 0)
            throw new BadRequestException('The game is not a main game')
        if (igdbGame.version_parent) {
            igdbGame = (await this.igdbHttpService.getDataFromUrl(query.url))[0]
            if (!igdbGame) throw new InternalServerErrorException()
        }

        const user = request.user as User
        const game = await this.igdbService.import(igdbGame, user)
        let gamesImported = [game.name]
        let { parent, versionParent } = game
        while (parent) {
            gamesImported = [...gamesImported, parent.name]
            parent = parent.parent
        }
        while (versionParent) {
            gamesImported = [...gamesImported, versionParent.name]
            versionParent = versionParent.versionParent
        }

        return gamesImported
    }

    @Get('/:slug/add')
    async addToList(@Param('slug') slug: string, @Req() request: Request): Promise<void> {
        const game = await this.gamesRepository.findBySlug(slug)
        if (game === null) {
            throw new NotFoundException()
        }
        const user = request.user as User
        await this.gamesRepository.addUserGame(user.id, game.id)
    }

    @Get('/:slug/remove')
    async removeFromList(@Param('slug') slug: string, @Req() request: Request): Promise<void> {
        const gameToRemove = await this.gamesRepository.findBySlug(slug)
        if (gameToRemove === null) {
            throw new NotFoundException()
        }
        const user = request.user as User
        await this.gamesRepository.removeUserGame(user.id, gameToRemove.id)
    }

    @Get('/collections')
    async getCollections(@Query() query: CollectionsSearchDto): Promise<Collection[]> {
        return this.taxonomiesRepository.searchCollections(query.query)
    }

    @Get('/genres')
    async getGenres(@Query() query: GenresSearchDto): Promise<Genre[]> {
        return this.taxonomiesRepository.searchGenres(query.query)
    }

    @Get('/themes')
    async getThemes(@Query() query: ThemesSearchDto): Promise<Theme[]> {
        return this.taxonomiesRepository.searchThemes(query.query)
    }

    @Get('/search-index')
    async getSearchIndex(@Req() request: Request, @Res() response: Response): Promise<void> {
        const { etag, payloadJson } = await this.gamesService.getSearchIndex()
        const ifNoneMatch = request.headers['if-none-match']
        const stripWeak = (tag: string): string => tag.trim().replace(/^W\//i, '')
        const matches =
            typeof ifNoneMatch === 'string' &&
            ifNoneMatch.split(',').some((tag) => stripWeak(tag) === stripWeak(etag))

        response.setHeader('ETag', etag)
        response.setHeader('Cache-Control', 'private, no-cache')

        if (matches) {
            response.status(304).end()
            return
        }

        response.setHeader('Content-Type', 'application/json; charset=utf-8')
        response.status(200).send(payloadJson)
    }

    @Get('/:slug')
    async get(@Param('slug') slug: string): Promise<GameDetail> {
        return this.gamesService.getGameWithMusics(slug)
    }
}
