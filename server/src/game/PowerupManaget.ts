import type { Powerup, PowerupType, PlayerState } from "shared/types";
import { TILE_SIZE } from "shared/constants";

export class PowerupManager {

    private powerups: Map<string, Powerup> = new Map();
    private SPAWN_CHANCE = 0.25;

    public maybeSpawn(tileX: number, tileY: number) {

        if (Math.random() > this.SPAWN_CHANCE) return null;

        const type: PowerupType =
            Math.random() < 0.5 ? "RANGE" : "BOMB";

        const id = `power_${tileX}_${tileY}_${Date.now()}`;

        const powerup: Powerup = {
            id,
            tileX,
            tileY,
            type
        };

        this.powerups.set(id, powerup);
        return powerup;
    }

    public update(players: Map<string, PlayerState>) {

        for (const player of players.values()) {

            if (!player.alive) continue;

            const tileX = Math.floor(player.x / TILE_SIZE);
            const tileY = Math.floor(player.y / TILE_SIZE);

            for (const powerup of this.powerups.values()) {

                if (powerup.tileX === tileX &&
                    powerup.tileY === tileY) {

                    this.applyPowerup(player, powerup);
                    this.powerups.delete(powerup.id);
                }
            }
        }
    }

    private applyPowerup(player: PlayerState, powerup: Powerup) {

        if (powerup.type === "RANGE") {
            player.bombRange++;
        }

        if (powerup.type === "BOMB") {
            player.maxBombs++;
        }
    }

    public getAll() {
        return Array.from(this.powerups.values());
    }
}