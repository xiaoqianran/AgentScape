import type { RuntimeNavigationAdapter } from './index.js';
export declare const createRecastNavigation: (options?:{cellSize?:number; cellHeight?:number; tileSize?:number; maxObstacles?:number; staticWorker?:boolean; incrementalMinTiles?:number})=>RuntimeNavigationAdapter;
