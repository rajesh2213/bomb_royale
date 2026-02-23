import { MapEngine } from "shared/map/MapEngine";

export class MapManager {
    private engine: MapEngine;

    constructor() {
        this.engine = new MapEngine();
    }

    public getEngine(): MapEngine {
        return this.engine;
    }

    public getGrid() {
        return this.engine.getGrid();
    }

    public getSpawn(activePlayers: { x: number; y: number }[]) {
        return this.engine.getLateJoinSpawn(activePlayers);
    }
}
