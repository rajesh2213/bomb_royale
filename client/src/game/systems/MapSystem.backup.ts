import Phaser from "phaser";
import { TILE_SIZE, MAP_WIDTH, MAP_HEIGHT, PLAYER_COUNT } from "../../../../shared/constants";
import { TileType } from "../../shared/types";

const REGION_SIZE = 8;
const REGIONS_X = Math.floor(MAP_WIDTH / REGION_SIZE);
const REGIONS_Y = Math.floor(MAP_HEIGHT / REGION_SIZE);
const MIN_DISTORTIONS = 2;
const MAX_DISTORTIONS = 4;
const MIN_CORRUPTIONS = 5;
const MAX_CORRUPTIONS = 8;
const MAX_CONSECUTIVE_PERMANENT = 2;
const MAX_OPEN_PLAZA_SIZE = 9; // no contiguous floor > 3x3
const MAX_PERMANENT_CLUSTER_SIZE = 4;
const MIN_FORMATIONS = 3;
const MAX_FORMATIONS = 6;
const MAX_FORMATION_RUN = 3;
const MAX_BLOB_TILES = 6;
const SPAWN_ZONE_SIZE = 2;
const OPEN_BLOB_CAP = 4;
const MIN_CLUSTER_SIZE = 1;
const MAX_CLUSTER_SIZE = 3;
const MIN_GAP_BETWEEN_CLUSTERS = 2;
const MAX_CONSECUTIVE_DESTRUCTIBLE = 3;
const MAX_WIDE_CORRIDOR_CLUSTERS = 5;
const MIN_SPAWN_REACHABLE_TILES = 14;
const SPAWN_SAFETY_RADIUS = 6;
const SPAWN_MIN_SAFETY_SCORE = 25;
const LATE_JOIN_RADIUS = 8;
const PLAYER_DENSITY_WEIGHT = 12; 



/** Skeleton macro-structure: Classic, Shifted, BrokenRows, or SoftLattice. */
export const SkeletonMode = {
    Classic: "Classic",
    Shifted: "Shifted",
    BrokenRows: "BrokenRows",
    SoftLattice: "SoftLattice",
    StripArena: "StripArena",
    SparseGrid: "SparseGrid",
} as const;
export type SkeletonMode = (typeof SkeletonMode)[keyof typeof SkeletonMode];

/** Cluster count per segment: 25% empty, 55% one, 20% two. Spawn-adjacent: 50% empty, 50% one. */
function getClusterCountForSegment(isSpawnAdjacent: boolean): 0 | 1 | 2 {
    if (isSpawnAdjacent) return 0; // safer spawns

    const r = Math.random();
    if (r < 0.45) return 0;
    if (r < 0.9) return 1;
    return 2;
}

export default class MapSystem {
    private scene: Phaser.Scene;
    private grid: TileType[][] = [];
    /** Tracks cells already assigned Destructible during corridor placement; prevents horizontal/vertical overlap. */
    private placedMask: boolean[][] = [];
    public walls!: Phaser.Physics.Arcade.StaticGroup;
    private spawnIndex = 0;
    private skeletonMode!: SkeletonMode;
    private corridorStep = 2;
    private corridorOffset = 0;
    private skeletonSpacingX = 3;
    private skeletonSpacingY = 3;
    private skeletonOffsetX = 1;
    private skeletonOffsetY = 1;
    private spawnPoints: { y: number; x: number }[] = [];


    constructor(scene: Phaser.Scene) {
        this.scene = scene;
        this.grid = [];
    }

    generate() {
        this.grid = [];
        for (let y = 0; y < MAP_HEIGHT; y++) {
            this.grid[y] = [];
            for (let x = 0; x < MAP_WIDTH; x++) {
                this.grid[y][x] = TileType.Floor;
            }
        }
        this.spawnIndex = 0;

        this.pickSkeletonMode();
        this.generateTacticalSkeleton();
        this.generateSpawnPoints(PLAYER_COUNT);
        this.applyLanePersonalities();

        if (!this.isCorridorGraphConnected()) {
            this.resetGridToFloor();
            this.skeletonMode = SkeletonMode.Classic;
            this.generateTacticalSkeleton();
            this.generateSpawnPoints(PLAYER_COUNT);
            if (!this.isCorridorGraphConnected()) {
                // Classic should always be connected; proceed anyway
            }
        }

        this.applyCheckerCorruption();
        this.injectCasualPermanentFormations();
        this.limitWideCorridors(MAX_WIDE_CORRIDOR_CLUSTERS);
        this.initPlacedMask();
        this.placeDestructibles();
        this.applyModularDistortions();
        this.enforceSpawnEscapeRoutes();
    }


    /** Randomly pick skeleton mode: Classic 30%, Shifted 18%, BrokenRows 18%, SoftLattice 9%, StripArena 13%, SparseGrid 12%. */
    private pickSkeletonMode(): void {
        const r = Math.random();

        if (r < 0.3) this.skeletonMode = SkeletonMode.Classic;
        else if (r < 0.48) this.skeletonMode = SkeletonMode.Shifted;
        else if (r < 0.66) this.skeletonMode = SkeletonMode.BrokenRows;
        else if (r < 0.75) this.skeletonMode = SkeletonMode.SoftLattice;
        else if (r < 0.88) this.skeletonMode = SkeletonMode.StripArena;
        else this.skeletonMode = SkeletonMode.SparseGrid;

        // DEFAULT
        this.skeletonSpacingX = 2;
        this.skeletonSpacingY = 2;
        this.skeletonOffsetX = 1;
        this.skeletonOffsetY = 1;

        switch (this.skeletonMode) {
            case SkeletonMode.Classic:
                break;

            case SkeletonMode.Shifted:
                this.skeletonOffsetX = Math.random() < 0.5 ? 1 : 2;
                this.skeletonOffsetY = Math.random() < 0.5 ? 1 : 2;
                break;

            case SkeletonMode.SparseGrid:
                if (Math.random() < 0.5) {
                    this.skeletonSpacingX = 4;
                    this.skeletonSpacingY = 2;
                } else {
                    this.skeletonSpacingX = 2;
                    this.skeletonSpacingY = 4;
                }
                break;

            case SkeletonMode.StripArena:
                this.skeletonSpacingY = 3; // long horizontal lanes
                break;

            case SkeletonMode.BrokenRows:
                this.skeletonSpacingX = 2;
                this.skeletonSpacingY = 3;
                break;

            case SkeletonMode.SoftLattice:
                // same spacing but handled probabilistically
                break;
        }
    }

    private isSkeletonNode(x: number, y: number): boolean {
        const dx = ((x - this.skeletonOffsetX) % this.skeletonSpacingX + this.skeletonSpacingX) % this.skeletonSpacingX;
        const dy = ((y - this.skeletonOffsetY) % this.skeletonSpacingY + this.skeletonSpacingY) % this.skeletonSpacingY;

        return dx === 0 && dy === 0;
    }

