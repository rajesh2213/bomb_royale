import { useEffect, useRef } from "react";
import Game from '../game/Game';
import { TILE_SIZE, MAP_WIDTH, MAP_HEIGHT } from '../../../shared/constants';

const GAME_WIDTH_PX = MAP_WIDTH * TILE_SIZE;
const GAME_HEIGHT_PX = MAP_HEIGHT * TILE_SIZE;

export default function GamePage() {
    const gameRef = useRef<HTMLDivElement>(null);
    const gameInstance = useRef<Game | null>(null);

    useEffect(() => {
        if (gameRef.current) {
            gameInstance.current = new Game(gameRef.current);
        }

        return () => {
            gameInstance.current?.destroy();
        };
    }, []);

    return (
        <div
            ref={gameRef}
            style={{
                width: `${GAME_WIDTH_PX}px`,
                height: `${GAME_HEIGHT_PX}px`,
                margin: "0 auto"
            }}
        />
    );
}
