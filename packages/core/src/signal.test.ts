import { expectTypeOf, test } from "vitest";
import type { CancelSignal } from "./index.js";

test("a platform AbortSignal satisfies CancelSignal", () => {
  expectTypeOf(new AbortController().signal).toMatchTypeOf<CancelSignal>();
});