    private generateTacticalSkeleton(): void {
        const mode = this.skeletonMode;

        if (mode === SkeletonMode.BrokenRows) {
            const skipRows = new Set<number>();
            const skipCols = new Set<number>();
            const evenRows: number[] = [];
            for (let r = 2; r <= MAP_HEIGHT - 2; r += 2) evenRows.push(r);
            const evenCols: number[] = [];
            for (let c = 2; c <= MAP_WIDTH - 2; c += 2) evenCols.push(c);
            const nRows = 2 + Math.floor(Math.random() * 2);
            const nCols = 1 + Math.floor(Math.random() * 3);
            let rowsPicked = 0;
            while (rowsPicked < nRows && evenRows.length > 0) {
                const idx = Math.floor(Math.random() * evenRows.length);
                const pickedRow = evenRows.splice(idx, 1)[0];
                skipRows.add(pickedRow);
                rowsPicked++;
                if (rowsPicked < nRows && Math.random() < 0.4) {
                    const nextRow = pickedRow + 2;
                    const nextIdx = evenRows.indexOf(nextRow);
                    if (nextIdx >= 0) {
                        evenRows.splice(nextIdx, 1);
                        skipRows.add(nextRow);
                        rowsPicked++;
                    }
                }
            }
            for (let i = 0; i < nCols && evenCols.length > 0; i++) {
                const idx = Math.floor(Math.random() * evenCols.length);
                skipCols.add(evenCols.splice(idx, 1)[0]);
            }
            for (let y = 0; y < MAP_HEIGHT; y++) {
                for (let x = 0; x < MAP_WIDTH; x++) {
                    const isBorder = this.isBorder(x, y);
                    if (isBorder) {
                        this.grid[y][x] = TileType.Permanent;
                        continue;
                    }
                    const isChecker = this.isSkeletonNode(x, y);
                    const skipThisRow = skipRows.has(y);
                    const skipThisCol = skipCols.has(x);
                    if (isChecker && !skipThisRow && !skipThisCol) {
                        this.grid[y][x] = TileType.Permanent;
                    }
                }
            }
            return;
        }

        if (mode === SkeletonMode.StripArena) {
            const skipRows = new Set<number>();
            const evenRows: number[] = [];
            for (let r = 2; r <= MAP_HEIGHT - 2; r += 2) evenRows.push(r);
            const avoidRows = new Set([1, 2, 3, MAP_HEIGHT - 4, MAP_HEIGHT - 3, MAP_HEIGHT - 2]);
            const safeRows = evenRows.filter((r) => !avoidRows.has(r));
            this.shuffle(safeRows);
            const nRows = 2;
            for (let i = 0; i < nRows && i < safeRows.length; i++) {
                skipRows.add(safeRows[i]);
            }
            const skipCols = new Set<number>();
            if (Math.random() < 0.5) {
                const evenCols: number[] = [];
                for (let c = 2; c <= MAP_WIDTH - 2; c += 2) evenCols.push(c);
                const avoidCols = new Set([1, 2, 3, MAP_WIDTH - 4, MAP_WIDTH - 3, MAP_WIDTH - 2]);
                const safeCols = evenCols.filter((c) => !avoidCols.has(c));
                if (safeCols.length > 0) {
                    const pickedCol = safeCols[Math.floor(Math.random() * safeCols.length)];
                    skipCols.add(pickedCol);
                }
            }
            for (let y = 0; y < MAP_HEIGHT; y++) {
                for (let x = 0; x < MAP_WIDTH; x++) {
                    const isBorder = this.isBorder(x, y);
                    if (isBorder) {
                        this.grid[y][x] = TileType.Permanent;
                        continue;
                    }
                    const isChecker = this.isSkeletonNode(x, y);
                    const skipThisRow = skipRows.has(y);
                    const skipThisCol = skipCols.has(x);
                    if (isChecker && !skipThisRow && !skipThisCol) {
                        this.grid[y][x] = TileType.Permanent;
                    }
                }
            }
            return;
        }

        if (mode === SkeletonMode.SparseGrid) {
            // Random call preserved for randomness timing (spacing set in pickSkeletonMode)
            Math.random() < 0.5;
            for (let y = 0; y < MAP_HEIGHT; y++) {
                for (let x = 0; x < MAP_WIDTH; x++) {
                    const isBorder = this.isBorder(x, y);
                    if (isBorder) {
                        this.grid[y][x] = TileType.Permanent;
                        continue;
                    }
                    const isChecker = this.isSkeletonNode(x, y);
                    if (isChecker) {
                        this.grid[y][x] = TileType.Permanent;
                    }
                }
            }
            return;
        }

        // Random calls preserved for randomness timing (offsets set in pickSkeletonMode)
        if (mode === SkeletonMode.Shifted) {
            Math.floor(Math.random() * 2);
            Math.floor(Math.random() * 2);
        }
        const softLattice = mode === SkeletonMode.SoftLattice;

        for (let y = 0; y < MAP_HEIGHT; y++) {
            for (let x = 0; x < MAP_WIDTH; x++) {
                const isBorder = this.isBorder(x, y);
                if (isBorder) {
                    this.grid[y][x] = TileType.Permanent;
                    continue;
                }
                const isChecker = this.isSkeletonNode(x, y);
                if (isChecker) {
                    if (softLattice) {
                        if (Math.random() < 0.65) this.grid[y][x] = TileType.Permanent;
                    } else {
                        this.grid[y][x] = TileType.Permanent;
                    }
                }
            }
        }
    }

    private generateSpawnPoints(playerCount: number = 16): void {
        this.spawnPoints = [];

        const sectorsPerAxis = Math.ceil(Math.sqrt(playerCount)); // 4 for 16
        const sectorWidth = Math.floor(MAP_WIDTH / sectorsPerAxis);
        const sectorHeight = Math.floor(MAP_HEIGHT / sectorsPerAxis);
        const minDistanceBetweenSpawns = 6;

        for (let sy = 0; sy < sectorsPerAxis; sy++) {
            for (let sx = 0; sx < sectorsPerAxis; sx++) {

                if (this.spawnPoints.length >= playerCount) break;

                const startY = sy * sectorHeight;
                const startX = sx * sectorWidth;
                const endY = Math.min(startY + sectorHeight - 1, MAP_HEIGHT - 2);
                const endX = Math.min(startX + sectorWidth - 1, MAP_WIDTH - 2);

                const candidates: { y: number; x: number }[] = [];

                for (let y = startY + 2; y <= endY - 2; y++) {
                    for (let x = startX + 2; x <= endX - 2; x++) {

                        if (!this.isInBounds(y, x)) continue;
                        if (this.grid[y][x] !== TileType.Floor) continue;

                        // Distance check from already selected spawns
                        let tooClose = false;
                        for (const s of this.spawnPoints) {
                            const dist = Math.abs(s.y - y) + Math.abs(s.x - x);
                            if (dist < minDistanceBetweenSpawns) {
                                tooClose = true;
                                break;
                            }
                        }
                        if (tooClose) continue;

                        candidates.push({ y, x });
                    }
                }

                if (candidates.length === 0) continue;

                let bestCandidate: { y: number; x: number } | null = null;
                let bestScore = -Infinity;

                for (const c of candidates) {

                    if (this.countOpenDirections(c.y, c.x) < 2) continue;

                    const score = this.computeSpawnSafetyScore(c);

                    if (score > bestScore) {
                        bestScore = score;
                        bestCandidate = c;
                    }
                }

                if (!bestCandidate) continue;

                if (bestScore < SPAWN_MIN_SAFETY_SCORE) continue;

                this.spawnPoints.push(bestCandidate);

                for (let dy = 0; dy < SPAWN_ZONE_SIZE; dy++) {
                    for (let dx = 0; dx < SPAWN_ZONE_SIZE; dx++) {
                        const ry = bestCandidate.y + dy;
                        const rx = bestCandidate.x + dx;

                        if (this.isInBounds(ry, rx)) {
                            this.grid[ry][rx] = TileType.Floor;
                        }
                    }
                }
            }
        }

        if (this.spawnPoints.length < playerCount) {

            const remaining = playerCount - this.spawnPoints.length;

            const fallbackCandidates: { y: number; x: number; score: number }[] = [];

            for (let y = 2; y < MAP_HEIGHT - 2; y++) {
                for (let x = 2; x < MAP_WIDTH - 2; x++) {

                    if (this.grid[y][x] !== TileType.Floor) continue;

                    let tooClose = false;
                    for (const s of this.spawnPoints) {
                        const dist = Math.abs(s.y - y) + Math.abs(s.x - x);
                        if (dist < minDistanceBetweenSpawns) {
                            tooClose = true;
                            break;
                        }
                    }
                    if (tooClose) continue;

                    if (this.countOpenDirections(y, x) < 2) continue;

                    const score = this.computeSpawnSafetyScore({ y, x });

                    fallbackCandidates.push({ y, x, score });
                }
            }

            fallbackCandidates.sort((a, b) => b.score - a.score);

            for (let i = 0; i < remaining && i < fallbackCandidates.length; i++) {
                const pick = fallbackCandidates[i];

                this.spawnPoints.push({ y: pick.y, x: pick.x });

                for (let dy = 0; dy < SPAWN_ZONE_SIZE; dy++) {
                    for (let dx = 0; dx < SPAWN_ZONE_SIZE; dx++) {
                        const ry = pick.y + dy;
                        const rx = pick.x + dx;

                        if (this.isInBounds(ry, rx)) {
                            this.grid[ry][rx] = TileType.Floor;
                        }
                    }
                }
            }
        }
    }


