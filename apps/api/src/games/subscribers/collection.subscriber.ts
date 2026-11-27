import {
    DataSource,
    EntitySubscriberInterface,
    EventSubscriber,
    RemoveEvent,
    UpdateEvent,
} from 'typeorm'

import { Collection } from '../entity/collection.entity'
import { GamesService } from '../services/games.service'

@EventSubscriber()
export class CollectionSubscriber implements EntitySubscriberInterface<Collection> {
    constructor(
        connection: DataSource,
        private gameService: GamesService,
    ) {
        connection.subscribers.push(this)
    }

    listenTo(): typeof Collection {
        return Collection
    }

    async afterInsert(): Promise<void> {
        await this.gameService.invalidateSearchIndexCache()
    }

    async afterUpdate(event: UpdateEvent<Collection>): Promise<void> {
        if (event.updatedColumns.some((column) => column.propertyName === 'name')) {
            await this.gameService.invalidateSearchIndexCache()
        }
    }

    async beforeRemove(event: RemoveEvent<Collection>): Promise<void> {
        if (event.entity) {
            await this.gameService.invalidateSearchIndexCache()
        }
    }
}
