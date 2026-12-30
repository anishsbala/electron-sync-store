// Negative control only. Invoke explicitly with --config. Never modify the source tree.
export default {
  plugins: [{
    name: "ess-gap-negative-control",
    enforce: "pre",
    transform(source, id) {
      if (!id.endsWith("/packages/renderer/src/renderer-store.ts")) return;
      const start = source.indexOf("function applyCanonicalCommit(");
      const end = source.indexOf("function bufferCommit(", start);
      const guard = "commit.revision !== syncState.revision + 1";
      const body = source.slice(start, end);
      if (start < 0 || end < 0 || body.split(guard).length !== 2) {
        throw Error("Cannot locate the single live gap check");
      }
      console.info("ESS gap check disabled in memory");
      return source.slice(0, start) + body.replace(guard, "false") + source.slice(end);
    },
  }],
};
