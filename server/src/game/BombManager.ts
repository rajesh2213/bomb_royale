import { MapEngine, TileType } from "shared/map/MapEngine";
import { TILE_SIZE } from "shared/constants";
import type { PlayerState, Bomb } from "shared/types";
import type { PowerupManager } from "./PowerupManaget";

const BOMB_TIMER = 2500;
const EXPLOSION_DURATION = 300;

type Explosion = {
    tiles: { x: number, y: number }[];
    expiresAt: number;
}

export class BombManager {

    private bombs: Map<string, Bomb> = new Map();
    private explosions: Explosion[] = [];

    constructor(private powerups: PowerupManager) {}

    public placeBomb(player: PlayerState, map: MapEngine) {
        if (!player.alive) return null
        if (player.activeBombs >= player.maxBombs) return null

        const tileX = Math.floor(player.x / TILE_SIZE);
        const tileY = Math.floor(player.y / TILE_SIZE);

        if (map.isBlocked(tileY, tileX)) return null

        for (const b of this.bombs.values()) {
            if (!b.exploded && b.tileX === tileX && b.tileY === tileY) {
                return null
            }
        }

        const id = `${player.id}_${Date.now()}`;

        const bomb: Bomb = {
            id,
            ownerId: player.id,
            tileX,
            tileY,
            placedAt: Date.now(),
            range: player.bombRange,
            explodeAt: Date.now() + BOMB_TIMER,
            exploded: false
        }

        this.bombs.set(id, bomb)
        player.activeBombs++

        return bomb
    }

    public isBombAt(tileY: number, tileX: number): boolean {
        for (const b of this.bombs.values()) {
            if (!b.exploded && b.tileY === tileY && b.tileX === tileX) return true;
        }
        return false;
    }

    public isBombAtBlocking(tileY: number, tileX: number, excludeOwnerId?: string): boolean {
        for (const b of this.bombs.values()) {
            if (b.exploded || b.tileY !== tileY || b.tileX !== tileX) continue;
            if (excludeOwnerId && b.ownerId === excludeOwnerId) continue;
            return true;
        }
        return false;
    }

    public update(map: MapEngine, players: Map<string, PlayerState>) {

        const now = Date.now();

        for (const bomb of this.bombs.values()) {
            if (bomb.exploded) continue
            if (now >= bomb.explodeAt) {
                this.explode(bomb, map, players)
                this.bombs.delete(bomb.id)
            }
        }

        this.explosions = this.explosions.filter(e => e.expiresAt >= now);
    }

    private explode(
        bomb: Bomb,
        map: MapEngine,
        players: Map<string, PlayerState>
    ) {
        const directions: [number, number][] = [
            [0, 0],
            [1, 0], [-1, 0],
            [0, 1], [0, -1]
        ];

        const explosionTiles: { x: number; y: number }[] = [];
        const grid = map.getGrid();

        for (const [dx, dy] of directions) {
            const ddx = dx ?? 0;
            const ddy = dy ?? 0;
            for (let r = 0; r <= bomb.range; r++) {
                const tx = bomb.tileX + ddx * r;
                const ty = bomb.tileY + ddy * r;

                const row = grid[ty];
                if (row === undefined) break;
                const tile = row[tx];
                if (tile === undefined || tile === TileType.Permanent) break;

                if (tile === TileType.Destructible) {
                    row[tx] = TileType.Floor;
                    this.powerups.maybeSpawn(tx, ty);
                }
                explosionTiles.push({ x: tx, y: ty });
            }
        }
        this.damagePlayers(explosionTiles, players)

        this.explosions.push({
            tiles: explosionTiles,
            expiresAt: Date.now() + EXPLOSION_DURATION
        })

        const owner = players.get(bomb.ownerId);
        if (owner) {
            owner.activeBombs = Math.max(0, owner.activeBombs - 1)
        }

        this.bombs.delete(bomb.id);
    }

    private damagePlayers(
        explosionTiles: { x: number, y: number }[],
        players: Map<string, PlayerState>) {

        const now = Date.now();

        for (const player of players.values()) {

            if (!player.alive) continue;
            if (player.invulnerableUntil && player.invulnerableUntil > now) continue;

            const tileX = Math.floor(player.x / TILE_SIZE);
            const tileY = Math.floor(player.y / TILE_SIZE);

            for (const tile of explosionTiles) {
                if (tile.x === tileX && tile.y === tileY) {
                    player.alive = false
                }
            }

        }
    }

    public getBombs(): Map<string, Bomb> {
        return this.bombs
    }

    public getExplosions(): Explosion[] {
        return this.explosions;
    }

    public removeBomb(id: string) {
        this.bombs.delete(id)
    }
}