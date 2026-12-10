// Settings for this computer only (git-ignored, not published).
// The CLI and the dev scripts load this file when it exists. Variables already set in the shell win.
const bin = '/opt/homebrew/opt/ffmpeg-full/bin'
process.env.FFMPEG_PATH ||= `${bin}/ffmpeg`
process.env.FFPROBE_PATH ||= `${bin}/ffprobe`
