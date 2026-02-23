import Phaser from "phaser";
import { TileType } from "../../../../shared/map/MapEngine";
import { TILE_SIZE } from "../../../../shared/constants";

export default class MapSystem {

    private scene: Phaser.Scene;
    public walls!: Phaser.Physics.Arcade.StaticGroup;
    private tileMap: (Phaser.GameObjects.Rectangle | null)[][] = [];
    private hasRendered = false;
    private lastGrid: number[][] = [];

    get gridRendered(): boolean {
        return this.hasRendered;
    }

    constructor(scene: Phaser.Scene) {
        this.scene = scene;
        this.walls = this.scene.physics.add.staticGroup();
    }

    updateGrid(grid: number[][]) {
        if (!grid || grid.length === 0) return;

        if (!this.hasRendered) {
            this.hasRendered = true;
            this.lastGrid = grid.map((row) => [...row]);
            this.renderGrid(grid);
            return;
        }

        this.applyGridDiff(grid);
    }

    private applyGridDiff(grid: number[][]) {
        for (let y = 0; y < grid.length; y++) {
            const row = grid[y];
            const lastRow = this.lastGrid[y];
            const tileRow = this.tileMap[y];
            if (!row || !lastRow || !tileRow) continue;
            for (let x = 0; x < row.length; x++) {
                const now = row[x];
                const prev = lastRow[x];
                if (prev === TileType.Destructible && now === TileType.Floor) {
                    const oldTile = tileRow[x];
                    if (oldTile) {
                        this.walls.remove(oldTile);
                        oldTile.destroy();
                        tileRow[x] = null;
                    }
                    const worldX = x * TILE_SIZE;
                    const worldY = y * TILE_SIZE;
                    const floorRect = this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x222222)
                        .setOrigin(0)
                        .setDepth(0);
                    this.tileMap[y][x] = floorRect;
                }
            }
        }
        this.lastGrid = grid.map((row) => [...row]);
    }

    private renderGrid(grid: number[][]) {
        for (let y = 0; y < grid.length; y++) {
            const row = grid[y];
            if (!row) continue;
            if (!this.tileMap[y]) this.tileMap[y] = [];
            const tileRow = this.tileMap[y]!;
            for (let x = 0; x < row.length; x++) {
                const tile = row[x];
                const worldX = x * TILE_SIZE;
                const worldY = y * TILE_SIZE;

                if (tile === TileType.Floor) {
                    const rect = this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x222222)
                        .setOrigin(0)
                        .setDepth(0);
                    tileRow[x] = rect;
                } else if (tile === TileType.Permanent) {
                    const wall = this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x444444)
                        .setOrigin(0)
                        .setDepth(0);
                    this.scene.physics.add.existing(wall, true);
                    (wall.body as Phaser.Physics.Arcade.StaticBody).setSize(TILE_SIZE, TILE_SIZE, false);
                    this.walls.add(wall);
                    tileRow[x] = wall;
                } else if (tile === TileType.Destructible) {
                    const block = this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x8844ff)
                        .setOrigin(0)
                        .setDepth(0);
                    this.scene.physics.add.existing(block, true);
                    const bBody = (block.body as Phaser.Physics.Arcade.StaticBody);
                    bBody.setSize(TILE_SIZE, TILE_SIZE, false);
                    bBody.updateFromGameObject();
                    this.walls.add(block);
                    tileRow[x] = block;
                } else {
                    tileRow[x] = null;
                }
            }
        }
    }
}
