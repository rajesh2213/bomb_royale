import { MAP_WIDTH, MAP_HEIGHT, PLAYER_COUNT } from "../constants";

export enum TileType {
    Floor = 0,
    Permanent = 1,
    Destructible = 2,
}

type Spawn = { y: number; x: number };

const DESTRUCTIBLE_DENSITY = 0.20;
const MAX_LANE_LENGTH = 6;

export class MapEngine {

    private grid: TileType[][] = [];
    private spawnPoints: Spawn[] = [];

    private spacingX = 2;
    private spacingY = 2;
    private offsetX = 1;
    private offsetY = 1;

    constructor() {
        this.generate();
    }

    public generate() {
        this.initGrid();
        this.pickSkeletonMode();
        this.generateSkeleton();
        this.generateSpawns();
        this.applyRegionalDistortions();
        this.breakSmallPlazas();
        this.limitLongCorridors();
        this.limitOpenPlazas();
        this.injectPermanentFormations();
        this.ensureGlobalConnectivity();
        this.placeDestructibleClusters();
    }

    public getGrid() {
        return this.grid;
    }

    public isBlocked(tileY: number, tileX: number) {
        if (!this.isInBounds(tileY, tileX)) return true;

        const row = this.grid[tileY];
        return row !== undefined &&
            (row[tileX] === TileType.Permanent ||
                row[tileX] === TileType.Destructible);
    }

    public getLateJoinSpawn(
        activePlayers: { x: number; y: number }[]
    ): { x: number; y: number; invulnerableUntil: number } {

        let bestSpawn: Spawn | null = null;
        let bestScore = -Infinity;

        for (const spawn of this.spawnPoints) {
            const row = this.grid[spawn.y];
            if (row === undefined || row[spawn.x] !== TileType.Floor) continue;

            const safetyScore = this.computeSpawnSafetyScore(spawn);
            const densityPenalty = this.computeDensityPenalty(spawn, activePlayers);
            const finalScore = safetyScore - densityPenalty;

            if (finalScore > bestScore || (finalScore === bestScore && Math.random() < 0.5)) {
                bestScore = finalScore;
                bestSpawn = spawn;
            }
        }

        if (!bestSpawn) {
            const fallback = this.spawnPoints.find((s) => {
                const row = this.grid[s.y];
                return row !== undefined && row[s.x] === TileType.Floor;
            });
            bestSpawn = fallback ?? this.spawnPoints[0] ?? { y: 1, x: 1 };
        }

        return {
            x: (bestSpawn.x + 0.5) * 32,
            y: (bestSpawn.y + 0.5) * 32,
            invulnerableUntil: Date.now() + 1500
        };
    }

