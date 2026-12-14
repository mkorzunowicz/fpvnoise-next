package dev.fpvnoise.media

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import kotlin.math.roundToInt

internal class Frame(val timeMs: Double, val width: Int, val height: Int, val rgb: ByteArray)

/**
 * One open video: MediaExtractor knows where every frame is, MediaMetadataRetriever decodes one.
 * Times outside this class are integer milliseconds counted as the desktop's FFmpeg adapter counts
 * them: a frame's rounded presentation time minus the container's start (its earliest sample on
 * any track, `start_time` in ffprobe).
 */
internal class Video private constructor(context: Context, uri: Uri, private val label: String) : AutoCloseable {
  private val extractor = MediaExtractor()
  private val retriever = MediaMetadataRetriever()
  private val format: MediaFormat
  private val width: Int
  private val height: Int
  private val startMs: Long
  private val durationMs: Double

  init {
    try {
      extractor.setDataSource(context, uri, null)
      retriever.setDataSource(context, uri)
    } catch (e: Exception) {
      close()
      throw UnreadableException(label, e)
    }
    val track = (0 until extractor.trackCount).firstOrNull {
      extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
    }
    if (track == null) {
      close()
      throw UnreadableException(label, IllegalArgumentException("no video track this phone can decode"))
    }
    format = extractor.getTrackFormat(track)
    width = format.getInteger(MediaFormat.KEY_WIDTH)
    height = format.getInteger(MediaFormat.KEY_HEIGHT)
    startMs = Math.round(containerStartUs() / 1000.0)
    for (i in 0 until extractor.trackCount) if (i != track) extractor.unselectTrack(i)
    val containerMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull()
    val trackMs = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) / 1000.0 else 0.0
    durationMs = Math.round(maxOf(containerMs ?: 0.0, trackMs)).toDouble()
  }

  /**
   * The earliest presentation time among the first samples of every track (ffprobe's `start_time`):
   * audio may start before video, and with B-frames decode order is not time order. Leaves every
   * track selected.
   */
  private fun containerStartUs(): Long {
    for (i in 0 until extractor.trackCount) extractor.selectTrack(i)
    extractor.seekTo(0, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    var min = Long.MAX_VALUE
    for (i in 0 until 32) {
      val t = extractor.sampleTime
      if (t < 0) break
      if (t < min) min = t
      if (!extractor.advance()) break
    }
    return if (min == Long.MAX_VALUE) 0 else min
  }

  fun probe(): Map<String, Any?> {
    val fps = frameRate()
    return mapOf(
      "durationMs" to durationMs,
      "frameDurationMs" to 1000.0 / fps,
      "width" to width,
      "height" to height,
      "fps" to fps,
      "mime" to format.getString(MediaFormat.KEY_MIME),
      "containerMime" to retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE),
      "date" to retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE),
    )
  }

  private fun frameRate(): Double {
    if (format.containsKey(MediaFormat.KEY_FRAME_RATE)) {
      val rate = try { format.getInteger(MediaFormat.KEY_FRAME_RATE).toDouble() } catch (_: ClassCastException) { format.getFloat(MediaFormat.KEY_FRAME_RATE).toDouble() }
      if (rate > 0) return rate
    }
    val count = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toDoubleOrNull()
    if (count != null && count > 0 && durationMs > 0) return count * 1000.0 / durationMs
    return 30.0
  }

  /**
   * `count` frames starting at the first frame at or after `timeMs` (the core's FrameSource.frames).
   * A time after the last frame starts but before the video ends gets that last frame.
   */
  fun frames(timeMs: Double, height: Int, count: Int): List<Frame> {
    // compared in the milliseconds callers see, so asking for a frame's reported time returns that frame
    val times = presentationTimesFrom(usAt(timeMs), count)
    val chosen = times.filter { msFromStart(it) >= timeMs }.take(count).ifEmpty {
      if (timeMs >= 0 && timeMs < durationMs && times.isNotEmpty()) listOf(times.last()) else throw NoFrameException(label, timeMs)
    }
    return chosen.map { decode(it, height) }
  }

  /** Sorted presentation times from the sync sample before `targetUs` until `need` of them (plus reorder slack) are at or after it, or the video ends. */
  private fun presentationTimesFrom(targetUs: Long, need: Int): List<Long> {
    // a frame reported as targetUs's millisecond may start up to half a millisecond before it; a
    // negative seek does not go to the start on Android, it skips the first frames
    val fromUs = (targetUs - 500).coerceAtLeast(0)
    extractor.seekTo(fromUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    val times = ArrayList<Long>()
    var atOrAfter = 0
    while (atOrAfter < need + REORDER_SLACK) {
      val t = extractor.sampleTime
      if (t < 0) break
      times.add(t)
      if (t >= fromUs) atOrAfter++
      if (!extractor.advance()) break
    }
    times.sort()
    return times
  }

  private fun decode(presentationUs: Long, outHeight: Int): Frame {
    // the width FFmpeg's scale=-2:<height> gives: the aspect ratio kept, rounded to an even number
    val outWidth = (width.toDouble() * outHeight / height / 2).roundToInt() * 2
    val decoded = retriever.getScaledFrameAtTime(presentationUs, MediaMetadataRetriever.OPTION_CLOSEST, outWidth, outHeight)
      ?: throw NoFrameException(label, msFromStart(presentationUs))
    val bitmap = if (decoded.width == outWidth && decoded.height == outHeight) decoded else Bitmap.createScaledBitmap(decoded, outWidth, outHeight, true).also { decoded.recycle() }
    val pixels = IntArray(outWidth * outHeight)
    bitmap.getPixels(pixels, 0, outWidth, 0, 0, outWidth, outHeight)
    bitmap.recycle()
    val rgb = ByteArray(outWidth * outHeight * 3)
    var o = 0
    for (p in pixels) {
      rgb[o++] = (p shr 16).toByte()
      rgb[o++] = (p shr 8).toByte()
      rgb[o++] = p.toByte()
    }
    return Frame(msFromStart(presentationUs), outWidth, outHeight, rgb)
  }

  /** A presentation time as the core sees it: integer milliseconds after the container's start. */
  private fun msFromStart(us: Long): Double = (Math.round(us / 1000.0) - startMs).toDouble()

  /** The presentation time of a core time. */
  private fun usAt(timeMs: Double): Long = Math.round((timeMs + startMs) * 1000)

  /** Keyframe times in [fromMs, toMs] (OUT-08). */
  fun keyframes(fromMs: Double, toMs: Double): List<Double> {
    // read half a millisecond either side, then keep what rounds into the range
    val toUs = usAt(toMs) + 500
    extractor.seekTo((usAt(fromMs) - 500).coerceAtLeast(0), MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    val out = ArrayList<Double>()
    while (true) {
      val t = extractor.sampleTime
      if (t < 0 || t > toUs) break
      val ms = msFromStart(t)
      if (ms >= fromMs && ms <= toMs && (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) out.add(ms)
      if (!extractor.advance()) break
    }
    return out
  }

  override fun close() {
    extractor.release()
    retriever.release()
  }

  companion object {
    /** Samples read past the last wanted one, since B-frames arrive out of presentation order. */
    private const val REORDER_SLACK = 4

    fun open(context: Context, uri: String): Video = Video(context, Uri.parse(uri), uri)
  }
}
