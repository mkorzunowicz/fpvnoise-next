package dev.fpvnoise.media

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** The stage 2 network (CLS-08): one session, loaded once and reused for every frame of every scan. */
internal class Model {
  private val env = OrtEnvironment.getEnvironment()
  private var session: OrtSession? = null
  private val inputs = HashMap<Int, Pair<ByteArray, LongArray>>()
  private var nextInput = 0

  /** Holds one input until run(id) takes it. */
  @Synchronized
  fun put(input: ByteArray, dims: LongArray): Int {
    val id = nextInput++
    inputs[id] = input to dims
    return id
  }

  @Synchronized
  fun load(path: String) {
    session?.close()
    session = env.createSession(path.removePrefix("file://"), OrtSession.SessionOptions())
  }

  /** Runs the input `put` gave `id` (float32 NCHW, native-order bytes); returns the first output, flattened, with its shape. */
  @Synchronized
  fun run(id: Int): Pair<FloatArray, LongArray> {
    val (input, dims) = inputs.remove(id) ?: throw IllegalArgumentException("no model input $id")
    val s = session ?: throw IllegalStateException("the stage 2 model is not loaded")
    val floats = ByteBuffer.allocateDirect(input.size).order(ByteOrder.nativeOrder()).put(input).flip() as ByteBuffer
    OnnxTensor.createTensor(env, floats.asFloatBuffer(), dims).use { tensor ->
      s.run(mapOf(s.inputNames.first() to tensor)).use { result ->
        val out = result.get(0) as OnnxTensor
        val buffer = out.floatBuffer
        val values = FloatArray(buffer.remaining()).also { buffer.get(it) }
        return values to out.info.shape
      }
    }
  }

  @Synchronized
  fun dispose() {
    inputs.clear()
    session?.close()
    session = null
  }
}