    private computeSpawnSafetyScore(spawn: Spawn): number {
        let score = 0;
        const radius = 6;

        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                const ny = spawn.y + dy;
                const nx = spawn.x + dx;
                if (!this.isInBounds(ny, nx)) continue;

                const row = this.grid[ny];
                const tile = row?.[nx];
                if (tile === TileType.Floor) score += 1;
                if (tile === TileType.Destructible) score += 0.5;
                if (tile === TileType.Permanent) score -= 0.2;
            }
        }

        return score;
    }

    private computeDensityPenalty(
        spawn: Spawn,
        players: { x: number; y: number }[]
    ): number {
        let penalty = 0;
        const radius = 8;
        const weight = 12;

        for (const p of players) {
            const tileX = Math.floor(p.x / 32);
            const tileY = Math.floor(p.y / 32);
            const dist = Math.abs(tileX - spawn.x) + Math.abs(tileY - spawn.y);

            if (dist > radius) continue;
            const proximityFactor = (radius - dist) / radius;
            penalty += proximityFactor * weight;
        }

        return penalty;
    }

    private initGrid() {
        this.grid = Array.from({ length: MAP_HEIGHT }, () =>
            Array.from({ length: MAP_WIDTH }, () => TileType.Floor)
        );
    }

    private isInBounds(y: number, x: number): boolean {
        return (
            y >= 1 && y < MAP_HEIGHT - 1 &&
            x >= 1 && x < MAP_WIDTH - 1
        );
    }

    private isBorder(x: number, y: number): boolean {
        return (
            x === 0 || y === 0 ||
            x === MAP_WIDTH - 1 ||
            y === MAP_HEIGHT - 1
        );
    }

    private hasTooManyPermanentNeighbors(y: number, x: number): boolean {
        let count = 0;

        const dirs: [number, number][] = [
            [1, 0], [-1, 0], [0, 1], [0, -1]
        ];

        for (const [dy, dx] of dirs) {
            const ny = y + dy;
            const nx = x + dx;

            if (!this.isInBounds(ny, nx)) continue;

            const row = this.grid[ny];
            if (row?.[nx] === TileType.Permanent) {
                count++;
            }
        }

        return count >= 2;
    }


    private pickSkeletonMode() {

        const r = Math.random();

        if (r < 0.30) {
            this.spacingX = 2;
            this.spacingY = 2;

            if (Math.random() < 0.5) {
                this.offsetX = 0;
                this.offsetY = 1;
            } else {
                this.offsetX = 1;
                this.offsetY = 0;
            }
        }
        else if (r < 0.55) {
            this.spacingX = 3;
            this.spacingY = 2;
        }
        else if (r < 0.80) {
            this.spacingX = 2;
            this.spacingY = 3;
        }
        else {
            this.spacingX = 3;
            this.spacingY = 3;
        }

        this.offsetX = Math.floor(Math.random() * this.spacingX);
        this.offsetY = Math.floor(Math.random() * this.spacingY);
    }

    private isSkeletonNode(x: number, y: number): boolean {
        return (
            (x - this.offsetX) % this.spacingX === 0 &&
            (y - this.offsetY) % this.spacingY === 0
        );
    }

    private generateSkeleton() {

        for (let y = 0; y < MAP_HEIGHT; y++) {
            const row = this.grid[y];
            if (!row) continue;

            for (let x = 0; x < MAP_WIDTH; x++) {

                if (this.isBorder(x, y)) {
                    row[x] = TileType.Permanent;
                    continue;
                }

                if (this.isSkeletonNode(x, y)) {
                    if (Math.random() < 0.65) {
                        if (!this.hasTooManyPermanentNeighbors(y, x)) {
                            row[x] = TileType.Permanent;
                        }
                    }
                }
            }
        }
    }


    private generateSpawns() {

        this.spawnPoints = [];

        const sectorsX = Math.ceil(Math.sqrt(PLAYER_COUNT));
        const sectorsY = Math.ceil(PLAYER_COUNT / sectorsX);

        const sectorWidth = Math.floor(MAP_WIDTH / sectorsX);
        const sectorHeight = Math.floor(MAP_HEIGHT / sectorsY);

        for (let sy = 0; sy < sectorsY; sy++) {
            for (let sx = 0; sx < sectorsX; sx++) {

                const cy = sy * sectorHeight + Math.floor(sectorHeight / 2);
                const cx = sx * sectorWidth + Math.floor(sectorWidth / 2);

                if (!this.isInBounds(cy, cx)) continue;

                const row = this.grid[cy];
                if (!row || row[cx] !== TileType.Floor) continue;

                this.spawnPoints.push({ y: cy, x: cx });

                for (let dy = 0; dy < 2; dy++) {
                    const zoneRow = this.grid[cy + dy];
                    if (!zoneRow) continue;
                    for (let dx = 0; dx < 2; dx++) {
                        zoneRow[cx + dx] = TileType.Floor;
                    }
                }
            }
        }
    }


    private applyRegionalDistortions() {

        const regionSize = 8;
        const regionsX = Math.floor(MAP_WIDTH / regionSize);
        const regionsY = Math.floor(MAP_HEIGHT / regionSize);

        const distortions = 3 + Math.floor(Math.random() * 3);

        for (let i = 0; i < distortions; i++) {

            const ry = Math.floor(Math.random() * regionsY);
            const rx = Math.floor(Math.random() * regionsX);

            this.distortRegion(ry, rx, regionSize);
        }
    }

    private distortRegion(ry: number, rx: number, size: number) {

        const baseY = ry * size;
        const baseX = rx * size;

        const type = Math.floor(Math.random() * 2);

        for (let i = 0; i < 1; i++) {
            const y = baseY + 1 + Math.floor(Math.random() * (size - 2));
            const x = baseX + 1 + Math.floor(Math.random() * (size - 2));

            if (!this.isInBounds(y, x)) continue;

            const row = this.grid[y];
            if (!row) continue;

            if (type === 0 && row[x] === TileType.Permanent) {
                row[x] = TileType.Floor;
            }

            if (type === 1 && row[x] === TileType.Floor) {
                if (!this.hasTooManyPermanentNeighbors(y, x)) {
                    row[x] = TileType.Permanent;
                }
            }
        }
    }

    private breakSmallPlazas() {
        for (let y = 1; y < MAP_HEIGHT - 2; y++) {
            const row = this.grid[y];
            const rowNext = this.grid[y + 1];
            if (!row || !rowNext) continue;

            for (let x = 1; x < MAP_WIDTH - 2; x++) {
                if (
                    row[x] === TileType.Floor &&
                    row[x + 1] === TileType.Floor &&
                    rowNext[x] === TileType.Floor &&
                    rowNext[x + 1] === TileType.Floor
                ) {
                    if (Math.random() < 0.35) {
                        if (Math.random() < 0.7) {
                            if (!this.hasTooManyPermanentNeighbors(y, x)) {
                                row[x] = TileType.Permanent;
                            }
                        } else {
                            row[x] = TileType.Floor;
                        }
                    }
                }
            }
        }
    }

    private limitLongCorridors() {

        for (let y = 1; y < MAP_HEIGHT - 1; y++) {

            const row = this.grid[y];
            if (!row) continue;

            let runStart = -1;

            for (let x = 1; x < MAP_WIDTH - 1; x++) {

                if (row[x] === TileType.Floor) {
                    if (runStart === -1) runStart = x;
                } else {

                    if (runStart !== -1) {
                        const runLength = x - runStart;

                        if (runLength > MAX_LANE_LENGTH) {
                            const breakX = runStart + Math.floor(runLength / 2);
                            row[breakX] = TileType.Destructible;
                        }
                    }

                    runStart = -1;
                }
            }
        }
    }

    private limitOpenPlazas(maxSize = 12) {

        const visited = new Set < string > ();
        const key = (y: number, x: number) => `${y},${x}`;

        for (let y = 1; y < MAP_HEIGHT - 1; y++) {
            const row = this.grid[y];
            if (row === undefined) continue;

            for (let x = 1; x < MAP_WIDTH - 1; x++) {

                if (row[x] !== TileType.Floor) continue;
                if (visited.has(key(y, x))) continue;

                const stack = [{ y, x }];
                const region: { y: number; x: number }[] = [];

                while (stack.length) {
                    const cell = stack.pop()!;
                    const k = key(cell.y, cell.x);
                    if (visited.has(k)) continue;
                    visited.add(k);
                    region.push(cell);

                    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                    for (const [dy, dx] of dirs) {
                        const ny = cell.y + dy;
                        const nx = cell.x + dx;
                        if (!this.isInBounds(ny, nx)) continue;
                        const nextRow = this.grid[ny];
                        if (nextRow === undefined || nextRow[nx] !== TileType.Floor) continue;
                        stack.push({ y: ny, x: nx });
                    }
                }

                if (region.length > maxSize) {
                    const mid = region[Math.floor(region.length / 2)];
                    if (mid && !this.isNearSpawn(mid.y, mid.x)) {
                        const midRow = this.grid[mid.y];
                        if (midRow !== undefined) {
                            if (!this.hasTooManyPermanentNeighbors(mid.y, mid.x)) {
                                midRow[mid.x] = TileType.Permanent;
                            }
                        }
                    }
                }
            }
        }
    }

    private injectPermanentFormations() {

        const formations = 1 + Math.floor(Math.random() * 2);

        for (let i = 0; i < formations; i++) {

            const y = 2 + Math.floor(Math.random() * (MAP_HEIGHT - 4));
            const x = 2 + Math.floor(Math.random() * (MAP_WIDTH - 4));

            const row = this.grid[y];
            if (row === undefined || row[x] !== TileType.Floor) continue;

            // Zig-zag
            if (!this.hasTooManyPermanentNeighbors(y, x)) {
                row[x] = TileType.Permanent;
            }
            if (row[x + 1] === TileType.Floor) {
                if (!this.hasTooManyPermanentNeighbors(y, x + 1)) {
                    row[x + 1] = TileType.Permanent;
                }
            }
        }
    }

    private ensureGlobalConnectivity() {

        const visited = new Set < string > ();
        const key = (y: number, x: number) => `${y},${x}`;

        let start: { y: number; x: number } | null = null;

        for (let y = 1; y < MAP_HEIGHT - 1 && !start; y++) {
            const row = this.grid[y];
            if (row === undefined) continue;
            for (let x = 1; x < MAP_WIDTH - 1; x++) {
                if (row[x] === TileType.Floor) {
                    start = { y, x };
                    break;
                }
            }
        }

        if (!start) return;

        const stack = [start];

        while (stack.length) {
            const { y, x } = stack.pop()!;
            const k = key(y, x);
            if (visited.has(k)) continue;
            visited.add(k);

            const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

            for (const [dy, dx] of dirs) {
                const ddy = dy ?? 0;
                const ddx = dx ?? 0;
                const ny = y + ddy;
                const nx = x + ddx;
                if (!this.isInBounds(ny, nx)) continue;
                const nextRow = this.grid[ny];
                if (nextRow === undefined || nextRow[nx] !== TileType.Floor) continue;
                stack.push({ y: ny, x: nx });
            }
        }

        // Reconnect isolated floors
        for (let y = 1; y < MAP_HEIGHT - 1; y++) {
            const row = this.grid[y];
            if (row === undefined) continue;
            for (let x = 1; x < MAP_WIDTH - 1; x++) {
                if (row[x] === TileType.Floor &&
                    !visited.has(key(y, x))) {

                    // reconnect by carving minimal hole
                    row[x] = TileType.Floor;
                }
            }
        }
    }

    private placeDestructibleClusters() {

        for (let y = 1; y < MAP_HEIGHT - 1; y++) {
            const row = this.grid[y];
            if (!row) continue;

            for (let x = 1; x < MAP_WIDTH - 1; x++) {

                if (row[x] !== TileType.Floor) continue;
                if (this.isInSpawnZone(y, x)) continue;

                if (Math.random() < DESTRUCTIBLE_DENSITY) {
                    row[x] = TileType.Destructible;
                }
            }
        }
    }

    private isInSpawnZone(ty: number, tx: number): boolean {
        for (const s of this.spawnPoints) {
            if (ty >= s.y && ty <= s.y + 1 && tx >= s.x && tx <= s.x + 1) return true;
        }
        return false;
    }

    private isNearSpawn(y: number, x: number): boolean {
        for (const s of this.spawnPoints) {
            if (Math.abs(s.y - y) < 3 &&
                Math.abs(s.x - x) < 3) {
                return true;
            }
        }
        return false;
    }
}