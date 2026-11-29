export interface GridGeometry {
  type: 'square' | 'hex'
  orientation?: 'pointy' | 'flat'
  metric?: 'chebyshev' | 'manhattan' | 'alternating' | 'euclidean'
  cellSize: number
  offsetX?: number
  offsetY?: number
  cols: number
  rows: number
}
export interface Cell { c: number; r: number }
export interface Point { x: number; y: number }

export function cellKey(c: number, r: number): string
export function parseKey(key: string): Cell | null
export function inBounds(grid: GridGeometry, c: number, r: number): boolean
export function cellCenter(grid: GridGeometry, c: number, r: number): Point
export function cellPolygon(grid: GridGeometry, c: number, r: number): Point[]
export function cellAt(grid: GridGeometry, x: number, y: number): Cell
export function distance(grid: GridGeometry, a: Cell, b: Cell): number
export function neighbors(grid: GridGeometry, c: number, r: number): Cell[]
export function cellsInRadius(grid: GridGeometry, c: number, r: number, radius: number): Cell[]
export function gridPixelSize(grid: GridGeometry): { width: number; height: number }
export function fitGridToImage(grid: GridGeometry, width: number, height: number): { cols: number; rows: number }
export function gridFromCount(grid: GridGeometry, width: number, height: number, count: number, axis?: 'x' | 'y'): { cellSize: number; cols: number; rows: number }
export function lineCells(grid: GridGeometry, a: Cell, b: Cell, nudge?: number): Cell[]
export function footprint(grid: GridGeometry, c: number, r: number, size: number): Cell[]
