import { GameSearchEngine, GameSearchWorkerRequest, GameSearchWorkerResponse } from './game-search-engine'

const engine = new GameSearchEngine()

addEventListener('message', (event: MessageEvent<GameSearchWorkerRequest>): void => {
  const message = event.data

  if (message.type === 'init') {
    const count = engine.setDataset(message.dataset)
    const response: GameSearchWorkerResponse = {
      type: 'init',
      id: message.id,
      count,
    }
    postMessage(response)

    return
  }

  const results = engine.search(message.query, message.allowCollectionAnswer, message.limit)
  const response: GameSearchWorkerResponse = {
    type: 'search',
    id: message.id,
    results,
  }
  postMessage(response)
})
