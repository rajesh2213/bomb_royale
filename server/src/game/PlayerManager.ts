import { PlayerState, PlayerInput } from "shared/types";
import { TILE_SIZE } from "shared/constants";
import { MapManager } from "./MapManager";
import { BombManager } from "./BombManager";

const PLAYER_HALF = 10;

export class PlayerManager {

    private players = new Map<string, PlayerState>();
    private map: MapManager;
    private bombs: BombManager;

    constructor(map: MapManager, bombs: BombManager) {
        this.map = map;
        this.bombs = bombs;
    }

    public addPlayer(id: string): PlayerState {
        const activePlayers = Array.from(this.players.values())
        const spawn = this.map.getSpawn(activePlayers)

        const player: PlayerState = {
            id,
            x: spawn.x,
            y: spawn.y,
            invulnerableUntil: spawn.invulnerableUntil,
            alive: true,
            maxBombs: 1,
            activeBombs: 0,
            bombRange: 2
        }

        this.players.set(id, player)
        return player
    }

    public removePlayer(id: string) {
        this.players.delete(id)
    }

    public handleInput(id: string, input: PlayerInput) {
        const player = this.players.get(id);
        if (!player) return;

        const speed = 3;
        const map = this.map.getEngine();
        const curX = player.x;
        const curY = player.y;

        const bodyOverlapsTile = (px: number, py: number, tileY: number, tileX: number): boolean => {
            const bodyLeft = px - PLAYER_HALF;
            const bodyRight = px + PLAYER_HALF;
            const bodyTop = py - PLAYER_HALF;
            const bodyBottom = py + PLAYER_HALF;
            const tileLeft = tileX * TILE_SIZE;
            const tileRight = (tileX + 1) * TILE_SIZE;
            const tileTop = tileY * TILE_SIZE;
            const tileBottom = (tileY + 1) * TILE_SIZE;
            return bodyRight > tileLeft && bodyLeft < tileRight && bodyBottom > tileTop && bodyTop < tileBottom;
        };

        const bodyOverlapsBlocked = (proposedX: number, proposedY: number): boolean => {
            const minTx = Math.floor((proposedX - PLAYER_HALF) / TILE_SIZE);
            const maxTx = Math.floor((proposedX + PLAYER_HALF) / TILE_SIZE);
            const minTy = Math.floor((proposedY - PLAYER_HALF) / TILE_SIZE);
            const maxTy = Math.floor((proposedY + PLAYER_HALF) / TILE_SIZE);
            for (let ty = minTy; ty <= maxTy; ty++) {
                for (let tx = minTx; tx <= maxTx; tx++) {
                    if (map.isBlocked(ty, tx)) return true;
                    if (this.bombs.isBombAt(ty, tx)) {
                        if (!bodyOverlapsTile(curX, curY, ty, tx)) return true;
                    }
                }
            }
            return false;
        };

        const allowMoveTo = (proposedX: number, proposedY: number) =>
            !bodyOverlapsBlocked(proposedX, proposedY);

        if (input.up) {
            const proposedY = player.y - speed;
            if (allowMoveTo(player.x, proposedY)) player.y = proposedY;
        }
        if (input.down) {
            const proposedY = player.y + speed;
            if (allowMoveTo(player.x, proposedY)) player.y = proposedY;
        }
        if (input.left) {
            const proposedX = player.x - speed;
            if (allowMoveTo(proposedX, player.y)) player.x = proposedX;
        }
        if (input.right) {
            const proposedX = player.x + speed;
            if (allowMoveTo(proposedX, player.y)) player.x = proposedX;
        }
    }

    public update() {
    }

    public getAllPlayers(): PlayerState[] {
        return Array.from(this.players.values());
    }

    public getPlayer(id: string): PlayerState | undefined {
        return this.players.get(id);
    }

    public getPlayersMap(): Map<string, PlayerState> {
        return this.players;
    }
}