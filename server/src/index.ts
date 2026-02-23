import express from 'express';
import http from "http"
import { Server } from "socket.io"
import dotenv from 'dotenv';
import cors from 'cors';

import { GameRoom } from "./game/GameRoom";
import { registerSocketHandlers } from "./network/socketHandlers";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());

const server = http.createServer(app)

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
})

const room = new GameRoom(io)

io.on("connection", (socket) => {
    registerSocketHandlers(socket, room);
})


server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`)
})