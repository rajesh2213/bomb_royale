import { Server } from "socket.io";
import { PlayerManager } from "./PlayerManager";
import { MapManager } from "./MapManager";
import { BombManager } from "./BombManager";
import { PowerupManager } from "./PowerupManaget";

export class GameRoom {

    private io: Server;
    public players: PlayerManager;
    public map: MapManager;
    public bombs: BombManager;
    private powerups: PowerupManager;
    readonly roomId: string;
    private tickRate = 30;
    private interval: NodeJS.Timeout | undefined = undefined;

    constructor(io: Server, roomId: string = "default") {
        this.io = io;
        this.roomId = roomId;
        this.map = new MapManager();
        this.powerups = new PowerupManager();
        this.bombs = new BombManager(this.powerups);
        this.players = new PlayerManager(this.map, this.bombs);
        this.start();
    }

    start() {
        this.interval = setInterval(
            () => this.update(),
            1000 / this.tickRate
        );
    }

    private update() {
        this.players.update();
        this.bombs.update(
            this.map.getEngine(), 
            this.players.getPlayersMap()
        );

        this.powerups.update(
            this.players.getPlayersMap()
        );

        this.broadcastState();
    }

    emit(event: string, data: unknown) {
        this.io.to(this.roomId).emit(event, data);
    }

    private broadcastState() {
        this.io.to(this.roomId).emit("game_state", {
            players: this.players.getAllPlayers(),  
            bombs: Array.from(this.bombs.getBombs().values()),
            explosions: this.bombs.getExplosions(),
            powerups: this.powerups.getAll(),
            grid: this.map.getGrid()
        });
    }

}
