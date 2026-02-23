import Phaser from "phaser"
import { io } from "socket.io-client"
import MapSystem from "../systems/MapSystem"
import type { PlayerState } from "../../../../shared/types"
import { SOCKET_URL } from "../../shared/constants"
import { TILE_SIZE } from "../../../../shared/constants"

type WasdKeys = {
  W: Phaser.Input.Keyboard.Key
  A: Phaser.Input.Keyboard.Key
  S: Phaser.Input.Keyboard.Key
  D: Phaser.Input.Keyboard.Key
}

export default class MainScene extends Phaser.Scene {
  private player!: Phaser.GameObjects.Rectangle
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys
  private wasd!: WasdKeys
  private mapSystem!: MapSystem
  private socket!: ReturnType<typeof io>
  private sceneReady = false

  private bombs = new Map<string, Phaser.GameObjects.Rectangle>()
  private explosions: Phaser.GameObjects.Rectangle[] = []
  private powerups = new Map<string, Phaser.GameObjects.Rectangle>()
  private spaceKey!: Phaser.Input.Keyboard.Key
  private gridBoundsSet = false
  private playerColliderAdded = false
  private applyStateScheduled = false
  private pendingState: any = null

  constructor() {
    super("MainScene")
  }

  create() {
    this.mapSystem = new MapSystem(this)

    this.socket = io(SOCKET_URL)

    this.socket.on("game_state", (state: any) => {
      this.handleGameState(state)
    })

    const handlePlayerSpawn = (playerState: PlayerState) => {
      this.time.addEvent({
        delay: 0,
        callback: () => {
          this.createPlayer(playerState)
        },
        callbackScope: this
      })
    }

    this.socket.on("player_spawn", handlePlayerSpawn)

    this.sceneReady = true
    this.socket.emit("join_game")

    const keyboard = this.input.keyboard
    if (!keyboard) throw new Error("Keyboard input not available")
    this.cursors = keyboard.createCursorKeys()
    this.wasd = keyboard.addKeys("W,A,S,D") as WasdKeys
    this.spaceKey = keyboard.addKey("SPACE")
  }

  update() {
    if (Phaser.Input.Keyboard.JustDown(this.spaceKey)) {
      this.socket.emit("place_bomb")
    }

    if (this.player?.body && this.socket.connected) {
      const up = !!(this.cursors.up?.isDown || this.wasd.W.isDown)
      const down = !!(this.cursors.down?.isDown || this.wasd.S.isDown)
      const left = !!(this.cursors.left?.isDown || this.wasd.A.isDown)
      const right = !!(this.cursors.right?.isDown || this.wasd.D.isDown)
      if (up || down || left || right) {
        this.socket.emit("move", { up, down, left, right })
      }
    }

    if (!this.player?.body) return
    const speed = 200
    const body = this.player.body as Phaser.Physics.Arcade.Body
    body.setVelocity(0)

    if (this.cursors.left?.isDown || this.wasd.A.isDown) body.setVelocityX(-speed)
    if (this.cursors.right?.isDown || this.wasd.D.isDown) body.setVelocityX(speed)
    if (this.cursors.up?.isDown || this.wasd.W.isDown) body.setVelocityY(-speed)
    if (this.cursors.down?.isDown || this.wasd.S.isDown) body.setVelocityY(speed)
  }

  private handleGameState(state: any) {
    this.pendingState = state
    if (this.applyStateScheduled) return
    this.applyStateScheduled = true
    this.time.addEvent({
      delay: 0,
      callback: () => {
        this.applyStateScheduled = false
        if (!this.scene.isActive()) return
        const s = this.pendingState
        if (!s) return

        if (s.grid?.length) {
          this.mapSystem.updateGrid(s.grid)
          if (!this.gridBoundsSet && s.grid[0]?.length) {
            this.gridBoundsSet = true
            const w = s.grid[0].length * TILE_SIZE
            const h = s.grid.length * TILE_SIZE
            if (this.physics?.world) this.physics.world.setBounds(0, 0, w, h)
            if (this.cameras?.main) this.cameras.main.setBounds(0, 0, w, h)
          }
          if (this.player && !this.playerColliderAdded && this.mapSystem?.walls && this.physics?.add) {
            this.physics.add.collider(this.player, this.mapSystem.walls)
            this.playerColliderAdded = true
          }
        }

        this.updateBombs(s.bombs ?? [])
        this.updateExplosions(s.explosions ?? [])
        this.updatePowerups(s.powerups ?? [])

        if (s.players && this.player) {
          const me = s.players.find((p: any) => p.id === this.socket.id)
          if (me) this.player.setPosition(me.x, me.y)
        }
      },
      callbackScope: this
    })
  }

  private updateBombs(bombs: any[]) {
    for (const [id, rect] of this.bombs) {
      if (!bombs.find((b: any) => b.id === id)) {
        rect.destroy()
        this.bombs.delete(id)
      }
    }

    for (const bomb of bombs) {
      if (!this.bombs.has(bomb.id)) {
        const rect = this.add.rectangle(
          bomb.tileX * TILE_SIZE + TILE_SIZE / 2,
          bomb.tileY * TILE_SIZE + TILE_SIZE / 2,
          20,
          20,
          0x000000
        ).setDepth(50)
        this.bombs.set(bomb.id, rect)
      }
    }
  }

  private updateExplosions(explosions: any[]) {
    this.explosions.forEach((e) => e.destroy())
    this.explosions = []

    for (const explosion of explosions) {
      for (const tile of explosion.tiles ?? []) {
        const rect = this.add.rectangle(
          tile.x * TILE_SIZE + TILE_SIZE / 2,
          tile.y * TILE_SIZE + TILE_SIZE / 2,
          28,
          28,
          0xffaa00
        ).setDepth(50)
        this.explosions.push(rect)
      }
    }
  }

  private updatePowerups(powerups: any[]) {
    for (const [id, rect] of this.powerups) {
      if (!powerups.find((p: any) => p.id === id)) {
        rect.destroy()
        this.powerups.delete(id)
      }
    }

    for (const p of powerups) {
      if (!this.powerups.has(p.id)) {
        const color = p.type === "RANGE" ? 0xff0000 : 0x0000ff
        const rect = this.add.rectangle(
          p.tileX * TILE_SIZE + TILE_SIZE / 2,
          p.tileY * TILE_SIZE + TILE_SIZE / 2,
          16,
          16,
          color
        ).setDepth(50)
        this.powerups.set(p.id, rect)
      }
    }
  }

  createPlayer(playerState: PlayerState) {
    if (!this.sceneReady || !this.add) {
      console.warn("Scene not ready, cannot create player", {
        sceneReady: this.sceneReady,
        hasAdd: !!this.add
      })
      return
    }

    try {
      this.player = this.add.rectangle(
        playerState.x,
        playerState.y,
        24,
        24,
        0x00ffff
      )
      this.player.setDepth(100)

      this.physics.add.existing(this.player)
      const body = this.player.body as Phaser.Physics.Arcade.Body
      body.setSize(24, 24, true)
      body.setCollideWorldBounds(true)
      if (this.mapSystem.gridRendered && !this.playerColliderAdded) {
        this.physics.add.collider(this.player, this.mapSystem.walls)
        this.playerColliderAdded = true
      }
    } catch (error) {
      console.error("Error creating player:", error)
    }
  }

  shutdown() {
    if (this.socket) {
      this.socket.disconnect()
    }
  }
}