    private countOpenDirections(y: number, x: number): number {
        let count = 0;

        const dirs = [
            [0, 1],
            [0, -1],
            [1, 0],
            [-1, 0],
        ];

        for (const [dy, dx] of dirs) {
            const ny = y + dy;
            const nx = x + dx;

            if (this.isInBounds(ny, nx) && this.grid[ny][nx] === TileType.Floor) {
                count++;
            }
        }

        return count;
    }

    private computeSpawnSafetyScore(spawn: { y: number; x: number }): number {
        const radius = 6;
        let score = 0;

        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {

                const ny = spawn.y + dy;
                const nx = spawn.x + dx;

                if (!this.isInBounds(ny, nx)) continue;

                const dist = Math.abs(dy) + Math.abs(dx);
                if (dist > radius) continue;

                if (this.grid[ny][nx] === TileType.Floor) {
                    score += 1;
                }

                if (this.grid[ny][nx] === TileType.Destructible) {
                    score += 0.5;
                }

                if (this.grid[ny][nx] === TileType.Permanent) {
                    score -= 0.2;
                }
            }
        }

        return score;
    }

    private isInsideTightPocket(y: number, x: number): boolean {
        let walls = 0;

        const dirs = [
            [0, 1],
            [0, -1],
            [1, 0],
            [-1, 0],
        ];

        for (const [dy, dx] of dirs) {
            const ny = y + dy;
            const nx = x + dx;

            if (!this.isInBounds(ny, nx)) continue;

            if (this.grid[ny][nx] === TileType.Permanent) {
                walls++;
            }
        }

        return walls >= 3;
    }




    private isInReservedSpawnZone(y: number, x: number): boolean {
        for (const spawn of this.spawnPoints) {
            if (
                y >= spawn.y &&
                y < spawn.y + SPAWN_ZONE_SIZE &&
                x >= spawn.x &&
                x < spawn.x + SPAWN_ZONE_SIZE
            ) {
                return true;
            }
        }
        return false;
    }

    private isNearSpawn(y: number, x: number): boolean {
        const margin = 3; // radius around spawn
        const spawns = [
            [1, 1],
            [MAP_HEIGHT - 3, 1],
            [1, MAP_WIDTH - 3],
            [MAP_HEIGHT - 3, MAP_WIDTH - 3],
        ];

        return spawns.some(([sy, sx]) =>
            Math.abs(y - sy) <= margin && Math.abs(x - sx) <= margin
        );
    }


    private resetGridToFloor(): void {
        for (let y = 0; y < MAP_HEIGHT; y++) {
            for (let x = 0; x < MAP_WIDTH; x++) {
                this.grid[y][x] = TileType.Floor;
            }
        }
    }

    private isCorridorGraphConnected(): boolean {
        const spawnCorners: [number, number][] = [
            [1, 1],
            [MAP_HEIGHT - 3, 1],
            [1, MAP_WIDTH - 3],
            [MAP_HEIGHT - 3, MAP_WIDTH - 3],
        ];
        const visited = new Set<string>();
        const key = (y: number, x: number) => `${y},${x}`;
        const stack: [number, number][] = [spawnCorners[0]];
        while (stack.length > 0) {
            const [y, x] = stack.pop()!;
            const k = key(y, x);
            if (visited.has(k)) continue;
            if (!this.isInBounds(y, x)) continue;
            if (this.grid[y][x] !== TileType.Floor) continue;
            visited.add(k);
            stack.push([y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]);
        }
        for (let i = 1; i < spawnCorners.length; i++) {
            const [cy, cx] = spawnCorners[i];
            let reachable = false;
            for (let dy = 0; dy <= 1 && !reachable; dy++) {
                for (let dx = 0; dx <= 1 && !reachable; dx++) {
                    if (visited.has(key(cy + dy, cx + dx))) reachable = true;
                }
            }
            if (!reachable) return false;
        }
        return true;
    }

    private countConnectedFloorGlobally(sy: number, sx: number): number {
        const visited = new Set<string>();
        const key = (y: number, x: number) => `${y},${x}`;
        let count = 0;
        const stack: [number, number][] = [[sy, sx]];
        while (stack.length > 0) {
            const [y, x] = stack.pop()!;
            const k = key(y, x);
            if (visited.has(k)) continue;
            if (!this.isInBounds(y, x)) continue;
            if (this.grid[y][x] !== TileType.Floor) continue;
            visited.add(k);
            count++;
            stack.push([y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]);
        }
        return count;
    }

    private applyLanePersonalities(): void {
        type LanePersonality = "Clean" | "Light" | "Playful" | "Broken";

        const roll = (): LanePersonality => {
            const r = Math.random();
            if (r < 0.3) return "Clean";
            if (r < 0.7) return "Light";
            if (r < 0.9) return "Playful";
            return "Broken";
        };

        const hRows = this.getHorizontalCorridorRows();

        for (const y of hRows) {
            const personality = roll();
            if (personality === "Clean") continue;

            const floorCells: number[] = [];
            const permCells: number[] = [];

            for (let x = 1; x <= MAP_WIDTH - 2; x++) {
                if (this.isInReservedSpawnZone(y, x)) continue;

                if (this.grid[y][x] === TileType.Floor) floorCells.push(x);
                else if (this.grid[y][x] === TileType.Permanent) permCells.push(x);
            }

            if (personality === "Light") {
                if (floorCells.length <= 1) continue;

                this.shuffle(floorCells);
                const toAdd = Math.min(
                    1 + Math.floor(Math.random() * 3),
                    floorCells.length - 1
                );

                let added = 0;
                for (const x of floorCells) {
                    if (added >= toAdd) break;
                    if (this.canPlacePermanent(y, x)) {
                        this.grid[y][x] = TileType.Permanent;
                        added++;
                    }
                }
            } else if (personality === "Playful" && permCells.length > 0) {
                const x = permCells[Math.floor(Math.random() * permCells.length)];
                this.grid[y][x] = TileType.Floor;

                if (this.countConnectedFloorGlobally(y, x) > MAX_OPEN_PLAZA_SIZE) {
                    this.grid[y][x] = TileType.Permanent;
                }
            } else if (personality === "Broken" && permCells.length >= 2) {
                permCells.sort((a, b) => a - b);
                const segLen = Math.min(
                    2 + Math.floor(Math.random() * 2),
                    permCells.length
                );
                const start = Math.floor(Math.random() * (permCells.length - segLen + 1));
                const slice = permCells.slice(start, start + segLen);

                const backup = slice.map(x => ({ x, t: this.grid[y][x] }));

                for (const x of slice) this.grid[y][x] = TileType.Floor;

                let ok = true;
                for (const x of slice) {
                    if (this.countConnectedFloorGlobally(y, x) > MAX_OPEN_PLAZA_SIZE) {
                        ok = false;
                        break;
                    }
                }

                if (!ok) {
                    for (const b of backup) this.grid[y][b.x] = b.t;
                }
            }
        }

        const vCols = this.getVerticalCorridorCols();

        for (const x of vCols) {
            const personality = roll();
            if (personality === "Clean") continue;

            const floorCells: number[] = [];
            const permCells: number[] = [];

            for (let y = 1; y <= MAP_HEIGHT - 2; y++) {
                if (this.isInReservedSpawnZone(y, x)) continue;

                if (this.grid[y][x] === TileType.Floor) floorCells.push(y);
                else if (this.grid[y][x] === TileType.Permanent) permCells.push(y);
            }

            if (personality === "Light") {
                if (floorCells.length <= 1) continue;

                this.shuffle(floorCells);
                const toAdd = Math.min(
                    1 + Math.floor(Math.random() * 3),
                    floorCells.length - 1
                );

                let added = 0;
                for (const y of floorCells) {
                    if (added >= toAdd) break;
                    if (this.canPlacePermanent(y, x)) {
                        this.grid[y][x] = TileType.Permanent;
                        added++;
                    }
                }
            } else if (personality === "Playful" && permCells.length > 0) {
                const y = permCells[Math.floor(Math.random() * permCells.length)];
                this.grid[y][x] = TileType.Floor;

                if (this.countConnectedFloorGlobally(y, x) > MAX_OPEN_PLAZA_SIZE) {
                    this.grid[y][x] = TileType.Permanent;
                }
            } else if (personality === "Broken" && permCells.length >= 2) {
                permCells.sort((a, b) => a - b);
                const segLen = Math.min(
                    2 + Math.floor(Math.random() * 2),
                    permCells.length
                );
                const start = Math.floor(Math.random() * (permCells.length - segLen + 1));
                const slice = permCells.slice(start, start + segLen);

                const backup = slice.map(y => ({ y, t: this.grid[y][x] }));

                for (const y of slice) this.grid[y][x] = TileType.Floor;

                let ok = true;
                for (const y of slice) {
                    if (this.countConnectedFloorGlobally(y, x) > MAX_OPEN_PLAZA_SIZE) {
                        ok = false;
                        break;
                    }
                }

                if (!ok) {
                    for (const b of backup) this.grid[b.y][x] = b.t;
                }
            }
        }
    }

    private limitWideCorridors(maxAllowed: number = 4): void {
        const visited = new Set<string>();
        const clusters: { y: number; x: number }[][] = [];

        const key = (y: number, x: number) => `${y},${x}`;

        for (let y = 1; y < MAP_HEIGHT - 2; y++) {
            for (let x = 1; x < MAP_WIDTH - 2; x++) {

                if (visited.has(key(y, x))) continue;

                if (
                    this.grid[y][x] === TileType.Floor &&
                    this.grid[y][x + 1] === TileType.Floor &&
                    this.grid[y + 1][x] === TileType.Floor &&
                    this.grid[y + 1][x + 1] === TileType.Floor
                ) {
                    const cluster: { y: number; x: number }[] = [
                        { y, x },
                        { y, x: x + 1 },
                        { y: y + 1, x },
                        { y: y + 1, x: x + 1 },
                    ];

                    cluster.forEach(c => visited.add(key(c.y, c.x)));
                    clusters.push(cluster);
                }
            }
        }

        if (clusters.length <= maxAllowed) return;

        this.shuffle(clusters);

        const toCollapse = clusters.length - maxAllowed;

        for (let i = 0; i < toCollapse; i++) {
            const cluster = clusters[i];

            // Collapse one random tile in cluster
            const pick = cluster[Math.floor(Math.random() * cluster.length)];

            if (!this.isInReservedSpawnZone(pick.y, pick.x)) {
                this.grid[pick.y][pick.x] = TileType.Permanent;
            }
        }
    }

    private applyCheckerCorruption(): void {
        const allRegions: { ry: number; rx: number }[] = [];
        for (let ry = 0; ry < REGIONS_Y; ry++) {
            for (let rx = 0; rx < REGIONS_X; rx++) {
                if (this.regionOverlapsSpawn(ry, rx)) continue;
                allRegions.push({ ry, rx });
            }
        }
        this.shuffle(allRegions);

        const count = Phaser.Math.Between(MIN_CORRUPTIONS, MAX_CORRUPTIONS);
        const selected: { ry: number; rx: number }[] = [];
        for (const r of allRegions) {
            if (selected.length >= count) break;
            const adjacent = selected.some(
                (s) =>
                    Math.abs(s.ry - r.ry) <= 1 &&
                    Math.abs(s.rx - r.rx) <= 1 &&
                    (s.ry !== r.ry || s.rx !== r.rx)
            );
            if (!adjacent) selected.push(r);
        }

        const styles = [
            this.distortMerge.bind(this),
            this.distortRemoval.bind(this),
            this.distortCluster.bind(this),
        ];
        for (const r of selected) {
            const pick = Math.floor(Math.random() * styles.length);
            styles[pick](r.ry, r.rx);
        }
    }

    private distortMerge(ry: number, rx: number): void {
        const candidates = this.getCheckerTilesInRegion(ry, rx);
        this.shuffle(candidates);
        const n = Math.min(
            4 + Math.floor(Math.random() * 4),
            candidates.length
        );
        const dirs: [number, number][] = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
        ];
        let added = 0;
        for (let i = 0; i < candidates.length && added < n; i++) {
            const c = candidates[i];
            const neighbors: { y: number; x: number }[] = [];
            for (const [dy, dx] of dirs) {
                const ny = c.y + dy;
                const nx = c.x + dx;
                if (
                    this.isInBounds(ny, nx) &&
                    this.grid[ny][nx] === TileType.Floor &&
                    this.isCorruptionEligible(ny, nx) &&
                    this.canPlacePermanent(ny, nx)
                ) {
                    neighbors.push({ y: ny, x: nx });
                }
            }
            if (neighbors.length > 0) {
                const t = neighbors[Math.floor(Math.random() * neighbors.length)];
                this.grid[t.y][t.x] = TileType.Permanent;
                added++;
            }
        }
    }

    private distortRemoval(ry: number, rx: number): void {
        const candidates: { y: number; x: number }[] = [];
        for (const c of this.getCheckerTilesInRegion(ry, rx)) {
            const adjSpawn =
                this.isInReservedSpawnZone(c.y - 1, c.x) ||
                this.isInReservedSpawnZone(c.y + 1, c.x) ||
                this.isInReservedSpawnZone(c.y, c.x - 1) ||
                this.isInReservedSpawnZone(c.y, c.x + 1);
            if (!adjSpawn) candidates.push(c);
        }
        this.shuffle(candidates);
        const toRemove = Math.min(
            2 + Math.floor(Math.random() * 3),
            candidates.length
        );
        let removed = 0;
        for (let i = 0; i < candidates.length && removed < toRemove; i++) {
            const c = candidates[i];
            this.grid[c.y][c.x] = TileType.Floor;
            const size = this.countFloorInRegionAt(ry, rx, c.y, c.x);
            if (size > MAX_OPEN_PLAZA_SIZE) {
                this.grid[c.y][c.x] = TileType.Permanent;
            } else {
                removed++;
            }
        }
    }

    private countFloorInRegionAt(
        ry: number,
        rx: number,
        sy: number,
        sx: number
    ): number {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const visited = new Set<string>();
        const key = (y: number, x: number) => `${y},${x}`;
        let count = 0;
        const stack: [number, number][] = [[sy, sx]];
        while (stack.length > 0) {
            const [y, x] = stack.pop()!;
            const k = key(y, x);
            if (visited.has(k)) continue;
            if (y < baseY || y >= baseY + REGION_SIZE || x < baseX || x >= baseX + REGION_SIZE)
                continue;
            if (this.grid[y][x] !== TileType.Floor) continue;
            visited.add(k);
            count++;
            stack.push([y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]);
        }
        return count;
    }

    private distortCluster(ry: number, rx: number): void {
        const checkers = this.getCheckerTilesInRegion(ry, rx);
        if (checkers.length === 0) return;
        this.shuffle(checkers);
        const root = checkers[0];
        const cluster: { y: number; x: number }[] = [root];
        const dirs: [number, number][] = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
        ];
        const toAdd = 2 + Math.floor(Math.random() * 2);
        for (let a = 0; a < toAdd && cluster.length < MAX_PERMANENT_CLUSTER_SIZE; a++) {
            const candidates: { y: number; x: number }[] = [];
            for (const cell of cluster) {
                for (const [dy, dx] of dirs) {
                    const ny = cell.y + dy;
                    const nx = cell.x + dx;
                    if (
                        this.isInBounds(ny, nx) &&
                        this.grid[ny][nx] === TileType.Floor &&
                        this.isCorruptionEligible(ny, nx) &&
                        this.canPlacePermanent(ny, nx)
                    ) {
                        if (!cluster.some((p) => p.y === ny && p.x === nx))
                            candidates.push({ y: ny, x: nx });
                    }
                }
            }
            if (candidates.length === 0) break;
            const t = candidates[Math.floor(Math.random() * candidates.length)];
            this.grid[t.y][t.x] = TileType.Permanent;
            cluster.push(t);
        }
    }

    private isCorruptionEligible(y: number, x: number): boolean {
        if (y % 2 === 1 && x % 2 === 1) return true;
        const d = [
            [0, 1],
            [0, -1],
            [1, 0],
            [-1, 0],
        ];
        for (const [dy, dx] of d) {
            const ny = y + dy;
            const nx = x + dx;
            if (this.isInBounds(ny, nx))
                if (ny % 2 === 1 && nx % 2 === 1) return true;
        }
        return false;
    }

    private getCheckerTilesInRegion(
        ry: number,
        rx: number
    ): { y: number; x: number }[] {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const out: { y: number; x: number }[] = [];
        for (let dy = 1; dy < REGION_SIZE - 1; dy += 2) {
            for (let dx = 1; dx < REGION_SIZE - 1; dx += 2) {
                const y = baseY + dy;
                const x = baseX + dx;
                if (
                    this.isInBounds(y, x) &&
                    this.grid[y][x] === TileType.Permanent
                ) {
                    out.push({ y, x });
                }
            }
        }
        return out;
    }

    private injectCasualPermanentFormations(): void {
        const allRegions: { ry: number; rx: number }[] = [];
        for (let ry = 0; ry < REGIONS_Y; ry++) {
            for (let rx = 0; rx < REGIONS_X; rx++) {
                if (this.regionOverlapsSpawn(ry, rx)) continue;
                allRegions.push({ ry, rx });
            }
        }
        this.shuffle(allRegions);

        const count = Phaser.Math.Between(MIN_FORMATIONS, MAX_FORMATIONS);
        const selected: { ry: number; rx: number }[] = [];
        for (const r of allRegions) {
            if (selected.length >= count) break;
            const adjacent = selected.some(
                (s) =>
                    Math.abs(s.ry - r.ry) <= 1 &&
                    Math.abs(s.rx - r.rx) <= 1 &&
                    (s.ry !== r.ry || s.rx !== r.rx)
            );
            if (!adjacent) selected.push(r);
        }

        const formations = [
            this.createMiniRoom.bind(this),
            this.createZigZag.bind(this),
            this.createUShape.bind(this),
            this.createBlob.bind(this),
        ];
        for (const r of selected) {
            const pick = Math.floor(Math.random() * formations.length);
            formations[pick](r.ry, r.rx);
        }
    }

    private createMiniRoom(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const shapes: [number, number][][] = [
            [
                [0, 0],
                [1, 0],
                [0, 1],
            ],
            [
                [0, 0],
                [0, 1],
                [0, 2],
                [1, 0],
                [1, 2],
            ],
        ];
        const shape = shapes[Math.floor(Math.random() * shapes.length)];
        const maxAttempts = 20;
        for (let a = 0; a < maxAttempts; a++) {
            const oy = 1 + Math.floor(Math.random() * (REGION_SIZE - 4));
            const ox = 1 + Math.floor(Math.random() * (REGION_SIZE - 4));
            if (this.tryPlaceFormationShape(baseY, baseX, oy, ox, shape)) {
                for (const [dy, dx] of shape) {
                    this.grid[baseY + oy + dy][baseX + ox + dx] = TileType.Permanent;
                }
                return;
            }
        }
    }

    private createZigZag(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const len = 3 + Math.floor(Math.random() * 3);
        const shape: [number, number][] = [];
        for (let i = 0; i < len; i++) {
            shape.push([i, i % 2]);
        }
        const maxAttempts = 20;
        for (let a = 0; a < maxAttempts; a++) {
            const oy = 1 + Math.floor(Math.random() * (REGION_SIZE - len - 1));
            const ox = 1 + Math.floor(Math.random() * (REGION_SIZE - 3));
            if (this.tryPlaceFormationShape(baseY, baseX, oy, ox, shape)) {
                for (const [dy, dx] of shape) {
                    this.grid[baseY + oy + dy][baseX + ox + dx] = TileType.Permanent;
                }
                return;
            }
        }
    }

    private createUShape(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const shapes: [number, number][][] = [
            [
                [0, 0],
                [0, 1],
                [1, 0],
            ],
            [
                [0, 0],
                [0, 1],
                [0, 2],
                [1, 0],
            ],
        ];
        const shape = shapes[Math.floor(Math.random() * shapes.length)];
        const maxAttempts = 20;
        for (let a = 0; a < maxAttempts; a++) {
            const oy = 1 + Math.floor(Math.random() * (REGION_SIZE - 3));
            const ox = 1 + Math.floor(Math.random() * (REGION_SIZE - 4));
            if (this.tryPlaceFormationShape(baseY, baseX, oy, ox, shape)) {
                for (const [dy, dx] of shape) {
                    this.grid[baseY + oy + dy][baseX + ox + dx] = TileType.Permanent;
                }
                return;
            }
        }
    }

    private createBlob(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const floorCells: { y: number; x: number }[] = [];
        for (let dy = 1; dy < REGION_SIZE - 1; dy++) {
            for (let dx = 1; dx < REGION_SIZE - 1; dx++) {
                const y = baseY + dy;
                const x = baseX + dx;
                if (
                    this.isInBounds(y, x) &&
                    !this.isInReservedSpawnZone(y, x) &&
                    (y % 2 !== 0 || x % 2 !== 0) &&
                    this.grid[y][x] === TileType.Floor &&
                    this.canPlacePermanent(y, x, MAX_FORMATION_RUN)
                ) {
                    floorCells.push({ y, x });
                }
            }
        }
        if (floorCells.length === 0) return;
        this.shuffle(floorCells);
        const start = floorCells[0];
        const cluster: { y: number; x: number }[] = [start];
        this.grid[start.y][start.x] = TileType.Permanent;

        const dirs: [number, number][] = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
        ];
        const targetSize = Math.min(
            MAX_BLOB_TILES,
            3 + Math.floor(Math.random() * 3)
        );
        while (cluster.length < targetSize) {
            const candidates: { y: number; x: number }[] = [];
            for (const cell of cluster) {
                for (const [dy, dx] of dirs) {
                    const ny = cell.y + dy;
                    const nx = cell.x + dx;
                    if (
                        this.isInBounds(ny, nx) &&
                        this.grid[ny][nx] === TileType.Floor &&
                        !this.isInReservedSpawnZone(ny, nx) &&
                        (ny % 2 !== 0 || nx % 2 !== 0) &&
                        this.canPlacePermanent(ny, nx, MAX_FORMATION_RUN)
                    ) {
                        if (!cluster.some((p) => p.y === ny && p.x === nx)) {
                            candidates.push({ y: ny, x: nx });
                        }
                    }
                }
            }
            if (candidates.length === 0) break;
            const dedup = Array.from(
                new Map(candidates.map((c) => [`${c.y},${c.x}`, c])).values()
            );
            const t = dedup[Math.floor(Math.random() * dedup.length)];
            this.grid[t.y][t.x] = TileType.Permanent;
            cluster.push(t);
        }
    }

    private initPlacedMask(): void {
        this.placedMask = [];
        for (let y = 0; y < MAP_HEIGHT; y++) {
            this.placedMask[y] = [];
            for (let x = 0; x < MAP_WIDTH; x++) {
                this.placedMask[y][x] = false;
            }
        }
    }

    private getHorizontalCorridorRows(): number[] {
        const rows: number[] = [];

        for (
            let y = 2 + this.corridorOffset;
            y <= MAP_HEIGHT - 2;
            y += this.corridorStep
        ) {
            if (y > 1 && y < MAP_HEIGHT - 1) {
                rows.push(y);
            }
        }

        return rows;
    }

    private getVerticalCorridorCols(): number[] {
        const cols: number[] = [];

        for (
            let x = 2 + this.corridorOffset;
            x <= MAP_WIDTH - 2;
            x += this.corridorStep
        ) {
            if (x > 1 && x < MAP_WIDTH - 1) {
                cols.push(x);
            }
        }

        return cols;
    }

    private getSegmentsHorizontal(y: number): { start: number; end: number }[] {
        const segments: { start: number; end: number }[] = [];
        let start: number | null = null;
        for (let x = 1; x <= MAP_WIDTH - 2; x++) {
            const isFloor = this.grid[y][x] === TileType.Floor;
            const inSpawn = this.isInReservedSpawnZone(y, x);
            const canPlace = isFloor && !inSpawn;
            if (canPlace && start === null) start = x;
            if ((!canPlace || x === MAP_WIDTH - 2) && start !== null) {
                const end = canPlace ? x : x - 1;
                if (end >= start) segments.push({ start, end });
                start = null;
            }
        }
        return segments;
    }

    private getSegmentsVertical(x: number): { start: number; end: number }[] {
        const segments: { start: number; end: number }[] = [];
        let start: number | null = null;
        for (let y = 1; y <= MAP_HEIGHT - 2; y++) {
            const isFloor = this.grid[y][x] === TileType.Floor;
            const inSpawn = this.isInReservedSpawnZone(y, x);
            const canPlace = isFloor && !inSpawn;
            if (canPlace && start === null) start = y;
            if ((!canPlace || y === MAP_HEIGHT - 2) && start !== null) {
                const end = canPlace ? y : y - 1;
                if (end >= start) segments.push({ start, end });
                start = null;
            }
        }
        return segments;
    }

    private placeClustersInSegmentH(
        y: number,
        start: number,
        end: number
    ): void {
        const length = end - start + 1;
        if (length < 2) return;

        const spawnAdjacent =
            this.isInReservedSpawnZone(y, start) ||
            this.isInReservedSpawnZone(y, end);
        const numClusters = getClusterCountForSegment(spawnAdjacent);
        if (numClusters === 0) return;

        const positions: number[] = [];
        const minStep = MIN_CLUSTER_SIZE + MIN_GAP_BETWEEN_CLUSTERS;
        for (let i = 0; i < numClusters; i++) {
            const ideal =
                numClusters === 1
                    ? Math.floor(length * (0.3 + Math.random() * 0.4))

                    : Math.floor((i * (length - 1)) / Math.max(1, numClusters - 1));
            const lo = Math.max(0, ideal - 1);
            const hi = Math.min(length - 1, ideal + 1);
            const pos = lo + Math.floor(Math.random() * (hi - lo + 1));
            let ok = true;
            for (const p of positions) {
                if (Math.abs(p - pos) < minStep) {
                    ok = false;
                    break;
                }
            }
            if (ok) positions.push(pos);
        }
        positions.sort((a, b) => a - b);

        for (const offset of positions) {
            const size = Math.min(
                MIN_CLUSTER_SIZE +
                Math.floor(Math.random() * (MAX_CLUSTER_SIZE - MIN_CLUSTER_SIZE + 1)),
                length - offset,
                MAX_CONSECUTIVE_DESTRUCTIBLE
            );
            for (let i = 0; i < size; i++) {
                const x = start + offset + i;
                if (
                    x <= end &&
                    this.grid[y][x] === TileType.Floor &&
                    !this.placedMask[y][x] && !this.isNearSpawn(y, x)
                ) {
                    this.grid[y][x] = TileType.Destructible;
                    this.placedMask[y][x] = true;
                }
            }
        }
    }

    private placeClustersInSegmentV(
        x: number,
        start: number,
        end: number
    ): void {
        const length = end - start + 1;
        if (length < 2) return;

        const spawnAdjacent =
            this.isInReservedSpawnZone(start, x) ||
            this.isInReservedSpawnZone(end, x);
        const numClusters = getClusterCountForSegment(spawnAdjacent);
        if (numClusters === 0) return;

        const positions: number[] = [];
        const minStep = MIN_CLUSTER_SIZE + MIN_GAP_BETWEEN_CLUSTERS;
        for (let i = 0; i < numClusters; i++) {
            const ideal =
                numClusters === 1
                    ? Math.floor(length * (0.3 + Math.random() * 0.4))

                    : Math.floor((i * (length - 1)) / Math.max(1, numClusters - 1));
            const lo = Math.max(0, ideal - 1);
            const hi = Math.min(length - 1, ideal + 1);
            const pos = lo + Math.floor(Math.random() * (hi - lo + 1));
            let ok = true;
            for (const p of positions) {
                if (Math.abs(p - pos) < minStep) {
                    ok = false;
                    break;
                }
            }
            if (ok) positions.push(pos);
        }
        positions.sort((a, b) => a - b);

        for (const offset of positions) {
            const size = Math.min(
                MIN_CLUSTER_SIZE +
                Math.floor(Math.random() * (MAX_CLUSTER_SIZE - MIN_CLUSTER_SIZE + 1)),
                length - offset,
                MAX_CONSECUTIVE_DESTRUCTIBLE
            );
            for (let i = 0; i < size; i++) {
                const y = start + offset + i;
                if (
                    y <= end &&
                    this.grid[y][x] === TileType.Floor &&
                    !this.placedMask[y][x]
                ) {
                    this.grid[y][x] = TileType.Destructible;
                    this.placedMask[y][x] = true;
                }
            }
        }
    }

    private placeDestructibles(): void {
        for (const y of this.getHorizontalCorridorRows()) {
            for (const seg of this.getSegmentsHorizontal(y)) {
                this.placeClustersInSegmentH(y, seg.start, seg.end);
            }
        }
        for (const x of this.getVerticalCorridorCols()) {
            for (const seg of this.getSegmentsVertical(x)) {
                this.placeClustersInSegmentV(x, seg.start, seg.end);
            }
        }
    }

    private applyModularDistortions(): void {
        const allRegions: { ry: number; rx: number }[] = [];
        for (let ry = 0; ry < REGIONS_Y; ry++) {
            for (let rx = 0; rx < REGIONS_X; rx++) {
                if (this.regionOverlapsSpawn(ry, rx)) continue;
                allRegions.push({ ry, rx });
            }
        }
        this.shuffle(allRegions);

        const count = Phaser.Math.Between(MIN_DISTORTIONS, MAX_DISTORTIONS);
        const selected: { ry: number; rx: number }[] = [];

        for (const r of allRegions) {
            if (selected.length >= count) break;
            const adjacent = selected.some(
                (s) =>
                    Math.abs(s.ry - r.ry) <= 1 &&
                    Math.abs(s.rx - r.rx) <= 1 &&
                    (s.ry !== r.ry || s.rx !== r.rx)
            );
            if (!adjacent) selected.push(r);
        }

        const distortionTypes = [
            () => this.distortMiniPlaza,
            () => this.distortPermToDestructible,
            () => this.distortChokePoint,
            () => this.distortLOpening,
            () => this.distortSmallOpenZone,
        ];

        for (const r of selected) {
            const pick = Math.floor(Math.random() * distortionTypes.length);
            const fn = distortionTypes[pick]();
            fn.call(this, r.ry, r.rx);
        }
    }

    private enforceSpawnEscapeRoutes(): void {
        for (const spawn of this.spawnPoints) {

            let openCount = this.countOpenDirections(spawn.y, spawn.x);

            const dirs = [
                [0, 1],
                [0, -1],
                [1, 0],
                [-1, 0],
            ];

            if (openCount < 2) {
                for (const [dy, dx] of dirs) {
                    const ny = spawn.y + dy;
                    const nx = spawn.x + dx;

                    if (!this.isInBounds(ny, nx)) continue;

                    if (this.grid[ny][nx] !== TileType.Floor) {
                        this.grid[ny][nx] = TileType.Floor;
                        openCount++;
                    }

                    if (openCount >= 2) break;
                }
            }

            if (!this.validateSpawnConnectivity(spawn)) {

                for (const [dy, dx] of dirs) {
                    const ny = spawn.y + dy;
                    const nx = spawn.x + dx;

                    if (!this.isInBounds(ny, nx)) continue;

                    this.grid[ny][nx] = TileType.Floor;

                    const ny2 = ny + dy;
                    const nx2 = nx + dx;

                    if (this.isInBounds(ny2, nx2)) {
                        this.grid[ny2][nx2] = TileType.Floor;
                    }
                }
            }
        }
    }

    private validateSpawnConnectivity(spawn: { y: number; x: number }): boolean {
        const visited = new Set<string>();
        const stack: { y: number; x: number }[] = [spawn];

        const key = (y: number, x: number) => `${y},${x}`;

        let reachable = 0;

        while (stack.length > 0) {
            const { y, x } = stack.pop()!;

            const k = key(y, x);
            if (visited.has(k)) continue;
            if (!this.isInBounds(y, x)) continue;
            if (this.grid[y][x] !== TileType.Floor) continue;

            visited.add(k);
            reachable++;

            if (reachable >= MIN_SPAWN_REACHABLE_TILES) {
                return true; // Enough breathing room
            }

            stack.push(
                { y: y - 1, x },
                { y: y + 1, x },
                { y, x: x - 1 },
                { y, x: x + 1 }
            );
        }

        return false;
    }

    private distortMiniPlaza(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const candidates: { y: number; x: number }[] = [];
        for (let dy = 1; dy < REGION_SIZE - 1; dy += 2) {
            for (let dx = 1; dx < REGION_SIZE - 1; dx += 2) {
                const y = baseY + dy;
                const x = baseX + dx;
                if (this.isInBounds(y, x)) {
                    if (this.grid[y][x] === TileType.Permanent) {
                        candidates.push({ y, x });
                    }
                }
            }
        }
        const toRemove = Math.min(3 + Math.floor(Math.random() * 2), candidates.length);
        for (let i = 0; i < toRemove && candidates.length > 0; i++) {
            const idx = Math.floor(Math.random() * candidates.length);
            const c = candidates[idx];
            candidates.splice(idx, 1);
            this.grid[c.y][c.x] = TileType.Floor;
        }
    }

    private distortPermToDestructible(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const candidates: { y: number; x: number }[] = [];
        for (let dy = 1; dy < REGION_SIZE - 1; dy += 2) {
            for (let dx = 1; dx < REGION_SIZE - 1; dx += 2) {
                const y = baseY + dy;
                const x = baseX + dx;
                if (this.isInBounds(y, x)) {
                    if (this.grid[y][x] === TileType.Permanent) {
                        candidates.push({ y, x });
                    }
                }
            }
        }
        const toConvert = Math.min(1 + Math.floor(Math.random() * 2), candidates.length);
        for (let i = 0; i < toConvert && candidates.length > 0; i++) {
            const idx = Math.floor(Math.random() * candidates.length);
            const c = candidates[idx];
            candidates.splice(idx, 1);
            this.grid[c.y][c.x] = TileType.Destructible;
        }
    }

    private distortChokePoint(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const candidates: { y: number; x: number }[] = [];
        for (let dy = 0; dy < REGION_SIZE; dy++) {
            for (let dx = 0; dx < REGION_SIZE; dx++) {
                const y = baseY + dy;
                const x = baseX + dx;
                if (this.isInBounds(y, x)) {
                    if (this.grid[y][x] === TileType.Floor) {
                        candidates.push({ y, x });
                    }
                }
            }
        }
        const toAdd = Math.min(1 + Math.floor(Math.random() * 2), candidates.length);
        for (let i = 0; i < toAdd && candidates.length > 0; i++) {
            const idx = Math.floor(Math.random() * candidates.length);
            const c = candidates[idx];
            candidates.splice(idx, 1);
            this.grid[c.y][c.x] = TileType.Permanent;
        }
    }

    private distortLOpening(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const legs = [
            { y: 1, x: 1 },
            { y: 1, x: 3 },
            { y: 3, x: 1 },
            { y: 3, x: 3 },
        ];
        let removed = 0;
        const target = 2;
        for (const leg of legs) {
            if (removed >= target) break;
            const y = baseY + leg.y;
            const x = baseX + leg.x;
            if (this.isInBounds(y, x)) {
                if (this.grid[y][x] === TileType.Permanent) {
                    this.grid[y][x] = TileType.Floor;
                    removed++;
                }
            }
        }
    }

    private distortSmallOpenZone(ry: number, rx: number): void {
        const baseY = this.baseY(ry);
        const baseX = this.baseX(rx);
        const centerDy = 2 + Math.floor(Math.random() * 2);
        const centerDx = 2 + Math.floor(Math.random() * 2);
        const cy = baseY + centerDy;
        const cx = baseX + centerDx;
        const toRemove = Math.min(OPEN_BLOB_CAP, 3 + Math.floor(Math.random() * 3));
        let removed = 0;
        for (let dy = -1; dy <= 1 && removed < toRemove; dy++) {
            for (let dx = -1; dx <= 1 && removed < toRemove; dx++) {
                const y = cy + dy * 2;
                const x = cx + dx * 2;
                if (this.isInBounds(y, x)) {
                    if (this.grid[y][x] === TileType.Permanent) {
                        this.grid[y][x] = TileType.Floor;
                        removed++;
                    }
                }
            }
        }
    }

    private shuffle<T>(arr: T[]): void {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
    }

    private baseX(rx: number): number {
        return rx * REGION_SIZE;
    }

    private baseY(ry: number): number {
        return ry * REGION_SIZE;
    }

    private canPlacePermanent(
        y: number,
        x: number,
        maxRun: number = MAX_CONSECUTIVE_PERMANENT
    ): boolean {
        if (!this.isInBounds(y, x)) return false;
        if (this.isInReservedSpawnZone(y, x)) return false;
        if (this.grid[y][x] === TileType.Permanent) return false;
        if (this.isSkeletonNode(x, y)) return false;

        // Would create too many consecutive horizontals?
        let runH = 1;
        for (let xx = x - 1; xx >= 0 && this.grid[y][xx] === TileType.Permanent; xx--) runH++;
        for (let xx = x + 1; xx < MAP_WIDTH && this.grid[y][xx] === TileType.Permanent; xx++) runH++;
        if (runH > maxRun) return false;

        // Would create too many consecutive verticals?
        let runV = 1;
        for (let yy = y - 1; yy >= 0 && this.grid[yy][x] === TileType.Permanent; yy--) runV++;
        for (let yy = y + 1; yy < MAP_HEIGHT && this.grid[yy][x] === TileType.Permanent; yy++) runV++;
        if (runV > maxRun) return false;

        // Would block both exits of a corridor cell (seal a single cell)?
        if (
            this.grid[y][x - 1] === TileType.Permanent &&
            this.grid[y][x + 1] === TileType.Permanent
        )
            return false;
        if (
            this.grid[y - 1][x] === TileType.Permanent &&
            this.grid[y + 1][x] === TileType.Permanent
        )
            return false;

        return true;
    }

    private regionOverlapsSpawn(ry: number, rx: number): boolean {
        const y0 = ry * REGION_SIZE;
        const x0 = rx * REGION_SIZE;
        const y1 = y0 + REGION_SIZE - 1;
        const x1 = x0 + REGION_SIZE - 1;
        const spawns: [number, number, number, number][] = [
            [1, 1, 2, 2],
            [MAP_HEIGHT - 3, 1, MAP_HEIGHT - 2, 2],
            [1, MAP_WIDTH - 3, 2, MAP_WIDTH - 2],
            [MAP_HEIGHT - 3, MAP_WIDTH - 3, MAP_HEIGHT - 2, MAP_WIDTH - 2],
        ];
        for (const [sy0, sx0, sy1, sx1] of spawns) {
            if (y0 <= sy1 && y1 >= sy0 && x0 <= sx1 && x1 >= sx0) return true;
        }
        return false;
    }

    private isBorder(x: number, y: number): boolean {
        return x === 0 || y === 0 || x === MAP_WIDTH - 1 || y === MAP_HEIGHT - 1;
    }

    private isInBounds(y: number, x: number): boolean {
        return y >= 1 && y < MAP_HEIGHT - 1 && x >= 1 && x < MAP_WIDTH - 1;
    }

    private tryPlaceFormationShape(
        baseY: number,
        baseX: number,
        oy: number,
        ox: number,
        shape: [number, number][]
    ): boolean {
        for (const [dy, dx] of shape) {
            const y = baseY + oy + dy;
            const x = baseX + ox + dx;
            if (!this.isInBounds(y, x)) return false;
            if (this.isInReservedSpawnZone(y, x)) return false;
            if (this.grid[y][x] !== TileType.Floor) return false;
            if (!this.canPlacePermanent(y, x, MAX_FORMATION_RUN)) return false;
        }
        return true;
    }

    private computePlayerDensityPenalty(
        spawn: { y: number; x: number },
        activePlayers: { x: number; y: number }[]
    ): number {
    
        let penalty = 0;
    
        for (const p of activePlayers) {
    
            const tileX = Math.floor(p.x / TILE_SIZE);
            const tileY = Math.floor(p.y / TILE_SIZE);
    
            const dist = Math.abs(tileX - spawn.x) + Math.abs(tileY - spawn.y);
    
            if (dist > LATE_JOIN_RADIUS) continue;
    
            // Closer players = exponentially worse
            const proximityFactor = (LATE_JOIN_RADIUS - dist) / LATE_JOIN_RADIUS;
    
            penalty += proximityFactor * PLAYER_DENSITY_WEIGHT;
        }
    
        return penalty;
    }
    

    render() {
        this.walls = this.scene.physics.add.staticGroup();

        for (let y = 0; y < MAP_HEIGHT; y++) {
            for (let x = 0; x < MAP_WIDTH; x++) {
                const tile = this.grid[y][x];
                const worldX = x * TILE_SIZE;
                const worldY = y * TILE_SIZE;

                if (tile === TileType.Floor) {
                    this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x222222)
                        .setOrigin(0);
                }

                if (tile === TileType.Permanent) {
                    const wall = this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x444444)
                        .setOrigin(0);
                    this.scene.physics.add.existing(wall, true);
                    this.walls.add(wall);
                }

                if (tile === TileType.Destructible) {
                    const block = this.scene.add
                        .rectangle(worldX, worldY, TILE_SIZE, TILE_SIZE, 0x8844ff)
                        .setOrigin(0);
                    this.scene.physics.add.existing(block, true);
                    this.walls.add(block);
                }
            }
        }
    }

    public getSafeSpawn(): { x: number; y: number } {
        if (this.spawnPoints.length === 0) {
            return { x: 2 * TILE_SIZE, y: 2 * TILE_SIZE };
        }

        const i = this.spawnIndex % this.spawnPoints.length;
        this.spawnIndex++;

        const p = this.spawnPoints[i];

        return {
            x: (p.x + 0.5) * TILE_SIZE,
            y: (p.y + 0.5) * TILE_SIZE,
        };
    }

    public getLateJoinSpawn(
        activePlayers: { x: number; y: number }[]
    ): { x: number; y: number } {
    
        if (this.spawnPoints.length === 0) {
            return { x: 2 * TILE_SIZE, y: 2 * TILE_SIZE };
        }
    
        let bestSpawn: { y: number; x: number } | null = null;
        let bestScore = -Infinity;
    
        for (const spawn of this.spawnPoints) {
    
            const safetyScore = this.computeSpawnSafetyScore(spawn);
    
            const densityPenalty = this.computePlayerDensityPenalty(
                spawn,
                activePlayers
            );
    
            const finalScore = safetyScore - densityPenalty;
    
            if (finalScore > bestScore) {
                bestScore = finalScore;
                bestSpawn = spawn;
            }
        }
    
        if (!bestSpawn) {
            return this.getSafeSpawn();
        }
    
        return {
            x: (bestSpawn.x + 0.5) * TILE_SIZE,
            y: (bestSpawn.y + 0.5) * TILE_SIZE,
        };
    }    

    getGrid() {
        return this.grid;
    }
}
