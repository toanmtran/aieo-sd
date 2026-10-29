// The featured system tasks show hand-built charts from public/charts rather
// than stored diagram code. Each is laid out 700px wide; `height` is its
// height at that width, or 0 when the chart reports its own height with a
// 'chart-resize' message.
export const SYSTEM_CHARTS: Record<string, { src: string; height: number }> = {
  'a0000001-0000-0000-0000-000000000001': { src: '/charts/chart-kolkata.html', height: 525 },
  'a0000001-0000-0000-0000-000000000002': { src: '/charts/chart-internet.html', height: 525 },
  'a0000001-0000-0000-0000-000000000003': { src: '/charts/chart-hotel.html', height: 0 },
}
