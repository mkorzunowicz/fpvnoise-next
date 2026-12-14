package dev.fpvnoise.media

import android.content.Context
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.jni.ArrayBuffer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.typedarray.Float32Array
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal class NoFrameException(uri: String, timeMs: Double) : CodedException("ERR_NO_FRAME", "no frame at $timeMs ms in $uri", null)

internal class UnreadableException(uri: String, cause: Throwable?) :
  CodedException("ERR_UNREADABLE", "this phone cannot read $uri${cause?.message?.let { ": $it" } ?: ""}", cause)

/**
 * The phone's FrameSource and stage 2 runner (docs/specs/10-platform-adapters.md); the JS side is
 * src/adapters/frameSource.ts and src/adapters/cnnRunner.ts.
 * Times cross the bridge in milliseconds from the first video frame, as on desktop.
 */
class FpvnoiseMediaModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("the app context is gone")

  private val model = Model()

  override fun definition() = ModuleDefinition {
    Name("FpvnoiseMedia")

    OnDestroy { model.dispose() }

    AsyncFunction("loadModel") { path: String -> model.load(path) }

    /**
     * Stage 2 input, copied on the JS thread (a synchronous function): JS memory read from the async
     * queue crashes Hermes. Returns the id runModel takes.
     */
    Function("putModelInput") { input: Float32Array, dims: List<Double> ->
      val bytes = ByteArray(input.byteLength).also { input.read(it, 0, input.byteLength) }
      model.put(bytes, dims.map { it.toLong() }.toLongArray())
    }

    AsyncFunction("runModel") { inputId: Int ->
      val (values, shape) = model.run(inputId)
      mapOf("data" to values, "dims" to shape.map { it.toDouble() })
    }

    AsyncFunction("disposeModel") { model.dispose() }

    AsyncFunction("probe") { uri: String -> Video.open(context, uri).use { it.probe() } }

    /**
     * Every request's frames in one buffer, little-endian: per request an int32 frame count, then
     * per frame a float64 time (ms), int32 width, int32 height and width * height * 3 RGB bytes.
     * `requests` is flat, three numbers each: time (ms), height, count. Plain numbers, because an
     * object argument is read lazily, from this background queue, which crashes Hermes.
     */
    AsyncFunction("framesAt") { uri: String, requests: List<Double> ->
      val batch = Video.open(context, uri).use { video ->
        requests.chunked(3).map { (timeMs, height, count) -> video.frames(timeMs, height.toInt(), count.toInt()) }
      }
      var size = 4 * batch.size
      for (frames in batch) for (f in frames) size += 16 + f.rgb.size
      val out = ByteBuffer.allocateDirect(size).order(ByteOrder.LITTLE_ENDIAN)
      for (frames in batch) {
        out.putInt(frames.size)
        for (f in frames) {
          out.putDouble(f.timeMs)
          out.putInt(f.width)
          out.putInt(f.height)
          out.put(f.rgb)
        }
      }
      ArrayBuffer.wrap(out)
    }

    AsyncFunction("keyframes") { uri: String, fromMs: Double, toMs: Double ->
      Video.open(context, uri).use { it.keyframes(fromMs, toMs) }
    }
  }
}
