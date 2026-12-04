const rules = [
  {
    id: 'mp4-faststart', severity: 'concern', category: 'delivery',
    message: 'MP4 index follows media data; startup may be slow.',
    check: (structure) => structure.faststart === false,
    fix: { allStreams: true, args: ['-c', 'copy', '-movflags', '+faststart'], note: 'Remuxes all tracks without re-encoding. The output container must support every track.' }
  },
  {
    id: 'mp4-structure-invalid', severity: 'problem', category: 'playback',
    message: 'A top-level MP4 box is truncated or invalid.',
    check: (structure) => structure.status === 'invalid'
  },
  {
    id: 'mp4-structure-limited', severity: 'concern', category: 'inspection',
    message: 'MP4 box limit reached; index placement unknown.',
    check: (structure) => structure.status === 'limited'
  }
]

export default rules
