import Phaser from "phaser"
import { TILE_SIZE, MAP_WIDTH, MAP_HEIGHT } from "../../../shared/constants"
import MainScene from "./scenes/MainScene"

const GAME_WIDTH = MAP_WIDTH * TILE_SIZE
const GAME_HEIGHT = MAP_HEIGHT * TILE_SIZE

export default class Game {
  private game: Phaser.Game | null = null

  constructor(parent: HTMLElement) {
    const config: Phaser.Types.Core.GameConfig = {
      type: Phaser.AUTO,
      width: GAME_WIDTH,
      height: GAME_HEIGHT,
      parent,
      backgroundColor: "#111",
      physics: {
        default: "arcade",
        arcade: {
          debug: false
        }
      },
      scene: [MainScene]
    }

    this.game = new Phaser.Game(config)
  }

  destroy() {
    this.game?.destroy(true)
    this.game = null
  }
}
