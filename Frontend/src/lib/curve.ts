export type Point = readonly [x: number, y: number]

/** A line through every point that eases in and out of each one and never overshoots. */
export const curve = (points: Point[]) =>
  points
    .map(([x, y], i) => {
      if (i === 0) return `M${x} ${y}`
      const [px, py] = points[i - 1]
      const mid = (px + x) / 2
      return `C${mid} ${py} ${mid} ${y} ${x} ${y}`
    })
    .join("")
