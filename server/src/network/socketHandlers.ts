import { Socket } from "socket.io";
import { GameRoom } from "../game/GameRoom";
import { PlayerInput } from "shared/types";

export function registerSocketHandlers(socket: Socket, room: GameRoom) {

    socket.on("join_game", () => {
        socket.join(room.roomId);
        const player = room.players.addPlayer(socket.id);
        socket.emit("player_spawn", player);
    });

    socket.on("move", (input: PlayerInput) => {
        room.players.handleInput(socket.id, input);
    });

    socket.on("place_bomb", () => {
        const player = room.players.getPlayer(socket.id);
        if(!player) return;

        const bomb = room.bombs.placeBomb(player, room.map.getEngine());
        if(!bomb) return
        
        room.emit("bomb_placed", {
            id: bomb.id,
            x: bomb.tileX,
            y: bomb.tileY,
            range: bomb.range,
        });
    })

    socket.on("disconnect", () => {
        room.players.removePlayer(socket.id);
    });
}
